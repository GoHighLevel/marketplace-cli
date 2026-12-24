import type { DocEntry } from '../docs/catalog.js'
import { normalizeApiPath } from '../docs/search.js'

export interface Endpoint {
  method: string
  path: string
}

export interface DocumentedEndpoint extends Endpoint {
  /* The endpoint's docs page. */
  url: string
  service: string
  /* The compact reference of its service. */
  reference?: string
}

const ENDPOINT_TEXT = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/[\w{}:/.-]*)/g
const PAGE_NAME = /\/([^/]+)\.md$/
/* A literal segment stands for a path parameter only when it looks like an
   id: `/contacts/lookup` must not match `/contacts/{contactId}`. */
const ID_SEGMENT = /^(?=.*\d)[\w-]{6,}$/

/* Identifies an endpoint whatever its path parameters are called. */
export function endpointKey({ method, path }: Endpoint): string {
  return `${method} ${normalizeApiPath(path) || '/'}`
}

export function endpointLabel({ method, path }: Endpoint): string {
  return `${method} ${path}`
}

/* Every `METHOD /path` named in a text. */
export function endpointsIn(text: string): Endpoint[] {
  return [...text.matchAll(ENDPOINT_TEXT)].map(([, method, path]) => ({ method, path }))
}

/* `update-contact`, `updateContact`, and `update_contact` name one operation. */
export function operationName(name: string): string {
  return name.replace(/[-_]/g, '').toLowerCase()
}

function matchesTemplate(documented: readonly string[], called: readonly string[]): boolean {
  return (
    documented.length === called.length &&
    documented.every((segment, index) => {
      if (segment === called[index]) return true
      return segment === '{}' && ID_SEGMENT.test(called[index])
    })
  )
}

/* The documented endpoints of one API version, looked up by call. */
export class EndpointCatalog {
  readonly endpoints: readonly DocumentedEndpoint[]
  private readonly byPath = new Map<string, DocumentedEndpoint[]>()
  private readonly byOperation = new Map<string, DocumentedEndpoint>()
  private readonly roots = new Set<string>()

  constructor(entries: readonly DocEntry[]) {
    this.endpoints = entries.flatMap(({ method, path, url, section, reference }) =>
      method && path ? [{ method, path, url, service: section, ...(reference ? { reference } : {}) }] : []
    )
    for (const endpoint of this.endpoints) {
      const path = normalizeApiPath(endpoint.path)
      this.byPath.set(path, [...(this.byPath.get(path) ?? []), endpoint])
      this.roots.add(path.split('/')[1])
      const page = PAGE_NAME.exec(endpoint.url)?.[1]
      if (page) this.byOperation.set(`${operationName(endpoint.service)}.${operationName(page)}`, endpoint)
    }
  }

  /* Endpoints on a path, one per method. */
  onPath(path: string): readonly DocumentedEndpoint[] {
    const called = normalizeApiPath(path)
    const exact = this.byPath.get(called)
    if (exact) return exact
    const segments = called.split('/')
    const template = [...this.byPath.keys()].find(documented => matchesTemplate(documented.split('/'), segments))
    return template === undefined ? [] : (this.byPath.get(template) ?? [])
  }

  find(endpoint: Endpoint): DocumentedEndpoint | undefined {
    return this.onPath(endpoint.path).find(candidate => candidate.method === endpoint.method)
  }

  /* The endpoint an SDK method calls: SDK methods are named after the
     operations that name the docs pages. */
  operation(service: string, method: string): DocumentedEndpoint | undefined {
    return this.byOperation.get(`${operationName(service)}.${operationName(method)}`)
  }

  /* The endpoint on the docs page of the same name. Page names follow the
     operation, so they survive a changed method or path. */
  samePage(endpoint: DocumentedEndpoint): DocumentedEndpoint | undefined {
    return this.operation(endpoint.service, PAGE_NAME.exec(endpoint.url)?.[1] ?? '')
  }

  /* Whether any documented path starts with this path's first segment. */
  hasRoot(path: string): boolean {
    return this.roots.has(normalizeApiPath(path).split('/')[1] ?? '')
  }
}
