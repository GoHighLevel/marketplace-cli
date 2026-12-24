import type { DocsService } from '../docs/service.js'
import { MIGRATION_GUIDE_URL } from '../docs/source.js'
import { findHeadings } from '../docs/markdown.js'
import { type ApiCatalogs, type CodeLocation, type EndpointUse, resolveCalls, type UnresolvedCall } from './calls.js'
import { CodedError } from '../shared/errors.js'
import {
  type DocumentedEndpoint,
  EndpointCatalog,
  type Endpoint,
  endpointKey,
  endpointLabel,
  endpointsIn,
  operationName
} from './endpoints.js'
import { type GuideSection, type MigrationGuide, parseMigrationGuide } from './guide.js'
import { type EndpointReference, parseEndpointReference, referenceDifferences } from './reference.js'
import { type ProjectScan, scanProject, type SdkPackage } from './scan.js'

export interface EndpointPlan {
  use: EndpointUse
  /* Undefined: the target version documents no replacement. */
  replacement?: DocumentedEndpoint
  renamed: boolean
  /* What the old reference advises when there is no replacement. */
  advice?: string
  sections: GuideSection[]
  /* Differences between the two references that the guide does not cover. */
  differences: string[]
}

export interface MigrationPlan {
  directory: string
  target: string
  guide?: MigrationGuide
  /* Endpoints to change, and those that only need the new version sent. */
  endpoints: EndpointPlan[]
  onTarget: EndpointUse[]
  unresolved: UnresolvedCall[]
  /* Where the code sets an older version. */
  versionLocations: Array<CodeLocation & { version: string }>
  legacyLocations: CodeLocation[]
  missingScopes: string[]
  /* False when no ghl-app.json shows what the app requests today. */
  scopesChecked: boolean
  sdkPackages: SdkPackage[]
  skipped: string[]
  truncated: boolean
}

const MAX_REPLACEMENT_STEPS = 3

/* Reads the references a plan needs, downloading each service once. */
class ReferenceReader {
  private readonly services = new Map<string, Promise<ReadonlyMap<string, string>>>()

  constructor(private readonly docs: DocsService) {}

  async read(endpoint: DocumentedEndpoint): Promise<EndpointReference | undefined> {
    if (!endpoint.reference) return undefined
    const sections = this.services.get(endpoint.reference) ?? this.load(endpoint.reference)
    this.services.set(endpoint.reference, sections)
    const section = (await sections).get(endpointKey(endpoint))
    return section === undefined ? undefined : parseEndpointReference(section)
  }

  private async load(url: string): Promise<ReadonlyMap<string, string>> {
    const lines = (await this.docs.readPage(url)).split(/\r?\n/)
    const headings = findHeadings(lines).filter(heading => heading.level <= 3)
    return new Map(
      headings.flatMap((heading, index): Array<[string, string]> => {
        const [endpoint] = heading.level === 3 ? endpointsIn(lines[heading.line + 1] ?? '') : []
        const text = lines.slice(heading.line, headings[index + 1]?.line).join('\n')
        return endpoint ? [[endpointKey(endpoint), text]] : []
      })
    )
  }
}

interface PlanSources {
  api: ApiCatalogs
  guide?: MigrationGuide
  references: ReferenceReader
}

/* A section for a whole chapter covers the service the chapter is named
   after or, when there is none, the endpoints the chapter names. */
function chapterApplies(section: GuideSection, replacement: DocumentedEndpoint, { api, guide }: PlanSources): boolean {
  if (section.pathParameter && !replacement.path.includes(section.pathParameter)) return false
  const chapter = operationName(section.chapter.replace(/\s+/g, ''))
  if (operationName(replacement.service) === chapter) return true
  const services = api.catalogs.get(api.target)?.endpoints.map(endpoint => operationName(endpoint.service)) ?? []
  const named = guide?.chapterEndpoints.get(section.chapter)
  return !services.includes(chapter) && Boolean(named?.has(endpointKey(replacement)))
}

function guideSections(source: Endpoint, replacement: DocumentedEndpoint, sources: PlanSources): GuideSection[] {
  const keys = [endpointKey(source), endpointKey(replacement)]
  return (sources.guide?.sections ?? []).filter(section =>
    section.endpoints.size > 0
      ? keys.some(key => section.endpoints.has(key))
      : chapterApplies(section, replacement, sources)
  )
}

/* Finds the endpoint that took over in the target version: by the guide's
   renames, the same request line, the same docs page, or the successor an
   old reference names, going through intermediate versions when needed. */
async function findReplacement(
  source: DocumentedEndpoint,
  sources: PlanSources,
  steps = MAX_REPLACEMENT_STEPS
): Promise<DocumentedEndpoint | undefined> {
  const { api, guide, references } = sources
  const target = api.catalogs.get(api.target)
  const renamed = guide?.replacements.get(endpointKey(source))
  const match = target?.find(renamed ?? source) ?? target?.samePage(source)
  if (match || steps === 0) return match
  const [successor] = endpointsIn((await references.read(source))?.successor ?? '')
  const catalogs = [...api.catalogs.values()]
  const next =
    (successor && catalogs.map(catalog => catalog.find(successor)).find(Boolean)) ||
    catalogs.map(catalog => catalog.samePage(source)).find(page => page && endpointKey(page) !== endpointKey(source))
  return next ? findReplacement(next, sources, steps - 1) : undefined
}

async function planEndpoint(use: EndpointUse, sources: PlanSources): Promise<EndpointPlan> {
  const { guide, references } = sources
  const replacement = await findReplacement(use.endpoint, sources)
  if (!replacement) {
    const advice = (await references.read(use.endpoint))?.deprecation
    return { use, renamed: false, sections: [], differences: [], ...(advice ? { advice } : {}) }
  }
  const sections = guideSections(use.endpoint, replacement, sources)
  const covered = use.version === guide?.from && sections.some(section => section.kind === 'change')
  const [before, after] = covered
    ? []
    : await Promise.all([references.read(use.endpoint), references.read(replacement)])
  return {
    use,
    replacement,
    renamed: endpointKey(use.endpoint) !== endpointKey(replacement),
    sections,
    differences: before && after ? referenceDifferences(before, after) : []
  }
}

/* Scopes the target endpoints need that the app does not request yet or,
   without a ghl-app.json, that the old endpoints did not need. */
async function missingScopes(
  plans: readonly EndpointPlan[],
  onTarget: readonly EndpointUse[],
  requested: ReadonlySet<string> | undefined,
  references: ReferenceReader
): Promise<string[]> {
  const scopesOf = async (endpoints: readonly DocumentedEndpoint[]) =>
    (await Promise.all(endpoints.map(endpoint => references.read(endpoint)))).flatMap(
      reference => reference?.scopes ?? []
    )
  const targets = plans.flatMap(plan => (plan.replacement ? [plan.replacement] : []))
  const needed = await scopesOf(requested ? [...targets, ...onTarget.map(use => use.endpoint)] : targets)
  const available = requested ?? new Set(await scopesOf(plans.map(plan => plan.use.endpoint)))
  return [...new Set(needed)].filter(scope => !available.has(scope)).sort()
}

async function loadCatalogs(docs: DocsService): Promise<ApiCatalogs> {
  const { latest, published } = await docs.apiVersions()
  const catalogs = await Promise.all(
    published.map(async version => [version, new EndpointCatalog(await docs.apiEndpoints(version))] as const)
  )
  return { target: latest, catalogs: new Map(catalogs) }
}

/* The guide helps only when it leads to the latest version. Without one the
   plan relies on the references; a guide that exists but cannot be read
   fails the plan, which would otherwise deny that replacements exist. */
async function loadGuide(docs: DocsService, target: string): Promise<MigrationGuide | undefined> {
  const markdown = await docs.readPage(MIGRATION_GUIDE_URL).catch(error => {
    if (error instanceof CodedError && error.code === 'DOC_NOT_FOUND') return ''
    throw error
  })
  const guide = parseMigrationGuide(markdown)
  return guide?.to === target ? guide : undefined
}

function legacyLocations(scan: ProjectScan): CodeLocation[] {
  return scan.files.flatMap(({ file, legacyLines }) => legacyLines.map(line => ({ file, line })))
}

function byEndpoint(left: EndpointPlan, right: EndpointPlan): number {
  const [first, second] = [left, right].map(({ use }) => `${use.endpoint.path} ${endpointLabel(use.endpoint)}`)
  return first.localeCompare(second)
}

/* Compares the HighLevel API calls in a source folder with the latest API
   version. Read-only: the caller makes the edits and runs it again. */
export async function planApiMigration(
  docs: DocsService,
  directory: string,
  signal?: AbortSignal
): Promise<MigrationPlan> {
  const api = await loadCatalogs(docs)
  const scan = await scanProject(directory, new Set(api.catalogs.keys()), signal)
  const { uses, unresolved } = resolveCalls(scan, api)
  const guide = await loadGuide(docs, api.target)
  const references = new ReferenceReader(docs)
  signal?.throwIfAborted()

  const onTarget = uses.filter(use => use.onTarget)
  const endpoints = await Promise.all(
    uses.filter(use => !use.onTarget).map(use => planEndpoint(use, { api, guide, references }))
  )
  return {
    directory,
    target: api.target,
    ...(guide ? { guide } : {}),
    endpoints: endpoints.sort(byEndpoint),
    onTarget,
    unresolved,
    versionLocations: scan.files.flatMap(({ file, versions }) =>
      versions.filter(({ version }) => version !== api.target).map(({ line, version }) => ({ file, line, version }))
    ),
    legacyLocations: legacyLocations(scan),
    missingScopes: await missingScopes(endpoints, onTarget, scan.requestedScopes, references),
    scopesChecked: scan.requestedScopes !== undefined,
    sdkPackages: scan.sdkPackages,
    skipped: scan.skipped,
    truncated: scan.truncated
  }
}
