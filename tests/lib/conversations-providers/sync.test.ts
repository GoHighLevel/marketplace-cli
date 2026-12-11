import { describe, expect, it } from 'vitest'

import type {
  ConversationProviderDefinition,
  ConversationProvidersManifest
} from '../../../src/lib/conversations-providers/manifest.js'
import {
  conversationProviderChangeDetails,
  conversationProviderOperationLabel,
  conversationProviderOperationLines,
  describeConversationProviderOperation,
  planConversationProvidersSync
} from '../../../src/lib/conversations-providers/sync.js'

const MAIL: ConversationProviderDefinition = {
  key: 'acme-mail',
  id: 'provider-1',
  name: 'Acme Mail',
  type: 'Email',
  deliveryUrl: 'https://acme.example.com/mail',
  isCustom: true,
  alias: 'Acme',
  alwaysShow: false
}
const SMS: ConversationProviderDefinition = {
  key: 'acme-sms',
  id: 'provider-2',
  name: 'Acme SMS',
  type: 'SMS',
  deliveryUrl: 'https://acme.example.com/sms',
  isCustom: false
}

function manifest(...providers: ConversationProviderDefinition[]): ConversationProvidersManifest {
  return { schemaVersion: 1, appId: 'app-1', providers }
}

const plan = (
  baseline: ConversationProvidersManifest,
  local: ConversationProvidersManifest,
  remote: ConversationProvidersManifest = baseline
) => planConversationProvidersSync(baseline, local, remote)
const labels = (result: ReturnType<typeof plan>) => result.operations.map(conversationProviderOperationLabel)

describe('planConversationProvidersSync', () => {
  it('plans nothing for an unchanged workspace, including a renamed file', () => {
    const result = plan(manifest(MAIL), manifest({ ...MAIL, key: 'renamed' }))
    expect(result).toMatchObject({ localChanges: [], remoteChanges: [], conflicts: [], errors: [], operations: [] })
  })

  it('creates providers without an id and deletes removed ones', () => {
    const created = { ...SMS, id: undefined, key: 'new-sms' }
    const result = plan(manifest(MAIL), manifest(created))
    expect(result.localChanges).toEqual(['providers.new:new-sms', 'providers.provider-1'])
    expect(labels(result)).toEqual(['delete-provider:provider-1', 'create-provider:new-sms'])
  })

  it('merges a local edit with an unrelated portal edit', () => {
    const result = plan(
      manifest(MAIL),
      manifest({ ...MAIL, deliveryUrl: 'https://acme.example.com/v2' }),
      manifest({ ...MAIL, name: 'Portal name' })
    )
    expect(result.conflicts).toEqual([])
    expect(result.remoteChanges).toEqual(['providers.provider-1.name'])
    expect(result.operations).toEqual([
      expect.objectContaining({
        type: 'update',
        desired: expect.objectContaining({ name: 'Portal name', deliveryUrl: 'https://acme.example.com/v2' })
      })
    ])
  })

  it('treats a removed optional value as a change and an omitted alwaysShow as false', () => {
    const removedAlias = { ...MAIL }
    delete removedAlias.alias
    expect(labels(plan(manifest(MAIL), manifest(removedAlias)))).toEqual(['update-provider:provider-1'])
    const omitted = { ...MAIL }
    delete omitted.alwaysShow
    expect(plan(manifest(MAIL), manifest(omitted)).localChanges).toEqual([])
  })

  it('reports a conflict when the portal changed the same field', () => {
    const result = plan(manifest(MAIL), manifest({ ...MAIL, alias: 'Local' }), manifest({ ...MAIL, alias: 'Portal' }))
    expect(result.conflicts).toEqual(['providers.provider-1.alias'])
    expect(result.operations).toEqual([])
  })

  it('refuses to change type or isCustom', () => {
    const result = plan(manifest(SMS), manifest({ ...SMS, type: 'Email', isCustom: true }))
    expect(result.errors).toEqual([
      expect.stringMatching(/^providers\.provider-2\.isCustom cannot change after a provider is created/),
      expect.stringMatching(/^providers\.provider-2\.type cannot change after a provider is created/)
    ])
    expect(result.operations).toEqual([])
  })

  it('keeps a portal-side change or deletion from being overwritten', () => {
    expect(plan(manifest(MAIL), manifest(), manifest({ ...MAIL, name: 'Portal' })).conflicts).toEqual([
      'providers.provider-1'
    ])
    expect(plan(manifest(MAIL), manifest({ ...MAIL, name: 'Local' }), manifest()).conflicts).toEqual([
      'providers.provider-1'
    ])
    const deletedInPortal = plan(manifest(MAIL), manifest(MAIL), manifest())
    expect(deletedInPortal).toMatchObject({ conflicts: [], operations: [], remoteChanges: ['providers.provider-1'] })
    const deletedBoth = plan(manifest(MAIL), manifest(), manifest())
    expect(deletedBoth).toMatchObject({ conflicts: [], operations: [] })
  })

  it('ignores providers added in the portal but stops a create that looks already applied', () => {
    const portalOnly = plan(manifest(), manifest(), manifest(SMS))
    expect(portalOnly).toMatchObject({ remoteChanges: ['providers.provider-2'], conflicts: [], operations: [] })
    const twin = plan(manifest(), manifest({ ...SMS, id: undefined, name: 'acme sms ' }), manifest(SMS))
    expect(twin.conflicts).toEqual(['providers.new:acme-sms (the portal already has provider provider-2)'])
  })

  it('rejects ids that were never pulled and mismatched app bindings', () => {
    expect(plan(manifest(), manifest(MAIL), manifest(MAIL)).errors).toEqual([
      expect.stringMatching(/^acme-mail\.json has id "provider-1", which was not in the last pull/)
    ])
    const other = { ...manifest(), appId: 'app-2' }
    expect(plan(manifest(), manifest(), other).errors).toEqual([
      'Conversation provider app bindings do not match; pull the app again before pushing.'
    ])
  })
})

describe('describeConversationProviderOperation', () => {
  it('names the provider and lists the fields each operation changes', () => {
    const created = { ...SMS, id: undefined, key: 'new-sms' }
    const edited = { ...MAIL, deliveryUrl: 'https://acme.example.com/mail-v2', alias: undefined }
    const details = plan(manifest(MAIL, SMS), manifest(edited, created)).operations.map(
      describeConversationProviderOperation
    )
    expect(details).toEqual([
      {
        operation: 'update-provider:provider-1',
        type: 'update',
        key: 'acme-mail',
        name: 'Acme Mail',
        providerType: 'Email',
        isCustom: true,
        changes: [
          'alias: Acme -> unset',
          'deliveryUrl: https://acme.example.com/mail -> https://acme.example.com/mail-v2'
        ]
      },
      {
        operation: 'delete-provider:provider-2',
        type: 'delete',
        key: 'acme-sms',
        name: 'Acme SMS',
        providerType: 'SMS',
        isCustom: false,
        changes: ['deliveryUrl: https://acme.example.com/sms']
      },
      {
        operation: 'create-provider:new-sms',
        type: 'create',
        key: 'new-sms',
        name: 'Acme SMS',
        providerType: 'SMS',
        isCustom: false,
        changes: ['deliveryUrl: https://acme.example.com/sms']
      }
    ])
    expect(conversationProviderOperationLines(details[0])).toEqual([
      'update-provider:provider-1 "Acme Mail" (Email, custom)',
      '  alias: Acme -> unset',
      '  deliveryUrl: https://acme.example.com/mail -> https://acme.example.com/mail-v2'
    ])
    expect(conversationProviderChangeDetails(details[1])).toEqual([
      'delete-provider:provider-2 "Acme SMS" (SMS): deliveryUrl: https://acme.example.com/sms'
    ])
  })
})

describe('conversationProviderOperationLines', () => {
  it('keeps both the old and the new value visible when one is long', () => {
    const longUrl = `https://acme.example.com/${'a'.repeat(150)}`
    const result = plan(manifest(MAIL), manifest({ ...MAIL, deliveryUrl: longUrl }))
    const [detail] = result.operations.map(describeConversationProviderOperation)
    expect(detail.changes).toEqual([`deliveryUrl: https://acme.example.com/mail -> ${longUrl.slice(0, 100)}…`])
  })
})
