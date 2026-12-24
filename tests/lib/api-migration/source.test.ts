import { describe, expect, it } from 'vitest'

import { readSource } from '../../../src/lib/api-migration/source.js'

const PUBLISHED = new Set(['v4', 'v3', '2021-07-28', '2021-04-15'])
const HOST = 'https://services.leadconnectorhq.com'

function calls(text: string): string[] {
  return readSource(text, PUBLISHED).calls.map(call => `${call.method ?? '?'} ${call.path}`)
}

function versions(text: string): string[] {
  return readSource(text, PUBLISHED).versions.map(literal => `${literal.line}:${literal.version}`)
}

describe('request calls', () => {
  it.each([
    ['axios', 'await axios.put(`' + HOST + '/contacts/${contact.id}`, body)', 'PUT /contacts/{}'],
    ['a typed client', "await http.get<Contact[]>('/contacts/search/duplicate')", 'GET /contacts/search/duplicate'],
    ['fetch without options', "fetch('" + HOST + "/contacts/?limit=1')", 'GET /contacts/'],
    ['fetch with options', 'fetch(`${BASE}/notes/${id}`, { headers: { a: 1 }, method: "PUT" })', 'PUT /notes/{}'],
    ['method before the URL', "request({ method: 'delete', url: `${base}/contacts/${id}` })", 'DELETE /contacts/{}'],
    ['request(method, url)', "client.request('PATCH', '/contacts/' + id)", 'PATCH /contacts/{}'],
    [
      'a URL variable',
      'const url = `${BASE}/contacts/${id}`\nconst r = await axios.put(url, body)',
      'PUT /contacts/{}'
    ],
    ['JavaScript concatenation', "api.post(BASE + '/contacts/' + c.id + '/tags', x)", 'POST /contacts/{}/tags'],
    ['a joined query string', "api.get('/contacts/search' + query)", 'GET /contacts/search'],
    ['an Express-style parameter', "api.get('/contacts/:contactId/notes')", 'GET /contacts/{}/notes'],
    ['Python f-strings', 'requests.delete(f"{BASE}/contacts/{contact_id}/tags", json=x)', 'DELETE /contacts/{}/tags'],
    [
      'PHP concatenation',
      "$client->put('" + HOST + "/contacts/' . $contact->id . '/notes/' . $id, $x);",
      'PUT /contacts/{}/notes/{}'
    ],
    [
      'PHP cURL',
      'curl_init("' + HOST + '/contacts/$id");\ncurl_setopt($c, CURLOPT_CUSTOMREQUEST, "PUT");',
      'PUT /contacts/{}'
    ],
    ['Go', 'http.NewRequest("PUT", fmt.Sprintf("' + HOST + '/contacts/%s", id), body)', 'PUT /contacts/{}'],
    ['Go constants', 'http.NewRequest(http.MethodPost, "' + HOST + '/contacts/", body)', 'POST /contacts/'],
    ['curl', "curl -X PUT '" + HOST + "/contacts/$ID' -d '{}'", 'PUT /contacts/{}'],
    ['curl with data', 'curl ' + HOST + "/contacts/ \\\n  -H 'Version: v3' \\\n  --data '{}'", 'POST /contacts/'],
    ['a wrapper client', "send({ method: 'PATCH', path: '/contacts/{contactId}/tasks' })", 'PATCH /contacts/{}/tasks'],
    ['workflow action JSON', '{ "url": "' + HOST + '/contacts/", "method": "POST" }', 'POST /contacts/']
  ])('reads %s', (_name, source, expected) => {
    expect(calls(source)).toEqual([expected])
  })

  it.each([
    [
      'a call with string arguments',
      "http.post(B + '/contacts/' + encodeURIComponent(id ?? '') + '/notes', x)",
      'POST /contacts/{}/notes'
    ],
    ['optional chaining', "http.get(B + '/contacts/' + contact?.id)", 'GET /contacts/{}'],
    ['a non-null assertion', "http.get(B + '/contacts/' + contact!.id + '/notes')", 'GET /contacts/{}/notes'],
    [
      'a call with several arguments',
      "http.post(B + '/contacts/' + getId(a, b) + '/tags', x)",
      'POST /contacts/{}/tags'
    ],
    ['a ternary', "http.get('/contacts/' + (a ? b : 'c') + '/tasks')", 'GET /contacts/{}/tasks'],
    ['literals joined without a value', "http.get('/contacts' + '/lookup')", 'GET /contacts/lookup'],
    ['Python formatting', "requests.get(BASE + '/contacts/{}/notes'.format(id))", 'GET /contacts/{}/notes']
  ])('reads a path joined with %s', (_name, source, expected) => {
    expect(readSource(source, PUBLISHED).calls).toEqual([expect.not.objectContaining({ partial: true })])
    expect(calls(source)).toEqual([expected])
  })

  it.each(["http.get('/contacts/' + a + b)", "http.get('/contacts/'.concat(id))", 'http.get(`/contacts${rest}`)'])(
    'marks a path it can only partly read: %s',
    source => {
      expect(readSource(source, PUBLISHED).calls).toEqual([expect.objectContaining({ partial: true })])
    }
  )

  it.each([
    [
      'options from a variable',
      "const options = { headers: {}, method: 'PUT' }\nfetch(`${B}/contacts/${id}`, options)",
      'PUT'
    ],
    [
      'a URL and options in variables',
      "const o = { method: 'PUT' }\nconst url = `${B}/contacts/${id}`\nfetch(url, o)",
      'PUT'
    ],
    ['options built elsewhere', "fetch(`${B}/contacts/${id}`, buildInit('POST'))", '?'],
    ['spread options', 'fetch(`${B}/contacts/${id}`, { ...options })', '?'],
    ['a shorthand method', 'fetch(`${B}/contacts/${id}`, { method })', '?'],
    ['a joined query string', "fetch(B + '/contacts/' + id + '?a=' + a + '&b=' + b, { method: 'PUT' })", 'PUT'],
    ['an interpolated query', 'fetch(`${B}/contacts/${id}${query}`)', 'GET'],
    ['options with headers only', 'fetch(`${B}/contacts/${id}`, { headers })', 'GET'],
    ['a later request’s options', "x(`${B}/contacts/${id}`)\nsend({ method: 'PUT' })", '?']
  ])('assumes GET only when the code shows it: %s', (_name, source, method) => {
    expect(calls(source)).toEqual([`${method} /contacts/{}`])
  })

  it('stays fast on large generated files', () => {
    const size = 100_000
    const inputs = ['a', '-', 'version', "'/a',", '"/a', "http.get('/contacts/' + id);", '\n', ' version = '].map(
      part => part.repeat(Math.ceil(size / part.length))
    )
    const started = performance.now()
    for (const input of inputs) readSource(input, PUBLISHED)
    expect(performance.now() - started).toBeLessThan(5_000)
  })

  it('never takes the next request’s method for its own', () => {
    expect(calls("const a = get(`${BASE}/contacts/${id}`)\nawait api.put('/notes/1abc23')")).toEqual([
      '? /contacts/{}',
      'PUT /notes/1abc23'
    ])
    expect(calls('[{ "url": "' + HOST + '/a/" }, { "url": "' + HOST + '/b/", "method": "PUT" }]')).toEqual([
      '? /a/',
      'PUT /b/'
    ])
  })

  it('skips the app’s own routes, links, and imports', () => {
    const source = [
      "app.get('/contacts/:id', handler)",
      "@Get('/contacts')",
      "Route::get('/contacts', x)",
      "{ path: '/contacts', component: Contacts }",
      '<a href="/contacts/new">',
      "import x from '/contacts/api'"
    ].join('\n')
    expect(calls(source)).toEqual([])
  })

  it('tells the API host, a base URL, and a bare path apart, with line numbers', () => {
    const source = `a('${HOST}/contacts/')\nb(\`\${BASE}/contacts/\`)\nc('/contacts/')`
    expect(readSource(source, PUBLISHED).calls.map(({ origin, line }) => [origin, line])).toEqual([
      ['host', 1],
      ['base', 2],
      ['path', 3]
    ])
  })
})

describe('version literals', () => {
  it('ties a version inside a request to that request only', () => {
    const source = [
      `const http = axios.create({ baseURL: '${HOST}', headers: { Version: 'v4' } })`,
      "const a = id => http.get('/contacts/' + id, { headers: { Version: 'v3' } })",
      "const b = id => http.get('/notes/' + id)",
      `request({ headers: { Version: '2021-07-28' }, url: '${HOST}/users/' })`
    ].join('\n')
    const facts = readSource(source, PUBLISHED)
    expect(facts.calls.map(({ path, version }) => [path, version])).toEqual([
      ['/contacts/{}', 'v3'],
      ['/notes/{}', undefined],
      ['/users/', '2021-07-28']
    ])
    expect(facts.versions.filter(({ shared }) => shared)).toEqual([{ version: 'v4', line: 1, shared: true }])
  })

  it('notices a version that is only known at run time', () => {
    const source = "requests.get(f'{B}/contacts/{id}', headers={'Version': os.environ['GHL_VERSION']})"
    expect(readSource(source, PUBLISHED).calls).toEqual([expect.objectContaining({ runtimeVersion: true })])
  })

  it('skips comments and disabled code', () => {
    const facts = readSource(` * Version: 'v3' for ghl\n// http.get('${HOST}/contacts/')`, PUBLISHED)
    expect(facts).toMatchObject({ calls: [], versions: [] })
  })

  it('finds headers, constants, client options, and action header rows', () => {
    const source = [
      "headers: { Version: '2021-07-28' }",
      '"Version" => "v3",',
      "const GHL_VERSION: string = 'v3'",
      "-H 'Version: 2021-04-15'",
      '{ "key": "Version", "value": "2021-07-28" }',
      "new HighLevel({ apiVersion: 'v3' })",
      "const v = process.env.GHL_API_VERSION ?? 'v3'"
    ].join('\n')
    expect(versions(source)).toEqual(['1:2021-07-28', '2:v3', '3:v3', '4:2021-04-15', '5:2021-07-28', '6:v3', '7:v3'])
  })

  it('ignores other providers, unrelated files, and unpublished dates', () => {
    expect(versions("google.drive({ version: 'v3' }) // highlevel")).toEqual([])
    expect(versions("const version = 'v3'")).toEqual([])
    expect(versions("const birthday = '1990-01-01'")).toEqual([])
  })
})

describe('SDK use and API v1', () => {
  it('reads SDK method calls and imports', () => {
    const facts = readSource(
      "import { HighLevel } from '@gohighlevel/api-client'\nawait ghl.contacts.updateContact({})\n$ghl->contacts->getContact()",
      PUBLISHED
    )
    expect(facts.importsSdk).toBe(true)
    expect(facts.sdkCalls).toEqual([
      { service: 'contacts', method: 'updateContact', line: 2 },
      { service: 'contacts', method: 'getContact', line: 3 }
    ])
  })

  it('reports API v1 URLs by line', () => {
    expect(readSource("x\nget('https://rest.gohighlevel.com/v1/contacts/')", PUBLISHED).legacyLines).toEqual([2])
  })
})
