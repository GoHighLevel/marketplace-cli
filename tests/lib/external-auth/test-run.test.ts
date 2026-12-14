import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiClient } from '../../../src/lib/api/client.js'
import { buildExternalAuthManifest, type ExternalAuthApiResponse } from '../../../src/lib/external-auth/manifest.js'
import {
  canOpenAuthorizationUrl,
  finishExternalAuthOAuthTest,
  loadExternalAuthTestTarget,
  runExternalAuthBasicTest,
  startExternalAuthOAuthTest
} from '../../../src/lib/external-auth/test-run.js'
import { writeExternalAuthWorkspace } from '../../../src/lib/external-auth/workspace.js'
import { editJson, writeTestWorkspace } from '../../helpers/workspace.js'

const LOCKS = {
  hasWhoAmIApiDisableLocked: false,
  multiAuthEnabledDisableLocked: false,
  authTypeLocked: false,
  oauth2TypeLocked: false
}
const TEST_ID = '33e23578-7015-4afb-b524-d3440ed5379e'
const STATE = Buffer.from(JSON.stringify({ uuid: TEST_ID })).toString('base64url')

function basicRemote(enabled = true): ExternalAuthApiResponse {
  return {
    hasExternalAuth: enabled,
    updateAllRefreshTokens: false,
    externalAuthConfig: {
      type: 'basic',
      fields: [
        {
          key: 'apiKey',
          label: 'API key',
          required: true,
          type: 'password',
          helpText: '',
          defaultValue: '',
          toBeShownForAgencyInstallation: true
        }
      ],
      requestConfig: {
        url: 'https://api.example.com/v1/me',
        method: 'GET',
        urlParams: [],
        headers: [{ key: 'Authorization', value: 'Bearer {{userData.apiKey}}' }],
        body: []
      },
      hasWhoAmIApi: false,
      multiAuthEnabled: false,
      accountInfoSameAsRequestConfig: true,
      capabilityLocks: { authTypeLocked: false }
    }
  }
}

function client(remote: ExternalAuthApiResponse, methods: Record<string, unknown> = {}): ApiClient {
  return {
    getExternalAuthConfig: async () => structuredClone(remote),
    getVersion: async () => ({ _id: 'version-1', status: 'draft' }),
    listVersions: async () => [],
    ...methods
  } as unknown as ApiClient
}

let directory: string

beforeEach(async () => {
  directory = await writeTestWorkspace(await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-cli-external-auth-test-')))
})

afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true })
})

async function writeWorkspace(remote: ExternalAuthApiResponse): Promise<string> {
  const manifest = buildExternalAuthManifest('app-1', 'version-1', remote)
  return (await writeExternalAuthWorkspace(directory, manifest, manifest, LOCKS)).configFile
}

describe('external auth test target', () => {
  it('runs only the configuration the portal holds', async () => {
    const configFile = await writeWorkspace(basicRemote())
    await editJson(configFile, config => {
      config.requestConfig.url = 'https://api.example.com/v2/me'
    })
    await expect(loadExternalAuthTestTarget(directory, client(basicRemote()))).rejects.toThrow(/not pushed yet/)
  })

  it('refuses when external authentication is disabled in the portal', async () => {
    await writeWorkspace(basicRemote(false))
    await expect(loadExternalAuthTestTarget(directory, client(basicRemote(false)))).rejects.toThrow(/disabled/)
  })
})

describe('external auth test runs', () => {
  it('sends the field values to the Basic test and redacts them from the report', async () => {
    await writeWorkspace(basicRemote())
    const testExternalBasicAuth = vi.fn(async () => ({
      data: { ok: true, token: 'tok-abcdef123456', echo: 'key-123456' }
    }))
    const target = await loadExternalAuthTestTarget(directory, client(basicRemote(), { testExternalBasicAuth }))

    const outcome = await runExternalAuthBasicTest(target, { apiKey: 'key-123456' })
    expect(testExternalBasicAuth).toHaveBeenCalledWith('app-1', 'version-1', { apiKey: 'key-123456' })
    expect(outcome).toEqual({ type: 'basic', result: { data: { ok: true, token: '[REDACTED]', echo: '[REDACTED]' } } })
  })

  it('starts an OAuth 2 test with a public authorization URL and finishes it from the portal result', async () => {
    const reads = vi
      .fn()
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'completed', result: { authenticated: true, accessToken: 'at-123456' } })
    const api = client(basicRemote(), {
      getExternalAuthTestUrl: vi.fn(async () => ({ url: 'https://provider.example.com/authorize?x=1', state: STATE })),
      getExternalAuthTestResult: reads
    })
    const target = { appId: 'app-1', versionId: 'version-1', client: api, manifest: {} as never }

    const test = await startExternalAuthOAuthTest(target, {})
    expect(test).toEqual({ authorizationUrl: 'https://provider.example.com/authorize?x=1', testId: TEST_ID })

    const outcome = await finishExternalAuthOAuthTest(api, 'app-1', test, {}, { intervalMs: 1, wait: async () => {} })
    expect(outcome).toEqual({
      type: 'oauth2',
      authorizationUrl: 'https://provider.example.com/authorize?x=1',
      result: { authenticated: true, accessToken: '[REDACTED]' }
    })
    expect(reads).toHaveBeenCalledTimes(2)
  })

  it('rejects an authorization URL on a private host', async () => {
    const api = client(basicRemote(), {
      getExternalAuthTestUrl: vi.fn(async () => ({ url: 'http://127.0.0.1/authorize', state: STATE }))
    })
    const target = { appId: 'app-1', versionId: 'version-1', client: api, manifest: {} as never }
    await expect(startExternalAuthOAuthTest(target, {})).rejects.toThrow(/OAuth authorization URL/)
  })
})

describe('canOpenAuthorizationUrl', () => {
  const target = (url: string) =>
    ({
      appId: 'app-1',
      versionId: 'version-1',
      client: {} as never,
      manifest: { oauth2: { authorizationUrlConfig: { url } } }
    }) as never

  it('opens only an https page on the configured authorization host', () => {
    const configured = target('https://provider.example.com/oauth/authorize')
    expect(canOpenAuthorizationUrl(configured, 'https://provider.example.com/authorize?x=1')).toBe(true)
    expect(canOpenAuthorizationUrl(configured, 'https://evil.example.com/authorize')).toBe(false)
    expect(canOpenAuthorizationUrl(configured, 'http://provider.example.com/authorize')).toBe(false)
    expect(
      canOpenAuthorizationUrl(
        target('https://{{userData.region}}.example.com/authorize'),
        'https://eu.example.com/authorize'
      )
    ).toBe(false)
  })
})
