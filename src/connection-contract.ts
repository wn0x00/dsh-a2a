import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { z as Zod } from 'zod'

/** Shared strict contract; the browser uses the Host's Zod module. */
export function connectionContribution(
  z: typeof Zod,
): TypertRemoteContribution {
  const description = z.string().max(2000).refine((value) => Array.from(value).length <= 1000)
  const revision = z.number().int().nonnegative()
  const snapshot = z.strictObject({
    phase: z.enum([
      'starting',
      'configuration_required',
      'disconnected',
      'authorizing',
      'revoking',
      'connecting',
      'connected',
      'reconnecting',
      'authorization_required',
      'error',
      'updating',
      'stopped',
    ]),
    notice: z.enum([
      'none',
      'authorization_denied',
      'authorization_timeout',
      'authorization_failed',
      'registration_failed',
      'authorization_revoked',
      'revocation_failed',
    ]),
    gatewayUrl: z.string(),
    deviceId: z.string(),
    deviceName: z.string(),
    sharedDescription: z.strictObject({ description, descriptionRevision: revision }).optional(),
    activeTasks: z.number().int().nonnegative(),
    recoveryTasks: z.array(z.strictObject({ taskId: z.string().min(1).max(256),
      deliveryId: z.string().min(1).max(512), localSessionId: z.string().max(256).optional(), canRelease: z.boolean() })).optional(),
    pendingExpiresAt: z.number().nullable(),
    lastConnectedAt: z.number().nullable(),
    lastContactAt: z.number().nullable(),
    canConnect: z.boolean(),
    canReauthorize: z.boolean(),
    canCancelAuthorization: z.boolean(),
    authorized: z.boolean().optional(),
    canRevokeAuthorization: z.boolean().optional(),
  })
  const updateSnapshot = z.strictObject({
    phase: z.enum([
      'idle', 'checking', 'available', 'current', 'downloading', 'installing',
      'restart_required', 'updated', 'outcome_unknown', 'error',
    ]),
    currentVersion: z.string().min(1).max(80),
    latestVersion: z.string().min(1).max(80).nullable(),
    checkedAt: z.number().finite().nonnegative().nullable(),
    error: z.enum([
      'network', 'invalid_manifest', 'integrity', 'invalid_package', 'busy',
      'host_unavailable', 'host_refused', 'installation_failed',
      'installation_unknown', 'storage', 'update_changed',
    ]).nullable(),
    restartReason: z.string().max(80).nullable(),
    canInstall: z.boolean(),
    automatic: z.strictObject({
      enabled: z.boolean(),
      nextCheckAt: z.number().finite().nonnegative().nullable(),
      notice: z.strictObject({
        id: z.string().min(1).max(80),
        kind: z.enum(['available', 'restart_required', 'updated', 'error']),
        version: z.string().max(80).nullable(),
      }).nullable(),
    }).optional(),
  })
  const packageName = '@guanzhu.me/dsh-a2a'
  const version = z.string().max(80).regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u)
  const edit = z.strictObject({
    gatewayUrl: z.string().min(1).max(2048), deviceId: z.string().min(1).max(200),
    description, expectedRevision: revision,
  })
  const editCodec = {
    mode: 'strict' as const, typeSymbol: `${packageName}#DescriptionEdit`,
    create: () => edit, jsonSchema: z.toJSONSchema(edit),
  }
  const versionCodec = {
    mode: 'strict' as const,
    typeSymbol: `${packageName}#ExpectedPluginVersion`,
    create: () => version,
    jsonSchema: z.toJSONSchema(version),
  }
  return {
    package: packageName,
    descriptors: [
      'status',
      'connect',
      'reauthorize',
      'cancelAuthorization',
      'revokeAuthorization',
      'confirmStopped',
      'saveDescription',
      'updateStatus',
      'checkUpdate',
      'installUpdate',
    ].map((method) => {
      const updates = ['updateStatus', 'checkUpdate', 'installUpdate'].includes(method)
      const result = updates ? updateSnapshot : snapshot
      return {
        id: `${packageName}#dshA2a/${method}`,
        service: 'dshA2a',
        namespace: 'dshA2a',
        method,
        invocation: { kind: 'direct' },
        parameters: method === 'saveDescription' ? [{
          name: 'edit', wire: 'edit', source: 'json' as const, codec: editCodec, strictCodec: editCodec,
        }] : method === 'installUpdate' ? [{
          name: 'expectedVersion', wire: 'expectedVersion', source: 'json' as const,
          codec: versionCodec, strictCodec: versionCodec,
        }] : method === 'confirmStopped' ? ['taskId', 'deliveryId'].map((name) => {
          const value = z.string().min(1).max(name === 'taskId' ? 256 : 512)
          const codec = { mode: 'strict' as const, typeSymbol: `${packageName}#${name}`, create: () => value, jsonSchema: z.toJSONSchema(value) }
          return { name, wire: name, source: 'json' as const, codec, strictCodec: codec }
        }) : [],
        ...(method === 'status' || method === 'updateStatus'
          ? { cancellation: { parameter: 'signal' as const } }
          : {}),
        result: {
          mode: 'strict',
          typeSymbol: `${packageName}#${updates ? 'PluginUpdateSnapshot' : 'ConnectionSnapshot'}`,
          create: () => result,
          encode: (value) => result.parse(value),
          decode: (value) => result.parse(value),
          jsonSchema: z.toJSONSchema(result),
        },
      }
    }),
  }
}
