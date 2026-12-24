import { describe, expect, it } from 'vitest'

import {
  assertPublished,
  endpointPageVersion,
  isEndpointPage,
  parseApiVersions
} from '../../../src/lib/docs/versions.js'
import { API_VERSIONS_TEXT, DOCS } from '../../helpers/docs-fetch.js'

const versions = parseApiVersions(API_VERSIONS_TEXT)

describe('API versions', () => {
  it('lists each published version once, newest first, with the latest', () => {
    expect(versions).toEqual({ latest: 'v4', published: ['v4', 'v3', '2021-07-28'] })
  })

  it('takes the first version as latest when none is marked', () => {
    expect(parseApiVersions(`- [v5 index](${DOCS}/llms/v5/llms.txt): x`)).toEqual({ latest: 'v5', published: ['v5'] })
  })

  it('refuses an index without versions and an unpublished version', () => {
    expect(() => parseApiVersions('# HighLevel API')).toThrow('lists no API versions')
    expect(() => assertPublished('v9', versions)).toThrow('Published versions: v4, v3, 2021-07-28.')
    expect(() => assertPublished('v3', versions)).not.toThrow()
  })

  it('reads the version of an endpoint page from its URL', () => {
    expect(endpointPageVersion(`${DOCS}/ghl/contacts/get-contact.md`, versions)).toBe('v4')
    expect(endpointPageVersion(`${DOCS}/v3/ghl/contacts/get-contact.md`, versions)).toBe('v3')
    expect(endpointPageVersion(`${DOCS}/v1/ghl/contacts/get-contact.md`, versions)).toBeUndefined()
    expect(endpointPageVersion(`${DOCS}/oauth/Billing.md`, versions)).toBeUndefined()
    expect(isEndpointPage('ghl-cli:schema/app')).toBe(false)
  })
})
