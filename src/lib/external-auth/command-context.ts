import { ApiClient } from '../api/client.js'
import type { AppVersion } from '../api/types.js'
import { resolveApp } from '../app/context.js'
import { readPullWorkspaceBinding } from '../app/pull.js'
import { getConfig } from '../config/environment.js'
import { CodedError, errorMessage } from '../shared/errors.js'
import { validateExternalAuthManifest } from './schema.js'
import { type ExternalAuthCapabilityLocks, prepareExternalAuthUpdateBody } from './manifest.js'
import { fetchExternalAuthSnapshot, resolveExternalAuthLocks } from './service.js'
import type { ExternalAuthSnapshot } from './service.js'
import { planExternalAuthSync } from './sync.js'
import type { ExternalAuthSyncPlan } from './sync.js'
import { loadExternalAuthWorkspace } from './workspace.js'
import type { ExternalAuthWorkspace } from './workspace.js'

export interface ExternalAuthRemoteContext {
  appId: string
  versionId: string
  client: ApiClient
  directory?: string
}

export interface ExternalAuthSyncContext extends ExternalAuthRemoteContext {
  directory: string
  local: ExternalAuthWorkspace
  remote: ExternalAuthSnapshot
  remoteVersion: AppVersion
  locks: ExternalAuthCapabilityLocks
  plan: ExternalAuthSyncPlan
}

export async function loadExternalAuthRemoteContext(options: {
  appId?: string
  directory?: string
  requireWorkspaceMatch?: boolean
}): Promise<ExternalAuthRemoteContext> {
  const directory = options.directory ?? process.cwd()
  const binding = await readPullWorkspaceBinding(directory)
  if (options.requireWorkspaceMatch && binding && options.appId && binding.appId !== options.appId) {
    throw new Error(`The workspace belongs to app "${binding.appId}", not "${options.appId}".`)
  }
  const config = getConfig()
  const client = new ApiClient(config)
  await client.init()
  const useWorkspace = Boolean(binding && (!options.appId || binding.appId === options.appId))
  if (useWorkspace && binding) {
    return {
      appId: binding.appId,
      versionId: binding.versionId,
      client,
      directory: binding.directory
    }
  }
  const selected = await resolveApp(client, config, options.appId)
  const versionId = selected.versionId || (await client.getLatestVersion(selected.appId))._id
  return { appId: selected.appId, versionId, client }
}

/* Everything that can be checked without the portal: the file against the
   capability locks of the last pull, and the plan against that pull. */
export function validateLocalExternalAuth(workspace: ExternalAuthWorkspace): string[] {
  const { baseline, capabilityLocks } = workspace.state
  return [
    ...new Set([
      ...validateExternalAuthManifest(workspace.manifest, capabilityLocks),
      ...planExternalAuthSync(baseline, workspace.manifest, baseline, { status: workspace.app.status }).errors
    ])
  ]
}

/* The push body is prepared once here and discarded, so an unset `${env:GHL_NAME}`
   or a missing `${remote}` value stops the plan before anything is approved
   or sent. */
function pushPreparationErrors(plan: ExternalAuthSyncPlan, remote: ExternalAuthSnapshot): string[] {
  if (!plan.updateRequired) return []
  try {
    prepareExternalAuthUpdateBody(plan.desired, remote.raw)
    return []
  } catch (error) {
    return [errorMessage(error, 'The external-auth update could not be prepared.')]
  }
}

// Pass a signed-in client to share one session across several modules.
export async function loadExternalAuthSyncContext(
  directory: string,
  signedIn?: ApiClient
): Promise<ExternalAuthSyncContext> {
  const local = await loadExternalAuthWorkspace(directory)
  const localErrors = validateLocalExternalAuth(local)
  if (localErrors.length > 0) {
    throw new CodedError('INVALID_INPUT', `External auth configuration is invalid:\n- ${localErrors.join('\n- ')}`)
  }

  const client = signedIn ?? new ApiClient(getConfig())
  if (!signedIn) await client.init()
  const [remote, remoteVersion] = await Promise.all([
    fetchExternalAuthSnapshot(client, local.app.appId, local.app.versionId),
    client.getVersion(local.app.appId, local.app.versionId)
  ])
  const locks = await resolveExternalAuthLocks(client, local.app.appId, {
    versionId: local.app.versionId,
    response: remote.raw
  })
  const plan = planExternalAuthSync(local.state.baseline, local.manifest, remote.manifest, {
    status: remoteVersion.status
  })
  const errors = [
    ...validateExternalAuthManifest(local.manifest, plan.localChanges.length > 0 ? locks : {}),
    ...pushPreparationErrors(plan, remote)
  ]
  if (errors.length > 0) {
    plan.errors = [...new Set([...plan.errors, ...errors])]
    plan.updateRequired = false
  }
  return {
    appId: local.app.appId,
    versionId: local.app.versionId,
    client,
    directory: local.directory,
    local,
    remote,
    remoteVersion,
    locks,
    plan
  }
}

export function externalAuthPlanError(plan: ExternalAuthSyncPlan): Error | undefined {
  if (plan.errors.length > 0) {
    return new CodedError(
      'INVALID_INPUT',
      `External auth configuration cannot be pushed:\n- ${plan.errors.join('\n- ')}`
    )
  }
  if (plan.conflicts.length > 0) {
    return new CodedError(
      'INVALID_STATE',
      `External auth configuration conflicts with portal changes:\n- ${plan.conflicts.join('\n- ')}\n` +
        'Refresh the file from the portal (`ghl app external-auth pull --force`, or pull-app with force), reapply the local changes, and retry.'
    )
  }
  return undefined
}
