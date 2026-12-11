import type { ApiClient } from '../api/client.js'
import { CodedError } from '../shared/errors.js'
import { validateHttpUrl } from '../shared/validation.js'
import { externalAuthPlanError, loadExternalAuthSyncContext } from './command-context.js'
import type { ExternalAuthManifest } from './manifest.js'
import { containsControlCharacter } from './schema.js'
import {
  externalAuthTestIdFromState,
  type ExternalAuthPollOptions,
  pollExternalAuthTest,
  redactExternalAuthTestOutput
} from './service.js'

export interface ExternalAuthTestTarget {
  appId: string
  versionId: string
  client: ApiClient
  /* The configuration saved in the portal, which is what the test runs. */
  manifest: ExternalAuthManifest
}

export interface ExternalAuthTestResult {
  type: 'basic' | 'oauth2'
  authorizationUrl?: string
  /* The portal's report with credentials and tokens redacted. */
  result: unknown
}

export interface ExternalAuthOAuthTest {
  authorizationUrl: string
  testId: string
}

/* The saved configuration a test can run: the workspace must be pushed and
   external authentication enabled. */
export async function loadExternalAuthTestTarget(
  directory: string,
  client?: ApiClient
): Promise<ExternalAuthTestTarget> {
  const context = await loadExternalAuthSyncContext(directory, client)
  const planError = externalAuthPlanError(context.plan)
  if (planError) throw planError
  if (context.plan.updateRequired) {
    throw new CodedError(
      'LOCAL_CHANGES',
      'External-auth changes are not pushed yet. Push them first (check-workspace then push-workspace, or `ghl app external-auth push`), then test.'
    )
  }
  const { manifest } = context.remote
  if (!manifest.enabled) {
    throw new CodedError(
      'INVALID_STATE',
      'External authentication is disabled in the portal configuration. Set "enabled": true in src/external-auth/config.json and push it first.'
    )
  }
  return { appId: context.appId, versionId: context.versionId, client: context.client, manifest }
}

export async function runExternalAuthBasicTest(
  target: ExternalAuthTestTarget,
  userData: Record<string, string>
): Promise<ExternalAuthTestResult> {
  const response = await target.client.testExternalBasicAuth(target.appId, target.versionId, userData)
  return { type: 'basic', result: redactExternalAuthTestOutput(response, Object.values(userData)) }
}

/* Asks the portal for the authorization URL the user must open; the portal
   completes the token exchange on its own callback. */
export async function startExternalAuthOAuthTest(
  target: ExternalAuthTestTarget,
  userData: Record<string, string>
): Promise<ExternalAuthOAuthTest> {
  const test = await target.client.getExternalAuthTestUrl(target.appId, target.versionId, userData)
  if (containsControlCharacter(test.url)) {
    throw new Error('OAuth authorization URL must not contain control characters.')
  }
  const urlResult = validateHttpUrl(test.url, 'OAuth authorization URL', { publicOnly: true })
  if (urlResult !== true) throw new Error(urlResult)
  return { authorizationUrl: test.url, testId: externalAuthTestIdFromState(test.state) }
}

/* Only an https page on the host the configuration names is opened without
   asking; any other URL the portal returns is shown to the user instead. */
export function canOpenAuthorizationUrl(target: ExternalAuthTestTarget, url: string): boolean {
  try {
    const actual = new URL(url)
    const configured = new URL(target.manifest.oauth2?.authorizationUrlConfig.url ?? '')
    return actual.protocol === 'https:' && actual.host === configured.host
  } catch {
    return false
  }
}

/* Waits for the user's authorization and returns the redacted outcome. */
export async function finishExternalAuthOAuthTest(
  client: ApiClient,
  appId: string,
  test: ExternalAuthOAuthTest,
  userData: Record<string, string>,
  poll?: ExternalAuthPollOptions
): Promise<ExternalAuthTestResult> {
  const response = poll
    ? await pollExternalAuthTest(client, appId, test.testId, poll)
    : await pollExternalAuthTest(client, appId, test.testId)
  return {
    type: 'oauth2',
    authorizationUrl: test.authorizationUrl,
    result: redactExternalAuthTestOutput(response, Object.values(userData))
  }
}
