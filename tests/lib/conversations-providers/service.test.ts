import { describe, expect, it, vi } from 'vitest'

import type { ConversationProvider } from '../../../src/lib/api/types.js'
import type {
  ConversationProviderDefinition,
  ConversationProvidersManifest
} from '../../../src/lib/conversations-providers/manifest.js'
import {
  executeConversationProvidersSyncPlan,
  fetchConversationProvidersManifest,
  reconcileConversationProvidersAfterPush,
  verifyConversationProviderOperations
} from '../../../src/lib/conversations-providers/service.js'
import { planConversationProvidersSync } from '../../../src/lib/conversations-providers/sync.js'

const SMS: ConversationProviderDefinition = {
  key: 'acme-sms',
  id: 'provider-1',
  name: 'Acme SMS',
  type: 'SMS',
  deliveryUrl: 'https://acme.example.com/sms',
  isCustom: false
}
const NEW_MAIL: ConversationProviderDefinition = {
  key: 'acme-mail',
  name: 'Acme Mail',
  type: 'Email',
  deliveryUrl: 'https://acme.example.com/mail',
  isCustom: true,
  alwaysShow: true
}

function manifest(...providers: ConversationProviderDefinition[]): ConversationProvidersManifest {
  return { schemaVersion: 1, appId: 'app-1', providers }
}

function portal(definition: ConversationProviderDefinition, id: string): ConversationProvider {
  return {
    _id: id,
    name: definition.name,
    type: definition.type,
    deliveryUrl: definition.deliveryUrl,
    isCustom: definition.isCustom,
    ...(definition.alias ? { alias: definition.alias } : {}),
    ...(definition.isCustom
      ? { showChannel: definition.alwaysShow ? { fieldType: 'ShowAlways' } : { fieldType: 'StandardField' } }
      : {})
  }
}

function client(failures: Partial<Record<'create' | 'update' | 'delete', Error>> = {}) {
  return {
    createConversationProvider: vi.fn(async () => {
      if (failures.create) throw failures.create
      return portal(NEW_MAIL, 'provider-9')
    }),
    updateConversationProvider: vi.fn(async () => {
      if (failures.update) throw failures.update
    }),
    deleteConversationProvider: vi.fn(async () => {
      if (failures.delete) throw failures.delete
    })
  }
}

describe('conversation provider service', () => {
  it('lists the portal providers under the local filenames', async () => {
    const result = await fetchConversationProvidersManifest(
      { listConversationProviders: async () => [portal(SMS, 'provider-1')] },
      'app-1',
      [manifest({ ...SMS, key: 'my-sms' })]
    )
    expect(result.providers.map(provider => provider.key)).toEqual(['my-sms'])
  })

  it('runs every operation independently and records created ids', async () => {
    const baseline = manifest(SMS, { ...SMS, key: 'old', id: 'provider-2' })
    const local = manifest({ ...SMS, name: 'Renamed' }, NEW_MAIL)
    const plan = planConversationProvidersSync(baseline, local, baseline)
    const api = client({ update: new Error('API request failed (400): nope') })

    const execution = await executeConversationProvidersSyncPlan(api, plan)

    expect(execution).toMatchObject({ total: 3, succeeded: 2, failed: 1, createdIds: { 'acme-mail': 'provider-9' } })
    expect(execution.results[0]).toEqual({
      operation: 'update-provider:provider-1',
      success: false,
      error: 'API request failed (400): nope'
    })
    expect(api.deleteConversationProvider).toHaveBeenCalledWith('app-1', 'provider-2')
    expect(api.createConversationProvider).toHaveBeenCalledWith(
      expect.objectContaining({ oAuthClient: 'app-1', showChannel: { fieldType: 'ShowAlways' } })
    )
  })

  it('refuses to run a plan with conflicts or errors', async () => {
    const plan = planConversationProvidersSync(manifest(SMS), manifest({ ...SMS, type: 'Email' }), manifest(SMS))
    await expect(executeConversationProvidersSyncPlan(client(), plan)).rejects.toThrow(/push is invalid/)
  })

  it('flags operations the portal does not reflect', () => {
    const baseline = manifest(SMS)
    const local = manifest({ ...SMS, name: 'Renamed' }, NEW_MAIL)
    const plan = planConversationProvidersSync(baseline, local, baseline)
    const remote = manifest(SMS, { ...NEW_MAIL, id: 'provider-9' })
    expect(verifyConversationProviderOperations(plan, { createdIds: { 'acme-mail': 'provider-9' } }, remote)).toEqual([
      'update-provider:provider-1'
    ])
    expect(verifyConversationProviderOperations(plan, { createdIds: {} }, remote)).toEqual([
      'update-provider:provider-1',
      'create-provider:acme-mail'
    ])
  })

  it('keeps the local intent of failed operations so they stay pending', () => {
    const baseline = manifest(SMS, { ...SMS, key: 'old', id: 'provider-2' })
    const local = manifest({ ...SMS, name: 'Renamed' }, NEW_MAIL)
    const plan = planConversationProvidersSync(baseline, local, baseline)
    const failed = new Set(['update-provider:provider-1', 'delete-provider:provider-2', 'create-provider:acme-mail'])

    const files = reconcileConversationProvidersAfterPush(local, baseline, baseline, plan, failed)

    expect(files.providers).toEqual([NEW_MAIL, { ...SMS, name: 'Renamed' }])
    const stillPending = planConversationProvidersSync(baseline, files, baseline)
    expect(stillPending.operations.map(operation => operation.type).sort()).toEqual(['create', 'delete', 'update'])
  })

  it('adopts the provider a failed create made anyway instead of creating it again', () => {
    const baseline = manifest(SMS)
    const local = manifest(SMS, NEW_MAIL)
    const plan = planConversationProvidersSync(baseline, local, baseline)
    const remote = manifest(SMS, { ...NEW_MAIL, key: 'acme-mail-2', id: 'provider-9' })

    const files = reconcileConversationProvidersAfterPush(
      local,
      remote,
      baseline,
      plan,
      new Set(['create-provider:acme-mail'])
    )

    expect(files.providers).toEqual([{ ...NEW_MAIL, id: 'provider-9' }, SMS])
    expect(planConversationProvidersSync(remote, files, remote).operations).toEqual([])
  })
})
