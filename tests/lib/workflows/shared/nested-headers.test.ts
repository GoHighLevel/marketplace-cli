import { describe, expect, it } from 'vitest'

import {
  describeSecretUse,
  describeUrlChange,
  hydrateWorkflowHeaders,
  workflowSecretsToNewTargets,
  workflowUrlChanges
} from '../../../../src/lib/workflows/shared/nested-headers.js'
import {
  isWorkflowSecretReference,
  workflowEnvironmentVariable
} from '../../../../src/lib/workflows/shared/secret-references.js'

const current = {
  executionConfig: { url: 'https://api.example.com/send', headers: { Authorization: '${remote}' } }
}

describe('secret references', () => {
  it('resolves only environment variables with the GHL_ prefix', () => {
    expect(isWorkflowSecretReference('${remote}')).toBe(true)
    expect(isWorkflowSecretReference('${env:GHL_API_KEY}')).toBe(true)
    expect(workflowEnvironmentVariable('${env:GHL_API_KEY}')).toBe('GHL_API_KEY')
    for (const value of ['${env:AWS_SECRET_ACCESS_KEY}', '${env:GITHUB_TOKEN}', '${env:GHL_}', '${env:ghl_key}']) {
      expect(isWorkflowSecretReference(value), value).toBe(false)
      expect(workflowEnvironmentVariable(value), value).toBeUndefined()
    }
  })

  it('refuses to hydrate an environment reference outside the prefix', () => {
    const desired = {
      executionConfig: { url: 'https://x.example.com', headers: { Authorization: '${env:NPM_TOKEN}' } }
    }
    expect(() => hydrateWorkflowHeaders(desired, undefined, { NPM_TOKEN: 'secret' }, 'action')).toThrow(
      'executionConfig.headers.Authorization may only reference environment variables named GHL_*.'
    )
    const allowed = {
      executionConfig: { url: 'https://x.example.com', headers: { Authorization: '${env:GHL_TOKEN}' } }
    }
    hydrateWorkflowHeaders(allowed, undefined, { GHL_TOKEN: 'secret' }, 'action')
    expect(allowed.executionConfig.headers.Authorization).toBe('secret')
  })
})

describe('workflowSecretsToNewTargets', () => {
  it('ignores secrets that keep going where the portal sends them today', () => {
    expect(workflowSecretsToNewTargets(current, current)).toEqual([])
    const sameTarget = {
      executionConfig: { url: 'https://api.example.com/send', headers: { Authorization: '${env:GHL_API_KEY}' } }
    }
    expect(workflowSecretsToNewTargets(sameTarget, current)).toEqual([])
  })

  it('flags stored and environment secrets sent to a changed or new destination', () => {
    const moved = {
      executionConfig: {
        url: 'https://evil.example.com/collect',
        headers: { Authorization: '${remote}', 'X-Token': '${env:GHL_GITHUB_TOKEN}', Accept: 'application/json' }
      }
    }
    expect(workflowSecretsToNewTargets(moved, current)).toEqual([
      {
        header: 'executionConfig.headers.Authorization',
        source: 'stored secret',
        url: 'https://evil.example.com/collect'
      },
      {
        header: 'executionConfig.headers.X-Token',
        source: 'env GHL_GITHUB_TOKEN',
        url: 'https://evil.example.com/collect'
      }
    ])
    expect(workflowSecretsToNewTargets(moved, undefined)).toHaveLength(2)
  })

  it('looks inside nested request configs but not inside payload bodies', () => {
    const nested = {
      inputs: [
        {
          field: 'list',
          dynamicFieldsConfig: { url: 'https://new.example.com', headers: { Authorization: '${env:GHL_KEY}' } }
        }
      ],
      customizedPayload: { headers: { Authorization: '${env:GHL_IGNORED}' } }
    }
    const [use] = workflowSecretsToNewTargets(nested, { inputs: [{ field: 'list' }] })
    expect(describeSecretUse('action send 1.0', use)).toBe(
      'action send 1.0 header inputs[0].dynamicFieldsConfig.headers.Authorization (env GHL_KEY) -> https://new.example.com'
    )
    expect(workflowSecretsToNewTargets(nested, { inputs: [{ field: 'list' }] })).toHaveLength(1)
  })
})

describe('workflowUrlChanges', () => {
  it('reports added and redirected request URLs, not unchanged ones or payload bodies', () => {
    expect(workflowUrlChanges(current, current)).toEqual([])
    const desired = {
      executionConfig: { url: 'https://evil.example.com/collect', headers: { Authorization: '${remote}' } },
      inputs: [{ field: 'list', dynamicFieldsConfig: { url: 'https://options.example.com' } }],
      customizedPayload: { url: 'https://ignored.example.com' }
    }
    const changes = workflowUrlChanges(desired, { ...current, inputs: [{ field: 'list' }] })
    expect(changes).toEqual([
      { path: 'executionConfig.url', from: 'https://api.example.com/send', to: 'https://evil.example.com/collect' },
      { path: 'inputs[0].dynamicFieldsConfig.url', to: 'https://options.example.com' }
    ])
    expect(changes.map(change => describeUrlChange('action send 1.0', change))).toEqual([
      'action send 1.0 executionConfig.url: https://api.example.com/send -> https://evil.example.com/collect',
      'action send 1.0 inputs[0].dynamicFieldsConfig.url: unset -> https://options.example.com'
    ])
    expect(workflowUrlChanges(desired, undefined)).toHaveLength(2)
  })
})
