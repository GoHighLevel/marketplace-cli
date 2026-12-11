import type {
  ConversationProvider,
  ConversationProviderBody,
  ConversationProviderCreateBody,
  ConversationProviderShowChannel
} from '../api/types.js'

/* The provider types the developer portal offers for a new provider. The
   portal keeps any other type an existing provider already has. */
export const CONVERSATION_PROVIDER_TYPES = ['SMS', 'Email', 'Call'] as const

export const CONVERSATION_PROVIDER_KEY_MAX_LENGTH = 64

const KEY_PATTERN = /^[a-z](?:[a-z0-9-]*[a-z0-9])?$/
const RESERVED_FILENAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`)
])

/* One provider. `key` is the local filename stem and never reaches the
   portal; `id` is assigned by the portal on the first push. */
export interface ConversationProviderDefinition {
  key: string
  id?: string
  name: string
  type: string
  deliveryUrl: string
  isCustom: boolean
  alias?: string
  icon?: string
  alwaysShow?: boolean
}

export interface ConversationProvidersManifest {
  schemaVersion: 1
  appId: string
  providers: ConversationProviderDefinition[]
}

export type ConversationProviderFields = Omit<ConversationProviderDefinition, 'key' | 'id'>

export const IMMUTABLE_PROVIDER_FIELDS = ['type', 'isCustom'] as const

export function emptyConversationProvidersManifest(appId: string): ConversationProvidersManifest {
  return { schemaVersion: 1, appId, providers: [] }
}

export function conversationProviderKeyErrors(key: string): string[] {
  const errors: string[] = []
  if (key.length > CONVERSATION_PROVIDER_KEY_MAX_LENGTH) {
    errors.push(`must be at most ${CONVERSATION_PROVIDER_KEY_MAX_LENGTH} characters`)
  }
  if (!KEY_PATTERN.test(key)) {
    errors.push(
      'must use lowercase letters, numbers, and hyphens, start with a letter, and end with a letter or number'
    )
  }
  if (RESERVED_FILENAMES.has(key)) errors.push('is reserved by the operating system')
  return errors
}

/* Text values are trimmed, whether typed, hand-edited, or read from the
   portal, so surrounding whitespace never reaches the API or shows as a
   change. Custom-provider settings exist only on custom providers, and
   `alwaysShow` defaults to false so a missing value and false compare equal. */
export function normalizeConversationProvider(
  definition: ConversationProviderDefinition
): ConversationProviderDefinition {
  const { alias, icon, alwaysShow, ...rest } = definition
  const base = { ...rest, name: rest.name.trim(), deliveryUrl: rest.deliveryUrl.trim() }
  if (!definition.isCustom) return base
  const trimmedAlias = alias?.trim()
  const trimmedIcon = icon?.trim()
  return {
    ...base,
    ...(trimmedAlias ? { alias: trimmedAlias } : {}),
    ...(trimmedIcon ? { icon: trimmedIcon } : {}),
    alwaysShow: alwaysShow === true
  }
}

export interface CreateConversationProviderScaffoldInput {
  name: string
  type: string
  deliveryUrl: string
  isCustom: boolean
  alias?: string
  icon?: string
  alwaysShow?: boolean
  // Filename without `.json`; derived from the name when omitted.
  key?: string
}

/* A new provider from command input, keyed by a filename no other local
   provider uses. */
export function createConversationProviderScaffold(
  input: CreateConversationProviderScaffoldInput,
  usedKeys: ReadonlySet<string>
): ConversationProviderDefinition {
  const name = input.name.trim()
  const key = input.key?.trim() || uniqueProviderKey(name, usedKeys)
  const keyErrors = conversationProviderKeyErrors(key)
  if (keyErrors.length > 0) throw new Error(`Provider filename "${key}" ${keyErrors.join(' and ')}.`)
  if (usedKeys.has(key)) throw new Error(`A provider file named ${key}.json already exists.`)
  return normalizeConversationProvider({
    key,
    name,
    type: input.type,
    deliveryUrl: input.deliveryUrl,
    isCustom: input.isCustom,
    ...(input.isCustom
      ? { alias: input.alias ?? '', icon: input.icon ?? '', alwaysShow: input.alwaysShow === true }
      : {})
  })
}

export function providerFields(definition: ConversationProviderDefinition): ConversationProviderFields {
  const { key: _key, id: _id, ...fields } = normalizeConversationProvider(definition)
  return fields
}

export function definitionFromRemote(provider: ConversationProvider, key: string): ConversationProviderDefinition {
  const isCustom = provider.isCustom === true
  return normalizeConversationProvider({
    key,
    id: provider._id,
    name: provider.name,
    type: provider.type,
    deliveryUrl: provider.deliveryUrl,
    isCustom,
    ...(provider.alias ? { alias: provider.alias } : {}),
    ...(provider.icon ? { icon: provider.icon } : {}),
    alwaysShow: provider.showChannel?.fieldType === 'ShowAlways'
  })
}

export function slugifyProviderName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, CONVERSATION_PROVIDER_KEY_MAX_LENGTH - '-provider'.length)
    .replace(/-+$/g, '')
  const base = slug && /^[a-z]/.test(slug) ? slug : `provider${slug ? `-${slug}` : ''}`
  return RESERVED_FILENAMES.has(base) ? `${base}-provider` : base
}

// The first key derived from `name` that no other provider uses.
export function uniqueProviderKey(name: string, used: ReadonlySet<string>): string {
  const base = slugifyProviderName(name)
  if (!used.has(base)) return base
  for (let suffix = 2; ; suffix += 1) {
    const ending = `-${suffix}`
    const candidate = `${base.slice(0, CONVERSATION_PROVIDER_KEY_MAX_LENGTH - ending.length).replace(/-+$/g, '')}${ending}`
    if (!used.has(candidate)) return candidate
  }
}

/* Builds the manifest for the portal's providers. A provider keeps the key
   (filename) it already has locally; others get one from their name that is
   not in `reservedKeys`. */
export function buildConversationProvidersManifest(
  appId: string,
  providers: readonly ConversationProvider[],
  preferredKeys: ReadonlyMap<string, string> = new Map(),
  reservedKeys: ReadonlySet<string> = new Set()
): ConversationProvidersManifest {
  const sorted = [...providers].sort((left, right) => left._id.localeCompare(right._id))
  const used = new Set<string>(reservedKeys)
  const keys = new Map<string, string>()
  for (const provider of sorted) {
    const preferred = preferredKeys.get(provider._id)
    if (preferred && !used.has(preferred) && conversationProviderKeyErrors(preferred).length === 0) {
      keys.set(provider._id, preferred)
      used.add(preferred)
    }
  }
  for (const provider of sorted) {
    if (keys.has(provider._id)) continue
    const key = uniqueProviderKey(provider.name, used)
    keys.set(provider._id, key)
    used.add(key)
  }
  return {
    schemaVersion: 1,
    appId,
    providers: sortProviders(sorted.map(provider => definitionFromRemote(provider, keys.get(provider._id) as string)))
  }
}

export function sortProviders(providers: ConversationProviderDefinition[]): ConversationProviderDefinition[] {
  return [...providers].sort((left, right) => left.key.localeCompare(right.key))
}

export function preferredProviderKeys(
  ...manifests: ReadonlyArray<ConversationProvidersManifest | undefined>
): Map<string, string> {
  const keys = new Map<string, string>()
  for (const manifest of manifests) {
    for (const provider of manifest?.providers ?? []) {
      if (provider.id && !keys.has(provider.id)) keys.set(provider.id, provider.key)
    }
  }
  return keys
}

function showChannelFor(definition: ConversationProviderDefinition): ConversationProviderShowChannel {
  if (definition.alwaysShow) return { fieldType: 'ShowAlways' }
  return { fieldType: 'StandardField', fieldKey: definition.type === 'Email' ? 'email' : 'phone' }
}

/* The portal only edits these fields. A custom provider always sends its
   alias, icon, and channel setting so a removed value is cleared. */
export function toConversationProviderUpdateBody(definition: ConversationProviderDefinition): ConversationProviderBody {
  const normalized = normalizeConversationProvider(definition)
  return {
    name: normalized.name,
    deliveryUrl: normalized.deliveryUrl,
    ...(normalized.isCustom
      ? { alias: normalized.alias ?? '', icon: normalized.icon ?? '', showChannel: showChannelFor(normalized) }
      : {})
  }
}

export function toConversationProviderCreateBody(
  definition: ConversationProviderDefinition,
  appId: string
): ConversationProviderCreateBody {
  const normalized = normalizeConversationProvider(definition)
  return {
    name: normalized.name,
    type: normalized.type,
    deliveryUrl: normalized.deliveryUrl,
    isCustom: normalized.isCustom,
    oAuthClient: appId,
    ...(normalized.isCustom
      ? {
          ...(normalized.alias ? { alias: normalized.alias } : {}),
          ...(normalized.icon ? { icon: normalized.icon } : {}),
          showChannel: showChannelFor(normalized)
        }
      : {})
  }
}
