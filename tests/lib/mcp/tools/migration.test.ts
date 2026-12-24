import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DocsService } from '../../../../src/lib/docs/service.js'
import { createMcpServer } from '../../../../src/lib/mcp/server.js'
import { migrationToolset } from '../../../../src/lib/mcp/tools/migration.js'
import { DOCS, routeFetch } from '../../../helpers/docs-fetch.js'
import { connectClient, textOf } from '../../../helpers/mcp-client.js'
import { migrationRoutes } from '../../../helpers/migration-docs.js'

const OLD_CLIENT = `
const http = axios.create({ baseURL: 'https://services.leadconnectorhq.com', headers: { Version: 'v3' } })
const update = (id, body) => http.put(\`/contacts/\${id}\`, body)
const read = id => http.get('/contacts/' + id)
const note = (id, body) => http.post(\`/contacts/\${id}/notes\`, { body })
const pipelines = locationId => http.get('/opportunities/pipelines', { params: { locationId } })
const templates = id => http.get(\`/emails/locations/\${id}/templates\`)
`
const MIGRATED_CLIENT = `
const http = axios.create({ baseURL: 'https://services.leadconnectorhq.com', headers: { Version: 'v4' } })
const update = (id, body) => http.patch(\`/contacts/\${id}\`, body)
const read = id => http.get('/contacts/' + id)
const note = (id, body) => http.post('/notes/', { body })
const pipelines = () => http.get('/opportunities/pipelines')
const templates = id => http.get(\`/emails/locations/\${id}/templates\`, { headers: { Version: 'v3' } })
`
let root: string
let client: Client

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-cli-migration-tool-'))
  client = await connect(migrationRoutes())
})

afterEach(async () => {
  await client.close()
  await fs.rm(root, { recursive: true, force: true })
})

function connect(routes: ReturnType<typeof migrationRoutes>): Promise<Client> {
  const docs = new DocsService({
    cacheDir: path.join(root, '.cache'),
    userAgent: 'ghl-test',
    fetch: routeFetch(routes),
    now: () => 0
  })
  return connectClient(createMcpServer({ version: '1.0.0', toolsets: [migrationToolset(docs)] }))
}

async function plan(files: Record<string, string>): Promise<string> {
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await fs.writeFile(path.join(root, file), text)
  }
  return textOf(await client.callTool({ name: 'plan-api-migration', arguments: { directory: root } }))
}

/* The lines of one endpoint, up to the next one. */
function entry(report: string, start: string): string {
  const lines = report.split('\n')
  const first = lines.findIndex(line => line.startsWith(start))
  const next = lines.findIndex((line, index) => index > first && !line.startsWith('  '))
  return first === -1 ? '' : lines.slice(first, next).join('\n')
}

describe('plan-api-migration', () => {
  it('maps each call to its replacement, guide sections, and undocumented differences', async () => {
    const report = await plan({ 'src/client.js': OLD_CLIENT })

    expect(report).toMatch(
      /^Migration to v4: 5 HighLevel endpoint\(s\) in use\. 3 need code changes, 1 only need the new version, 0 already on v4, 1 need a decision\./
    )
    expect(entry(report, 'PUT /contacts/{contactId}')).toBe(
      'PUT /contacts/{contactId} (v3) -> PATCH /contacts/{contactId}\n  In: src/client.js:3\n' +
        '  Guide: "PATCH /contacts/{contactId}" (#patch-contactscontactid), "Error format" (#error-format), "Contact not found" (#contact-not-found)'
    )
    expect(entry(report, 'POST /contacts/{contactId}/notes')).toContain('-> POST /notes/\n  In: src/client.js:5')
    expect(entry(report, 'GET /opportunities/pipelines')).toContain(
      'Reference: query parameter `locationId` is no longer documented'
    )
    expect(report).toContain('## Older versions set in\nsrc/client.js:2 (v3)')
    expect(report).toContain('[#patch-contactscontactid] #### `PATCH /contacts/{contactId}`\n\nBreaking')
  })

  it('leaves calls without a documented replacement to the user', async () => {
    const report = await plan({
      'src/client.js': OLD_CLIENT,
      'old.py': 'requests.get("https://rest.gohighlevel.com/v1/contacts/")'
    })
    expect(report).toMatch(
      /## Needs a decision\nGET \/emails\/locations\/\{locationId\}\/templates: not in v4, and no replacement/
    )
    expect(report).toContain('keep sending v3 on this request only. In: src/client.js:7')
    expect(report).toContain(
      'API v1 (rest.gohighlevel.com) has no migration data; rewrite these calls for v4. In: old.py:1'
    )
  })

  it('reaches a clean plan once the calls are migrated, even with one request kept on the old version', async () => {
    const report = await plan({ 'src/client.js': MIGRATED_CLIENT })
    expect(report).toMatch(/0 need code changes, 0 only need the new version, 4 already on v4, 1 need a decision/)
    expect(report).not.toContain('## Change these calls')
  })

  it('follows dated versions by docs page and quotes an old endpoint’s own advice', async () => {
    const report = await plan({
      'app.py':
        'H = {"Version": "2021-07-28"}\nB = "https://services.leadconnectorhq.com"\n' +
        'requests.post(f"{B}/oauth/locationToken", headers=H)\nrequests.get(f"{B}/contacts/", headers=H)'
    })
    expect(report).toContain('POST /oauth/locationToken (2021-07-28) -> POST /oauth/location-token')
    expect(report).toContain(
      'Its docs say: "This endpoint is deprecated. Please use the Search Contacts endpoint instead."'
    )
    expect(report).toContain('The guide covers v3 to v4; for 2021-07-28 calls also apply the Reference lines.')
  })

  it('compares an older SDK’s calls from the version the app gives it', async () => {
    const report = await plan({
      'package.json': '{ "dependencies": { "@gohighlevel/api-client": "^3.1.1" } }',
      'src/sdk.js':
        "const ghl = new HighLevel({ apiVersion: '2021-07-28' }) // @gohighlevel/api-client\nghl.opportunities.getPipelines({ locationId })"
    })
    expect(entry(report, 'GET /opportunities/pipelines (2021-07-28)')).toContain('SDK opportunities.getPipelines')
  })

  it('never reports an older SDK as migrated, whatever version other code sends', async () => {
    const files = {
      'src/http.js': "http.get('https://services.leadconnectorhq.com/notes/', { headers: { Version: 'v4' } })",
      'src/sdk.js':
        "const { contacts } = new HighLevel({ apiVersion: 'v4' }) // @gohighlevel/api-client\ncontacts.getContact()"
    }
    const sdk = (version: string) => `{ "dependencies": { "@gohighlevel/api-client": "^${version}" } }`
    expect(entry(await plan({ ...files, 'package.json': sdk('3.0.0') }), 'GET /contacts/{contactId} (v3)')).toContain(
      'src/sdk.js:2 (SDK contacts.getContact)'
    )
    expect(await plan({ ...files, 'package.json': sdk('4.0.0') })).toContain('1 already on v4')
  })

  it.each([
    [
      'the file sets several versions',
      "const old = { Version: 'v3' } // ghl\nconst neu = { Version: 'v4' }\nfetch('https://services.leadconnectorhq.com/opportunities/pipelines', { headers: old })"
    ],
    [
      'the request reads it from the environment',
      "const V = { Version: 'v4' } // ghl\nfetch('https://services.leadconnectorhq.com/opportunities/pipelines', { headers: { Version: process.env.GHL_VERSION } })"
    ]
  ])('asks to confirm the version instead of guessing when %s', async (_name, source) => {
    const report = await plan({ 'src/a.js': source })
    expect(report).toContain('0 already on v4')
    expect(entry(report, 'GET /opportunities/pipelines')).toMatch(/src\/a\.js:\d \(confirm the version it sends\)/)
  })

  it('leaves a path it can only partly read to the user', async () => {
    const report = await plan({
      'src/a.js': "http.get('https://services.leadconnectorhq.com/contacts/' + a + b, { headers: { Version: 'v4' } })"
    })
    expect(report).toContain('GET /contacts/…: the code builds the rest of this path in a way that could not be read.')
  })

  it('finds calls behind a base URL from the environment in a project that never names HighLevel', async () => {
    const report = await plan({
      'src/a.js':
        "axios.post(`${process.env.API_URL}/contacts/${id}/notes`, body, { headers: { Version: '2021-07-28' } })"
    })
    expect(report).toContain('POST /contacts/{contactId}/notes (2021-07-28) -> POST /notes/\n  In: src/a.js:1\n')
  })

  it('fails when the guide cannot be downloaded instead of denying replacements', async () => {
    await client.close()
    client = await connect({ ...migrationRoutes(), [`${DOCS}/migration-guide.md`]: { status: 500 } })
    expect(await plan({ 'src/client.js': OLD_CLIENT })).toMatch(/^DOCS_UNAVAILABLE: /)
  })

  it('names the scopes ghl-app.json lacks and the new SDK method', async () => {
    const report = await plan({
      'ghl-app.json': '{ "oauth": { "allowedScopes": ["contacts.write"] } }',
      'package.json': '{ "dependencies": { "@gohighlevel/api-client": "^3.1.1" } }',
      'src/client.js': "http.post('https://services.leadconnectorhq.com/contacts/' + id + '/notes', body)",
      'src/sdk.js':
        "import { HighLevel } from '@gohighlevel/api-client'\nawait ghl.contacts.updateContact({ contactId })"
    })
    expect(report).toContain('Add to oauth.allowedScopes in ghl-app.json: notes.write.')
    expect(entry(report, 'PUT /contacts/{contactId}')).toContain(
      'In: src/sdk.js:2 (SDK contacts.updateContact)\n  SDK: contacts.patchContact'
    )
    expect(report).toContain('package.json: HighLevel SDK 3.1.1 sends older routes. Upgrade to a 4.x release')
  })

  it('marks bare paths in files that never mention HighLevel', async () => {
    const report = await plan({ 'src/client.js': OLD_CLIENT, 'web/page.js': "api.get('/contacts/' + id)" })
    expect(entry(report, 'GET /contacts/{contactId}')).toContain(
      'In: src/client.js:4, web/page.js:1 (confirm it calls HighLevel)'
    )
  })

  it('still plans from the references when no guide leads to the latest version', async () => {
    await client.close()
    const { [`${DOCS}/migration-guide.md`]: _guide, ...routes } = migrationRoutes()
    client = await connect(routes)
    const report = await plan({ 'src/client.js': OLD_CLIENT })
    expect(report).toContain('No migration guide leads to v4; rely on the Reference lines.')
    expect(report).toContain('GET /opportunities/pipelines (v3)')
  })

  it('reports a folder without HighLevel calls and rejects a bad path', async () => {
    expect(await plan({ 'src/a.js': "app.get('/contacts/:id', handler)" })).toMatch(/^No HighLevel API calls found in /)
    const missing = await client.callTool({
      name: 'plan-api-migration',
      arguments: { directory: path.join(root, 'missing') }
    })
    expect(missing.isError).toBe(true)
    expect(textOf(missing)).toMatch(/^NOT_FOUND: /)
  })

  it('keeps a report with more guide text than fits within the budget and lists the rest', async () => {
    await client.close()
    const routes = migrationRoutes()
    const guide = `${DOCS}/migration-guide.md`
    const long = `${routes[guide].body ?? ''}`.replace('- `gender` is removed.', 'Long text. '.repeat(3_000))
    client = await connect({ ...routes, [guide]: { body: long } })
    const report = await plan({ 'src/client.js': OLD_CLIENT })
    expect(report.length).toBeLessThanOrEqual(30_000)
    expect(report).toContain(
      `## More guide sections (read with fetch-doc, up to 5 per call)\n${guide}#patch-contactscontactid`
    )
    expect(report).toContain('[#error-format] #### Error format')
  })

  it('stays within the output budget, listing guide sections that do not fit', async () => {
    const calls = Array.from(
      { length: 2_000 },
      (_, index) => `http.get('https://services.leadconnectorhq.com/unknown/path${index}')`
    )
    const report = await plan({ 'src/a.js': calls.join('\n') })
    expect(report.length).toBeLessThanOrEqual(30_000)
    expect(report).toMatch(/\[Cut to fit\. Run plan-api-migration on a subfolder to see the rest\.\]$/)
  })
})
