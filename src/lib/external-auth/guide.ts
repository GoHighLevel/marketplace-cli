export const EXTERNAL_AUTH_GUIDE_FILENAME = 'HIGHLEVEL_EXTERNAL_AUTH.md'

export function buildExternalAuthGuide(): string {
  return `# HighLevel External Authentication

External authentication lets installers connect the app to your own API: either with credentials they enter (Basic) or through your OAuth 2 provider. Edit \`config.json\`, validate it, inspect the diff, push it, and test the saved portal configuration:

\`\`\`sh
ghl app external-auth validate
ghl app external-auth diff
ghl app external-auth push
ghl app external-auth test --input-file ./external-auth-test.json
\`\`\`

Through the MCP server, use check-workspace, push-workspace, and test-external-auth instead.

The manifest covers the portal's three-step flow: authentication type selection, complete Basic or OAuth 2 configuration, and a live authentication test. Keep \`basic\` only for \`type: "basic"\` and \`oauth2\` only for \`type: "oauth2"\`. Keep \`schemaVersion\`, \`appId\`, and \`versionId\` as pulled, and retain the generated \`$schema\` reference for editor validation; run \`ghl app types\` or pull again to regenerate the schema.

## Secrets

Never put credentials in this file. OAuth client IDs and client secrets must use \`\${env:GHL_NAME}\` for a value read from the environment at push time (only variables named GHL_* resolve), or \`\${remote}\` to preserve the current portal value. Pull replaces credential and secret-bearing values with \`\${remote}\`; neither this file nor \`.ghl/external-auth-state.json\` stores decrypted credentials.

\`\${env:GHL_NAME}\` is accepted only in secret-bearing positions: OAuth client credentials, password-type field defaults, and headers, parameters, or body entries whose key names a token, secret, password, authorization, or API key. Set the variable where the push runs (your shell for \`ghl\`, or the MCP server's \`env\` in the client configuration); the push lists every variable and the host it reaches before anything is sent.

## Requests and templates

Every request has \`url\`, \`method\`, \`urlParams\`, \`headers\`, and \`body\`. URLs must target public HTTP(S) hosts. Supported provider templates include \`{{userData.fieldKey}}\` (a value the installer entered), \`{{externalApp.clientId}}\`, \`{{externalApp.clientSecret}}\`, \`{{externalApp.scope}}\`, and \`{{bundle.*}}\` values the portal supplies during OAuth: \`state\`, \`redirectUrl\`, \`code\`, \`accessToken\`, and \`refreshToken\`. Every \`userData\` reference must match a configured field. Keys such as \`Authorization\`, \`X-Api-Key\`, or \`client_secret\` must hold a \`{{template}}\`, \`\${env:GHL_NAME}\`, or \`\${remote}\` value, never a literal. Up to three fields; a field \`key\` starts with a letter and uses letters, numbers, dots, underscores, or hyphens.

Basic authentication supports up to three installation fields and optional Who Am I account mapping. OAuth 2 supports authorization, access-token, refresh-token, long-lived-token, test, user-info, PKCE, global or region-specific redirect URIs, scopes, multi-auth, and Code Mode configuration. A Code Mode step with \`enabled: true\` replaces its corresponding form request.

\`requestConfig\` is the test request: the portal sends it with the installer's credentials or the access token and reports the response. \`capabilities.hasWhoAmIApi\` maps the response of \`accountInfoConfig\` (Basic) or \`userInfoConfig\` (OAuth 2) to an account id, name, and email; \`multiAuthEnabled\` lets one sub-account connect several accounts. \`accountInfoMapping\` (Basic) and \`userInfoMapping\` (OAuth 2) name the response fields that hold the account \`id\` (required) and its \`name\` or \`email\`, for example \`{ "id": "sub", "name": "name", "email": "email" }\`.

The \`updateAllRefreshTokens\` option matches the portal's internal-only refresh-token sharing control. The API permits enabling it only for authorized HighLevel internal developer accounts.

## Minimal examples

Edit the pulled file in place; the examples show only the fields to set.

Basic: the installer enters an API key, and the test request proves it works.

\`\`\`json
{
  "enabled": true,
  "updateAllRefreshTokens": false,
  "type": "basic",
  "fields": [
    {
      "key": "apiKey",
      "label": "API key",
      "required": true,
      "type": "password",
      "helpText": "Settings > API keys in your Example account",
      "defaultValue": "",
      "toBeShownForAgencyInstallation": true
    }
  ],
  "requestConfig": {
    "url": "https://api.example.com/v1/me",
    "method": "GET",
    "urlParams": [],
    "headers": [{ "key": "Authorization", "value": "Bearer {{userData.apiKey}}" }],
    "body": []
  },
  "capabilities": { "hasWhoAmIApi": false, "multiAuthEnabled": false },
  "basic": { "accountInfoSameAsRequestConfig": true }
}
\`\`\`

OAuth 2 (authorization code): the portal adds \`{{bundle.state}}\` and \`{{bundle.redirectUrl}}\` to the authorization request and exchanges \`{{bundle.code}}\` at the token URL. Set \`EXAMPLE_CLIENT_ID\` and \`EXAMPLE_CLIENT_SECRET\` in the environment before pushing. With \`pkceEnabled: true\` the client secret may stay empty. Register the HighLevel callback with the provider: it is the \`{{bundle.redirectUrl}}\` value, shown as \`redirect_uri\` in the authorization URL the test prints.

\`\`\`json
{
  "enabled": true,
  "updateAllRefreshTokens": false,
  "type": "oauth2",
  "fields": [],
  "requestConfig": {
    "url": "https://api.example.com/v1/me",
    "method": "GET",
    "urlParams": [],
    "headers": [{ "key": "Authorization", "value": "Bearer {{bundle.accessToken}}" }],
    "body": []
  },
  "capabilities": { "hasWhoAmIApi": false, "multiAuthEnabled": false },
  "oauth2": {
    "externalAppName": "Example",
    "clientId": "\${env:GHL_EXAMPLE_CLIENT_ID}",
    "clientSecret": "\${env:GHL_EXAMPLE_CLIENT_SECRET}",
    "scopes": "read write",
    "pkceEnabled": false,
    "singleRedirectUriEnabled": false,
    "authorizationUrlConfig": {
      "url": "https://example.com/oauth/authorize",
      "method": "GET",
      "urlParams": [
        { "key": "client_id", "value": "{{externalApp.clientId}}" },
        { "key": "scope", "value": "{{externalApp.scope}}" },
        { "key": "response_type", "value": "code" },
        { "key": "state", "value": "{{bundle.state}}" },
        { "key": "redirect_uri", "value": "{{bundle.redirectUrl}}" }
      ],
      "headers": [],
      "body": []
    },
    "accessTokenConfig": {
      "url": "https://example.com/oauth/token",
      "method": "POST",
      "urlParams": [],
      "headers": [{ "key": "content-type", "value": "application/x-www-form-urlencoded" }],
      "body": [
        { "key": "client_id", "value": "{{externalApp.clientId}}" },
        { "key": "client_secret", "value": "{{externalApp.clientSecret}}" },
        { "key": "code", "value": "{{bundle.code}}" },
        { "key": "redirect_uri", "value": "{{bundle.redirectUrl}}" },
        { "key": "grant_type", "value": "authorization_code" }
      ]
    },
    "refreshTokenConfig": {
      "url": "https://example.com/oauth/token",
      "method": "POST",
      "urlParams": [],
      "headers": [{ "key": "content-type", "value": "application/x-www-form-urlencoded" }],
      "body": [
        { "key": "client_id", "value": "{{externalApp.clientId}}" },
        { "key": "client_secret", "value": "{{externalApp.clientSecret}}" },
        { "key": "refresh_token", "value": "{{bundle.refreshToken}}" },
        { "key": "grant_type", "value": "refresh_token" }
      ]
    },
    "isAutoRefreshTokenEnabled": true,
    "userInfoSameAsRequestConfig": true
  }
}
\`\`\`

## Conflict safety

Pull before editing. Push performs a three-way comparison against the private baseline and current portal state. It stops on overlapping portal edits and only changes draft versions. Published capability locks for Who Am I, multi-auth, and the authentication type are enforced locally before any update.
`
}
