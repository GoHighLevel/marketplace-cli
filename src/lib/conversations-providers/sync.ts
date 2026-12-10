import { applyValueChanges, changedValuePaths, valuePathsOverlap, valuesEqual } from '../shared/three-way-diff.js'
import {
  type ConversationProviderDefinition,
  type ConversationProviderFields,
  type ConversationProvidersManifest,
  IMMUTABLE_PROVIDER_FIELDS,
  providerFields
} from './manifest.js'

export type ConversationProviderOperation =
  | { type: 'create'; key: string; desired: ConversationProviderDefinition }
  | {
      type: 'update'
      key: string
      id: string
      desired: ConversationProviderDefinition
      current: ConversationProviderDefinition
    }
  | { type: 'delete'; key: string; id: string; current: ConversationProviderDefinition }

export interface ConversationProvidersSyncPlan {
  appId: string
  localChanges: string[]
  remoteChanges: string[]
  conflicts: string[]
  errors: string[]
  operations: ConversationProviderOperation[]
}

const IMMUTABLE = new Set<string>(IMMUTABLE_PROVIDER_FIELDS)

function byId(manifest: ConversationProvidersManifest): Map<string, ConversationProviderDefinition> {
  return new Map(manifest.providers.filter(provider => provider.id).map(provider => [provider.id as string, provider]))
}

/* Changes are named by portal id once a provider exists, so a renamed file
   is not a change; a provider not yet pushed is named by its file key. */
function changes(base: ConversationProvidersManifest, value: ConversationProvidersManifest): string[] {
  const baseById = byId(base)
  const valueById = byId(value)
  const paths: string[] = []
  for (const id of new Set([...baseById.keys(), ...valueById.keys()])) {
    const before = baseById.get(id)
    const after = valueById.get(id)
    if (!before || !after) paths.push(`providers.${id}`)
    else paths.push(...changedValuePaths(providerFields(before), providerFields(after), `providers.${id}`))
  }
  for (const provider of value.providers.filter(item => !item.id)) paths.push(`providers.new:${provider.key}`)
  return paths
}

/* Name (ignoring case), type, and URL: how a provider the portal created
   without the CLI learning its id is recognized. */
export function sameConversationProvider(left: ConversationProviderFields, right: ConversationProviderFields): boolean {
  return (
    left.name.trim().toLowerCase() === right.name.trim().toLowerCase() &&
    left.type === right.type &&
    left.deliveryUrl === right.deliveryUrl
  )
}

function planCreates(
  plan: ConversationProvidersSyncPlan,
  baseline: Map<string, ConversationProviderDefinition>,
  local: ConversationProvidersManifest,
  remote: ConversationProvidersManifest
): void {
  for (const provider of local.providers.filter(item => !item.id)) {
    /* A provider the portal gained since the last pull with the same name,
       type, and URL is most likely this one, created by an earlier push that
       could not record its id; creating it again would duplicate it. */
    const twin = remote.providers.find(
      current =>
        !baseline.has(current.id as string) &&
        sameConversationProvider(providerFields(current), providerFields(provider))
    )
    if (twin) plan.conflicts.push(`providers.new:${provider.key} (the portal already has provider ${twin.id})`)
    else plan.operations.push({ type: 'create', key: provider.key, desired: provider })
  }
}

function planExisting(
  plan: ConversationProvidersSyncPlan,
  base: ConversationProviderDefinition,
  desired: ConversationProviderDefinition,
  current: ConversationProviderDefinition
): void {
  const id = base.id as string
  const path = `providers.${id}`
  const baseFields = providerFields(base)
  const localPaths = changedValuePaths(baseFields, providerFields(desired))
  for (const field of localPaths.filter(field => IMMUTABLE.has(field))) {
    plan.errors.push(
      `${path}.${field} cannot change after a provider is created (file ${desired.key}.json); ` +
        'delete the provider and create a new one instead.'
    )
  }
  const editable = localPaths.filter(field => !IMMUTABLE.has(field))
  if (editable.length === 0) return
  const remotePaths = changedValuePaths(baseFields, providerFields(current))
  const conflicts = editable.filter(localPath =>
    remotePaths.some(remotePath => valuePathsOverlap(localPath, remotePath))
  )
  if (conflicts.length > 0) {
    plan.conflicts.push(...conflicts.map(field => `${path}.${field}`))
    return
  }
  const merged = applyValueChanges(
    providerFields(current) as unknown as Record<string, unknown>,
    providerFields(desired) as unknown as Record<string, unknown>,
    editable
  ) as unknown as ConversationProviderFields
  plan.operations.push({ type: 'update', key: desired.key, id, desired: { key: desired.key, id, ...merged }, current })
}

/* Three-way plan: local files against the last pull (`baseline`) decide
   what to send; the portal (`remote`) against the baseline finds edits made
   in the portal since then. Both editing one field is a conflict. */
export function planConversationProvidersSync(
  baseline: ConversationProvidersManifest,
  local: ConversationProvidersManifest,
  remote: ConversationProvidersManifest
): ConversationProvidersSyncPlan {
  const plan: ConversationProvidersSyncPlan = {
    appId: local.appId,
    localChanges: changes(baseline, local),
    remoteChanges: changes(baseline, remote),
    conflicts: [],
    errors: [],
    operations: []
  }
  if (baseline.appId !== local.appId || baseline.appId !== remote.appId) {
    plan.errors.push('Conversation provider app bindings do not match; pull the app again before pushing.')
    return finalize(plan)
  }
  const baselineById = byId(baseline)
  const localById = byId(local)
  const remoteById = byId(remote)
  planCreates(plan, baselineById, local, remote)
  for (const provider of local.providers.filter(item => item.id && !baselineById.has(item.id))) {
    plan.errors.push(
      `${provider.key}.json has id "${provider.id}", which was not in the last pull; ` +
        'remove the id to create a new provider, or run `ghl app conversation-providers pull`.'
    )
  }
  for (const [id, base] of baselineById) {
    const desired = localById.get(id)
    const current = remoteById.get(id)
    const path = `providers.${id}`
    if (!desired) {
      if (!current) continue
      if (valuesEqual(providerFields(base), providerFields(current))) {
        plan.operations.push({ type: 'delete', key: base.key, id, current })
      } else plan.conflicts.push(path)
      continue
    }
    if (!current) {
      if (!valuesEqual(providerFields(base), providerFields(desired))) plan.conflicts.push(path)
      continue
    }
    planExisting(plan, base, desired, current)
  }
  return finalize(plan)
}

function finalize(plan: ConversationProvidersSyncPlan): ConversationProvidersSyncPlan {
  plan.localChanges = [...new Set(plan.localChanges)].sort()
  plan.remoteChanges = [...new Set(plan.remoteChanges)].sort()
  plan.conflicts = [...new Set(plan.conflicts)].sort()
  plan.errors = [...new Set(plan.errors)].sort()
  if (plan.conflicts.length > 0 || plan.errors.length > 0) plan.operations = []
  else {
    const priority = { update: 0, delete: 1, create: 2 } as const
    plan.operations.sort(
      (left, right) => priority[left.type] - priority[right.type] || left.key.localeCompare(right.key)
    )
  }
  return plan
}

export function conversationProviderOperationLabel(operation: ConversationProviderOperation): string {
  if (operation.type === 'create') return `create-provider:${operation.key}`
  return `${operation.type}-provider:${operation.id}`
}

export interface ConversationProviderOperationDetail {
  operation: string
  type: ConversationProviderOperation['type']
  key: string
  name: string
  providerType: string
  isCustom: boolean
  // `<field>: <before> -> <after>` for an update; the delivery URL a create adds or a delete drops.
  changes: string[]
}

/* Long enough to tell hosts apart, short enough that a change line always
   shows both the old and the new value in a terminal or a tool result. */
const SHOWN_LENGTH = 100

function shown(value: unknown): string {
  if (value === undefined) return 'unset'
  const text = String(value)
  return text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH)}…` : text
}

function fieldChanges(current: ConversationProviderFields, desired: ConversationProviderFields): string[] {
  const before = current as Record<string, unknown>
  const after = desired as Record<string, unknown>
  return changedValuePaths(current, desired).map(field => `${field}: ${shown(before[field])} -> ${shown(after[field])}`)
}

/* What each planned operation sends to the portal, for the user to review
   before the push: the provider by name and type, and the fields the
   operation adds, drops, or redirects. */
export function describeConversationProviderOperation(
  operation: ConversationProviderOperation
): ConversationProviderOperationDetail {
  const provider = operation.type === 'delete' ? operation.current : operation.desired
  const changes =
    operation.type === 'update'
      ? fieldChanges(providerFields(operation.current), providerFields(operation.desired))
      : [`deliveryUrl: ${shown(provider.deliveryUrl)}`]
  return {
    operation: conversationProviderOperationLabel(operation),
    type: operation.type,
    key: operation.key,
    name: provider.name,
    providerType: provider.type,
    isCustom: provider.isCustom,
    changes
  }
}

function providerHeading(detail: ConversationProviderOperationDetail): string {
  return `${detail.operation} "${detail.name}" (${detail.providerType}${detail.isCustom ? ', custom' : ''})`
}

// The operation with its changes indented below it.
export function conversationProviderOperationLines(detail: ConversationProviderOperationDetail): string[] {
  return [providerHeading(detail), ...detail.changes.map(change => `  ${change}`)]
}

// One line per change, for listings that already name the operations.
export function conversationProviderChangeDetails(detail: ConversationProviderOperationDetail): string[] {
  return detail.changes.map(change => `${providerHeading(detail)}: ${change}`)
}
