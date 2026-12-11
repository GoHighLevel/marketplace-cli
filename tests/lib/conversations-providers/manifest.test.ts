import { describe, expect, it } from 'vitest'

import type { ConversationProvider } from '../../../src/lib/api/types.js'
import {
  buildConversationProvidersManifest,
  createConversationProviderScaffold,
  normalizeConversationProvider,
  definitionFromRemote,
  slugifyProviderName,
  toConversationProviderCreateBody,
  toConversationProviderUpdateBody,
  uniqueProviderKey
} from '../../../src/lib/conversations-providers/manifest.js'

function remote(fields: Partial<ConversationProvider> = {}): ConversationProvider {
  return {
    _id: 'provider-1',
    name: 'Acme Mail',
    type: 'Email',
    deliveryUrl: 'https://acme.example.com/mail',
    isCustom: true,
    alias: 'Acme',
    showChannel: { fieldType: 'StandardField', fieldKey: 'email' },
    ...fields
  }
}

describe('provider keys', () => {
  it('derives portable filenames from any provider name', () => {
    expect(slugifyProviderName('Acme Mail')).toBe('acme-mail')
    expect(slugifyProviderName('  Café   SMS!! ')).toBe('cafe-sms')
    expect(slugifyProviderName('2-Way SMS')).toBe('provider-2-way-sms')
    expect(slugifyProviderName('!!!')).toBe('provider')
    expect(slugifyProviderName('CON')).toBe('con-provider')
    expect(slugifyProviderName('x'.repeat(200)).length).toBeLessThanOrEqual(64)
  })

  it('adds a numeric suffix when the key is taken', () => {
    expect(uniqueProviderKey('Acme Mail', new Set(['acme-mail']))).toBe('acme-mail-2')
    expect(uniqueProviderKey('Acme Mail', new Set(['acme-mail', 'acme-mail-2']))).toBe('acme-mail-3')
    expect(
      uniqueProviderKey('x'.repeat(200), new Set([slugifyProviderName('x'.repeat(200))])).length
    ).toBeLessThanOrEqual(64)
  })

  it('gives an unpushed local file precedence over an old filename from the last pull', () => {
    const manifest = buildConversationProvidersManifest(
      'app-1',
      [remote({ _id: 'provider-1', name: 'Acme' })],
      new Map([['provider-1', 'acme']]),
      new Set(['acme'])
    )
    expect(manifest.providers.map(provider => provider.key)).toEqual(['acme-2'])
  })

  it('keeps existing filenames, reserves unpushed ones, and names the rest from the provider name', () => {
    const manifest = buildConversationProvidersManifest(
      'app-1',
      [remote(), remote({ _id: 'provider-2', name: 'Acme Mail' }), remote({ _id: 'provider-3', name: 'Other' })],
      new Map([['provider-3', 'renamed-by-developer']]),
      new Set(['acme-mail'])
    )
    expect(manifest.providers.map(provider => [provider.key, provider.id])).toEqual([
      ['acme-mail-2', 'provider-1'],
      ['acme-mail-3', 'provider-2'],
      ['renamed-by-developer', 'provider-3']
    ])
  })
})

describe('portal mapping', () => {
  it('drops custom-only settings from standard providers and reads the channel setting of custom ones', () => {
    expect(
      definitionFromRemote(remote({ isCustom: false, alias: 'Leftover', icon: 'https://x.example.com/i.png' }), 'a')
    ).toEqual({
      key: 'a',
      id: 'provider-1',
      name: 'Acme Mail',
      type: 'Email',
      deliveryUrl: 'https://acme.example.com/mail',
      isCustom: false
    })
    expect(definitionFromRemote(remote({ alias: '', showChannel: { fieldType: 'ShowAlways' } }), 'a')).toMatchObject({
      isCustom: true,
      alwaysShow: true
    })
    expect(definitionFromRemote(remote({ alias: undefined, isCustom: undefined }), 'a').isCustom).toBe(false)
  })

  it('sends what the portal form sends, clearing removed custom values on update', () => {
    const custom = definitionFromRemote(remote(), 'acme-mail')
    expect(toConversationProviderCreateBody({ ...custom, id: undefined }, 'app-1')).toEqual({
      name: 'Acme Mail',
      type: 'Email',
      deliveryUrl: 'https://acme.example.com/mail',
      isCustom: true,
      oAuthClient: 'app-1',
      alias: 'Acme',
      showChannel: { fieldType: 'StandardField', fieldKey: 'email' }
    })
    expect(toConversationProviderUpdateBody({ ...custom, alias: undefined, alwaysShow: true })).toEqual({
      name: 'Acme Mail',
      deliveryUrl: 'https://acme.example.com/mail',
      alias: '',
      icon: '',
      showChannel: { fieldType: 'ShowAlways' }
    })
    const sms = { key: 'sms', name: 'SMS', type: 'SMS', deliveryUrl: 'https://acme.example.com', isCustom: true }
    expect(toConversationProviderCreateBody(sms, 'app-1').showChannel).toEqual({
      fieldType: 'StandardField',
      fieldKey: 'phone'
    })
    const standard = { ...sms, isCustom: false }
    expect(toConversationProviderCreateBody(standard, 'app-1')).not.toHaveProperty('showChannel')
    expect(toConversationProviderUpdateBody(standard)).toEqual({ name: 'SMS', deliveryUrl: 'https://acme.example.com' })
  })
})

describe('input trimming', () => {
  it('trims every typed value and drops blank optional ones', () => {
    expect(
      createConversationProviderScaffold(
        {
          name: '  Acme Mail \n',
          type: 'Email',
          deliveryUrl: ' https://acme.example.com/mail\t',
          isCustom: true,
          alias: '   ',
          icon: ' https://cdn.example.com/a.png ',
          key: ' acme '
        },
        new Set()
      )
    ).toEqual({
      key: 'acme',
      name: 'Acme Mail',
      type: 'Email',
      deliveryUrl: 'https://acme.example.com/mail',
      isCustom: true,
      icon: 'https://cdn.example.com/a.png',
      alwaysShow: false
    })
  })

  it('derives the filename from the trimmed name and refuses a taken or invalid one', () => {
    expect(createConversationProviderScaffold(scaffold('  Acme SMS  '), new Set()).key).toBe('acme-sms')
    expect(() => createConversationProviderScaffold(scaffold('Acme', 'acme'), new Set(['acme']))).toThrow(
      'A provider file named acme.json already exists.'
    )
    expect(() => createConversationProviderScaffold(scaffold('Acme', 'Acme_1'), new Set())).toThrow(
      /^Provider filename "Acme_1" must use lowercase letters/
    )
  })

  it('trims hand-edited and portal values the same way', () => {
    expect(
      normalizeConversationProvider({
        key: 'a',
        name: ' Acme ',
        type: 'SMS',
        deliveryUrl: 'https://acme.example.com/sms ',
        isCustom: true,
        alias: ' Acme ',
        icon: ' '
      })
    ).toEqual({
      key: 'a',
      name: 'Acme',
      type: 'SMS',
      deliveryUrl: 'https://acme.example.com/sms',
      isCustom: true,
      alias: 'Acme',
      alwaysShow: false
    })
    expect(definitionFromRemote(remote({ name: 'Acme Mail ', alias: ' Acme' }), 'a')).toMatchObject({
      name: 'Acme Mail',
      alias: 'Acme'
    })
  })
})

function scaffold(name: string, key?: string) {
  return { name, type: 'SMS', deliveryUrl: 'https://acme.example.com/sms', isCustom: false, ...(key ? { key } : {}) }
}
