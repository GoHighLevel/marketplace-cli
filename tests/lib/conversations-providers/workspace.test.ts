import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiClient } from '../../../src/lib/api/client.js'
import type { ConversationProvider } from '../../../src/lib/api/types.js'
import { validateLocalConversationProviders } from '../../../src/lib/conversations-providers/command-context.js'
import type {
  ConversationProviderDefinition,
  ConversationProvidersManifest
} from '../../../src/lib/conversations-providers/manifest.js'
import {
  applyConversationProvidersPush,
  planConversationProvidersPush
} from '../../../src/lib/conversations-providers/push.js'
import {
  CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH,
  CONVERSATION_PROVIDERS_STATE_RELATIVE_PATH,
  loadConversationProvidersWorkspace,
  loadConversationProvidersWorkspaceIfPresent,
  writeConversationProvidersWorkspace,
  writeLocalConversationProviders
} from '../../../src/lib/conversations-providers/workspace.js'
import { appManifest, editJson, writeTestWorkspace } from '../../helpers/workspace.js'

const SMS: ConversationProviderDefinition = {
  key: 'acme-sms',
  id: 'provider-1',
  name: 'Acme SMS',
  type: 'SMS',
  deliveryUrl: 'https://acme.example.com/sms',
  isCustom: false
}
const MAIL: ConversationProviderDefinition = {
  key: 'acme-mail',
  name: 'Acme Mail',
  type: 'Email',
  deliveryUrl: 'https://acme.example.com/mail',
  isCustom: true,
  alias: 'Acme',
  alwaysShow: false
}

let directory: string
const providerDirectory = () => path.join(directory, CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH)
const providerFile = (name: string) => path.join(providerDirectory(), name)

function manifest(...providers: ConversationProviderDefinition[]): ConversationProvidersManifest {
  return { schemaVersion: 1, appId: 'app-1', providers }
}

beforeEach(async () => {
  directory = await writeTestWorkspace(await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-cli-providers-')))
})

afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true })
})

describe('conversation provider workspace', () => {
  it('starts every new app with an empty baseline and no provider directory', async () => {
    const workspace = await loadConversationProvidersWorkspace(directory)
    expect(workspace.manifest.providers).toEqual([])
    await expect(fs.stat(providerDirectory())).rejects.toThrow(/ENOENT/)
    const state = await fs.stat(path.join(directory, CONVERSATION_PROVIDERS_STATE_RELATIVE_PATH))
    expect(state.mode & 0o777).toBe(0o600)
  })

  it('writes one file per provider with its schema and the guide, and reads it back', async () => {
    await writeConversationProvidersWorkspace(directory, manifest(SMS))
    expect(JSON.parse(await fs.readFile(providerFile('acme-sms.json'), 'utf8'))).toEqual({
      $schema: '../../../.ghl/schemas/ghl-conversation-provider.schema.json',
      id: 'provider-1',
      name: 'Acme SMS',
      type: 'SMS',
      deliveryUrl: 'https://acme.example.com/sms',
      isCustom: false
    })
    await expect(fs.stat(providerFile('HIGHLEVEL_CONVERSATION_PROVIDERS.md'))).resolves.toBeDefined()
    await expect(fs.stat(path.join(directory, '.ghl', 'schemas', 'ghl-conversation-provider.schema.json'))).resolves
      .toBeDefined
    const workspace = await loadConversationProvidersWorkspace(directory)
    expect(workspace.manifest.providers).toEqual([SMS])
    expect(workspace.state.baseline.providers).toEqual([SMS])
  })

  it('stages local edits without moving the baseline and removes files of deleted providers', async () => {
    await writeConversationProvidersWorkspace(directory, manifest(SMS))
    await writeLocalConversationProviders(directory, manifest(MAIL))
    const workspace = await loadConversationProvidersWorkspace(directory)
    expect(workspace.manifest.providers).toEqual([MAIL])
    expect(workspace.state.baseline.providers).toEqual([SMS])
    await expect(fs.stat(providerFile('acme-sms.json'))).rejects.toThrow(/ENOENT/)
    await writeLocalConversationProviders(directory, manifest())
    await expect(fs.stat(providerDirectory())).rejects.toThrow(/ENOENT/)
  })

  it('names the file of every invalid provider', async () => {
    await writeConversationProvidersWorkspace(directory, manifest(SMS))
    await fs.writeFile(providerFile('Bad Name.json'), '{}')
    await fs.writeFile(
      providerFile('standard.json'),
      JSON.stringify({ ...MAIL, key: undefined, isCustom: false, alwaysShow: undefined })
    )
    await fs.writeFile(providerFile('dup.json'), JSON.stringify({ ...SMS, key: undefined }))
    const error = await loadConversationProvidersWorkspace(directory).catch((caught: Error) => caught.message)
    expect(error).toContain('Conversation provider filename "Bad Name.json"')
    expect(error).toContain('src/modules/conversations-providers/standard.json.alias is not supported here.')
    expect(error).toContain('src/modules/conversations-providers/dup.json.id "provider-1" is used by more than one')
  })

  it('names the provider file when a staged edit is invalid, and writes nothing', async () => {
    await expect(
      writeLocalConversationProviders(directory, manifest({ ...MAIL, deliveryUrl: 'http://acme.example.com' }))
    ).rejects.toThrow(
      'Conversation provider configuration is invalid:\n- src/modules/conversations-providers/acme-mail.json.deliveryUrl must be a valid https:// URL.'
    )
    await expect(fs.stat(providerDirectory())).rejects.toThrow(/ENOENT/)
  })

  it('reads hand-edited values trimmed, so padding is not a change', async () => {
    await writeConversationProvidersWorkspace(directory, manifest(SMS))
    await editJson(providerFile('acme-sms.json'), file => {
      file.name = '  Acme SMS  '
      file.deliveryUrl = 'https://acme.example.com/sms  '
    })
    const workspace = await loadConversationProvidersWorkspace(directory)
    expect(workspace.manifest.providers).toEqual([SMS])
    expect(validateLocalConversationProviders(workspace)).toEqual([])
  })

  it('treats a workspace pulled before providers existed as having none', async () => {
    await fs.rm(path.join(directory, CONVERSATION_PROVIDERS_STATE_RELATIVE_PATH))
    expect(await loadConversationProvidersWorkspaceIfPresent(directory)).toBeUndefined()
    await expect(loadConversationProvidersWorkspace(directory)).rejects.toThrow(
      /Run `ghl app conversation-providers pull`/
    )
  })

  it('lists the app prerequisites only when a push would create a provider', async () => {
    await editJson(appManifest(directory), app => {
      app.oauth.clientKeys = []
      app.listing.userTypes = ['Company']
    })
    await writeConversationProvidersWorkspace(directory, manifest(SMS))
    expect(validateLocalConversationProviders(await loadConversationProvidersWorkspace(directory))).toEqual([])
    await writeLocalConversationProviders(directory, manifest(SMS, MAIL))
    expect(validateLocalConversationProviders(await loadConversationProvidersWorkspace(directory))).toEqual([
      'ghl-app.json.oauth.clientKeys must contain at least one client key before conversation providers can be created.',
      'ghl-app.json.listing.userTypes must include "Location" before conversation providers can be created.'
    ])
  })
})

describe('conversation provider push', () => {
  function portalState(providers: ConversationProvider[]) {
    return {
      listConversationProviders: vi.fn(async () => structuredClone(providers)),
      createConversationProvider: vi.fn(async body => {
        const created = { _id: 'provider-9', ...body }
        providers.push(created)
        return created
      }),
      updateConversationProvider: vi.fn(async (id: string, body) => {
        const index = providers.findIndex(provider => provider._id === id)
        providers[index] = { ...providers[index], ...body }
      }),
      deleteConversationProvider: vi.fn(async (_appId: string, id: string) => {
        providers.splice(
          providers.findIndex(provider => provider._id === id),
          1
        )
      })
    }
  }

  it('creates, updates, and deletes, then writes the portal ids back under the local filenames', async () => {
    await writeConversationProvidersWorkspace(
      directory,
      manifest(SMS, { ...SMS, key: 'old-sms', id: 'provider-2', name: 'Old SMS' })
    )
    const portal = portalState([
      {
        _id: 'provider-1',
        name: 'Acme SMS',
        type: 'SMS',
        deliveryUrl: 'https://acme.example.com/sms',
        isCustom: false
      },
      { _id: 'provider-2', name: 'Old SMS', type: 'SMS', deliveryUrl: 'https://acme.example.com/sms', isCustom: false }
    ])
    await writeLocalConversationProviders(directory, manifest({ ...SMS, key: 'renamed-sms', name: 'Renamed' }, MAIL))

    const { context, operations, details } = await planConversationProvidersPush(
      directory,
      portal as unknown as ApiClient
    )
    expect(operations).toEqual([
      'update-provider:provider-1',
      'delete-provider:provider-2',
      'create-provider:acme-mail'
    ])
    expect(details.map(detail => [detail.operation, detail.name, detail.changes])).toEqual([
      ['update-provider:provider-1', 'Renamed', ['name: Acme SMS -> Renamed']],
      ['delete-provider:provider-2', 'Old SMS', ['deliveryUrl: https://acme.example.com/sms']],
      ['create-provider:acme-mail', MAIL.name, [`deliveryUrl: ${MAIL.deliveryUrl}`]]
    ])
    const { execution, files } = await applyConversationProvidersPush(context)

    expect(execution).toMatchObject({ total: 3, succeeded: 3, failed: 0 })
    expect(files.providerFiles.map(file => path.basename(file))).toEqual(['acme-mail.json', 'renamed-sms.json'])
    const workspace = await loadConversationProvidersWorkspace(directory)
    expect(workspace.manifest.providers.map(provider => [provider.key, provider.id])).toEqual([
      ['acme-mail', 'provider-9'],
      ['renamed-sms', 'provider-1']
    ])
    expect(workspace.state.baseline).toEqual(workspace.manifest)
    await expect(planConversationProvidersPush(directory, portal as unknown as ApiClient)).resolves.toMatchObject({
      operations: []
    })
  })

  it('keeps a rejected change pending and reports it', async () => {
    await writeConversationProvidersWorkspace(directory, manifest(SMS))
    const portal = portalState([
      { _id: 'provider-1', name: 'Acme SMS', type: 'SMS', deliveryUrl: 'https://acme.example.com/sms', isCustom: false }
    ])
    portal.deleteConversationProvider.mockRejectedValueOnce(
      new Error('API request failed (400): Provider is in use by sub-accounts')
    )
    await writeLocalConversationProviders(directory, manifest())

    const { context } = await planConversationProvidersPush(directory, portal as unknown as ApiClient)
    const { execution } = await applyConversationProvidersPush(context)

    expect(execution.results).toEqual([
      {
        operation: 'delete-provider:provider-1',
        success: false,
        error: 'API request failed (400): Provider is in use by sub-accounts'
      }
    ])
    const workspace = await loadConversationProvidersWorkspace(directory)
    expect(workspace.manifest.providers).toEqual([])
    expect(workspace.state.baseline.providers).toEqual([SMS])
  })

  it('does not create a provider twice when the create response was lost', async () => {
    const portal = portalState([])
    portal.createConversationProvider.mockImplementationOnce(async body => {
      await portal.createConversationProvider(body)
      throw new Error('Cannot reach https://backend.leadconnectorhq.com.')
    })
    await writeLocalConversationProviders(directory, manifest(MAIL))

    const { context } = await planConversationProvidersPush(directory, portal as unknown as ApiClient)
    const { execution } = await applyConversationProvidersPush(context)

    expect(execution.failed).toBe(1)
    const workspace = await loadConversationProvidersWorkspace(directory)
    expect(workspace.manifest.providers).toEqual([{ ...MAIL, id: 'provider-9' }])
    await expect(planConversationProvidersPush(directory, portal as unknown as ApiClient)).resolves.toMatchObject({
      operations: []
    })
    expect(portal.createConversationProvider).toHaveBeenCalledTimes(2)
  })

  it('refuses a staged provider that would not load again', async () => {
    await expect(
      writeLocalConversationProviders(
        directory,
        manifest({ ...MAIL, deliveryUrl: 'https://acme.example.com/' + 'a'.repeat(2100) })
      )
    ).rejects.toThrow(/acme-mail\.json\.deliveryUrl must be at most/)
  })

  it('stops before any API call on a conflict', async () => {
    await writeConversationProvidersWorkspace(directory, manifest(SMS))
    const portal = portalState([
      { _id: 'provider-1', name: 'Portal', type: 'SMS', deliveryUrl: 'https://acme.example.com/sms', isCustom: false }
    ])
    await writeLocalConversationProviders(directory, manifest({ ...SMS, name: 'Local' }))
    await expect(planConversationProvidersPush(directory, portal as unknown as ApiClient)).rejects.toThrow(
      /conflict with portal changes:\n- providers\.provider-1\.name/
    )
    expect(portal.updateConversationProvider).not.toHaveBeenCalled()
  })
})
