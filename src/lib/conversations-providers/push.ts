import type { ApiClient } from '../api/client.js'
import { errorMessage } from '../shared/errors.js'
import { withVerificationMismatches } from '../workflows/shared/push.js'
import {
  conversationProvidersPlanError,
  type ConversationProvidersSyncContext,
  loadConversationProvidersSyncContext
} from './command-context.js'
import type { ConversationProvidersManifest } from './manifest.js'
import {
  type ConversationProvidersExecutionResult,
  executeConversationProvidersSyncPlan,
  fetchConversationProvidersManifest,
  reconcileConversationProvidersAfterPush,
  verifyConversationProviderOperations
} from './service.js'
import {
  type ConversationProviderOperationDetail,
  conversationProviderOperationLabel,
  describeConversationProviderOperation
} from './sync.js'
import { type ConversationProvidersWorkspaceResult, writeConversationProvidersWorkspace } from './workspace.js'

export interface ConversationProvidersPushPlan {
  context: ConversationProvidersSyncContext
  // API operations in apply order, such as `create-provider:acme-mail`.
  operations: string[]
  // The same operations with the provider name and every field change, for review before the push.
  details: ConversationProviderOperationDetail[]
}

export interface ConversationProvidersPushOutcome {
  execution: ConversationProvidersExecutionResult
  files: ConversationProvidersWorkspaceResult
}

/* Validates the provider files and plans the three-way sync; conflicts and
   invalid plans stop the push before any API call. */
export async function planConversationProvidersPush(
  directory: string,
  client?: ApiClient
): Promise<ConversationProvidersPushPlan> {
  const context = await loadConversationProvidersSyncContext(directory, client)
  const planError = conversationProvidersPlanError(context.plan)
  if (planError) throw planError
  return {
    context,
    operations: context.plan.operations.map(conversationProviderOperationLabel),
    details: context.plan.operations.map(describeConversationProviderOperation)
  }
}

// Created providers keep the file key they were pushed from.
function withCreatedIds(
  manifest: ConversationProvidersManifest,
  createdIds: Readonly<Record<string, string>>
): ConversationProvidersManifest {
  return {
    ...manifest,
    providers: manifest.providers.map(provider =>
      !provider.id && createdIds[provider.key] ? { ...provider, id: createdIds[provider.key] } : provider
    )
  }
}

/* Applies a planned push, verifies it in the portal, and rewrites the files
   and baseline to match what actually succeeded. */
export async function applyConversationProvidersPush(
  context: ConversationProvidersSyncContext
): Promise<ConversationProvidersPushOutcome> {
  const execution = await executeConversationProvidersSyncPlan(context.client, context.plan)
  try {
    const local = withCreatedIds(context.local.manifest, execution.createdIds)
    const remote =
      execution.total > 0
        ? await fetchConversationProvidersManifest(
            context.client,
            context.appId,
            [local, context.local.state.baseline],
            new Set(local.providers.filter(provider => !provider.id).map(provider => provider.key))
          )
        : context.remote
    const mismatches = new Set(verifyConversationProviderOperations(context.plan, execution, remote))
    const verified = withVerificationMismatches(execution, mismatches)
    const failed = new Set(verified.results.filter(result => !result.success).map(result => result.operation))
    const reconciled = reconcileConversationProvidersAfterPush(
      local,
      remote,
      context.local.state.baseline,
      context.plan,
      failed
    )
    const files = await writeConversationProvidersWorkspace(context.directory, reconciled, remote)
    return { execution: verified, files }
  } catch (error) {
    throw new Error(
      `The conversation provider push completed, but verification or local synchronization failed: ${errorMessage(error, 'local synchronization failed')}. ` +
        'Run `ghl app conversation-providers pull` before making more changes.'
    )
  }
}
