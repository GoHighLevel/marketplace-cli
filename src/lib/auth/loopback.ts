import http from 'node:http'
import type { AddressInfo } from 'node:net'

export interface LoopbackServer {
  port: number
  /* Resolves with the one-time code once the browser redirects back. */
  waitForCode: Promise<string>
  close: () => void
}

const SUCCESS_HTML = `<!doctype html><html><body style="font-family:sans-serif;text-align:center;padding-top:80px">
<h2>Login successful</h2><p>You can close this tab and return to your terminal.</p></body></html>`

const ERROR_HTML = `<!doctype html><html><body style="font-family:sans-serif;text-align:center;padding-top:80px">
<h2>Login failed</h2><p>Return to your terminal for details.</p></body></html>`

export interface LoopbackCallbackResult {
  status: number
  html?: string
  code?: string
  error?: Error
}

function parseRequestUrl(requestUrl: string | undefined): URL | undefined {
  try {
    return new URL(requestUrl ?? '/', 'http://127.0.0.1')
  } catch {
    return undefined
  }
}

/* Only a request carrying the state the CLI generated settles the pending
   login (through `code` or `error`; the portal's approval page sends the
   state on its denial redirect too). Anything else, including a malformed
   request line, is answered and otherwise ignored, so a stray local request
   can neither abort the login nor crash the process. */
export function handleLoopbackCallback(
  method: string | undefined,
  requestUrl: string | undefined,
  expectedState: string
): LoopbackCallbackResult {
  const url = parseRequestUrl(requestUrl)
  if (!url) return { status: 400 }
  if (method !== 'GET' || url.pathname !== '/callback') return { status: 404 }
  if (url.searchParams.get('state') !== expectedState) return { status: 400, html: ERROR_HTML }

  const error = url.searchParams.get('error')
  if (error) {
    /* The value comes from whoever called the local callback, so it is reduced to a short safe token. */
    const reason =
      error
        .replace(/[^\w.-]+/g, ' ')
        .trim()
        .slice(0, 60) || 'unknown'
    return { status: 200, html: ERROR_HTML, error: new Error(`Login was denied in the browser (${reason})`) }
  }
  const code = url.searchParams.get('code')
  if (!code) {
    return { status: 400, html: ERROR_HTML, error: new Error('The login callback did not carry a code, aborting') }
  }
  return { status: 200, html: SUCCESS_HTML, code }
}

/* Binds to 127.0.0.1 only (never 0.0.0.0) so nothing off-machine can
   reach the callback. State mismatches are rejected to block code injection. */
export function startLoopbackServer(
  expectedState: string,
  timeoutMs = 300_000,
  keepProcessAlive = true
): Promise<LoopbackServer> {
  return new Promise((resolveServer, rejectServer) => {
    let resolveCode: (code: string) => void
    let rejectCode: (err: Error) => void
    const waitForCode = new Promise<string>((res, rej) => {
      resolveCode = res
      rejectCode = rej
    })

    const server = http.createServer((req, res) => {
      let result: LoopbackCallbackResult
      try {
        result = handleLoopbackCallback(req.method, req.url, expectedState)
      } catch {
        result = { status: 400 }
      }
      const headers = result.html ? { 'content-type': 'text/html' } : undefined
      res.writeHead(result.status, headers).end(result.html)
      if (result.error) rejectCode(result.error)
      if (result.code) resolveCode(result.code)
    })

    const timer = setTimeout(() => {
      rejectCode(new Error('Timed out waiting for browser login (5 minutes)'))
      server.close()
    }, timeoutMs)
    if (!keepProcessAlive) {
      timer.unref()
      server.unref()
    }

    server.once('error', error => {
      clearTimeout(timer)
      rejectServer(new Error(`Could not start the local login callback server: ${error.message}`))
    })
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      resolveServer({
        port,
        waitForCode: waitForCode.finally(() => {
          clearTimeout(timer)
          server.close()
        }),
        close: () => {
          clearTimeout(timer)
          server.close()
        }
      })
    })
  })
}
