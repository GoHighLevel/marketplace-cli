import { isFresh } from './cache.js'

export interface Reloadable {
  loadedAt: number
  /* True when a source could not be refreshed and an older copy is served. */
  stale: boolean
}

export interface ReloadableOptions<Value extends Reloadable> {
  build: () => Promise<Value>
  now: () => number
  maxAgeMs: number
}

const STALE_RETRY_MS = 5 * 60 * 1000

/* A value built from the docs and kept in memory until it expires.
   Concurrent readers share one build, a failed first build is retried next
   time, and a failed rebuild keeps serving the last good value. */
export class ReloadableValue<Value extends Reloadable> {
  private loading?: Promise<Value>

  constructor(private readonly options: ReloadableOptions<Value>) {}

  async get(): Promise<Value> {
    const current = this.loading
    const previous = current ? await current.catch(() => undefined) : undefined
    if (previous && this.isCurrent(previous)) return previous
    if (current && this.loading !== current) return this.get()

    const next = this.rebuild(previous)
    this.loading = next
    next.catch(() => {
      if (this.loading === next) this.loading = undefined
    })
    return next
  }

  /* Expiry runs from the in-memory load, not the documents' age, so an
     offline fallback retries the network occasionally instead of on every
     read. */
  private isCurrent(value: Value): boolean {
    const { maxAgeMs, now } = this.options
    return isFresh(value.loadedAt, now(), value.stale ? Math.min(STALE_RETRY_MS, maxAgeMs) : maxAgeMs)
  }

  private async rebuild(previous: Value | undefined): Promise<Value> {
    try {
      return await this.options.build()
    } catch (error) {
      if (!previous) throw error
      return { ...previous, loadedAt: this.options.now(), stale: true }
    }
  }
}
