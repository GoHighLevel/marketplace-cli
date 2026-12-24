import { describe, expect, it } from 'vitest'

import { parseEndpointReference, referenceDifferences } from '../../../src/lib/api-migration/reference.js'

const BEFORE = `### Update
PUT /things/{id}

Deprecated: use PATCH /things/{id} with header version: v4.

Auth: Sub-Account token: OAuth access token. Scopes: things.write, things/extra.readonly

Query parameters:
- locationId* string - Location
- offset string - Offset

Request body (required) (application/json) UpdateDto:
- name string - Name
- count string - Count
- options object - Options
  - first string - First
- value (string | object)[] - Value
  - option 1 Text: object
    - text string - Text

Response 200 (OK) application/json:
- id* string - Id

Errors: 400`

const AFTER = `### Update
PATCH /things/{id}

Query parameters:
- offset string - Offset

Request body (required) (application/json) UpdateDto:
- name* string - Name
- count number - Count
- value (string | object)[] - Value
  - option 1 Text: object
    - text string - Text
  - option 2 Rich: object
    - html* string - Html
- extra object - New
  - inner* string - Only required inside extra

Response 200 (OK) application/json:
- id* string - Id
- added string - Added`

describe('endpoint references', () => {
  it('reads scopes and the successor an old endpoint names', () => {
    expect(parseEndpointReference(BEFORE)).toMatchObject({
      scopes: ['things.write', 'things/extra.readonly'],
      successor: 'PATCH /things/{id}'
    })
    expect(parseEndpointReference('Auth: none. Scopes: none').scopes).toEqual([])
    expect(
      parseEndpointReference(
        'Use [PUT /things/{id}/values](/docs/v3/ghl/things/x) with the header `Version: v3` instead.'
      ).successor
    ).toBe('PUT /things/{id}/values')
  })

  it('reports removed and retyped fields and newly required input, never additions', () => {
    expect(referenceDifferences(parseEndpointReference(BEFORE), parseEndpointReference(AFTER))).toEqual([
      'query parameter `locationId` is no longer documented',
      'request body field `options` is no longer documented',
      'request body field `name` (string) is now required',
      'request body field `count` changed from string to number',
      'request body field `value.html` (string) is now required'
    ])
  })

  it('ignores a number a response narrows to a whole number, but not one a request must send', () => {
    const fields = (type: string) =>
      parseEndpointReference(`Request body:\n- count ${type} - Count\n\nResponse 200 (OK):\n- total ${type} - Total`)
    expect(referenceDifferences(fields('number'), fields('integer'))).toEqual([
      'request body field `count` changed from number to integer'
    ])
  })

  it('treats an undocumented response as a gap, not a removal', () => {
    const undocumented = parseEndpointReference('### Update\nPATCH /things/{id}')
    const response = parseEndpointReference('Response 200 (OK):\n- id* string - Id')
    expect(referenceDifferences(response, undocumented)).toEqual([])
  })
})
