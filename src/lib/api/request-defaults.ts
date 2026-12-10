export const REQUEST_TIMEOUT_MS = 30_000

/* Shared by every request that carries a token or a one-time code: a
   redirect would replay it elsewhere, and a stalled connection must not
   hang the command. */
export function secureRequestInit(): Pick<RequestInit, 'redirect' | 'signal'> {
  return { redirect: 'error', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }
}
