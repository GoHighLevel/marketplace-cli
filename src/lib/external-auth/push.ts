import type { ApiClient } from '../api/client.js'
import { errorMessage } from '../shared/errors.js'
import { externalAuthPlanError, type ExternalAuthSyncContext, loadExternalAuthSyncContext } from './command-context.js'
import { prepareExternalAuthUpdateBody } from './manifest.js'
import { externalAuthManifestsEquivalent, fetchExternalAuthSnapshot, resolveExternalAuthLocks } from './service.js'
import { externalAuthChangeDetails, externalAuthOperations, externalAuthSecretTargets } from './sync.js'
import { type ExternalAuthWorkspaceResult, writeExternalAuthWorkspace } from './workspace.js'

export interface ExternalAuthPushPlan {
  context: ExternalAuthSyncContext
  // Empty when the portal already holds the local configuration.
  operations: string[]
  // `path: before -> after` for each local change, for review before the push.
  changeDetails: string[]
  // The `${env:GHL_*}` values the push sends, with where the portal delivers them.
  secretTargets: string[]
}

export interface ExternalAuthPushOutcome {
  // False when the portal already matched and only the local baseline was refreshed.
  updated: boolean
  files: ExternalAuthWorkspaceResult
}

/* Validates the file against the locks of published versions and plans the
   three-way sync; conflicts and invalid plans stop the push before any API call. */
export async function planExternalAuthPush(directory: string, client?: ApiClient): Promise<ExternalAuthPushPlan> {
  const context = await loadExternalAuthSyncContext(directory, client)
  const planError = externalAuthPlanError(context.plan)
  if (planError) throw planError
  const { baseline } = context.local.state
  return {
    context,
    operations: externalAuthOperations(context.plan),
    changeDetails: externalAuthChangeDetails(baseline, context.local.manifest, context.plan.localChanges),
    secretTargets: externalAuthSecretTargets(context.local.manifest, context.plan.localChanges)
  }
}

/* Sends the planned configuration, verifies the portal holds it, and rewrites
   the file and baseline from the portal. `${env:GHL_NAME}` references are resolved
   from the environment here, at push time, and never written to disk. */
export async function applyExternalAuthPush(context: ExternalAuthSyncContext): Promise<ExternalAuthPushOutcome> {
  const { client, appId, versionId, plan } = context
  let synchronized = context.remote
  let updated = false
  if (plan.updateRequired) {
    const body = prepareExternalAuthUpdateBody(plan.desired, context.remote.raw)
    try {
      await client.updateExternalAuthConfig(appId, versionId, body)
    } catch (error) {
      throw new Error(
        `The external-auth update could not be confirmed: ${errorMessage(error, 'the request failed')}. ` +
          'The portal may have changed; run `ghl app external-auth pull` before making more changes.'
      )
    }
    updated = true
  }
  try {
    if (updated) {
      synchronized = await fetchExternalAuthSnapshot(client, appId, versionId)
      if (!externalAuthManifestsEquivalent(synchronized.manifest, plan.desired)) {
        throw new Error('The portal state did not match the requested external-auth configuration after the update.')
      }
    }
    const locks = await resolveExternalAuthLocks(client, appId, { versionId, response: synchronized.raw })
    const files = await writeExternalAuthWorkspace(
      context.directory,
      synchronized.manifest,
      synchronized.manifest,
      locks
    )
    return { updated, files }
  } catch (error) {
    if (!updated) throw error
    const reason = errorMessage(error, 'local synchronization failed')
    throw new Error(
      `The external-auth API update completed, but local verification or synchronization failed: ${reason} ` +
        'Run `ghl app external-auth pull` before making more changes.'
    )
  }
}
