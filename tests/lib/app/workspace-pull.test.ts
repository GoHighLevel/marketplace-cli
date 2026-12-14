import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { ConversationProvider } from '../../../src/lib/api/types.js'
import { type PullSnapshot, preparePullDestination, writePulledWorkspace } from '../../../src/lib/app/workspace-pull.js'
import { emptyBillingSubscriptionManifest, emptyBillingUsageManifest } from '../../../src/lib/billing/manifest.js'
import {
  loadConversationProvidersWorkspace,
  writeConversationProvidersWorkspace,
  writeLocalConversationProviders
} from '../../../src/lib/conversations-providers/workspace.js'
import { buildExternalAuthManifest } from '../../../src/lib/external-auth/manifest.js'
import { createEmptyWorkflowActionsManifest } from '../../../src/lib/workflows/actions/manifest.js'
import { createEmptyWorkflowTriggersManifest } from '../../../src/lib/workflows/triggers/manifest.js'
import { completeAppVersion } from '../../helpers/app-files.js'
import { writeTestWorkspace } from '../../helpers/workspace.js'

const SMS = {
  key: 'my-sms',
  id: 'provider-1',
  name: 'Acme SMS',
  type: 'SMS',
  deliveryUrl: 'https://acme.example.com/sms',
  isCustom: false
}

let directory: string

function snapshot(providers: ConversationProvider[]): PullSnapshot {
  return {
    selected: { appId: 'app-1', versionId: 'version-1', name: 'Acme CRM' },
    version: completeAppVersion(),
    versions: [],
    workflowActions: createEmptyWorkflowActionsManifest('app-1'),
    workflowTriggers: createEmptyWorkflowTriggersManifest('app-1'),
    billing: {
      subscriptions: emptyBillingSubscriptionManifest('app-1'),
      usage: emptyBillingUsageManifest('app-1')
    },
    conversationProviders: providers,
    externalAuth: {
      raw: { hasExternalAuth: false },
      manifest: buildExternalAuthManifest('app-1', 'version-1', { hasExternalAuth: false })
    },
    externalAuthLocks: {
      hasWhoAmIApiDisableLocked: false,
      multiAuthEnabledDisableLocked: false,
      authTypeLocked: false,
      oauth2TypeLocked: false
    }
  }
}

const PORTAL_SMS: ConversationProvider = {
  _id: 'provider-1',
  name: 'Acme SMS',
  type: 'SMS',
  deliveryUrl: 'https://acme.example.com/sms',
  isCustom: false
}

beforeEach(async () => {
  directory = await writeTestWorkspace(await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-cli-pull-')))
})

afterEach(async () => {
  await fs.rm(directory, { recursive: true, force: true })
})

describe('app pull with conversation providers', () => {
  it('writes the portal providers into a new workspace', async () => {
    const pulled = snapshot([PORTAL_SMS])
    const files = await writePulledWorkspace(directory, pulled, undefined, {
      refresh: false,
      force: false,
      withTypes: false
    })
    expect(files.providerFiles).toEqual([
      path.join(directory, 'src', 'modules', 'conversations-providers', 'acme-sms.json')
    ])
  })

  it('keeps renamed files on refresh and refuses to drop unpushed provider edits unless forced', async () => {
    const manifest = { schemaVersion: 1 as const, appId: 'app-1', providers: [SMS] }
    await writeConversationProvidersWorkspace(directory, manifest)
    const options = { refresh: true, force: false, withTypes: false }

    await preparePullDestination(directory, snapshot([PORTAL_SMS]), options)
    await writePulledWorkspace(directory, snapshot([PORTAL_SMS]), undefined, options)
    expect((await loadConversationProvidersWorkspace(directory)).manifest.providers).toEqual([SMS])

    await writeLocalConversationProviders(directory, { ...manifest, providers: [{ ...SMS, name: 'Local edit' }] })
    await expect(preparePullDestination(directory, snapshot([PORTAL_SMS]), options)).rejects.toThrow(
      'App pull would overwrite local conversation provider changes:\n- providers.provider-1.name'
    )
    await expect(
      preparePullDestination(directory, snapshot([PORTAL_SMS]), { ...options, force: true })
    ).resolves.toBeUndefined()
    await writePulledWorkspace(directory, snapshot([PORTAL_SMS]), undefined, { ...options, force: true })
    expect((await loadConversationProvidersWorkspace(directory)).manifest.providers).toEqual([SMS])
  })

  it('guards provider edits on a pull into an existing workspace given as an explicit destination', async () => {
    const manifest = { schemaVersion: 1 as const, appId: 'app-1', providers: [SMS] }
    await writeConversationProvidersWorkspace(directory, manifest)
    await writeLocalConversationProviders(directory, { ...manifest, providers: [{ ...SMS, name: 'Local edit' }] })
    const options = { refresh: false, force: false, withTypes: false }
    await expect(preparePullDestination(directory, snapshot([PORTAL_SMS]), options)).rejects.toThrow(
      /App pull would overwrite local conversation provider changes/
    )
    await writeLocalConversationProviders(directory, manifest)
    await preparePullDestination(directory, snapshot([PORTAL_SMS]), options)
    await writePulledWorkspace(directory, snapshot([PORTAL_SMS]), undefined, options)
    expect((await loadConversationProvidersWorkspace(directory)).manifest.providers).toEqual([SMS])
    const empty = path.join(directory, 'new-folder')
    await expect(preparePullDestination(empty, snapshot([PORTAL_SMS]), options)).resolves.toBeUndefined()
  })

  it('refuses a refresh over unreadable provider files unless forced', async () => {
    const providers = path.join(directory, 'src', 'modules', 'conversations-providers')
    await fs.mkdir(providers, { recursive: true })
    await fs.writeFile(path.join(providers, 'broken.json'), '{"name": 1}')
    const options = { refresh: true, force: false, withTypes: false }
    await expect(preparePullDestination(directory, snapshot([]), options)).rejects.toThrow(/pass --force/)
    await preparePullDestination(directory, snapshot([]), { ...options, force: true })
    await writePulledWorkspace(directory, snapshot([]), undefined, { ...options, force: true })
    await expect(fs.stat(providers)).rejects.toThrow(/ENOENT/)
  })
})
