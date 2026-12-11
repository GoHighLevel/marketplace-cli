import {
  HEADER_NAME_PATTERN,
  MAX_URL_LENGTH,
  RESOURCE_IDENTIFIER_PATTERN,
  arrayOf,
  booleanValue,
  nonBlankString,
  object,
  reference,
  rootSchema,
  stringValue,
  type JsonSchema
} from './builders.js'

const MAX_AUTH_FIELDS = 3
const MAX_REQUEST_ENTRIES = 100
const FIELD_KEY_PATTERN = '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'
const SECRET_REFERENCE_PATTERN = '^(?:$|\\$\\{remote\\}|\\$\\{env:[A-Z_][A-Z0-9_]*\\})$'

const keyValue = object(
  {
    key: nonBlankString({ description: 'Request parameter name.' }),
    value: stringValue({ description: 'Literal, template, or secret reference used as the request value.' })
  },
  ['key', 'value']
)

const header = object(
  {
    key: nonBlankString({ pattern: HEADER_NAME_PATTERN, description: 'Valid HTTP header name.' }),
    value: stringValue({ description: 'Literal, template, or secret reference used as the header value.' })
  },
  ['key', 'value']
)

const requestConfig: JsonSchema = {
  ...object(
    {
      url: stringValue({
        maxLength: MAX_URL_LENGTH,
        description: 'Public HTTP(S) provider URL. Templates and secret references are validated by the CLI.'
      }),
      method: {
        enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'],
        description: 'HTTP method used for this provider request.'
      },
      urlParams: arrayOf(reference('keyValue'), {
        maxItems: MAX_REQUEST_ENTRIES,
        description: 'Query parameters. Sensitive values must use secret references.'
      }),
      headers: arrayOf(reference('header'), {
        maxItems: MAX_REQUEST_ENTRIES,
        description: 'Request headers. Sensitive values must use secret references.'
      }),
      body: arrayOf(reference('keyValue'), {
        maxItems: MAX_REQUEST_ENTRIES,
        description: 'Request body entries. GET and HEAD requests cannot contain body entries.'
      })
    },
    ['url', 'method', 'urlParams', 'headers', 'body']
  ),
  description:
    'Provider request configuration. The CLI additionally validates templates, public URLs, unique names, and secrets.',
  allOf: [
    {
      if: { properties: { method: { enum: ['GET', 'HEAD'] } }, required: ['method'] },
      then: { properties: { body: { maxItems: 0 } } }
    }
  ]
}

const authField = object(
  {
    key: nonBlankString({
      maxLength: 64,
      pattern: FIELD_KEY_PATTERN,
      description: 'Stable installation-field key used by userData templates.'
    }),
    label: nonBlankString({ description: 'Human-readable installation-field label.' }),
    required: booleanValue({ description: 'Whether installers must provide this field.' }),
    type: { enum: ['text', 'password'], description: 'Visible text or masked password input.' },
    helpText: stringValue({ description: 'Optional safe guidance shown to installers.' }),
    defaultValue: stringValue({
      description: 'Optional default. Password and secret-bearing fields must use a secret reference.'
    }),
    toBeShownForAgencyInstallation: booleanValue({
      description: 'Whether the field is shown during agency installation.'
    })
  },
  ['key', 'label', 'required', 'type', 'helpText', 'defaultValue', 'toBeShownForAgencyInstallation']
)

const identityMapping = object(
  {
    id: stringValue({ description: 'Provider response path containing the stable account id.' }),
    name: stringValue({ description: 'Provider response path containing the account display name.' }),
    email: stringValue({ description: 'Provider response path containing the account email.' })
  },
  ['id', 'name', 'email']
)

const capabilities = object(
  {
    hasWhoAmIApi: booleanValue({ description: 'Whether provider identity lookup is enabled.' }),
    multiAuthEnabled: booleanValue({ description: 'Whether installers may connect multiple provider accounts.' })
  },
  ['hasWhoAmIApi', 'multiAuthEnabled']
)

const basicConfig = object(
  {
    accountInfoSameAsRequestConfig: booleanValue({
      description: 'Whether account identity uses the primary verification request.'
    }),
    accountInfoConfig: reference('requestConfig'),
    accountInfoMapping: reference('identityMapping')
  },
  ['accountInfoSameAsRequestConfig']
)

const codeModeStep = object(
  {
    enabled: booleanValue({ description: 'Whether code replaces the corresponding form request.' }),
    code: stringValue({ description: 'Provider request code validated for syntax and byte size by the CLI.' })
  },
  ['enabled', 'code']
)

const codeMode = object({
  authorizationUrl: reference('codeModeStep'),
  accessTokenRequest: reference('codeModeStep'),
  refreshTokenRequest: reference('codeModeStep'),
  testRequest: reference('codeModeStep'),
  userInfoRequest: reference('codeModeStep')
})

const credentialReference = stringValue({
  pattern: SECRET_REFERENCE_PATTERN,
  description: 'Empty, ${remote}, or an uppercase ${env:VARIABLE_NAME} reference. Plaintext credentials are rejected.'
})

const oauth2Config = object(
  {
    externalAppName: stringValue({ description: 'Provider application display name.' }),
    clientId: credentialReference,
    clientSecret: credentialReference,
    scopes: stringValue({ description: 'Provider OAuth scopes.' }),
    pkceEnabled: booleanValue({ description: 'Whether the provider uses PKCE.' }),
    singleRedirectUriEnabled: booleanValue({
      description: 'Whether the provider uses the single global OAuth redirect URI instead of region-specific URIs.'
    }),
    authorizationUrlConfig: reference('requestConfig'),
    accessTokenConfig: reference('requestConfig'),
    longLivedAccessTokenConfig: reference('requestConfig'),
    refreshTokenConfig: reference('requestConfig'),
    isAutoRefreshTokenEnabled: booleanValue({ description: 'Whether access tokens refresh automatically.' }),
    userInfoSameAsRequestConfig: booleanValue({
      description: 'Whether identity lookup uses the primary test request.'
    }),
    userInfoConfig: reference('requestConfig'),
    userInfoMapping: reference('identityMapping'),
    codeMode: reference('codeMode')
  },
  [
    'externalAppName',
    'clientId',
    'clientSecret',
    'scopes',
    'pkceEnabled',
    'authorizationUrlConfig',
    'accessTokenConfig',
    'isAutoRefreshTokenEnabled',
    'userInfoSameAsRequestConfig'
  ]
)

export const externalAuthSchema: JsonSchema = {
  ...rootSchema(
    'external-auth',
    'HighLevel External Authentication',
    {
      schemaVersion: { const: 1, description: 'Generated external-auth manifest schema version.' },
      appId: nonBlankString({
        pattern: RESOURCE_IDENTIFIER_PATTERN,
        description: 'HighLevel app identifier associated with this configuration.'
      }),
      versionId: nonBlankString({
        pattern: RESOURCE_IDENTIFIER_PATTERN,
        description: 'HighLevel app-version identifier associated with this configuration.'
      }),
      enabled: booleanValue({ description: 'Whether external authentication is enabled for this version.' }),
      updateAllRefreshTokens: booleanValue({
        description: 'Whether existing OAuth installations receive refreshed provider configuration.'
      }),
      type: { enum: ['basic', 'oauth2'], description: 'Basic or OAuth 2 provider authentication.' },
      fields: arrayOf(reference('authField'), {
        maxItems: MAX_AUTH_FIELDS,
        description: `Up to ${MAX_AUTH_FIELDS} installation fields shown when connecting the provider.`
      }),
      requestConfig: reference('requestConfig'),
      accountDataUri: stringValue({
        maxLength: MAX_URL_LENGTH,
        description: 'Optional public account-data URL or provider template.'
      }),
      capabilities: reference('capabilities'),
      basic: reference('basicConfig'),
      oauth2: reference('oauth2Config')
    },
    [
      'schemaVersion',
      'appId',
      'versionId',
      'enabled',
      'updateAllRefreshTokens',
      'type',
      'fields',
      'requestConfig',
      'capabilities'
    ],
    {
      keyValue,
      header,
      requestConfig,
      authField,
      identityMapping,
      capabilities,
      basicConfig,
      codeModeStep,
      codeMode,
      oauth2Config
    }
  ),
  allOf: [
    {
      if: { properties: { type: { const: 'basic' } }, required: ['type'] },
      then: { required: ['basic'], not: { required: ['oauth2'] } }
    },
    {
      if: { properties: { type: { const: 'oauth2' } }, required: ['type'] },
      then: { required: ['oauth2'], not: { required: ['basic'] } }
    },
    {
      if: {
        properties: { enabled: { const: true }, type: { const: 'basic' } },
        required: ['enabled', 'type']
      },
      then: {
        properties: {
          fields: {
            minItems: 1,
            contains: { type: 'object', properties: { required: { const: true } }, required: ['required'] }
          }
        }
      }
    }
  ]
}
