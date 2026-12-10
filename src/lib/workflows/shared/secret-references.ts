export const WORKFLOW_REMOTE_REFERENCE = '${remote}'
/* Only variables with this prefix resolve, so a workspace file (which may
   come from a hostile commit or an injected edit) cannot name an arbitrary
   secret of the developer's environment, such as a cloud or VCS token. */
export const WORKFLOW_ENV_PREFIX = 'GHL_'
export const WORKFLOW_ENV_REFERENCE = /^\$\{env:GHL_[A-Z0-9_]+\}$/
export const WORKFLOW_ENV_REFERENCE_SYNTAX = '${env:GHL_VARIABLE_NAME}'

const SAFE_LITERAL_HEADERS = new Set(['accept', 'accept-encoding', 'accept-language', 'content-type', 'user-agent'])

export function workflowHeaderRequiresReference(name: string): boolean {
  return !SAFE_LITERAL_HEADERS.has(name.trim().toLowerCase())
}

export function isWorkflowSecretReference(value: string): boolean {
  return value === WORKFLOW_REMOTE_REFERENCE || WORKFLOW_ENV_REFERENCE.test(value)
}

/* True for anything written as an environment reference, resolvable or not. */
export function looksLikeWorkflowEnvironmentReference(value: string): boolean {
  return value.startsWith('${env:')
}

export function workflowEnvironmentVariable(value: string): string | undefined {
  return /^\$\{env:(GHL_[A-Z0-9_]+)\}$/.exec(value)?.[1]
}
