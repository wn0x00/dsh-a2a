import { GatewayClient, GatewayConnectionRequiredError, GatewayRequestError, GatewayTransportError } from './gateway.js'
import { OAuthClient, OAuthLoginRequiredError, OAuthTransportError } from './pkce.js'
import { TaskRunner } from './task-runner.js'
import { ConnectionActionError, type ConnectionNotice, type ConnectionPhase, type ConnectionSnapshot, type DescriptionEdit, type SharedDescription } from './connection-state.js'
import type { A2ATaskEnvelope, BridgeConfig, GatewayEvent, HarnessContext, HarnessSkill } from './types.js'
import { A2A_MESSAGE_CAPABILITY } from './types.js'

export class A2ABridge {
  private readonly oauth: OAuthClient
  private readonly gateway: GatewayClient
  private readonly runner: TaskRunner
  private readonly allowedSkills: string[]
  private stopController: AbortController | undefined
  private loopPromise: Promise<void> | undefined
  private lastEventId: string | undefined
  private connecting: Promise<void> | undefined
  private completing: Promise<void> | undefined
  private phase: ConnectionPhase = 'disconnected'
  private notice: ConnectionNotice = 'none'
  private lastConnectedAt: number | null = null
  private lastContactAt: number | null = null
  private lastRecoveryCheckAt = 0
  private nextClaimInspectionAt = Infinity
  private needsRegistration = false
  private nextRegistrationAt = 0
  private registrationRenewAt = Infinity
  private restoreAfterAuthorization = false
  private authorizationTimer: ReturnType<typeof setTimeout> | undefined
  private disposed = false
  private authorized = false
  private description: SharedDescription | undefined
  private nextDescriptionRead = 0
  private readingDescription = false

  status(): ConnectionSnapshot {
    const activeTasks = this.runner.localTaskCount()
    const busy = Boolean(this.connecting) || ['starting', 'authorizing', 'connecting', 'revoking', 'stopped'].includes(this.phase)
    return {
      phase: this.phase, notice: this.notice,
      gatewayUrl: new URL(this.config.gatewayUrl).origin,
      deviceId: this.config.device.id, deviceName: this.config.device.name,
      ...(this.authorized && this.description ? { sharedDescription: this.description } : {}),
      activeTasks, recoveryTasks: this.runner.recoveryTasks(), pendingExpiresAt: this.oauth.pendingExpiresAt(),
      lastConnectedAt: this.lastConnectedAt, lastContactAt: this.lastContactAt,
      canConnect: !busy && !this.disposed && !this.loopPromise,
      canReauthorize: !busy && !this.disposed && activeTasks === 0,
      canCancelAuthorization: !this.disposed && !this.connecting && !this.completing && this.phase === 'authorizing' && this.oauth.pendingExpiresAt() !== null,
      authorized: this.authorized,
      canRevokeAuthorization: this.authorized && !busy && !this.disposed && activeTasks === 0 && Boolean(this.config.oauth.revocationEndpoint),
    }
  }

  constructor(
    private readonly ctx: HarnessContext,
    private readonly config: BridgeConfig,
  ) {
    const fetchImpl = config.fetch ?? globalThis.fetch
    const nativeMessages = config.executionMode === 'a2a-message'
    const capabilities = config.device.capabilities.filter((value) => value !== A2A_MESSAGE_CAPABILITY)
    if (nativeMessages) capabilities.push(A2A_MESSAGE_CAPABILITY)
    this.oauth = new OAuthClient(config.oauth, fetchImpl)
    this.gateway = new GatewayClient(
      config.gatewayUrl,
      { ...config.device, capabilities },
      this.oauth,
      config.transport ?? 'pull',
      config.gatewayPaths,
      fetchImpl,
    )
    const skills: Record<string, HarnessSkill> = nativeMessages ? {} : { ...(config.skills ?? {}) }
    for (const skillId of nativeMessages ? [] : config.allowedSkills ?? []) {
      skills[skillId] ??= (input, context) => ctx.agents.run(skillId, input, context)
    }
    // Advertise exactly the executable registry, including explicitly supplied
    // custom handlers. Filesystem/browser permissions are a separate policy.
    this.allowedSkills = Object.keys(skills)
    this.runner = new TaskRunner(
      ctx,
      config.device.capabilities,
      skills,
      (taskId, event) => this.gateway.taskEvent(taskId, event),
      (level, message, fields) => this.log(level, message, fields),
      nativeMessages ? (message, context) => ctx.agents.run('', message, context) : undefined,
      () => this.oauth.sessionScope(),
      { ...(config.taskStorageDirectory ? { storageDirectory: config.taskStorageDirectory } : {}),
        getTask: (taskId) => this.gateway.getTask(taskId), activeTasks: (signal) => this.gateway.activeTasks(signal), recoveries: () => this.gateway.recoveryTasks() },
    )
  }

  async confirmStopped(taskId: string, deliveryId: string): Promise<void> {
    if (this.disposed || !this.authorized) throw new ConnectionActionError('unavailable')
    await this.runner.confirmStopped(taskId, deliveryId)
  }

  /** Restore saved credentials without opening a browser on startup/revocation. */
  async start(): Promise<void> {
    if (this.loopPromise) return
    if (this.connecting || this.completing || ['starting', 'connecting', 'authorizing'].includes(this.phase)) {
      throw new ConnectionActionError('busy')
    }
    this.disposed = false
    this.phase = 'starting'
    try {
      await this.registerConnection()
    } catch (error) {
      if (!(error instanceof OAuthLoginRequiredError)) {
        if (this.disposed || this.stopController?.signal.aborted) return
        if (this.loopPromise && this.retryableConnectionError(error)) return
        this.phase = 'error'
        throw error
      }
      this.phase = 'authorization_required'
      this.log('info', 'Connect this device from Harness Settings → A2A')
    }
  }

  /** The local Settings button or explicitly invoked diagnostic starts consent. */
  async connect(): Promise<void> {
    if (this.disposed) throw new ConnectionActionError('unavailable')
    if (this.phase === 'authorizing') return
    if (this.connecting) return this.connecting
    if (this.completing || ['starting', 'connecting'].includes(this.phase)) throw new ConnectionActionError('busy')
    this.connecting = (async () => {
      this.notice = 'none'
      try {
        await this.registerConnection()
      } catch (error) {
        if (!(error instanceof OAuthLoginRequiredError)) {
          if (this.loopPromise && this.retryableConnectionError(error)) throw error
          this.phase = 'error'
          this.notice = 'registration_failed'
          throw error
        }
        await this.requestAuthorization(false)
      }
    })()
    try { await this.connecting } finally { this.connecting = undefined }
  }

  /** Pause an idle connection, retaining its grant until replacement succeeds. */
  async reauthorize(): Promise<void> {
    if (this.disposed) throw new ConnectionActionError('unavailable')
    if (this.connecting || this.completing || ['starting', 'connecting', 'authorizing'].includes(this.phase) || this.runner.localTaskCount()) {
      throw new ConnectionActionError('busy')
    }
    this.connecting = this.requestAuthorization(true)
    try { await this.connecting } finally { this.connecting = undefined }
  }

  private async requestAuthorization(replace: boolean): Promise<void> {
    this.phase = 'authorizing'
    this.notice = 'none'
    try {
      if (replace) await this.stopPolling()
      this.restoreAfterAuthorization = replace && await this.oauth.hasCredentials()
      await this.oauth.beginAuthorization(true)
      if (this.disposed) {
        await this.oauth.clearPendingAuthorization()
        return
      }
      const expiresAt = this.oauth.pendingExpiresAt()
      clearTimeout(this.authorizationTimer)
      this.authorizationTimer = setTimeout(() => {
        void this.expireAuthorization().catch(() => undefined)
      }, Math.max(1, (expiresAt ?? Date.now() + 600_000) - Date.now()))
      this.authorizationTimer.unref()
      this.log('info', 'Browser authorization opened; approve this device in the platform')
    } catch (error) {
      await this.restoreConnection('authorization_failed')
      throw error
    }
  }

  async expireAuthorization(): Promise<void> {
    if (this.phase !== 'authorizing' || this.completing) return
    await this.oauth.clearPendingAuthorization()
    await this.restoreConnection('authorization_timeout')
  }

  private async restoreConnection(notice: ConnectionNotice): Promise<void> {
    clearTimeout(this.authorizationTimer)
    this.notice = notice
    const restore = this.restoreAfterAuthorization
    this.restoreAfterAuthorization = false
    if (this.disposed) return
    if (!restore) {
      this.phase = 'authorization_required'
      return
    }
    try { await this.registerConnection() } catch (error) {
      if (!this.loopPromise) this.phase = error instanceof OAuthLoginRequiredError ? 'authorization_required' : 'error'
    }
  }

  private async registerConnection(): Promise<void> {
    if (this.loopPromise) return
    if (this.disposed) throw new ConnectionActionError('unavailable')
    this.phase = 'connecting'
    this.stopController = new AbortController()
    try { await this.registerDevice(this.stopController.signal) } catch (error) {
      if (!this.disposed && !this.stopController?.signal.aborted && this.retryableConnectionError(error)) {
        this.phase = 'reconnecting'
        this.needsRegistration = true
        this.nextRegistrationAt = Date.now() + this.registrationRetryDelay()
        this.loopPromise = this.runLoop()
      }
      throw error
    }
    if (this.disposed || this.stopController?.signal.aborted) return
    this.loopPromise = this.runLoop()
  }

  private registrationRetryDelay(): number {
    return Math.max(this.config.reconnectDelayMs ?? this.config.pollIntervalMs ?? 3000, 1000)
  }

  private retryableConnectionError(error: unknown): boolean {
    return error instanceof GatewayConnectionRequiredError || error instanceof GatewayTransportError || error instanceof OAuthTransportError || (error instanceof GatewayRequestError
      && (error.status >= 500 || [408, 429].includes(error.status) || error.code === 'execution_protocol_required'))
  }

  /** Refresh the existing grant's device handshake; never initiate OAuth here. */
  private async registerDevice(signal?: AbortSignal): Promise<void> {
    this.authorized = await this.oauth.hasCredentials()
    try { await this.oauth.accessToken(); this.authorized = true }
    catch (error) { this.authorized = await this.oauth.hasCredentials(); throw error }
    try {
      const registration = await this.gateway.register(this.allowedSkills, this.config.taskStorageDirectory ? 1 : 0, signal)
      signal?.throwIfAborted()
      if (registration.sharedDescription) this.acceptDescription(registration.sharedDescription)
      else this.description = undefined
      if (this.config.taskStorageDirectory && (registration.taskEventsVersion !== 1 || registration.executionLeaseVersion !== 1)) {
        throw new Error('The platform must support task events and machine execution protocol version 1')
      }
      await this.runner.initialize(registration.taskEventsVersion, registration.executionLeaseVersion, registration.taskTimingVersion)
      const now = Date.now()
      const expiresAt = Date.parse(registration.expiresAt ?? '')
      const lifetime = expiresAt - now
      this.registrationRenewAt = Number.isFinite(expiresAt)
        ? now + Math.max(1000, lifetime - Math.min(60_000, Math.max(0, lifetime * 0.2)))
        : Infinity
    } catch (error) { this.authorized = await this.oauth.hasCredentials(); throw error }
    signal?.throwIfAborted()
    if (this.disposed) return
    this.needsRegistration = false
    this.phase = 'connected'
    this.lastConnectedAt = this.lastContactAt = this.lastRecoveryCheckAt = Date.now()
  }

  /** Complete the callback received by the host's localhost redirect server. */
  async completeAuthorization(code: string, state: string): Promise<void> {
    if (this.disposed) throw new ConnectionActionError('unavailable')
    if (this.completing) throw new ConnectionActionError('busy')
    // Validate before disarming the deadline: a forged callback cannot alter
    // the real pending request. Once exchange starts it owns completion.
    this.oauth.validateAuthorizationState(state)
    clearTimeout(this.authorizationTimer)
    this.completing = this.finishAuthorization(code, state)
    try { await this.completing } finally { this.completing = undefined }
  }

  private async finishAuthorization(code: string, state: string): Promise<void> {
    try {
      await this.oauth.completeAuthorization(code, state)
    } catch (error) {
      // A forged or stale callback must not cancel the real pending request.
      if (this.oauth.pendingExpiresAt() === null) {
        await this.restoreConnection('authorization_failed')
      }
      throw error
    }
    clearTimeout(this.authorizationTimer)
    // The platform atomically revoked the old grant at code exchange. It is no
    // longer a usable fallback, even if subsequent device registration fails.
    this.restoreAfterAuthorization = false
    this.notice = 'none'
    if (this.disposed) throw new ConnectionActionError('unavailable')
    // A successful token exchange alone is not a connected device. Registration
    // errors must reach the callback page, never start another consent silently.
    try { await this.registerConnection() } catch (error) {
      if (this.loopPromise && this.retryableConnectionError(error)) throw error
      this.phase = error instanceof OAuthLoginRequiredError ? 'authorization_required' : 'error'
      this.notice = 'registration_failed'
      throw error
    }
  }

  private acceptDescription(current: SharedDescription): void {
    if (this.disposed) return
    // A slower read must not roll back a concurrent save or another settings view.
    if (!this.description || current.descriptionRevision >= this.description.descriptionRevision) {
      this.description = current
    }
    this.nextDescriptionRead = Date.now() + 30_000
  }

  /** Only an open, local-owner settings panel polls metadata. Task delivery is independent. */
  refreshDescription(): void {
    if (this.disposed || this.phase !== 'connected' || !this.authorized || !this.description
      || this.readingDescription || Date.now() < this.nextDescriptionRead) return
    this.nextDescriptionRead = Date.now() + 30_000
    this.readingDescription = true
    void this.gateway.readDescription(this.stopController?.signal)
      .then((current) => this.acceptDescription(current))
      .catch(() => { /* Retain the last confirmed revision until the next settings read. */ })
      .finally(() => { this.readingDescription = false })
  }

  async saveDescription(edit: DescriptionEdit): Promise<void> {
    if (this.disposed || this.phase !== 'connected' || !this.authorized || !this.description
      || edit.gatewayUrl !== new URL(this.config.gatewayUrl).origin || edit.deviceId !== this.config.device.id) {
      throw new ConnectionActionError('unavailable')
    }
    const signal = this.stopController?.signal
    try {
      this.acceptDescription(await this.gateway.saveDescription(edit.description, edit.expectedRevision, signal))
    } catch (error) {
      if (!(error instanceof GatewayRequestError) || error.status !== 409) throw error
      // A conflict returns the latest confirmed value to the editor; it owns the draft.
      this.acceptDescription(await this.gateway.readDescription(signal))
    }
  }

  async updateIdentity(identity: { name: string; description: string }): Promise<void> {
    Object.assign(this.config.device, identity)
    if (this.config.oauth.device) this.config.oauth.device.name = identity.name
    this.gateway.updateIdentity(identity)
    if (!this.loopPromise) return
    try {
      await this.registerDevice(this.stopController?.signal)
    } catch (error) {
      if (error instanceof OAuthLoginRequiredError) {
        await this.stopPolling()
        this.authorized = false
        this.phase = 'authorization_required'
      }
      throw error
    }
  }

  async cancelAuthorization(state: string): Promise<void> {
    await this.oauth.cancelAuthorization(state)
    await this.restoreConnection('authorization_denied')
    this.log('info', 'Device authorization was declined; connect again from Harness settings')
  }

  async cancelPendingAuthorization(): Promise<void> {
    if (this.disposed) throw new ConnectionActionError('unavailable')
    if (!this.status().canCancelAuthorization) throw new ConnectionActionError('busy')
    await this.oauth.clearPendingAuthorization()
    await this.restoreConnection('authorization_denied')
  }

  async logout(): Promise<void> {
    await this.stop()
    await this.oauth.logout()
    this.authorized = false
  }

  async revokeAuthorization(): Promise<void> {
    if (this.disposed) throw new ConnectionActionError('unavailable')
    if (this.connecting || this.completing || this.runner.localTaskCount()
      || ['starting', 'connecting', 'authorizing', 'revoking'].includes(this.phase)) throw new ConnectionActionError('busy')
    this.connecting = (async () => {
      // Fence task admission before any await; do not cancel an active task.
      this.phase = 'revoking'
      this.notice = 'none'
      await this.stopPolling()
      try {
        await this.oauth.revokeAuthorization()
        this.authorized = false
        this.notice = 'authorization_revoked'
        if (!this.disposed) this.phase = 'authorization_required'
      } catch (error) {
        this.authorized = await this.oauth.hasCredentials()
        this.notice = 'revocation_failed'
        if (!this.disposed) this.phase = this.authorized ? 'error' : 'authorization_required'
        throw error
      }
    })()
    try { await this.connecting } finally { this.connecting = undefined }
  }

  canPauseForUpdate(): boolean {
    return !this.disposed && !this.connecting && !this.completing && this.runner.localTaskCount() === 0
      && !this.runner.hasPendingReports() && !['starting', 'connecting', 'authorizing', 'revoking'].includes(this.phase)
  }

  /** Stop accepting work only when idle and reports are acknowledged. */
  async pauseForUpdate(): Promise<void> {
    if (this.disposed) throw new ConnectionActionError('unavailable')
    if (!this.canPauseForUpdate()) throw new ConnectionActionError('busy')
    // No await between the idle check and stopping the poll carrier: a task
    // cannot enter dispatch after this check while an update acquires its lock.
    this.phase = 'stopped'
    await this.stopPolling()
  }

  async stop(): Promise<void> {
    this.disposed = true
    clearTimeout(this.authorizationTimer)
    await this.completing?.catch(() => undefined)
    await this.oauth.clearPendingAuthorization()
    await this.stopPolling()
    this.phase = 'stopped'
  }

  private async stopPolling(): Promise<void> {
    this.stopController?.abort()
    await this.runner.stop()
    const loop = this.loopPromise
    this.loopPromise = undefined
    if (loop) await loop.catch(() => undefined)
    this.stopController = undefined
  }

  private async runLoop(): Promise<void> {
    const stopController = this.stopController
    if (!stopController) return
    const delay = Math.max(
      this.config.pollIntervalMs ?? this.config.reconnectDelayMs ?? 3000,
      250,
    )
    while (!stopController.signal.aborted) {
      try {
        if (this.needsRegistration || Date.now() >= this.registrationRenewAt) {
          this.needsRegistration = true
          await this.sleep(Math.max(0, this.nextRegistrationAt - Date.now()), stopController.signal)
          if (stopController.signal.aborted) break
          this.nextRegistrationAt = Date.now() + this.registrationRetryDelay()
          await this.registerDevice(stopController.signal)
        }
        void this.runner.flushReports().catch(() => {
          this.log('error', 'Unable to flush the local task journal')
        })
        if ((this.config.transport ?? 'pull') === 'pull') {
          let contacted = false
          if (this.runner.hasCapacity() && Date.now() >= this.nextClaimInspectionAt) {
            await this.runner.inspectActiveClaims(stopController.signal)
            this.lastRecoveryCheckAt = Date.now()
            // A timed-out claim can still commit after an empty inventory.
            this.nextClaimInspectionAt = this.runner.hasCapacity() ? this.lastRecoveryCheckAt + 30_000 : Infinity
            contacted = true
          }
          // The internal pull relay carries jobs; cancellation is observed via
          // standard GetTask so a cloud CancelTask reaches the running Agent.
          const recoveries = new Set(this.runner.recoveryTasks().map((task) => task.taskId))
          const inspected = this.runner.activeTaskIds().filter((taskId) => !recoveries.has(taskId))
          await Promise.all(inspected.map(async (taskId) => {
            const task = await this.gateway.getTask(taskId, stopController.signal)
            if (task.state === 'TASK_STATE_CANCELED' || (task.metadata?.executionLease as { cancelRequested?: boolean } | undefined)?.cancelRequested) this.runner.cancel(taskId)
          }))
          contacted ||= inspected.length > 0
          let envelope: A2ATaskEnvelope | undefined
          if (this.runner.hasCapacity()) {
            // Until we receive a complete reply, the platform may hold an unknown lease.
            const priorInspectionAt = this.nextClaimInspectionAt
            if (this.config.taskStorageDirectory) this.nextClaimInspectionAt = 0
            envelope = await this.gateway.nextTask(stopController.signal)
            if (stopController.signal.aborted) break
            this.nextClaimInspectionAt = envelope ? Infinity : priorInspectionAt
            contacted = true
          } else if (!inspected.length && Date.now() - this.lastRecoveryCheckAt >= 30_000) {
            // Recovery holds must retain the machine slot, but still check the
            // authenticated connection. This read never claims or replays work.
            await this.gateway.activeTasks()
            this.lastRecoveryCheckAt = Date.now()
            contacted = true
          }
          if (stopController.signal.aborted) break
          if (contacted) {
            this.phase = 'connected'
            this.lastContactAt = Date.now()
          }
          if (envelope) this.dispatch({ type: 'task', envelope })
          await this.sleep(
            Math.min(envelope ? Math.min(delay, 250) : delay, Math.max(0, this.registrationRenewAt - Date.now())),
            stopController.signal,
          )
          continue
        }
        // An open event stream must yield to the device registration deadline.
        const streamSignal = Number.isFinite(this.registrationRenewAt)
          ? AbortSignal.any([stopController.signal, AbortSignal.timeout(Math.min(2_147_483_647, Math.max(1, Math.ceil(this.registrationRenewAt - Date.now()))))])
          : stopController.signal
        for await (const event of this.gateway.events(streamSignal, this.lastEventId)) {
          if (stopController.signal.aborted) break
          this.phase = 'connected'
          this.lastContactAt = Date.now()
          if (event.eventId) this.lastEventId = event.eventId
          this.dispatch(event)
          if (event.type === 'task') {
            // Ack once the event is accepted into the local deduplication queue.
            await this.gateway.acknowledge(event.envelope.deliveryId).catch((error) => {
              this.log('warn', 'Unable to acknowledge gateway delivery', {
                deliveryId: event.envelope.deliveryId,
                error: error instanceof Error ? error.message : String(error),
              })
            })
          }
        }
        if (!stopController.signal.aborted) this.phase = 'reconnecting'
      } catch (error) {
        if (error instanceof OAuthLoginRequiredError && !stopController.signal.aborted) {
          // Revocation is an intentional disconnect. Only a local user action
          // may open a fresh authorization page, even after restarting Harness.
          await this.runner.stop()
          this.loopPromise = undefined
          this.stopController = undefined
          this.authorized = false
          this.phase = 'authorization_required'
          this.log('info', 'Device authorization expired or was revoked; connect again from Harness Settings → A2A')
          return
        }
        if (!stopController.signal.aborted) {
          if (error instanceof GatewayConnectionRequiredError || (error instanceof GatewayRequestError && error.code === 'execution_protocol_required')) {
            this.needsRegistration = true
            this.nextRegistrationAt = Math.max(this.nextRegistrationAt, Date.now() + this.registrationRetryDelay())
          } else if (this.needsRegistration && !this.retryableConnectionError(error)) {
            this.phase = 'error'
            this.loopPromise = undefined
            this.stopController = undefined
            this.log('error', 'Device registration needs attention')
            return
          }
          this.phase = 'reconnecting'
          this.log('warn', 'A2A gateway connection closed; reconnecting', {
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
      if (!stopController.signal.aborted) await this.sleep(Math.min(delay, Math.max(0, this.registrationRenewAt - Date.now())), stopController.signal)
    }
  }

  private dispatch(event: GatewayEvent): void {
    if (!this.stopController || this.stopController.signal.aborted) return
    void this.runner.handle(event).catch((error) => {
      this.log('error', 'Unable to dispatch gateway event', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }

  private async sleep(milliseconds: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return
    await new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
      const timer = setTimeout(finish, milliseconds)
      signal.addEventListener('abort', finish, { once: true })
    })
  }

  private log(
    level: 'info' | 'warn' | 'error',
    message: string,
    fields?: Record<string, unknown>,
  ): void {
    this.ctx.logger?.[level]?.(message, fields)
  }
}

/**
 * Harness plugin entry point. Keep this shape as the only Harness-facing
 * surface; adapt `HarnessContext` at the host plugin boundary.
 */
export function createBridge(ctx: HarnessContext, config: BridgeConfig): A2ABridge {
  return new A2ABridge(ctx, config)
}

/** Backwards-compatible low-level factory. Native Harness loading uses
 * `harness.ts` and its Cordis `apply(ctx, config)` entry instead. */
export const apply = createBridge

/** Host plugin cleanup hook. */
export async function cleanup(bridge: A2ABridge): Promise<void> {
  await bridge.stop()
}

export const inject = ['agents', 'tools'] as const
