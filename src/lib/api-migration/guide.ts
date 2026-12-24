import { findHeadings, headingText, type MarkdownHeading } from '../docs/markdown.js'
import { type Endpoint, endpointKey, endpointsIn } from './endpoints.js'

export interface GuideSection {
  title: string
  anchor: string
  /* The guide chapter, named after an API service. */
  chapter: string
  /* Error changes usually apply to a whole service. */
  kind: 'change' | 'error'
  /* Keys of the endpoints the section names. Empty: the whole chapter. */
  endpoints: ReadonlySet<string>
  /* Limits a whole-chapter section to paths with this parameter. */
  pathParameter?: string
  text: string
}

export interface MigrationGuide {
  from: string
  to: string
  /* Endpoint key in `from` -> its replacement in `to`. */
  replacements: ReadonlyMap<string, Endpoint>
  sections: readonly GuideSection[]
  /* Chapter -> keys of every endpoint it names. */
  chapterEndpoints: ReadonlyMap<string, ReadonlySet<string>>
}

const GUIDE_TITLE = /^Migration guide: (\S+) to (\S+)$/i
const RENAMED_ROW = /^\|\s*`([^`|]+)`\s*\|\s*`([^`|]+)`\s*\|\s*$/
const FENCED_BLOCK = /^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\s*$/gm
const WHOLE_CHAPTER = /applies to every/i
const PATH_PARAMETER = /every endpoint with `(\{\w+\})` in its path/i
const RENAMED_HEADING = /^renamed endpoints/i
const ERROR_HEADING = /^error changes/i

function keysIn(text: string): Set<string> {
  return new Set(endpointsIn(text).map(endpointKey))
}

function replacementRows(lines: readonly string[]): Array<[string, Endpoint]> {
  return lines.flatMap(line => {
    const row = RENAMED_ROW.exec(line)
    const [source] = row ? endpointsIn(row[1]) : []
    const [target] = row ? endpointsIn(row[2]) : []
    return source && target ? [[endpointKey(source), target] as [string, Endpoint]] : []
  })
}

function sectionText(lines: readonly string[], headings: readonly MarkdownHeading[], index: number): string {
  const heading = headings[index]
  const next = headings.slice(index + 1).find(candidate => candidate.level <= heading.level)
  return lines
    .slice(heading.line, next?.line ?? lines.length)
    .join('\n')
    .trim()
}

/* A section names its endpoints in its heading, else in its text. Example
   requests are left out: they show concrete ids, not the endpoint. */
function sectionEndpoints(title: string, text: string): Set<string> {
  const named = keysIn(title)
  if (named.size > 0) return named
  const prose = text.replace(FENCED_BLOCK, '')
  return WHOLE_CHAPTER.test(prose) ? new Set() : keysIn(prose)
}

function toSection(
  heading: MarkdownHeading,
  chapter: string,
  kind: GuideSection['kind'],
  lines: readonly string[],
  text: string
): GuideSection {
  const pathParameter = PATH_PARAMETER.exec(text)?.[1]
  return {
    title: heading.text,
    anchor: heading.anchor,
    chapter,
    kind,
    endpoints: sectionEndpoints(headingText(lines[heading.line]), text),
    ...(pathParameter ? { pathParameter } : {}),
    text
  }
}

/* Parses the published migration guide: one `##` chapter per service, each
   with a `###` renamed-endpoints table, `####` changes per endpoint, and
   `####` error changes. Undefined when the page is not such a guide. */
export function parseMigrationGuide(markdown: string): MigrationGuide | undefined {
  const lines = markdown.split(/\r?\n/)
  const headings = findHeadings(lines)
  const title = GUIDE_TITLE.exec(headings.find(heading => heading.level === 1)?.text ?? '')
  if (!title) return undefined

  const sections: GuideSection[] = []
  const chapterEndpoints = new Map<string, ReadonlySet<string>>()
  let chapter = ''
  let part = ''
  headings.forEach((heading, index) => {
    if (heading.level === 2) {
      chapter = heading.text
      part = ''
      chapterEndpoints.set(chapter, keysIn(sectionText(lines, headings, index).replace(FENCED_BLOCK, '')))
    } else if (heading.level === 3) {
      part = heading.text
    } else if (heading.level === 4 && !RENAMED_HEADING.test(part)) {
      const kind = ERROR_HEADING.test(part) ? 'error' : 'change'
      sections.push(toSection(heading, chapter, kind, lines, sectionText(lines, headings, index)))
    }
  })
  return { from: title[1], to: title[2], replacements: new Map(replacementRows(lines)), sections, chapterEndpoints }
}
