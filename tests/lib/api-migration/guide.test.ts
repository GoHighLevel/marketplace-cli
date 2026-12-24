import { describe, expect, it } from 'vitest'

import { parseMigrationGuide } from '../../../src/lib/api-migration/guide.js'
import { MIGRATION_GUIDE_TEXT } from '../../helpers/migration-docs.js'

const guide = parseMigrationGuide(MIGRATION_GUIDE_TEXT)

describe('parseMigrationGuide', () => {
  it('reads the versions and every renamed endpoint, whatever its parameters are called', () => {
    expect(guide).toMatchObject({ from: 'v3', to: 'v4' })
    expect(Object.fromEntries(guide?.replacements ?? [])).toEqual({
      'PUT /contacts/{}': { method: 'PATCH', path: '/contacts/{contactId}' },
      'POST /contacts/{}/notes': { method: 'POST', path: '/notes/' }
    })
  })

  it('ties each section to its endpoints, leaving out example requests and rename tables', () => {
    expect(guide?.sections.map(({ anchor, kind, endpoints }) => [anchor, kind, [...endpoints]])).toEqual([
      ['patch-contactscontactid', 'change', ['PATCH /contacts/{}']],
      ['error-format', 'error', []],
      ['contact-not-found', 'error', []],
      ['endpoints-with-a-request-body-change', 'change', ['POST /notes']],
      ['error-format-1', 'error', []]
    ])
    expect(guide?.sections[2].pathParameter).toBe('{contactId}')
  })

  it('ignores a page that is not a migration guide', () => {
    expect(parseMigrationGuide('# Changelog\n\n## Contacts')).toBeUndefined()
  })
})
