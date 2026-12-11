import { isRecord } from '../api/response.js'
import { validateHttpsUrl, validateTextForWhiteLabel } from '../shared/validation.js'
import { CONVERSATION_PROVIDER_TYPES, conversationProviderKeyErrors } from './manifest.js'

export interface ConversationProvidersValidationOptions {
  whiteLabel: boolean
  // False checks only the shape, for portal state the CLI writes as is.
  contextual?: boolean
}

const CUSTOM_ONLY_FIELDS = ['alias', 'icon', 'alwaysShow'] as const

function stringFieldError(value: Record<string, unknown>, field: string, path: string): string | undefined {
  if (typeof value[field] !== 'string' || !(value[field] as string).trim()) {
    return `${path}.${field} must be a non-empty string.`
  }
  return undefined
}

function validateProvider(value: unknown, path: string, options: ConversationProvidersValidationOptions): string[] {
  if (!isRecord(value)) return [`${path} must be an object.`]
  const errors: string[] = []
  if (typeof value.key !== 'string') errors.push(`${path}.key must be a string.`)
  else {
    const keyErrors = conversationProviderKeyErrors(value.key)
    if (keyErrors.length > 0) errors.push(`${path}.key "${value.key}" ${keyErrors.join(' and ')}.`)
  }
  if (value.id !== undefined && (typeof value.id !== 'string' || !value.id.trim())) {
    errors.push(`${path}.id must be a non-empty string when provided.`)
  }
  const isNew = value.id === undefined
  for (const field of ['name', 'type', 'deliveryUrl']) {
    const error = stringFieldError(value, field, path)
    if (error) errors.push(error)
  }
  if (
    isNew &&
    typeof value.type === 'string' &&
    !(CONVERSATION_PROVIDER_TYPES as readonly string[]).includes(value.type)
  ) {
    errors.push(
      `${path}.type must be ${CONVERSATION_PROVIDER_TYPES.map(type => `"${type}"`).join(', ')} for a new provider.`
    )
  }
  const contextual = options.contextual !== false
  if (contextual && typeof value.deliveryUrl === 'string' && value.deliveryUrl.trim()) {
    const result = validateHttpsUrl(value.deliveryUrl, `${path}.deliveryUrl`, { publicOnly: true })
    if (result !== true) errors.push(result)
  }
  if (typeof value.isCustom !== 'boolean') errors.push(`${path}.isCustom must be true or false.`)
  if (isNew && value.type === 'Call' && value.isCustom === true) {
    errors.push(`${path}.isCustom must be false for a Call provider.`)
  }
  if (value.isCustom === false) {
    for (const field of CUSTOM_ONLY_FIELDS) {
      if (value[field] !== undefined) errors.push(`${path}.${field} is only supported when isCustom is true.`)
    }
  }
  if (value.alias !== undefined && typeof value.alias !== 'string') errors.push(`${path}.alias must be a string.`)
  if (value.alwaysShow !== undefined && typeof value.alwaysShow !== 'boolean') {
    errors.push(`${path}.alwaysShow must be true or false.`)
  }
  if (value.icon !== undefined) {
    if (typeof value.icon !== 'string') errors.push(`${path}.icon must be a string.`)
    else if (contextual && value.icon) {
      const result = validateHttpsUrl(value.icon, `${path}.icon`)
      if (result !== true) errors.push(result)
    }
  }
  if (contextual && options.whiteLabel) {
    for (const field of ['name', 'alias'] as const) {
      if (typeof value[field] !== 'string' || !value[field]) continue
      const result = validateTextForWhiteLabel(value[field] as string, `${path}.${field}`)
      if (result !== true) errors.push(result)
    }
  }
  return errors
}

/* Errors name the manifest as `conversations-providers.json`; the workspace
   loader maps each provider back to its own file. */
export function validateConversationProvidersManifest(
  value: unknown,
  options: ConversationProvidersValidationOptions
): string[] {
  if (!isRecord(value)) return ['conversations-providers.json must be an object.']
  const errors: string[] = []
  if (value.schemaVersion !== 1) errors.push('conversations-providers.json.schemaVersion must be 1.')
  if (typeof value.appId !== 'string' || !value.appId) {
    errors.push('conversations-providers.json.appId must be a non-empty string.')
  }
  if (!Array.isArray(value.providers)) {
    errors.push('conversations-providers.json.providers must be an array.')
    return errors
  }
  const keys = new Set<string>()
  const ids = new Set<string>()
  value.providers.forEach((provider, index) => {
    const path = `conversations-providers.json.providers[${index}]`
    errors.push(...validateProvider(provider, path, options))
    if (!isRecord(provider)) return
    if (typeof provider.key === 'string') {
      if (keys.has(provider.key)) errors.push(`${path}.key "${provider.key}" is used by more than one provider.`)
      keys.add(provider.key)
    }
    if (typeof provider.id === 'string') {
      if (ids.has(provider.id)) errors.push(`${path}.id "${provider.id}" is used by more than one provider file.`)
      ids.add(provider.id)
    }
  })
  return errors
}
