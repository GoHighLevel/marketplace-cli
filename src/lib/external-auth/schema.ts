import { sanitizeTerminalText } from '../api/response.js'
import { validateJsonSchema, validateJsonSchemaStructure } from '../app/json-schema.js'
import { validateHttpUrl, validateXssSafe } from '../shared/validation.js'
import { workflowActionCodeSyntaxError } from '../workflows/actions/code.js'
import { EXTERNAL_AUTH_REMOTE_REFERENCE } from './manifest.js'
import type {
  ExternalAuthCapabilityLocks,
  ExternalAuthCodeModeStep,
  ExternalAuthHttpMethod,
  ExternalAuthKeyValue,
  ExternalAuthManifest,
  ExternalAuthRequestConfig
} from './manifest.js'

const HTTP_METHODS = new Set<ExternalAuthHttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'])
const BASIC_METHODS = new Set<ExternalAuthHttpMethod>(['GET', 'POST', 'PUT', 'PATCH'])
const HEADER_NAME_CHARACTERS = new Set("!#$%&'*+-.^_`|~0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")
const UNSAFE_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
const SENSITIVE_KEY_PARTS = [
  'authorization',
  'cookie',
  'credential',
  'password',
  'passwd',
  'secret',
  'token',
  'api-key',
  'api_key',
  'apikey'
]
const MAX_CODE_BYTES = 64 * 1024

interface ParsedTemplate {
  end: number
  reference: string
  start: number
}

function isAsciiLetter(character: string): boolean {
  const code = character.charCodeAt(0)
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isEnvironmentSecretReference(value: string): boolean {
  if (!value.startsWith('${env:') || !value.endsWith('}')) return false
  const name = value.slice(6, -1)
  if (!name) return false
  const firstCode = name.charCodeAt(0)
  if ((firstCode < 65 || firstCode > 90) && name[0] !== '_') return false
  for (let index = 1; index < name.length; index++) {
    const character = name[index]
    const code = character.charCodeAt(0)
    if ((code < 65 || code > 90) && (code < 48 || code > 57) && character !== '_') return false
  }
  return true
}

/* Only GHL_* variables resolve at push time. */
function isResolvableEnvironmentReference(value: string): boolean {
  return isEnvironmentSecretReference(value) && value.startsWith('${env:GHL_')
}

function isSecretReference(value: string): boolean {
  return value === EXTERNAL_AUTH_REMOTE_REFERENCE || isResolvableEnvironmentReference(value)
}

function secretReferenceError(value: string, path: string, kind: string): string {
  if (isEnvironmentSecretReference(value)) {
    return `${path} may only reference environment variables named GHL_* (write \${env:GHL_NAME}).`
  }
  return `${path} must use \${env:GHL_NAME} or \${remote}; ${kind} literals must not be committed.`
}

export function containsControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code <= 31 || (code >= 127 && code <= 159)) return true
  }
  return false
}

function isSafeFieldKey(value: string): boolean {
  if (value.length < 1 || value.length > 64 || !isAsciiLetter(value[0])) return false
  for (let index = 1; index < value.length; index++) {
    const character = value[index]
    const code = character.charCodeAt(0)
    if (!isAsciiLetter(character) && (code < 48 || code > 57) && !'_.-'.includes(character)) return false
  }
  return true
}

function isHeaderName(value: string): boolean {
  if (!value) return false
  for (const character of value) {
    if (!HEADER_NAME_CHARACTERS.has(character)) return false
  }
  return true
}

function parseTemplates(value: string): ParsedTemplate[] {
  const templates: ParsedTemplate[] = []
  let cursor = 0
  while (cursor < value.length) {
    const start = value.indexOf('{{', cursor)
    if (start < 0) break
    const contentStart = start + 2
    const endStart = value.indexOf('}}', contentStart)
    if (endStart < 0) break
    const nestedStart = value.indexOf('{{', contentStart)
    if (nestedStart >= 0 && nestedStart < endStart) {
      cursor = nestedStart
      continue
    }
    const content = value.slice(contentStart, endStart)
    if (content && !content.includes('{') && !content.includes('}')) {
      templates.push({ start, end: endStart + 2, reference: content.trim() })
    }
    cursor = endStart + 2
  }
  return templates
}

function replaceTemplates(value: string, replacement: string): string {
  const templates = parseTemplates(value)
  if (templates.length === 0) return value
  const parts: string[] = []
  let cursor = 0
  for (const template of templates) {
    parts.push(value.slice(cursor, template.start), replacement)
    cursor = template.end
  }
  parts.push(value.slice(cursor))
  return parts.join('')
}

function validateManifestShape(value: unknown, errors: string[]): value is ExternalAuthManifest {
  const structuralErrors = validateJsonSchemaStructure('external-auth', value, 'config.json')
  errors.push(...structuralErrors)
  return structuralErrors.every(
    error =>
      error.endsWith('is not a supported property.') ||
      /^config\.json\.(?:appId|versionId) must contain only letters/.test(error)
  )
}

function hasUnsafePathSegment(value: string): boolean {
  return value.split('.').some(segment => UNSAFE_PATH_SEGMENTS.has(segment.toLowerCase()))
}

function validateHumanText(value: string, path: string, errors: string[]): void {
  if (containsControlCharacter(value)) errors.push(`${path} must not contain control characters.`)
  const result = validateXssSafe(value, path)
  if (result !== true) errors.push(result)
}

function validateSecretValue(value: string, path: string, errors: string[]): void {
  if (value.length === 0 || isSecretReference(value) || parseTemplates(value).length > 0) return
  errors.push(secretReferenceError(value, path, 'secret'))
}

/* `${env:NAME}` reaches the portal and the configured API as a literal, so it
   is confined to values that hold secrets. */
function validateLiteralValue(value: string, path: string, errors: string[]): void {
  if (isEnvironmentSecretReference(value)) {
    errors.push(
      `${path} may use \${env:GHL_NAME} only under a secret-bearing key (authorization, token, secret, password, api-key); other values are stored as written.`
    )
  }
}

function validateCredentialReference(value: string, path: string, errors: string[]): void {
  if (value.length === 0 || isSecretReference(value)) return
  errors.push(secretReferenceError(value, path, 'credential'))
}

function isSensitiveKey(value: string): boolean {
  const key = value.trim().toLowerCase()
  return SENSITIVE_KEY_PARTS.some(part => key.includes(part)) || key.split(/[-_.]/).includes('auth')
}

function validateTemplates(value: string, fieldKeys: ReadonlySet<string>, errors: string[]): void {
  for (const template of parseTemplates(value)) {
    const reference = template.reference
    if (reference.startsWith('userData.')) {
      const key = reference.slice('userData.'.length)
      if (!fieldKeys.has(key))
        errors.push(`config.json references undefined auth field "${sanitizeTerminalText(key)}".`)
      continue
    }
    if (!reference.startsWith('externalApp.') && !reference.startsWith('bundle.')) {
      errors.push(`config.json contains unsupported template "{{${sanitizeTerminalText(reference)}}}".`)
    }
  }
}

function sensitiveQueryParameters(value: string): string[] {
  try {
    return [...new URL(value).searchParams.keys()].filter(isSensitiveKey)
  } catch {
    return []
  }
}

function validateRequest(
  request: ExternalAuthRequestConfig,
  path: string,
  fieldKeys: ReadonlySet<string>,
  errors: string[],
  options: { allowedMethods?: ReadonlySet<ExternalAuthHttpMethod>; required: boolean }
): void {
  const allowedMethods = options.allowedMethods ?? HTTP_METHODS
  if (!allowedMethods.has(request.method)) {
    errors.push(`${path}.method must be one of: ${[...allowedMethods].join(', ')}.`)
  }
  if ((request.method === 'GET' || request.method === 'HEAD') && request.body.length > 0) {
    errors.push(`${path}.body must be empty for ${request.method} requests.`)
  }

  if (request.url.length === 0) {
    if (options.required) errors.push(`${path}.url is required.`)
  } else if (isEnvironmentSecretReference(request.url)) {
    errors.push(`${path}.url must not use \${env:GHL_NAME}; put secret query values in urlParams.`)
  } else if (request.url !== EXTERNAL_AUTH_REMOTE_REFERENCE) {
    validateTemplates(request.url, fieldKeys, errors)
    validateHumanText(request.url, `${path}.url`, errors)
    const candidate = replaceTemplates(request.url, 'placeholder')
    const urlResult = validateHttpUrl(candidate, `${path}.url`, { publicOnly: true })
    if (urlResult !== true) errors.push(urlResult)
    if (sensitiveQueryParameters(request.url).length > 0) {
      errors.push(
        `${path}.url must place sensitive query parameters in urlParams so their values can use secret references.`
      )
    }
  }

  for (const section of ['urlParams', 'headers', 'body'] as const) {
    const entries = request[section]
    const seen = new Set<string>()
    entries.forEach((entry: ExternalAuthKeyValue, index: number) => {
      const entryPath = `${path}.${section}[${index}]`
      if (entry.key.trim().length === 0) errors.push(`${entryPath}.key must be non-empty.`)
      validateHumanText(entry.key, `${entryPath}.key`, errors)
      validateHumanText(entry.value, `${entryPath}.value`, errors)
      const normalizedKey = section === 'headers' ? entry.key.toLowerCase() : entry.key
      if (seen.has(normalizedKey)) errors.push(`${entryPath}.key must be unique within ${section}.`)
      seen.add(normalizedKey)
      validateTemplates(entry.value, fieldKeys, errors)

      if (section === 'headers') {
        if (!isHeaderName(entry.key)) errors.push(`${entryPath}.key must be a valid HTTP header name.`)
        const lowerKey = entry.key.toLowerCase()
        const lowerValue = entry.value.toLowerCase()
        if (lowerKey === 'metadata-flavor' && lowerValue.trim() === 'google') {
          errors.push(`${entryPath} must not set metadata-flavor: Google.`)
        }
        if (lowerKey === 'channel' && lowerValue.trim() === 'istio_mesh') {
          errors.push(`${entryPath} must not set CHANNEL: ISTIO_MESH.`)
        }
        if (isSensitiveKey(lowerKey)) validateSecretValue(entry.value, `${entryPath}.value`, errors)
        else validateLiteralValue(entry.value, `${entryPath}.value`, errors)
      } else if (isSensitiveKey(entry.key)) {
        validateSecretValue(entry.value, `${entryPath}.value`, errors)
      } else {
        validateLiteralValue(entry.value, `${entryPath}.value`, errors)
      }
    })
  }
}

function validateIdentity(
  mapping: { id: string; name: string; email: string } | undefined,
  path: string,
  errors: string[]
): void {
  if (!mapping) {
    errors.push(`${path}.id is required.`)
    errors.push(`${path} must configure at least name or email.`)
    return
  }
  validateIdentitySafety(mapping, path, errors)
  if (!mapping.id.trim()) errors.push(`${path}.id is required.`)
  if (!mapping.name.trim() && !mapping.email.trim()) errors.push(`${path} must configure at least name or email.`)
}

function validateIdentitySafety(
  mapping: { id: string; name: string; email: string } | undefined,
  path: string,
  errors: string[]
): void {
  if (!mapping) return
  for (const [key, value] of Object.entries(mapping)) {
    validateHumanText(value, `${path}.${key}`, errors)
    if (value && hasUnsafePathSegment(value)) errors.push(`${path}.${key} contains an unsafe object path.`)
  }
}

function codeModeEnabled(manifest: ExternalAuthManifest, step: ExternalAuthCodeModeStep): boolean {
  return manifest.oauth2?.codeMode?.[step]?.enabled === true
}

function validateCodeMode(manifest: ExternalAuthManifest, errors: string[]): void {
  for (const [step, config] of Object.entries(manifest.oauth2?.codeMode ?? {})) {
    if (!config?.enabled) continue
    const path = `config.json.oauth2.codeMode.${step}.code`
    if (!config.code.trim()) {
      errors.push(`${path} is required when Code Mode is enabled.`)
      continue
    }
    if (Buffer.byteLength(config.code, 'utf8') > MAX_CODE_BYTES) {
      errors.push(`${path} must be at most ${MAX_CODE_BYTES.toLocaleString('en-US')} bytes.`)
      continue
    }
    const syntaxError = workflowActionCodeSyntaxError(config.code, path)
    if (syntaxError) errors.push(`${path} is invalid: ${syntaxError}`)
  }
}

export function validateExternalAuthManifest(
  value: unknown,
  locks: Partial<ExternalAuthCapabilityLocks> = {}
): string[] {
  const errors: string[] = []
  if (!validateManifestShape(value, errors)) return errors
  const manifest = value
  errors.push(...validateJsonSchema('external-auth', value, 'config.json'))
  if (manifest.basic && manifest.type !== 'basic')
    errors.push('config.json.basic is only supported when type is "basic".')
  if (manifest.oauth2 && manifest.type !== 'oauth2')
    errors.push('config.json.oauth2 is only supported when type is "oauth2".')
  if (manifest.type === 'basic' && !manifest.basic) errors.push('config.json.basic is required when type is "basic".')
  if (manifest.type === 'oauth2' && !manifest.oauth2)
    errors.push('config.json.oauth2 is required when type is "oauth2".')

  if (manifest.fields.length > 3) errors.push('config.json.fields supports at most 3 auth fields.')
  const fieldKeys = new Set<string>()
  manifest.fields.forEach((field, index) => {
    const path = `config.json.fields[${index}]`
    if (!isSafeFieldKey(field.key) || hasUnsafePathSegment(field.key)) {
      errors.push(
        `${path}.key must be a safe field key beginning with a letter and containing only letters, numbers, dots, underscores, or hyphens.`
      )
    }
    if (fieldKeys.has(field.key)) errors.push(`${path}.key must be unique.`)
    fieldKeys.add(field.key)
    if (!field.label.trim()) errors.push(`${path}.label is required.`)
    validateHumanText(field.label, `${path}.label`, errors)
    validateHumanText(field.helpText, `${path}.helpText`, errors)
    validateHumanText(field.defaultValue, `${path}.defaultValue`, errors)
    if ((field.type === 'password' || isSensitiveKey(field.key)) && field.defaultValue) {
      validateCredentialReference(field.defaultValue, `${path}.defaultValue`, errors)
    } else {
      validateLiteralValue(field.defaultValue, `${path}.defaultValue`, errors)
    }
  })

  if (locks.hasWhoAmIApiDisableLocked && !manifest.capabilities.hasWhoAmIApi) {
    errors.push('Who Am I capability cannot be disabled because a published version already uses it.')
  }
  if (locks.multiAuthEnabledDisableLocked && !manifest.capabilities.multiAuthEnabled) {
    errors.push('Multi-auth capability cannot be disabled because a published version already uses it.')
  }
  const lockedAuthType = locks.lockedAuthType ?? (locks.oauth2TypeLocked ? 'oauth2' : undefined)
  if ((locks.authTypeLocked || locks.oauth2TypeLocked) && lockedAuthType && manifest.type !== lockedAuthType) {
    const label = lockedAuthType === 'oauth2' ? 'OAuth 2' : 'Basic'
    errors.push(`Authentication type cannot be changed from ${label} because a published version already uses it.`)
  }

  const required = manifest.enabled
  validateRequest(manifest.requestConfig, 'config.json.requestConfig', fieldKeys, errors, {
    allowedMethods: manifest.type === 'basic' ? BASIC_METHODS : HTTP_METHODS,
    required: required && !codeModeEnabled(manifest, 'testRequest')
  })
  if (manifest.accountDataUri && manifest.accountDataUri !== EXTERNAL_AUTH_REMOTE_REFERENCE) {
    validateHumanText(manifest.accountDataUri, 'config.json.accountDataUri', errors)
    validateTemplates(manifest.accountDataUri, fieldKeys, errors)
    const uriResult = validateHttpUrl(
      replaceTemplates(manifest.accountDataUri, 'placeholder'),
      'config.json.accountDataUri',
      {
        publicOnly: true
      }
    )
    if (uriResult !== true) errors.push(uriResult)
    if (sensitiveQueryParameters(manifest.accountDataUri).length > 0) {
      errors.push('config.json.accountDataUri must not contain sensitive query parameters.')
    }
  }

  if (manifest.type === 'basic') {
    const basic = manifest.basic
    if (!basic) return [...new Set(errors)]
    if (basic.accountInfoConfig) {
      validateRequest(basic.accountInfoConfig, 'config.json.basic.accountInfoConfig', fieldKeys, errors, {
        allowedMethods: BASIC_METHODS,
        required: required && manifest.capabilities.hasWhoAmIApi && !basic.accountInfoSameAsRequestConfig
      })
    }
    validateIdentitySafety(basic.accountInfoMapping, 'config.json.basic.accountInfoMapping', errors)
    if (!required) return [...new Set(errors)]
    if (manifest.fields.length === 0)
      errors.push('config.json.fields requires at least one field for Basic authentication.')
    if (!manifest.fields.some(field => field.required)) {
      errors.push('config.json.fields requires at least one required field for Basic authentication.')
    }
    if (manifest.capabilities.hasWhoAmIApi) {
      if (!basic.accountInfoSameAsRequestConfig && !basic.accountInfoConfig) {
        errors.push('config.json.basic.accountInfoConfig is required when Who Am I uses a separate request.')
      }
      validateIdentity(basic.accountInfoMapping, 'config.json.basic.accountInfoMapping', errors)
    }
    return [...new Set(errors)]
  }

  const oauth = manifest.oauth2
  if (!oauth) return [...new Set(errors)]
  validateHumanText(oauth.externalAppName, 'config.json.oauth2.externalAppName', errors)
  if (oauth.clientId) validateCredentialReference(oauth.clientId, 'config.json.oauth2.clientId', errors)
  if (oauth.clientSecret) validateCredentialReference(oauth.clientSecret, 'config.json.oauth2.clientSecret', errors)
  validateHumanText(oauth.scopes, 'config.json.oauth2.scopes', errors)

  validateRequest(oauth.authorizationUrlConfig, 'config.json.oauth2.authorizationUrlConfig', fieldKeys, errors, {
    allowedMethods: new Set(['GET']),
    required: required && !codeModeEnabled(manifest, 'authorizationUrl')
  })
  validateRequest(oauth.accessTokenConfig, 'config.json.oauth2.accessTokenConfig', fieldKeys, errors, {
    required: required && !codeModeEnabled(manifest, 'accessTokenRequest')
  })
  if (oauth.longLivedAccessTokenConfig) {
    validateRequest(
      oauth.longLivedAccessTokenConfig,
      'config.json.oauth2.longLivedAccessTokenConfig',
      fieldKeys,
      errors,
      {
        required
      }
    )
  }
  if (
    required &&
    oauth.isAutoRefreshTokenEnabled &&
    !oauth.refreshTokenConfig &&
    !codeModeEnabled(manifest, 'refreshTokenRequest')
  ) {
    errors.push('config.json.oauth2.refreshTokenConfig is required when auto-refresh is enabled.')
  }
  if (oauth.refreshTokenConfig) {
    validateRequest(oauth.refreshTokenConfig, 'config.json.oauth2.refreshTokenConfig', fieldKeys, errors, {
      required: required && oauth.isAutoRefreshTokenEnabled && !codeModeEnabled(manifest, 'refreshTokenRequest')
    })
  }
  validateCodeMode(manifest, errors)

  if (oauth.userInfoConfig) {
    validateRequest(oauth.userInfoConfig, 'config.json.oauth2.userInfoConfig', fieldKeys, errors, {
      allowedMethods: BASIC_METHODS,
      required:
        required &&
        manifest.capabilities.hasWhoAmIApi &&
        !oauth.userInfoSameAsRequestConfig &&
        !codeModeEnabled(manifest, 'userInfoRequest')
    })
  }
  validateIdentitySafety(oauth.userInfoMapping, 'config.json.oauth2.userInfoMapping', errors)
  if (!required) return [...new Set(errors)]

  if (!oauth.externalAppName.trim()) errors.push('config.json.oauth2.externalAppName is required.')
  if (!oauth.clientId.trim()) errors.push('config.json.oauth2.clientId is required.')
  if (!oauth.pkceEnabled && !oauth.clientSecret.trim())
    errors.push('config.json.oauth2.clientSecret is required unless PKCE is enabled.')
  if (!oauth.scopes.trim()) errors.push('config.json.oauth2.scopes is required.')

  if (manifest.capabilities.hasWhoAmIApi) {
    if (!oauth.userInfoSameAsRequestConfig && !oauth.userInfoConfig && !codeModeEnabled(manifest, 'userInfoRequest')) {
      errors.push('config.json.oauth2.userInfoConfig is required when Who Am I uses a separate request.')
    }
    validateIdentity(oauth.userInfoMapping, 'config.json.oauth2.userInfoMapping', errors)
  }
  return [...new Set(errors)]
}

export function isExternalAuthSecretReference(value: string): boolean {
  return isSecretReference(value)
}
