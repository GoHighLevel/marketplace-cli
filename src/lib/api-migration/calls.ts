import { type DocumentedEndpoint, type Endpoint, type EndpointCatalog, endpointLabel } from './endpoints.js'
import type { ProjectScan, ScannedFile } from './scan.js'

export interface CodeLocation {
  file: string
  line: number
  /* The file never mentions HighLevel: it may call the app's own API. */
  uncertain?: boolean
  /* The code does not show which API version this request sends. */
  versionUnknown?: boolean
  /* The call goes through this SDK method. */
  sdkMethod?: string
}

/* One endpoint the code calls, with every place that calls it. */
export interface EndpointUse {
  endpoint: DocumentedEndpoint
  /* The version whose documentation has the endpoint. */
  version: string
  /* True when the code already sends the target version there. */
  onTarget: boolean
  locations: CodeLocation[]
}

export interface UnresolvedCall {
  label: string
  reason: string
  locations: CodeLocation[]
}

export interface ResolvedCalls {
  uses: EndpointUse[]
  unresolved: UnresolvedCall[]
}

export interface ApiCatalogs {
  target: string
  /* Every published version, newest first. */
  catalogs: ReadonlyMap<string, EndpointCatalog>
}

/* SDK services that are not named after their docs section. */
const SDK_SERVICE_NAMES: Readonly<Record<string, string>> = {
  admanager: 'ad-publishing',
  ad_manager: 'ad-publishing',
  socialmediaposting: 'social-planner',
  social_media_posting: 'social-planner'
}

interface FoundCall {
  label: string
  match: DocumentedEndpoint | undefined
  version: string
  onTarget: boolean
  reason?: string
  location: CodeLocation
}

interface SentVersion {
  version?: string
  /* False when the code leaves room for another version. Such a call is never
     reported as migrated. */
  certain: boolean
}

/* The version a request sends: its own, else the one every shared setting of
   its file agrees on, else the one the whole project agrees on. */
function sentVersion(
  call: ScannedFile['calls'][number],
  file: ScannedFile,
  projectVersions: ReadonlySet<string>,
  target: string
): SentVersion {
  if (call.version) return { version: call.version, certain: true }
  const shared = file.versions.filter(literal => literal.shared)
  const versions = shared.length > 0 ? new Set(shared.map(literal => literal.version)) : projectVersions
  if (versions.size === 1 && !call.runtimeVersion) return { version: [...versions][0], certain: true }
  const [nearest] = shared
    .filter(({ version }) => version !== target)
    .sort((left, right) => Math.abs(left.line - call.line) - Math.abs(right.line - call.line))
  return { version: nearest?.version, certain: false }
}

/* The versions to look a call up in: the one it sends, then the others from
   the newest down. The target comes last unless the call sends it. */
function lookupOrder(sent: string | undefined, { target, catalogs }: ApiCatalogs): string[] {
  const older = [...catalogs.keys()].filter(version => version !== target)
  return [...new Set([...(sent ? [sent] : []), ...older, target])]
}

function lookUp(
  sent: string | undefined,
  api: ApiCatalogs,
  find: (catalog: EndpointCatalog) => DocumentedEndpoint | undefined
): Pick<FoundCall, 'match' | 'version' | 'onTarget'> {
  for (const version of lookupOrder(sent, api)) {
    const catalog = api.catalogs.get(version)
    const match = catalog ? find(catalog) : undefined
    if (match) return { match, version, onTarget: sent === api.target && version === api.target }
  }
  return { match: undefined, version: sent ?? api.target, onTarget: false }
}

/* Every method any version documents on a path. When the code does not show
   the method, it is known only if there has never been another. */
function methodsOnPath(path: string, { catalogs }: ApiCatalogs): string[] {
  const endpoints = [...catalogs.values()].flatMap(catalog => catalog.onPath(path))
  return [...new Set(endpoints.map(endpoint => endpoint.method))]
}

function resolveSourceCall(
  call: ScannedFile['calls'][number],
  sent: string | undefined,
  location: CodeLocation,
  api: ApiCatalogs
): FoundCall {
  const label = (method?: string) => `${method ?? '(method not shown)'} ${call.path}`
  const unresolved = { match: undefined, version: sent ?? api.target, onTarget: false, location }
  if (call.partial) {
    const reason = 'the code builds the rest of this path in a way that could not be read'
    return { label: `${label(call.method)}…`, ...unresolved, reason }
  }
  const documented = methodsOnPath(call.path, api)
  const method = call.method ?? (documented.length === 1 ? documented[0] : undefined)
  if (method) {
    const endpoint: Endpoint = { method, path: call.path }
    const found = lookUp(sent, api, catalog => catalog.find(endpoint))
    if (found.match) return { label: label(method), ...found, location }
  }
  const reason =
    documented.length > 0
      ? `documented methods on this path: ${documented.join(', ')}`
      : 'no published version documents this path'
  return { label: label(method), ...unresolved, reason }
}

function fileCalls(file: ScannedFile, projectVersions: ReadonlySet<string>, api: ApiCatalogs): FoundCall[] {
  const mentionsApi = file.mentionsApi || file.versions.length > 0
  return file.calls.flatMap(call => {
    const uncertain = call.origin !== 'host' && !mentionsApi
    const { version, certain } = sentVersion(call, file, projectVersions, api.target)
    const versionUnknown = !certain && (call.runtimeVersion || projectVersions.size > 0)
    const location = {
      file: file.file,
      line: call.line,
      ...(uncertain ? { uncertain } : {}),
      ...(versionUnknown ? { versionUnknown } : {})
    }
    const found = resolveSourceCall(call, version, location, api)
    if (found.match || call.origin === 'host') return [found]
    /* Other paths count as HighLevel calls only when the docs know them. */
    const known = [...api.catalogs.values()].some(catalog => catalog.hasRoot(call.path))
    return known && !uncertain && (call.method || call.partial) ? [found] : []
  })
}

/* The installed SDK decides the routes it calls, whatever version the code
   sets elsewhere. */
function sdkCalls(file: ScannedFile, sdkVersion: string | undefined, api: ApiCatalogs): FoundCall[] {
  return file.sdkCalls.flatMap(({ service, method, line }) => {
    const section = SDK_SERVICE_NAMES[service.toLowerCase()] ?? service
    const found = lookUp(sdkVersion, api, catalog => catalog.operation(section, method))
    const location = { file: file.file, line, sdkMethod: `${service}.${method}` }
    return found.match ? [{ label: `${service}.${method}`, ...found, location }] : []
  })
}

function group(found: readonly FoundCall[]): ResolvedCalls {
  const uses = new Map<string, EndpointUse>()
  const unresolved = new Map<string, UnresolvedCall>()
  for (const { label, match, version, onTarget, reason = '', location } of found) {
    const same = ({ file, line }: CodeLocation) => file === location.file && line === location.line
    if (match) {
      const key = `${version} ${onTarget} ${endpointLabel(match)}`
      const known = uses.get(key)?.locations ?? []
      const locations = known.some(same) ? known : [...known, location]
      uses.set(key, { endpoint: match, version, onTarget, locations })
    } else {
      const known = unresolved.get(label)?.locations ?? []
      const locations = known.some(same) ? known : [...known, location]
      unresolved.set(label, { label, reason, locations })
    }
  }
  return { uses: [...uses.values()], unresolved: [...unresolved.values()] }
}

/* SDK majors from 4 on call the API version of the same number. An older SDK
   sends the version the app gives it, but never calls the target's routes. */
function sdkCalledVersion(
  scan: ProjectScan,
  projectVersions: ReadonlySet<string>,
  api: ApiCatalogs
): string | undefined {
  const majors = scan.sdkPackages.map(({ version }) => Number.parseInt(version, 10))
  if (majors.length > 0 && `v${Math.min(...majors)}` === api.target) return api.target
  const older = [...projectVersions].filter(version => version !== api.target)
  return older.length === 1 ? older[0] : undefined
}

/* Matches the calls found in the code to documented endpoints. */
export function resolveCalls(scan: ProjectScan, api: ApiCatalogs): ResolvedCalls {
  const projectVersions = new Set(
    scan.files.flatMap(file => file.versions.filter(literal => literal.shared).map(literal => literal.version))
  )
  const usesSdk = scan.sdkPackages.length > 0 || scan.files.some(file => file.importsSdk)
  const sdkVersion = sdkCalledVersion(scan, projectVersions, api)
  return group(
    scan.files.flatMap(file => [
      ...fileCalls(file, projectVersions, api),
      ...(usesSdk ? sdkCalls(file, sdkVersion, api) : [])
    ])
  )
}
