import type { ConversationProvider, ConversationProviderBody, ConversationProviderCreateBody } from '../api/types.js'
import { errorMessage } from '../shared/errors.js'
import { valuesEqual } from '../shared/three-way-diff.js'
import {
  buildConversationProvidersManifest,
  type ConversationProviderDefinition,
  type ConversationProvidersManifest,
  preferredProviderKeys,
  providerFields,
  sortProviders,
  toConversationProviderCreateBody,
  toConversationProviderUpdateBody
} from './manifest.js'
import {
  conversationProviderOperationLabel,
  type ConversationProviderOperation,
  type ConversationProvidersSyncPlan,
  sameConversationProvider
} from './sync.js'

export interface ConversationProvidersReadApi {
  listConversationProviders(appId: string): Promise<ConversationProvider[]>
}

export interface ConversationProvidersMutationApi {
  createConversationProvider(body: ConversationProviderCreateBody): Promise<ConversationProvider>
  updateConversationProvider(providerId: string, body: ConversationProviderBody): Promise<void>
  deleteConversationProvider(appId: string, providerId: string): Promise<void>
}

export interface ConversationProviderOperationResult {
  operation: string
  success: boolean
  error?: string
}

export interface ConversationProvidersExecutionResult {
  total: number
  succeeded: number
  failed: number
  applied: string[]
  results: ConversationProviderOperationResult[]
  // Portal ids of the providers created, by file key.
  createdIds: Record<string, string>
}

/* Reads every provider of the app; providers keep the file keys they have
   in `previous` manifests (local files first, then the last pull). */
export async function fetchConversationProvidersManifest(
  client: ConversationProvidersReadApi,
  appId: string,
  previous: ReadonlyArray<ConversationProvidersManifest | undefined> = [],
  reservedKeys: ReadonlySet<string> = new Set()
): Promise<ConversationProvidersManifest> {
  const providers = await client.listConversationProviders(appId)
  return buildConversationProvidersManifest(appId, providers, preferredProviderKeys(...previous), reservedKeys)
}

function assertExecutable(plan: ConversationProvidersSyncPlan): void {
  if (plan.errors.length > 0) {
    throw new Error(`Conversation provider push is invalid:\n- ${plan.errors.join('\n- ')}`)
  }
  if (plan.conflicts.length > 0) {
    throw new Error(
      `Conversation provider push has portal conflicts:\n- ${plan.conflicts.join('\n- ')}\nPull and reapply the local changes.`
    )
  }
}

async function executeOperation(
  client: ConversationProvidersMutationApi,
  appId: string,
  operation: ConversationProviderOperation,
  createdIds: Record<string, string>
): Promise<void> {
  if (operation.type === 'create') {
    const created = await client.createConversationProvider(toConversationProviderCreateBody(operation.desired, appId))
    createdIds[operation.key] = created._id
    return
  }
  if (operation.type === 'update') {
    await client.updateConversationProvider(operation.id, toConversationProviderUpdateBody(operation.desired))
    return
  }
  await client.deleteConversationProvider(appId, operation.id)
}

/* Runs each operation on its own, so one rejected provider does not stop
   the others; the results say which ones the portal accepted. */
export async function executeConversationProvidersSyncPlan(
  client: ConversationProvidersMutationApi,
  plan: ConversationProvidersSyncPlan
): Promise<ConversationProvidersExecutionResult> {
  assertExecutable(plan)
  const results: ConversationProviderOperationResult[] = []
  const createdIds: Record<string, string> = {}
  for (const operation of plan.operations) {
    const label = conversationProviderOperationLabel(operation)
    try {
      await executeOperation(client, plan.appId, operation, createdIds)
      results.push({ operation: label, success: true })
    } catch (error) {
      results.push({
        operation: label,
        success: false,
        error: errorMessage(error, 'Conversation provider operation failed.')
      })
    }
  }
  const applied = results.filter(result => result.success).map(result => result.operation)
  return {
    total: results.length,
    succeeded: applied.length,
    failed: results.length - applied.length,
    applied,
    results,
    createdIds
  }
}

function matches(
  desired: ConversationProviderDefinition,
  current: ConversationProviderDefinition | undefined
): boolean {
  return Boolean(current && valuesEqual(providerFields(desired), providerFields(current)))
}

// Labels of the applied operations the portal does not reflect.
export function verifyConversationProviderOperations(
  plan: ConversationProvidersSyncPlan,
  execution: Pick<ConversationProvidersExecutionResult, 'createdIds'>,
  remote: ConversationProvidersManifest
): string[] {
  const remoteById = new Map(remote.providers.map(provider => [provider.id, provider]))
  return plan.operations
    .filter(operation => {
      if (operation.type === 'delete') return remoteById.has(operation.id)
      const id = operation.type === 'create' ? execution.createdIds[operation.key] : operation.id
      return !id || !matches(operation.desired, remoteById.get(id))
    })
    .map(conversationProviderOperationLabel)
}

/* The files to write after a push: the portal state, except that each
   failed operation keeps its local intent so it stays pending. A create that
   failed on our side (a timeout, an unreadable response) may still have
   created the provider; when the portal now has a matching provider that
   neither the last pull nor the files know, the file adopts it instead of
   staying a pending create that would duplicate it on the next push. */
export function reconcileConversationProvidersAfterPush(
  local: ConversationProvidersManifest,
  remote: ConversationProvidersManifest,
  baseline: ConversationProvidersManifest,
  plan: ConversationProvidersSyncPlan,
  failedOperations: ReadonlySet<string>
): ConversationProvidersManifest {
  let providers = structuredClone(remote.providers)
  const used = (key: string): boolean => providers.some(provider => provider.key === key)
  const known = new Set(
    [...baseline.providers, ...local.providers].flatMap(provider => (provider.id ? [provider.id] : []))
  )
  for (const operation of plan.operations) {
    if (!failedOperations.has(conversationProviderOperationLabel(operation))) continue
    if (operation.type === 'delete') {
      providers = providers.filter(provider => provider.id !== operation.id)
    } else if (operation.type === 'update') {
      const desired = local.providers.find(provider => provider.id === operation.id) ?? operation.desired
      providers = providers.map(provider => (provider.id === operation.id ? structuredClone(desired) : provider))
    } else {
      const desired = providerFields(operation.desired)
      const twin = providers.find(
        provider =>
          provider.id && !known.has(provider.id) && sameConversationProvider(providerFields(provider), desired)
      )
      if (twin) {
        known.add(twin.id as string)
        providers = providers.map(provider =>
          provider.id === twin.id ? { ...provider, key: operation.key } : provider
        )
      } else if (!used(operation.key)) {
        providers.push(structuredClone(operation.desired))
      }
    }
  }
  return { ...remote, providers: sortProviders(providers) }
}
