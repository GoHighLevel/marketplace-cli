import { requestScope } from './request-scope.js'

/* Infers the HTTP method of a request from the code around its URL. */

const VERBS = 'get|post|put|patch|delete'
const CALL_BEFORE = new RegExp(
  `(?:\\.|->|::)(${VERBS})(?:Async|JsonAsync)?\\s*(?:<[^()]{0,200}>)?\\(\\s*\\w{0,2}$`,
  'i'
)
const ARGUMENT_BEFORE = new RegExp(`["'\`](${VERBS})["'\`]\\s*,\\s*(?:[\\w.]+\\(\\s*)?\\w{0,2}$`, 'i')
const CONSTANT_BEFORE = new RegExp(`\\b(?:http\\.|Http)?Method\\.?(${VERBS})\\s*,\\s*(?:[\\w.]+\\(\\s*)?\\w{0,2}$`, 'i')
const CURL_FLAG = new RegExp(`(?:-X|--request)[\\s=]*["']?(${VERBS})\\b`, 'i')
const CURL_DATA = /\s(?:-d|--data(?:-raw|-binary|-urlencode)?|-F|--form)\s/
const METHOD_OPTION = new RegExp(`\\bmethod["'\`]?\\s*(?::|=>|=|\\()\\s*["'\`](${VERBS})\\b`, 'i')
const PHP_CURL_METHOD = new RegExp(`CURLOPT_CUSTOMREQUEST\\s*(?:,|=>)\\s*["'](${VERBS})\\b`, 'i')
const PHP_CURL_POST = /CURLOPT_POST\b/
/* `new Request.Builder().url("…").put(body)`. */
const BUILDER_CALL = new RegExp(String.raw`^\s*\)\s*(?:\.\w+\([^()]{0,200}\)\s*){0,5}\.(${VERBS})\(`, 'i')
const FETCH_CALL = /\b(?:fetch|\$fetch|ofetch|urlopen|file_get_contents)\s*(?:<[^()]{0,200}>)?\(\s*\w{0,2}$/
/* What may follow the URL of a request that has no method option: nothing, or
   options written in place that neither name nor spread one in. */
const NO_OPTIONS = /^\s*,?\s*\)/
const INLINE_OPTIONS = /^\s*,\s*\{/
const HIDDEN_METHOD = /\bmethod\b|\.\.\./i
const OPTIONS_VARIABLE = /^\s*,\s*\$?([A-Za-z_]\w*)\s*,?\s*\)/
const ASSIGNED_VARIABLE = /([A-Za-z_]\w*)\s*(?::\s*[\w<>]+\s*)?:?=\s*(?:[\w.]+\(\s*)?\w{0,2}$/

/* `BASE + '/contacts/'` or PHP's `$base . '/contacts/'`. */
export const JOINED_BASE = /(?:[\w$.[\]]+\s*\+|\$[\w>-]+\s*\.)\s*$/

const BEFORE_WINDOW = 400
const AFTER_WINDOW = 1_500
const OPTIONS_WINDOW = 2_000

/* The code after a position, up to the end of the enclosing block. */
function codeAfter(text: string, end: number): string {
  let depth = 0
  const last = Math.min(text.length, end + AFTER_WINDOW)
  for (let index = end; index < last; index += 1) {
    if (text[index] === '{') depth += 1
    if (text[index] === '}') depth -= 1
    if (depth < 0) return text.slice(end, index)
  }
  return text.slice(end, last)
}

function firstMatch(text: string, patterns: readonly RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (match) return match[1].toUpperCase()
  }
  return undefined
}

/* `const options = { method: 'PUT' }` earlier in the file. */
function methodOfOptions(name: string, before: string): string | undefined {
  const assignment = [...before.matchAll(new RegExp(`\\b${name}\\b[^=\\n]{0,60}=\\s*\\{`, 'g'))].at(-1)
  if (!assignment) return undefined
  const open = assignment.index + assignment[0].length
  const { to } = requestScope(before, open, open, before.length)
  return firstMatch(before.slice(open, to), [METHOD_OPTION])
}

/* The method given by the arguments after the URL. GET is assumed only when
   they show that no other method is set. */
function methodOfArguments(callee: string, args: string, before: string): string | undefined {
  const option = firstMatch(args, [METHOD_OPTION])
  if (option) return option
  const variable = OPTIONS_VARIABLE.exec(args)?.[1]
  if (variable) return methodOfOptions(variable, before)
  const plain = NO_OPTIONS.test(args) || (INLINE_OPTIONS.test(args) && !HIDDEN_METHOD.test(args))
  return FETCH_CALL.test(callee) && plain ? 'GET' : undefined
}

/* `const url = …` followed by `client.put(url` or `fetch(url, { method })`. */
function methodOfVariable(name: string, text: string, end: number, before: string): string | undefined {
  const after = codeAfter(text, end)
  const use = new RegExp(`\\(\\s*\\$?${name}\\b(?!\\s*[:=])`).exec(after)
  if (!use) return undefined
  const callee = after.slice(0, use.index + 1)
  const direct = firstMatch(callee, [CALL_BEFORE])
  if (direct) return direct
  const position = end + use.index + use[0].length
  const { to } = requestScope(text, position, position, text.length)
  return methodOfArguments(callee, text.slice(position, to + 1), before + after)
}

function curlMethod(before: string, after: string): string | undefined {
  if (!/\bcurl\b/.test(before)) return undefined
  /* A command ends at the first line that does not continue. */
  const command = `${before} ${/^(?:[^\n]*\\\n)*[^\n]*/.exec(after)?.[0] ?? ''}`
  return firstMatch(command, [CURL_FLAG]) ?? (CURL_DATA.test(command) ? 'POST' : 'GET')
}

/* `limit` is where the next request in the file starts, so its method is
   never taken for this one's. Undefined when the code does not show it. */
export function inferHttpMethod(text: string, start: number, end: number, limit: number): string | undefined {
  const window = text.slice(Math.max(0, start - OPTIONS_WINDOW), start)
  const before = window.slice(-BEFORE_WINDOW).replace(JOINED_BASE, '')
  const direct = firstMatch(before, [CALL_BEFORE, ARGUMENT_BEFORE, CONSTANT_BEFORE])
  if (direct) return direct

  const variable = ASSIGNED_VARIABLE.exec(before)?.[1]
  const assigned = variable ? methodOfVariable(variable, text, end, window) : undefined
  if (assigned) return assigned

  const scope = requestScope(text, start, end, limit)
  const args = text.slice(end, scope.to + 1)
  const lineBefore = before.slice(before.search(/(?:[^\n]*\\\n)*[^\n]*$/))
  const following = text.slice(end, Math.min(limit, end + AFTER_WINDOW))
  return (
    curlMethod(lineBefore, args) ??
    methodOfArguments(before, args, window) ??
    firstMatch(text.slice(scope.from, start), [METHOD_OPTION]) ??
    firstMatch(following, [PHP_CURL_METHOD]) ??
    (PHP_CURL_POST.test(following) ? 'POST' : undefined) ??
    firstMatch(following, [BUILDER_CALL])
  )
}
