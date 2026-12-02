export type ConnectionPhase =
  | 'starting'
  | 'configuration_required'
  | 'disconnected'
  | 'authorizing'
  | 'revoking'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'updating'
  | 'authorization_required'
  | 'error'
  | 'stopped'

export type ConnectionNotice =
  | 'none'
  | 'authorization_denied'
  | 'authorization_timeout'
  | 'authorization_failed'
  | 'registration_failed'
  | 'authorization_revoked'
  | 'revocation_failed'

export type SharedDescription = {
  description: string
  descriptionRevision: number
}

export type DescriptionEdit = {
  gatewayUrl: string
  deviceId: string
  description: string
  expectedRevision: number
}

/** The complete public projection. Never add tokens, PKCE state or credentials. */
export type ConnectionSnapshot = {
  phase: ConnectionPhase
  notice: ConnectionNotice
  gatewayUrl: string
  deviceId: string
  deviceName: string
  sharedDescription?: SharedDescription
  activeTasks: number
  recoveryTasks?: Array<{ taskId: string; deliveryId: string; localSessionId?: string; canRelease: boolean }>
  pendingExpiresAt: number | null
  lastConnectedAt: number | null
  lastContactAt: number | null
  canConnect: boolean
  canReauthorize: boolean
  canCancelAuthorization: boolean
  authorized?: boolean
  canRevokeAuthorization?: boolean
}

export class ConnectionActionError extends Error {
  constructor(readonly code: 'busy' | 'unavailable') {
    super(
      code === 'busy'
        ? 'A platform task or connection operation is active'
        : 'The plugin is unavailable',
    )
  }
}
