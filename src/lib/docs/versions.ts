import { CodedError } from '../shared/errors.js'

/* The API versions the docs publish, newest first. */
export interface ApiVersions {
  latest: string
  published: string[]
}

/* `v4`, or the date form older versions use, such as `2021-07-28`. */
export const API_VERSION_PATTERN = /^(?:v\d+|\d{4}-\d{2}-\d{2})$/

const VERSION_INDEX_LINK = /^- \[(.+?)\]\(https:\/\/[^)\s]+\/docs\/llms\/([^/)\s]+)\/llms\.txt\)/
const ENDPOINT_PAGE = /^\/docs\/(?:([^/]+)\/)?ghl\//

/* The docs entry page links one index per version and marks the latest. */
export function parseApiVersions(text: string): ApiVersions {
  const links = text.split(/\r?\n/).flatMap(line => {
    const link = VERSION_INDEX_LINK.exec(line)
    return link && API_VERSION_PATTERN.test(link[2]) ? [{ title: link[1], version: link[2] }] : []
  })
  const published = [...new Set(links.map(link => link.version))]
  const latest = links.find(link => /\(latest\)/i.test(link.title))?.version ?? published[0]
  if (!latest) throw new CodedError('DOCS_UNAVAILABLE', 'The documentation lists no API versions.')
  return { latest, published }
}

export function assertPublished(version: string, versions: ApiVersions): void {
  if (versions.published.includes(version)) return
  throw new CodedError(
    'INVALID_INPUT',
    `API version "${version}" is not documented. Published versions: ${versions.published.join(', ')}.`
  )
}

/* Endpoint pages of the latest version live under /docs/ghl/, those of older
   versions under /docs/<version>/ghl/. Undefined for any other page. */
export function endpointPageVersion(url: string, versions: ApiVersions): string | undefined {
  const page = ENDPOINT_PAGE.exec(new URL(url).pathname)
  if (!page) return undefined
  const version = page[1] ?? versions.latest
  return versions.published.includes(version) ? version : undefined
}

export function isEndpointPage(url: string): boolean {
  return URL.canParse(url) && ENDPOINT_PAGE.test(new URL(url).pathname)
}
