export interface ConversationProviderPrerequisites {
  // Providers without a portal id, which a push would create.
  newProviderCount: number
  allowedScopes: readonly string[]
  redirectUris: readonly string[]
  clientKeyCount: number
  userTypes: readonly string[]
}

const SUFFIX = 'before conversation providers can be created.'

/* The portal creates a provider only for an app with OAuth set up (a client
   key, a redirect URI, and scopes) that sub-accounts can install. */
export function conversationProviderPrerequisiteErrors(input: ConversationProviderPrerequisites): string[] {
  if (input.newProviderCount === 0) return []
  const errors: string[] = []
  if (input.allowedScopes.length === 0) {
    errors.push(`ghl-app.json.oauth.allowedScopes must contain at least one scope ${SUFFIX}`)
  }
  if (input.redirectUris.length === 0) {
    errors.push(`ghl-app.json.oauth.redirectUris must contain at least one OAuth redirect URI ${SUFFIX}`)
  }
  if (input.clientKeyCount === 0) {
    errors.push(`ghl-app.json.oauth.clientKeys must contain at least one client key ${SUFFIX}`)
  }
  if (!input.userTypes.includes('Location')) {
    errors.push(`ghl-app.json.listing.userTypes must include "Location" ${SUFFIX}`)
  }
  return errors
}
