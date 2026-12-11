import { describe, expect, it } from 'vitest'

import type { ConversationProviderDefinition } from '../../../src/lib/conversations-providers/manifest.js'
import { validateConversationProvidersManifest } from '../../../src/lib/conversations-providers/schema.js'

function manifest(...providers: Array<Partial<ConversationProviderDefinition>>): unknown {
  return {
    schemaVersion: 1,
    appId: 'app-1',
    providers: providers.map((provider, index) => ({
      key: `provider-${index}`,
      name: `Provider ${index}`,
      type: 'SMS',
      deliveryUrl: 'https://acme.example.com/sms',
      isCustom: false,
      ...provider
    }))
  }
}

const validate = (value: unknown, whiteLabel = false, contextual = true) =>
  validateConversationProvidersManifest(value, { whiteLabel, contextual })

describe('validateConversationProvidersManifest', () => {
  it('accepts standard, custom, and call providers', () => {
    expect(
      validate(
        manifest(
          {},
          { type: 'Email', isCustom: true, alias: 'Acme', icon: 'https://cdn.example.com/a.png', alwaysShow: true },
          { type: 'Call' }
        )
      )
    ).toEqual([])
  })

  it('enforces the portal rules for new providers only', () => {
    expect(validate(manifest({ type: 'RCS' }))).toEqual([
      'conversations-providers.json.providers[0].type must be "SMS", "Email", "Call" for a new provider.'
    ])
    expect(validate(manifest({ type: 'Call', isCustom: true }))).toEqual([
      'conversations-providers.json.providers[0].isCustom must be false for a Call provider.'
    ])
    expect(validate(manifest({ id: 'provider-1', type: 'RCS' }))).toEqual([])
    expect(validate(manifest({ id: 'provider-1', type: 'Call', isCustom: true }))).toEqual([])
  })

  it('rejects custom-only settings on standard providers and invalid URLs', () => {
    expect(validate(manifest({ alias: 'Acme', alwaysShow: false }))).toEqual([
      'conversations-providers.json.providers[0].alias is only supported when isCustom is true.',
      'conversations-providers.json.providers[0].alwaysShow is only supported when isCustom is true.'
    ])
    expect(validate(manifest({ deliveryUrl: 'http://acme.example.com' }))).toEqual([
      'conversations-providers.json.providers[0].deliveryUrl must be a valid https:// URL.'
    ])
    expect(validate(manifest({ deliveryUrl: 'https://127.0.0.1/sms' }))).toEqual([
      'conversations-providers.json.providers[0].deliveryUrl must use a public internet host.'
    ])
    expect(validate(manifest({ isCustom: true, icon: 'ftp://cdn.example.com/a.png' }))).toHaveLength(1)
  })

  it('rejects duplicate files for one provider and blank fields', () => {
    expect(validate(manifest({ id: 'p' }, { id: 'p', key: 'provider-0' }))).toEqual([
      'conversations-providers.json.providers[1].key "provider-0" is used by more than one provider.',
      'conversations-providers.json.providers[1].id "p" is used by more than one provider file.'
    ])
    expect(validate(manifest({ name: ' ', isCustom: undefined }))).toEqual([
      'conversations-providers.json.providers[0].name must be a non-empty string.',
      'conversations-providers.json.providers[0].isCustom must be true or false.'
    ])
  })

  it('keeps HighLevel out of white-label names and aliases, and skips context checks for portal state', () => {
    const branded = manifest({ name: 'GoHighLevel SMS', isCustom: true, alias: 'GHL' })
    expect(validate(branded, true)).toHaveLength(2)
    expect(validate(branded, false)).toEqual([])
    expect(validate(manifest({ name: 'HighLevel', deliveryUrl: 'https://10.0.0.1/x' }), true, false)).toEqual([])
  })
})
