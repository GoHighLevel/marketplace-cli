import { applyValueChanges, changedValuePaths, valuePathsOverlap, valuesEqual } from '../shared/three-way-diff.js'
import { EXTERNAL_AUTH_ENV_REFERENCE, type ExternalAuthManifest, type ExternalAuthRequestConfig } from './manifest.js'

export interface ExternalAuthSyncOptions {
  status?: string
}

export interface ExternalAuthSyncPlan {
  desired: ExternalAuthManifest
  localChanges: string[]
  remoteChanges: string[]
  conflicts: string[]
  errors: string[]
  updateRequired: boolean
}

/* A `${env:GHL_NAME}` reference the push resolves: where it sits in the file, the
   variable, and where the value is sent once the portal stores it. */
export interface ExternalAuthSecretUse {
  path: string
  variable: string
  destination: string
}

// The one API operation a push runs: the whole configuration is sent at once.
export const EXTERNAL_AUTH_UPDATE_OPERATION = 'update-external-auth'

const IMMUTABLE_FIELDS = new Set(['schemaVersion', 'appId', 'versionId'])
const PREVIEW_LENGTH = 120
const OAUTH_REQUESTS = [
  'authorizationUrlConfig',
  'accessTokenConfig',
  'refreshTokenConfig',
  'longLivedAccessTokenConfig',
  'userInfoConfig'
] as const

function editablePaths(base: ExternalAuthManifest, value: ExternalAuthManifest): string[] {
  return changedValuePaths(base, value).filter(path => !IMMUTABLE_FIELDS.has(path))
}

function immutableErrors(base: ExternalAuthManifest, local: ExternalAuthManifest): string[] {
  const errors: string[] = []
  if (local.schemaVersion !== base.schemaVersion) errors.push('config.json.schemaVersion is immutable.')
  if (local.appId !== base.appId) {
    errors.push('config.json.appId is immutable; run `ghl app external-auth pull` for another app.')
  }
  if (local.versionId !== base.versionId) {
    errors.push('config.json.versionId is immutable; run `ghl app external-auth pull` for another version.')
  }
  return errors
}

function valueAtPath(value: unknown, path: string): unknown {
  let current = value
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

function preview(value: unknown): string {
  const text = JSON.stringify(value) ?? 'unset'
  return text.length > PREVIEW_LENGTH ? `${text.slice(0, PREVIEW_LENGTH)}…` : text
}

/* `path: before -> after` for each local change, as the user reviews it
   before a push. The file holds references in place of secrets, so the
   values are safe to show. */
export function externalAuthChangeDetails(
  baseline: ExternalAuthManifest,
  local: ExternalAuthManifest,
  paths: readonly string[] = editablePaths(baseline, local)
): string[] {
  return paths.map(path => `${path}: ${preview(valueAtPath(baseline, path))} -> ${preview(valueAtPath(local, path))}`)
}

export function externalAuthOperations(plan: Pick<ExternalAuthSyncPlan, 'updateRequired'>): string[] {
  return plan.updateRequired ? [EXTERNAL_AUTH_UPDATE_OPERATION] : []
}

function envVariable(value: string | undefined): string | undefined {
  return value === undefined ? undefined : EXTERNAL_AUTH_ENV_REFERENCE.exec(value)?.[1]
}

function requestUses(request: ExternalAuthRequestConfig | undefined, path: string): ExternalAuthSecretUse[] {
  if (!request) return []
  const uses: ExternalAuthSecretUse[] = []
  const destination = request.url || 'a request without a URL'
  for (const section of ['urlParams', 'headers', 'body'] as const) {
    request[section].forEach((entry, index) => {
      const variable = envVariable(entry.value)
      if (variable) uses.push({ path: `${path}.${section}[${index}].value`, variable, destination })
    })
  }
  return uses
}

/* Every `${env:GHL_NAME}` reference in the file and where its value goes: the
   portal stores it, then sends it with the request it belongs to. */
export function externalAuthSecretUses(manifest: ExternalAuthManifest): ExternalAuthSecretUse[] {
  const uses = requestUses(manifest.requestConfig, 'requestConfig')
  manifest.fields.forEach((field, index) => {
    const variable = envVariable(field.defaultValue)
    if (variable) uses.push({ path: `fields[${index}].defaultValue`, variable, destination: 'the installation form' })
  })
  uses.push(...requestUses(manifest.basic?.accountInfoConfig, 'basic.accountInfoConfig'))
  const oauth = manifest.oauth2
  if (oauth) {
    const tokenRequest = oauth.accessTokenConfig.url || 'the token request'
    for (const credential of ['clientId', 'clientSecret'] as const) {
      const variable = envVariable(oauth[credential])
      if (variable) uses.push({ path: `oauth2.${credential}`, variable, destination: tokenRequest })
    }
    for (const name of OAUTH_REQUESTS) uses.push(...requestUses(oauth[name], `oauth2.${name}`))
  }
  return uses
}

/* A change detail whose path is a request URL: where installer data and secrets are sent. */
export function isExternalAuthUrlChange(detail: string): boolean {
  return /^(?:[^:]*\.)?url: /.test(detail)
}

export function describeExternalAuthSecretUse(use: ExternalAuthSecretUse): string {
  return `external auth ${use.path} (env ${use.variable}) -> ${use.destination}`
}

/* The secrets a push would send: every env reference under a path it changes. */
export function externalAuthSecretTargets(manifest: ExternalAuthManifest, localChanges: readonly string[]): string[] {
  return externalAuthSecretUses(manifest)
    .filter(use =>
      localChanges.some(path => use.path === path || use.path.startsWith(`${path}.`) || use.path.startsWith(`${path}[`))
    )
    .map(describeExternalAuthSecretUse)
}

export function planExternalAuthSync(
  baseline: ExternalAuthManifest,
  local: ExternalAuthManifest,
  remote: ExternalAuthManifest,
  options: ExternalAuthSyncOptions = {}
): ExternalAuthSyncPlan {
  const localChanges = editablePaths(baseline, local)
  const remoteChanges = editablePaths(baseline, remote)
  const conflicts = localChanges.filter(localPath =>
    remoteChanges.some(remotePath => {
      if (!valuePathsOverlap(localPath, remotePath)) return false
      const comparisonPath = localPath.length <= remotePath.length ? localPath : remotePath
      return !valuesEqual(valueAtPath(local, comparisonPath), valueAtPath(remote, comparisonPath))
    })
  )
  const errors = immutableErrors(baseline, local)
  if (remote.appId !== baseline.appId || remote.versionId !== baseline.versionId) {
    errors.push('The remote external-auth configuration does not match the workspace app and version.')
  }
  if (localChanges.length > 0 && options.status && options.status !== 'draft') {
    errors.push('External authentication can only be changed on a draft app version.')
  }

  const desired = applyValueChanges(
    remote as unknown as Record<string, unknown>,
    local as unknown as Record<string, unknown>,
    localChanges.filter(localPath => !conflicts.some(conflict => valuePathsOverlap(localPath, conflict)))
  ) as unknown as ExternalAuthManifest
  return {
    desired,
    localChanges,
    remoteChanges,
    conflicts,
    errors,
    updateRequired: errors.length === 0 && conflicts.length === 0 && !valuesEqual(desired, remote)
  }
}
