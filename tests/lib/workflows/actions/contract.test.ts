import { describe, expect, it } from 'vitest'

import {
  unsupportedWorkflowActionInputProperties,
  workflowActionPrerequisiteErrors,
  WORKFLOW_ACTION_REQUIRED_SCOPE
} from '../../../../src/lib/workflows/actions/contract.js'

describe('workflow action input properties by field type', () => {
  it('lists the properties each field type does not support', () => {
    const optionSources = ['options', 'mappedTo', 'fetchOptions']
    expect(unsupportedWorkflowActionInputProperties('DYNAMIC')).toEqual(['value', 'validations', ...optionSources])
    expect(unsupportedWorkflowActionInputProperties('attachment')).toEqual(['value', ...optionSources])
    expect(unsupportedWorkflowActionInputProperties('custom-html')).toEqual(['validations', ...optionSources])
    expect(unsupportedWorkflowActionInputProperties('string')).toEqual(optionSources)
    expect(unsupportedWorkflowActionInputProperties('select_with_pagination')).toEqual(optionSources)
    for (const fieldType of ['select', 'multiselect', 'radio']) {
      expect(unsupportedWorkflowActionInputProperties(fieldType)).toEqual([])
    }
  })

  it('lists nothing for a field type it does not know', () => {
    expect(unsupportedWorkflowActionInputProperties('future-type')).toEqual([])
    expect(unsupportedWorkflowActionInputProperties(undefined)).toEqual([])
  })
})

describe('workflow action app prerequisites', () => {
  it('requires the discovery scope only when the app contains workflow actions', () => {
    expect(workflowActionPrerequisiteErrors([], 0)).toEqual([])
    expect(workflowActionPrerequisiteErrors([WORKFLOW_ACTION_REQUIRED_SCOPE], 1)).toEqual([])
    expect(workflowActionPrerequisiteErrors(['contacts.readonly'], 1)).toEqual([
      'ghl-app.json.oauth.allowedScopes or oauth.optionalScopes must include "workflows.readonly" before workflow actions can be pushed or published.'
    ])
  })
})
