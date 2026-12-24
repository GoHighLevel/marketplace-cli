/* Reads the request path written at a position in source code, in any
   language: interpolations, format specifiers, and concatenated expressions
   become `{}`, and a query string ends the path. */

export interface SourcePath {
  path: string
  /* Offset just after the last character read. */
  end: number
  /* False when more of the path follows that could not be read, so `path` is
     only its beginning. */
  complete: boolean
}

interface JoinedPart {
  end: number
  /* The next literal, when the expression is joined to one. */
  literal: boolean
  expression: string
  complete: boolean
}

const QUOTES = new Set(['"', "'", '`'])
const PATH_CHARACTER = /[\w\-.~%@+]/
/* Placeholders other than brace blocks: `%s`, `$id`, `:id`, `<id>`. */
const PLACEHOLDERS = [/%[sdv]/y, /\$[A-Za-z_]\w*(?:->\w+)*/y, /:[A-Za-z_]\w*/y, /<[A-Za-z_][\w:]*>/y]
const BRACE_OPENER = /[$#]?\{/y
/* `' + …`, or PHP's `' . $id`; a dot directly before a word is a method. */
const JOIN = /\s*(?:\+(?![+=])|\.(?=\s|\$))\s*/y
/* Builds the rest of the path in a call this reader cannot follow. */
const JOINING_METHOD = /\s*\.(?:concat|join|append)\(/y
/* An expression after a complete segment that adds a query string. */
const QUERY_EXPRESSION = /quer|param|search|filter|\bqs\b|\?/i
const MAX_EXPRESSION_LENGTH = 400
const MAX_QUERY_LENGTH = 1_000
const MAX_BRACE_LENGTH = 300

function matchAt(pattern: RegExp, text: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index
  return pattern.exec(text)
}

function balancedEnd(text: string, open: number): number | undefined {
  let depth = 0
  for (let index = open; index < Math.min(text.length, open + MAX_BRACE_LENGTH); index += 1) {
    if (text[index] === '{') depth += 1
    if (text[index] === '}') depth -= 1
    if (depth === 0) return index + 1
  }
  return undefined
}

/* The end of an interpolation or format specifier at `index`, if any. */
export function placeholderEnd(text: string, index: number): number | undefined {
  const brace = matchAt(BRACE_OPENER, text, index)
  if (brace) return balancedEnd(text, index + brace[0].length - 1)
  for (const pattern of PLACEHOLDERS) {
    const match = matchAt(pattern, text, index)
    if (match) return index + match[0].length
  }
  return undefined
}

/* The end of a string literal that opens at `index`. */
function stringEnd(text: string, index: number, limit: number): number {
  for (let position = index + 1; position < limit; position += 1) {
    if (text[position] === '\\') position += 1
    else if (text[position] === text[index]) return position
  }
  return limit
}

/* Reads one operand of a concatenation, whatever calls, indexes, or strings
   it contains, up to the next `+`, PHP `.`, or the end of the argument. */
function readOperand(text: string, start: number): { end: number; closed: boolean } {
  const limit = Math.min(text.length, start + MAX_EXPRESSION_LENGTH)
  let depth = 0
  for (let index = start; index < limit; index += 1) {
    const character = text[index]
    if (QUOTES.has(character)) index = stringEnd(text, index, limit)
    else if ('([{'.includes(character)) depth += 1
    else if (')]}'.includes(character)) depth -= 1
    if (depth < 0) return { end: index, closed: true }
    if (depth > 0) continue
    if (',;'.includes(character) || matchAt(JOIN, text, index)) return { end: index, closed: true }
    if (character === '\n') return { end: index, closed: true }
  }
  return { end: limit, closed: limit === text.length && depth === 0 }
}

/* What a closing quote at `quote` is joined to, if anything. */
function joinedPart(text: string, quote: number): JoinedPart | undefined {
  if (matchAt(JOINING_METHOD, text, quote + 1)) {
    return { end: quote + 1, literal: false, expression: '', complete: false }
  }
  const join = matchAt(JOIN, text, quote + 1)
  if (!join) return undefined
  const start = quote + 1 + join[0].length
  if (QUOTES.has(text[start])) return { end: start + 1, literal: true, expression: '', complete: true }
  const operand = readOperand(text, start)
  const expression = text.slice(start, operand.end)
  const next = matchAt(JOIN, text, operand.end)
  const after = operand.end + (next?.[0].length ?? 0)
  const literal = next !== null && QUOTES.has(text[after])
  return {
    end: literal ? after + 1 : operand.end,
    literal,
    expression,
    /* Two expressions in a row: where one segment ends is unknown. */
    complete: operand.closed && (next === null || literal)
  }
}

/* A value glued to a finished segment is a query string only when it looks
   like one; otherwise it may be more path. */
function endsWithQuery(expression: string): boolean {
  return QUERY_EXPRESSION.test(expression)
}

/* The end of the URL expression once its path has ended: past the query
   string, its interpolations, and anything joined to it. */
function urlEnd(text: string, start: number): number {
  let index = start
  const limit = Math.min(text.length, start + MAX_QUERY_LENGTH)
  while (index < limit) {
    if (text[index] === '\n') return index
    if (!QUOTES.has(text[index])) {
      index = placeholderEnd(text, index) ?? index + 1
      continue
    }
    const part = joinedPart(text, index)
    if (!part?.literal) return part?.end ?? index + 1
    index = part.end
  }
  return index
}

export function readSourcePath(text: string, start: number, quoted: boolean): SourcePath {
  let path = ''
  let index = start
  while (index < text.length) {
    if (quoted && QUOTES.has(text[index])) {
      const part = joinedPart(text, index)
      if (!part) return { path, end: index + 1, complete: true }
      if (!part.complete) return { path, end: part.end, complete: false }
      if (part.expression !== '') {
        if (!path.endsWith('/')) return { path, end: part.end, complete: endsWithQuery(part.expression) }
        path += '{}'
      }
      index = part.end
      if (!part.literal) return { path, end: index, complete: true }
      continue
    }
    const placeholder = placeholderEnd(text, index)
    if (placeholder !== undefined) {
      if (!path.endsWith('/')) {
        const complete = endsWithQuery(text.slice(index, placeholder))
        return { path, end: quoted ? urlEnd(text, placeholder) : placeholder, complete }
      }
      path += '{}'
      index = placeholder
      continue
    }
    if (text[index] !== '/' && !PATH_CHARACTER.test(text[index])) break
    path += text[index]
    index += 1
  }
  return { path, end: quoted ? urlEnd(text, index) : index, complete: true }
}
