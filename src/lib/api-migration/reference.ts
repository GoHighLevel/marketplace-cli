/* One documented field. Its map key is the dotted path of its parents. */
interface ReferenceField {
  type: string
  required: boolean
}

type FieldGroup = 'query' | 'body' | 'response'

export interface EndpointReference {
  scopes: readonly string[]
  fields: Readonly<Record<FieldGroup, ReadonlyMap<string, ReferenceField>>>
  /* The endpoint the reference itself recommends instead. */
  successor?: string
  /* What it says about its own deprecation. */
  deprecation?: string
}

/* `Auth: …` or, when several token types work, one `- … token: …` line each. */
const SCOPES_LINE = /^(?:Auth:|- (?:Agency|Sub-Account) token:).*?\bScopes: (.+)$/gm
const DEPRECATION = /^.*\b(?:deprecated[:.]? .*\buse\b|instead\b).*$/im
const SCOPE = /^[\w-]+(?:\/[\w.-]+)*\.[\w.-]*\w$/
const SUCCESSOR = /\b[Uu]se [`[]?((?:GET|POST|PUT|PATCH|DELETE) \/[\w{}/.-]*)`?/
const FIELD = /^(\s*)- ([\w$.[\]-]+)(\*)?:? (\S+)/
const UNION_OPTION = /^(\s*)- option \d+\b/
const GROUP_HEADINGS: ReadonlyArray<[RegExp, FieldGroup]> = [
  [/^Query parameters:/, 'query'],
  [/^Request body\b/, 'body'],
  [/^Response 2\d\d\b/, 'response']
]
const GROUP_LABELS: Readonly<Record<FieldGroup, string>> = {
  query: 'query parameter',
  body: 'request body field',
  response: 'response field'
}

interface OpenParent {
  indent: number
  name: string
}

/* Fields are nested by indentation. The alternatives of a union share their
   parent's path, so a field counts as present when any alternative has it. */
function parseFields(lines: readonly string[]): Map<string, ReferenceField> {
  const fields = new Map<string, ReferenceField>()
  let parents: OpenParent[] = []
  for (const line of lines) {
    const option = UNION_OPTION.exec(line)
    const field = option ? undefined : FIELD.exec(line)
    const indent = (option ?? field)?.[1].length
    if (indent === undefined) continue
    parents = parents.filter(parent => parent.indent < indent)
    if (!field) continue
    const [, , name, required, type] = field
    const path = [...parents.map(parent => parent.name), name].join('.')
    fields.set(path, { type, required: required === '*' })
    parents = [...parents, { indent, name }]
  }
  return fields
}

/* A heading such as `Request body (required) …:` opens a group that ends at
   the next blank line. */
function groupLines(section: string, group: FieldGroup): string[] {
  const lines = section.split(/\r?\n/)
  const [heading] = GROUP_HEADINGS.find(([, name]) => name === group) as [RegExp, FieldGroup]
  const start = lines.findIndex(line => heading.test(line))
  if (start === -1) return []
  const length = lines.slice(start + 1).findIndex(line => line.trim() === '')
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length)
}

/* Parses one endpoint of a compact service reference. */
export function parseEndpointReference(section: string): EndpointReference {
  const scopes = [...section.matchAll(SCOPES_LINE)].flatMap(match => match[1].split(/[\s,]+/))
  const deprecation = DEPRECATION.exec(section)?.[0].trim()
  const successor = SUCCESSOR.exec(section)?.[1]
  return {
    scopes: [...new Set(scopes.filter(scope => SCOPE.test(scope)))],
    fields: {
      query: parseFields(groupLines(section, 'query')),
      body: parseFields(groupLines(section, 'body')),
      response: parseFields(groupLines(section, 'response'))
    },
    ...(successor ? { successor } : {}),
    ...(deprecation ? { deprecation } : {})
  }
}

function isChildOfAny(path: string, parents: ReadonlySet<string>): boolean {
  return path.split('.').some((_, index, segments) => index > 0 && parents.has(segments.slice(0, index).join('.')))
}

/* A plain `object` is an undocumented type, and a caller can read a whole
   number wherever it could read any number. */
function isRetyped(group: FieldGroup, before: string, after: string): boolean {
  if (before === after || after === 'object') return false
  return !(group === 'response' && before === 'number' && after === 'integer')
}

function groupDifferences(group: FieldGroup, before: EndpointReference, after: EndpointReference): string[] {
  const old = before.fields[group]
  const current = after.fields[group]
  const label = GROUP_LABELS[group]
  /* An undocumented group is a documentation gap, not a removal. */
  if (group === 'response' && (old.size === 0 || current.size === 0)) return []

  const removed = new Set([...old.keys()].filter(path => !current.has(path)))
  const differences = [...removed]
    .filter(path => !isChildOfAny(path, removed))
    .map(path => `${label} \`${path}\` is no longer documented`)
  for (const [path, field] of current) {
    const previous = old.get(path)
    const parent = path.split('.').slice(0, -1).join('.')
    /* A required field of a new optional object only matters when it is sent. */
    const parentKnown = parent === '' || old.has(parent)
    if (group !== 'response' && field.required && !previous?.required && parentKnown) {
      differences.push(`${label} \`${path}\` (${field.type}) is now required`)
    } else if (previous && isRetyped(group, previous.type, field.type)) {
      differences.push(`${label} \`${path}\` changed from ${previous.type} to ${field.type}`)
    }
  }
  return differences
}

/* What the references document differently in ways that can break a caller:
   removed or retyped fields and newly required input. Additions are left out. */
export function referenceDifferences(before: EndpointReference, after: EndpointReference): string[] {
  return (['query', 'body', 'response'] as const).flatMap(group => groupDifferences(group, before, after))
}
