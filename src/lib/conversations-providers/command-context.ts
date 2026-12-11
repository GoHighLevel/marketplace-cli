import { ApiClient } from '../api/client.js'
import { getConfig } from '../config/environment.js'
import type { ConversationProvidersManifest } from './manifest.js'
import { fetchConversationProvidersManifest } from './service.js'
import { type ConversationProvidersSyncPlan, planConversationProvidersSync } from './sync.js'
import {
  type ConversationProvidersWorkspace,
  conversationProviderWorkspacePrerequisiteErrors,
  loadConversationProvidersWorkspace
} from './workspace.js'

export interface ConversationProvidersSyncContext {
  appId: string
  directory: string
  client: ApiClient
  local: ConversationProvidersWorkspace
  remote: ConversationProvidersManifest
  plan: ConversationProvidersSyncPlan
}

/* Everything that can be checked without the portal: the files themselves
   (already validated on load), what creating them needs, and the plan
   against the last pull. */
export function validateLocalConversationProviders(workspace: ConversationProvidersWorkspace): string[] {
  const { baseline } = workspace.state
  return [
    ...new Set([
      ...conversationProviderWorkspacePrerequisiteErrors(workspace),
      ...planConversationProvidersSync(baseline, workspace.manifest, baseline).errors
    ])
  ]
}

// Pass a signed-in client to share one session across several modules.
export async function loadConversationProvidersSyncContext(
  directory: string,
  signedIn?: ApiClient
): Promise<ConversationProvidersSyncContext> {
  const local = await loadConversationProvidersWorkspace(directory)
  const localErrors = validateLocalConversationProviders(local)
  if (localErrors.length > 0) {
    throw new Error(`Conversation provider configuration is invalid:\n- ${localErrors.join('\n- ')}`)
  }
  const client = signedIn ?? new ApiClient(getConfig())
  if (!signedIn) await client.init()
  const remote = await fetchConversationProvidersManifest(client, local.appId, [local.manifest, local.state.baseline])
  const plan = planConversationProvidersSync(local.state.baseline, local.manifest, remote)
  return { appId: local.appId, directory: local.directory, client, local, remote, plan }
}

export function conversationProvidersPlanError(plan: ConversationProvidersSyncPlan): Error | undefined {
  if (plan.errors.length > 0) {
    return new Error(`Conversation providers cannot be pushed:\n- ${plan.errors.join('\n- ')}`)
  }
  if (plan.conflicts.length > 0) {
    return new Error(
      `Conversation providers conflict with portal changes:\n- ${plan.conflicts.join('\n- ')}\n` +
        'Run `ghl app conversation-providers pull`, reapply the local changes, and retry.'
    )
  }
  return undefined
}
