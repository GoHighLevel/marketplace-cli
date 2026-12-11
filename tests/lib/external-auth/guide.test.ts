import { describe, expect, it } from 'vitest'

import { buildExternalAuthGuide } from '../../../src/lib/external-auth/guide.js'
import { validateExternalAuthManifest } from '../../../src/lib/external-auth/schema.js'

const PULLED_IDENTIFIERS = { schemaVersion: 1, appId: 'app-1', versionId: 'version-1' }

function jsonExamples(markdown: string): Array<Record<string, unknown>> {
  return [...markdown.matchAll(/```json\n([\s\S]*?)```/g)].map(match => JSON.parse(match[1]) as Record<string, unknown>)
}

describe('external auth guide', () => {
  it('ships a Basic and an OAuth 2 example that pass validation once the pulled identifiers are kept', () => {
    const examples = jsonExamples(buildExternalAuthGuide())
    expect(examples.map(example => example.type)).toEqual(['basic', 'oauth2'])
    for (const example of examples) {
      expect(validateExternalAuthManifest({ ...PULLED_IDENTIFIERS, ...example })).toEqual([])
    }
  })
})
