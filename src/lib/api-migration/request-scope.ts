export interface TextRange {
  from: number
  to: number
}

const MAX_SCOPE = 2_000
/* A line that ends like this goes on with the next one. */
const CONTINUES = /[\\,({[+.=]\s*$/
/* So does one whose next line starts like this. */
const CONTINUED = /^\s*(?:[.)}\],+]|->|--?[A-Za-z])/

function isStatementBreak(text: string, newline: number): boolean {
  return (
    !CONTINUES.test(text.slice(Math.max(0, newline - 40), newline)) &&
    !CONTINUED.test(text.slice(newline + 1, newline + 41))
  )
}

const NEWLINE = 10
const SEMICOLON = 59

/* How a character changes the nesting depth. Compares character codes, as
   this runs for every character around every request. */
function nesting(code: number): number {
  if (code === 40 || code === 91 || code === 123) return 1
  return code === 41 || code === 93 || code === 125 ? -1 : 0
}

function endsStatement(text: string, code: number, index: number): boolean {
  return code === SEMICOLON || (code === NEWLINE && isStatementBreak(text, index))
}

function scopeStart(text: string, start: number): number {
  let depth = 0
  const first = Math.max(0, start - MAX_SCOPE)
  for (let index = start - 1; index >= first; index -= 1) {
    const code = text.charCodeAt(index)
    depth -= nesting(code)
    if (depth < 0 || (depth === 0 && endsStatement(text, code, index))) return index + 1
  }
  return first
}

function scopeEnd(text: string, end: number, limit: number): number {
  let depth = 0
  const last = Math.min(text.length, end + MAX_SCOPE, limit)
  for (let index = end; index < last; index += 1) {
    const code = text.charCodeAt(index)
    depth += nesting(code)
    if (depth < 0 || (depth === 0 && endsStatement(text, code, index))) return index
  }
  return last
}

/* The part of the source that belongs to the request whose URL is written
   from `start` to `end`: its call arguments, object, or shell command.
   Options in it apply to that request alone. */
export function requestScope(text: string, start: number, end: number, limit: number): TextRange {
  return { from: scopeStart(text, start), to: scopeEnd(text, end, limit) }
}
