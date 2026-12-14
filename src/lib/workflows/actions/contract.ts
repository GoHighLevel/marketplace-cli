export const WORKFLOW_ACTION_INTERNAL_REFERENCES = [
  'COUNTRIES',
  'CAMPAIGNS',
  'TAGS',
  'PIPELINES',
  'FORMS',
  'SURVEYS',
  'LINKS',
  'FUNNELS',
  'GLOBAL_PRODUCTS',
  'USERS',
  'CALENDARS',
  'TEAMS',
  'MEMBERSHIP_PRODUCTS',
  'MEMBERSHIP_CATEGORIES',
  'MEMBERSHIP_LESSONS',
  'MEMBERSHIP_OFFERS',
  'WORKFLOWS',
  'PHONE_NUMBERS',
  'NUMBER_POOL',
  'AFFILIATES',
  'TIKTOK_POSTS'
] as const

export const WORKFLOW_ACTION_FIELD_TYPES = [
  'DYNAMIC',
  'attachment',
  'checkbox',
  'custom-html',
  'date',
  'date-time',
  'duration-picker',
  'fieldSet',
  'hidden',
  'key-value',
  'multiselect',
  'multiselect_with_pagination',
  'numerical',
  'phone',
  'radio',
  'rich-text',
  'select',
  'select_with_pagination',
  'string',
  'tags',
  'textarea',
  'toggle'
] as const

export const WORKFLOW_ACTION_FIELD_TYPES_WITHOUT_VALUE: readonly string[] = ['attachment', 'DYNAMIC']

export const WORKFLOW_ACTION_FIELD_TYPES_WITHOUT_VALIDATIONS: readonly string[] = ['DYNAMIC', 'custom-html']

export const WORKFLOW_ACTION_OPTION_FIELD_TYPES: readonly string[] = ['select', 'multiselect', 'radio']

export const WORKFLOW_ACTION_OPTION_SOURCES: readonly string[] = ['options', 'mappedTo', 'fetchOptions']

/* The input properties a field type does not support. The developer portal
   hides their form controls for that type but still saves what they held, so
   a pull drops them instead of failing validation. */
export function unsupportedWorkflowActionInputProperties(fieldType: unknown): readonly string[] {
  if (typeof fieldType !== 'string' || !(WORKFLOW_ACTION_FIELD_TYPES as readonly string[]).includes(fieldType)) {
    return []
  }
  return [
    ...(WORKFLOW_ACTION_FIELD_TYPES_WITHOUT_VALUE.includes(fieldType) ? ['value'] : []),
    ...(WORKFLOW_ACTION_FIELD_TYPES_WITHOUT_VALIDATIONS.includes(fieldType) ? ['validations'] : []),
    ...(WORKFLOW_ACTION_OPTION_FIELD_TYPES.includes(fieldType) ? [] : WORKFLOW_ACTION_OPTION_SOURCES)
  ]
}

export const WORKFLOW_ACTION_REQUIRED_SCOPE = 'workflows.readonly'

export function workflowActionPrerequisiteErrors(allowedScopes: readonly string[], actionCount: number): string[] {
  if (actionCount === 0 || allowedScopes.includes(WORKFLOW_ACTION_REQUIRED_SCOPE)) return []
  return [
    `ghl-app.json.oauth.allowedScopes or oauth.optionalScopes must include "${WORKFLOW_ACTION_REQUIRED_SCOPE}" ` +
      'before workflow actions can be pushed or published.'
  ]
}
