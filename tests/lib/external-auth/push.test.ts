import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiClient } from '../../../src/lib/api/client.js'
import {
  buildExternalAuthManifest,
  type ExternalAuthApiResponse,
  type ExternalAuthUpdateBody
} from '../../../src/lib/external-auth/manifest.js'
import { applyExternalAuthPush, planExternalAuthPush } from '../../../src/lib/external-auth/push.js'
import { loadExternalAuthWorkspace, writeExternalAuthWorkspace } from '../../../src/lib/external-auth/workspace.js'
import { editJson, writeTestWorkspace } from '../../helpers/workspace.js'

const LOCKS = {
  hasWhoAmIApiDisableLocked: false,
  multiAuthEnabledDisableLocked: false,
  authTypeLocked: false,
  oauth2TypeLocked: false
}

/* A Basic configuration as the portal reports it, locks included so the
   lineage lookup is not needed. */
const REMOTE: ExternalAuthApiResponse = {
  hasExternalAuth: true,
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

interface FakePortal {
  client: ApiClient
  update: ReturnType<typeof vi.fn>
  remote: ExternalAuthApiResponse
}

/* The portal keeps what a successful update sent, as the real one does. */
function portal(remote: ExternalAuthApiResponse, { storeUpdates = true } = {}): FakePortal {
  const state: FakePortal = {
    remote: structuredClone(remote),
    update: vi.fn(async (_appId: string, _versionId: string, body: ExternalAuthUpdateBody) => {
      if (!storeUpdates) return {}
      state.remote = {
        hasExternalAuth: body.hasExternalAuth,
        updateAllRefreshTokens: body.updateAllRefreshTokens,
        externalAuthConfig: {
          ...state.remote.externalAuthConfig,
          type: body.type,
          fields: body.fields,
          requestConfig: body.requestConfig,
          hasWhoAmIApi: body.hasWhoAmIApi,
          multiAuthEnabled: body.multiAuthEnabled,
          accountInfoSameAsRequestConfig: body.accountInfoSameAsRequestConfig
        }
      }
      return {}
    }),
    client: undefined as unknown as ApiClient
  }
  state.client = {
    getExternalAuthConfig: async () => structuredClone(state.remote),
    getVersion: async () => ({ _id: 'version-1', status: 'draft' }),
    updateExternalAuthConfig: state.update,
    listVersions: async () => []
  } as unknown as ApiClient
  return state
}

let directory: string
let configFile: string

beforeEach(async () => {
  directory = await writeTestWorkspace(await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-cli-external-auth-push-')))
  const manifest = buildExternalAuthManifest('app-1', 'version-1', REMOTE)
  configFile = (await writeExternalAuthWorkspace(directory, manifest, manifest, LOCKS)).configFile
})

afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true })
})

async function changeTestUrl(url: string): Promise<void> {
  await editJson(configFile, config => {
    config.requestConfig.url = url
  })
}

describe('external auth push', () => {
  it('plans the update with reviewable change details, applies it, and refreshes the baseline', async () => {
    await changeTestUrl('https://api.example.com/v2/me')
    const { client, update } = portal(REMOTE)

    const plan = await planExternalAuthPush(directory, client)
    expect(plan.operations).toEqual(['update-external-auth'])
    expect(plan.changeDetails).toEqual([
      'requestConfig.url: "https://api.example.com/v1/me" -> "https://api.example.com/v2/me"'
    ])

    const outcome = await applyExternalAuthPush(plan.context)
    expect(outcome.updated).toBe(true)
    expect(update).toHaveBeenCalledWith(
      'app-1',
      'version-1',
      expect.objectContaining({
        hasExternalAuth: true,
        type: 'basic',
        requestConfig: expect.objectContaining({ url: 'https://api.example.com/v2/me' })
      })
    )
    const workspace = await loadExternalAuthWorkspace(directory)
    expect(workspace.state.baseline.requestConfig.url).toBe('https://api.example.com/v2/me')
    expect(workspace.manifest).toEqual(workspace.state.baseline)
  })

  it('only refreshes the baseline when the portal already holds the local configuration', async () => {
    await changeTestUrl('https://api.example.com/v2/me')
    const remote = structuredClone(REMOTE)
    remote.externalAuthConfig!.requestConfig!.url = 'https://api.example.com/v2/me'
    const { client, update } = portal(remote)

    const plan = await planExternalAuthPush(directory, client)
    expect(plan.operations).toEqual([])

    const outcome = await applyExternalAuthPush(plan.context)
    expect(outcome.updated).toBe(false)
    expect(update).not.toHaveBeenCalled()
    expect((await loadExternalAuthWorkspace(directory)).state.baseline.requestConfig.url).toBe(
      'https://api.example.com/v2/me'
    )
  })

  it('stops before any API call when the portal changed the same field', async () => {
    await changeTestUrl('https://api.example.com/v2/me')
    const remote = structuredClone(REMOTE)
    remote.externalAuthConfig!.requestConfig!.url = 'https://api.example.com/v3/me'
    const { client, update } = portal(remote)

    await expect(planExternalAuthPush(directory, client)).rejects.toThrow(/conflicts with portal changes/)
    expect(update).not.toHaveBeenCalled()
  })

  it('stops the plan when a ${env:GHL_NAME} reference is not set where the push runs', async () => {
    await editJson(configFile, config => {
      config.requestConfig.headers[0].value = '${env:GHL_MISSING_ACME_TOKEN}'
    })
    const { client, update } = portal(REMOTE)
    await expect(planExternalAuthPush(directory, client)).rejects.toThrow(
      /MISSING_ACME_TOKEN, which is not set where the push runs/
    )
    expect(update).not.toHaveBeenCalled()
  })

  it('reports an update the portal did not keep, and says how to recover', async () => {
    await changeTestUrl('https://api.example.com/v2/me')
    const { client } = portal(REMOTE, { storeUpdates: false })

    const plan = await planExternalAuthPush(directory, client)
    await expect(applyExternalAuthPush(plan.context)).rejects.toThrow(
      /API update completed, but local verification or synchronization failed: The portal state did not match .* Run `ghl app external-auth pull`/
    )
  })
})
