import { API_VERSIONS, API_VERSIONS_TEXT, DOCS, type FakeResponse, GUIDES, GUIDES_TEXT } from './docs-fetch.js'

interface FixtureEndpoint {
  service: string
  page: string
  request: string
  /* The reference text after the request line. */
  details?: string
}

const auth = (scope: string) => `Auth: Sub-Account token: OAuth access token. Scopes: ${scope}`

const V4: FixtureEndpoint[] = [
  {
    service: 'contacts',
    page: 'get-contact',
    request: 'GET /contacts/{contactId}',
    details: auth('contacts.readonly')
  },
  {
    service: 'contacts',
    page: 'patch-contact',
    request: 'PATCH /contacts/{contactId}',
    details: auth('contacts.write')
  },
  {
    service: 'notes',
    page: 'create-note',
    request: 'POST /notes/',
    details: `Auth (any one of):\n- Agency token: OAuth access token. Scopes: notes.write\n- Sub-Account token: OAuth access token. Scopes: notes.write`
  },
  {
    service: 'opportunities',
    page: 'get-pipelines',
    request: 'GET /opportunities/pipelines',
    details: `${auth('opportunities.readonly')}\n\nQuery parameters:\n- limit number - Page size`
  },
  { service: 'oauth', page: 'get-location-token', request: 'POST /oauth/location-token' }
]

const V3: FixtureEndpoint[] = [
  V4[0],
  {
    service: 'contacts',
    page: 'update-contact',
    request: 'PUT /contacts/{contactId}',
    details: auth('contacts.write')
  },
  { service: 'contacts', page: 'create-contact-note', request: 'POST /contacts/{contactId}/notes' },
  {
    service: 'opportunities',
    page: 'get-pipelines',
    request: 'GET /opportunities/pipelines',
    details: `${auth('opportunities.readonly')}\n\nQuery parameters:\n- locationId* string - Location`
  },
  { service: 'emails', page: 'list-templates', request: 'GET /emails/locations/{locationId}/templates' }
]

const DATED: FixtureEndpoint[] = [
  ...V3,
  { service: 'oauth', page: 'get-location-token', request: 'POST /oauth/locationToken' },
  {
    service: 'contacts',
    page: 'get-contacts',
    request: 'GET /contacts/',
    details: 'DEPRECATED.\n\nThis endpoint is deprecated. Please use the Search Contacts endpoint instead.'
  }
]

export const MIGRATION_GUIDE_TEXT = `# Migration guide: v3 to v4

## Before you start

Send \`Version: v4\`.

## Contacts

### Renamed endpoints

| v3 | v4 |
|---|---|
| \`PUT /contacts/{contactId}\` | \`PATCH /contacts/{contactId}\` |

#### Contact notes

| v3 | v4 |
|---|---|
| \`POST /contacts/{contactId}/notes\` | \`POST /notes/\` |

### Changes by endpoint

#### \`PATCH /contacts/{contactId}\`

Breaking

- \`gender\` is removed.

v3:

\`\`\`text
PUT /contacts/abc123
\`\`\`

### Error changes for all endpoints

#### Error format

This applies to every Contacts endpoint.

- \`error\` is now an object.

#### Contact not found

This applies to every endpoint with \`{contactId}\` in its path.

- The status is now \`404\`.

## Notes

### Changes by endpoint

#### Endpoints with a request body change

These endpoints have the same change:

- \`POST /notes/\`

**Request body**

- \`relations\` is added.

### Error changes for all endpoints

#### Error format

This applies to every Notes endpoint.
`

const pageUrl = (version: string, { service, page }: FixtureEndpoint) =>
  `${DOCS}/${version === 'v4' ? '' : `${version}/`}ghl/${service}/${page}.md`

function versionRoutes(version: string, endpoints: readonly FixtureEndpoint[]): Record<string, FakeResponse> {
  const services = [...new Set(endpoints.map(endpoint => endpoint.service))]
  const inService = (service: string) => endpoints.filter(endpoint => endpoint.service === service)
  const index = services.map(service =>
    [
      `## ${service}`,
      `- [${service}: all ${inService(service).length} endpoints, compact](${DOCS}/llms/${version}/${service}.md): ${service}`,
      ...inService(service).map(
        endpoint => `- [${endpoint.page}](${pageUrl(version, endpoint)}): ${endpoint.request} - ${endpoint.page}`
      )
    ].join('\n')
  )
  const references = services.map(service => [
    `${DOCS}/llms/${version}/${service}.md`,
    {
      body: inService(service)
        .map(
          endpoint =>
            `### ${endpoint.page}\n${endpoint.request}\nDocs: x | Markdown: ${pageUrl(version, endpoint)}\n\n${endpoint.details ?? ''}\n`
        )
        .join('\n')
    }
  ])
  return {
    [`${DOCS}/llms/${version}/llms.txt`]: { body: `# HighLevel API ${version}\n\n${index.join('\n\n')}\n` },
    ...Object.fromEntries(references)
  }
}

/* Docs with three API versions and a guide between the two newest. */
export function migrationRoutes(): Record<string, FakeResponse> {
  return {
    [API_VERSIONS]: { body: API_VERSIONS_TEXT },
    [GUIDES]: { body: GUIDES_TEXT },
    [`${DOCS}/migration-guide.md`]: { body: MIGRATION_GUIDE_TEXT },
    ...versionRoutes('v4', V4),
    ...versionRoutes('v3', V3),
    ...versionRoutes('2021-07-28', DATED)
  }
}
