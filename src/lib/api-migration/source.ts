import { inferHttpMethod, JOINED_BASE } from './http-method.js'
import { requestScope, type TextRange } from './request-scope.js'
import { placeholderEnd, readSourcePath } from './source-path.js'

export interface SourceCall {
  /* Undefined when the code around the URL does not show it. */
  method?: string
  path: string
  line: number
  /* `host`: written after the API host. `base`: after an interpolated base
     URL. `path`: a bare path, which could belong to another server. */
  origin: 'host' | 'base' | 'path'
  /* The API version set on this request alone. */
  version?: string
  /* The request reads its version from the environment. */
  runtimeVersion?: boolean
  /* `path` is only the beginning; the rest could not be read. */
  partial?: boolean
}

export interface SdkCall {
  service: string
  method: string
  line: number
}

export interface VersionLiteral {
  version: string
  line: number
  /* False when it is set on one request, whose call carries it. */
  shared: boolean
}

export interface SourceFacts {
  calls: SourceCall[]
  sdkCalls: SdkCall[]
  versions: VersionLiteral[]
  /* API v1 URLs, which no documented version covers. */
  legacyLines: number[]
  mentionsApi: boolean
  importsSdk: boolean
}

const API_HOST = /(?:https?:\/\/)?\b(?:services\.leadconnectorhq\.com|services\.msgsndr\.com)/g
const LEGACY_HOST = /\brest\.gohighlevel\.com\b/g
const API_MENTION = /leadconnectorhq|msgsndr|gohighlevel|highlevel|\bghl/i
const SDK_IMPORT =
  /@gohighlevel\/api-client|gohighlevel[-/]api-client|\bfrom highlevel import|\bimport highlevel\b|\buse HighLevel\\/
const SDK_CALL = /(?<![\w$])([A-Za-z_]\w*)\s*(?:\??\.|->)\s*([A-Za-z_]\w*)\s*(?:<[^()\n]{0,200}>)?\(/g
const QUOTED_PATH = /["'`]/g
const ROUTE_DEFINITION =
  /(?:\b(?:app|router|routes?|server|fastify|blueprint|bp|mux)\.(?:get|post|put|patch|delete|all|use|route|handle\w*)\(\s*|@(?:\w+\.)?(?:get|post|put|patch|delete|route|controller|\w*mapping)\(\s*|\bRoute::\w+\(\s*)$/i
const LINK_OR_IMPORT =
  /(?:\b(?:to|href|src|action|route|pathname|from|import|require|redirect|navigate|push|replace|startsWith|includes|endsWith|resolve|join)\b["']?\s*(?:[:=]\s*\{?|\()?\s*)$/i
const PATH_PROPERTY = /\bpath["']?\s*[:=]\s*$/i
const VERSION_VALUE = String.raw`(v\d+|\d{4}-\d{2}-\d{2})\b`
const VERSION_ASSIGNMENT = new RegExp(
  String.raw`(?<![\w-])[\w-]{0,60}?version["'\x60]?\]?\s*(?::\s*\w+\s*=|\?\?|\|\||:|=>|=|,)\s*(?:["'\x60]?value["'\x60]?\s*:\s*)?["'\x60]?${VERSION_VALUE}`,
  'gi'
)
const QUOTED_DATE = /["'`](\d{4}-\d{2}-\d{2})["'`]/g
/* Other providers version their APIs the same way: `google.drive({ version: 'v3' })`. */
const OTHER_PROVIDER = /google|gmail|sheets|drive|calendar\(|youtube|facebook|graph\b|meta\b|stripe|anthropic/i
const HEADER_NAME = /["'`]Version["'`]|\bVersion:\s*(?:v\d|\d{4}-)|api_?version/i
/* Whole-line comments: docs and disabled code are not requests. */
const COMMENT_LINE = /^\s*(?:\/\/|\/?\*|#(?!\{)|<!--)/
const RUNTIME_VERSION =
  /(?:\bVersion["']?\s*(?::|=>|=|,)|["']Version["']\]?\s*(?::|=>|=|,))\s*["'`${(]*\s*(?:process\.env|import\.meta\.env|os\.(?:environ|getenv)|getenv|env\(|ENV\[|System\.getenv|\$_ENV|Deno\.env)/i
const CONTEXT_LENGTH = 120

interface VersionMatch {
  offset: number
  version: string
}

interface PathStart {
  /* Where the path begins, and where the literal or host before it does. */
  path: number
  start: number
  origin: SourceCall['origin']
  quoted: boolean
  /* Only a request when a method is set next to it. */
  needsMethod?: boolean
}

/* Line lookups by offset, without rescanning the file for each one. */
class SourceLines {
  private readonly starts = [0]

  constructor(private readonly text: string) {
    for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1))
      this.starts.push(index + 1)
  }

  numberAt(offset: number): number {
    let low = 0
    let high = this.starts.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (this.starts[middle] <= offset) low = middle
      else high = middle - 1
    }
    return low + 1
  }

  isComment(offset: number): boolean {
    const start = this.starts[this.numberAt(offset) - 1]
    return COMMENT_LINE.test(this.text.slice(start, start + CONTEXT_LENGTH))
  }

  /* The text around an offset on its line, bounded for minified files. */
  around(offset: number): string {
    const line = this.numberAt(offset)
    const from = Math.max(this.starts[line - 1], offset - CONTEXT_LENGTH)
    return this.text.slice(from, Math.min(this.starts[line] ?? this.text.length, offset + CONTEXT_LENGTH))
  }
}

function hostPaths(text: string): PathStart[] {
  return [...text.matchAll(API_HOST)].flatMap(match => {
    const path = match.index + match[0].length
    const quote = text[match.index - 1]
    return text[path] === '/'
      ? [{ path, start: match.index, origin: 'host' as const, quoted: quote !== undefined && /["'`]/.test(quote) }]
      : []
  })
}

function isApplicationPath(before: string): boolean {
  return ROUTE_DEFINITION.test(before) || LINK_OR_IMPORT.test(before)
}

/* Quoted paths, alone or after an interpolated base URL. */
function quotedPaths(text: string): PathStart[] {
  return [...text.matchAll(QUOTED_PATH)].flatMap((quote): PathStart[] => {
    const start = quote.index
    const opened = start + 1
    const base = text[opened] === '/' ? undefined : placeholderEnd(text, opened)
    const path = base ?? opened
    if (text[path] !== '/' || !/[a-z]/i.test(text[path + 1] ?? '')) return []
    if (base !== undefined) return [{ path, start, origin: 'base', quoted: true }]
    const before = text.slice(Math.max(0, start - CONTEXT_LENGTH), start)
    if (JOINED_BASE.test(before)) return [{ path, start, origin: 'base', quoted: true }]
    if (isApplicationPath(before)) return []
    /* `path:` is a router's option, unless a request sets its method too. */
    const needsMethod = PATH_PROPERTY.test(before)
    return [{ path, start, origin: 'path', quoted: true, needsMethod }]
  })
}

interface FoundCalls {
  calls: SourceCall[]
  /* Offsets of the versions that belong to one request. */
  ownVersions: ReadonlySet<number>
}

function versionInScope(scope: TextRange, versions: readonly VersionMatch[], taken: ReadonlySet<number>) {
  return versions.find(({ offset }) => offset >= scope.from && offset < scope.to && !taken.has(offset))
}

function sourceCalls(text: string, versions: readonly VersionMatch[], lines: SourceLines): FoundCalls {
  const starts = [...hostPaths(text), ...quotedPaths(text)].sort((left, right) => left.path - right.path)
  const calls: SourceCall[] = []
  const ownVersions = new Set<number>()
  let consumed = 0
  starts.forEach((start, index) => {
    /* The later parts of a concatenated URL were read with its first. */
    if (start.start < consumed) return
    const { path, end, complete } = readSourcePath(text, start.path, start.quoted)
    consumed = end
    if (path.length < 2 || lines.isComment(start.path)) return
    const literal = start.origin === 'host' && start.quoted ? start.start - 1 : start.start
    let next = index + 1
    while (next < starts.length && starts[next].start < end) next += 1
    const limit = starts[next]?.start ?? text.length
    const method = inferHttpMethod(text, literal, end, limit)
    if (start.needsMethod && !method) return
    const scope = requestScope(text, literal, end, limit)
    const own = versionInScope(scope, versions, ownVersions)
    if (own) ownVersions.add(own.offset)
    calls.push({
      path,
      line: lines.numberAt(start.path),
      origin: start.origin,
      ...(method ? { method } : {}),
      ...(own ? { version: own.version } : {}),
      ...(!own && RUNTIME_VERSION.test(text.slice(scope.from, scope.to)) ? { runtimeVersion: true } : {}),
      ...(complete ? {} : { partial: true })
    })
  })
  return { calls, ownVersions }
}

/* Where the code sets the API version. Named versions are common elsewhere,
   so they count only next to a HighLevel mention or as a `Version` header. */
function versionMatches(
  text: string,
  published: ReadonlySet<string>,
  mentionsApi: boolean,
  lines: SourceLines
): VersionMatch[] {
  const found = new Map<number, string>()
  const add = (offset: number, version: string) => {
    if (published.has(version) && !lines.isComment(offset)) found.set(offset, version)
  }
  for (const match of text.matchAll(QUOTED_DATE)) add(match.index + 1, match[1])
  for (const match of text.matchAll(VERSION_ASSIGNMENT)) {
    const line = lines.around(match.index)
    const offset = match.index + match[0].length - match[1].length
    if (!OTHER_PROVIDER.test(line) && (mentionsApi || HEADER_NAME.test(line))) add(offset, match[1])
  }
  return [...found].map(([offset, version]) => ({ offset, version })).sort((left, right) => left.offset - right.offset)
}

/* Extracts what a migration needs from one source file. It reads text, not a
   syntax tree, so it covers every language an app backend may use. */
export function readSource(text: string, published: ReadonlySet<string>): SourceFacts {
  const lines = new SourceLines(text)
  const mentionsApi = API_MENTION.test(text)
  const versions = versionMatches(text, published, mentionsApi, lines)
  const { calls, ownVersions } = sourceCalls(text, versions, lines)
  return {
    calls,
    sdkCalls: [...text.matchAll(SDK_CALL)].map(match => ({
      service: match[1],
      method: match[2],
      line: lines.numberAt(match.index)
    })),
    versions: versions.map(({ offset, version }) => ({
      version,
      line: lines.numberAt(offset),
      shared: !ownVersions.has(offset)
    })),
    legacyLines: [...text.matchAll(LEGACY_HOST)].map(match => lines.numberAt(match.index)),
    mentionsApi,
    importsSdk: SDK_IMPORT.test(text)
  }
}
