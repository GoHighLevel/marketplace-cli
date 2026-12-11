export const REQUEST_TIMEOUT_MS = 30_000
/* Uploads carry up to several megabytes a request, so they get longer. */
export const UPLOAD_TIMEOUT_MS = 300_000

/* Shared by every request that carries a token or a one-time code: a
   redirect would replay it elsewhere, and a stalled connection must not
   hang the command. */
export function secureRequestInit(timeoutMs = REQUEST_TIMEOUT_MS): Pick<RequestInit, 'redirect' | 'signal'> {
  return { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) }
}

/* AbortSignal.timeout rejects the fetch with a TimeoutError; a signal that
   fires while the body is still being read surfaces as an AbortError. */
export function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
}
