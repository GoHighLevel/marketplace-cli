import type { ApiClientConstructor } from '../core.js'
import { isConversationProvider } from '../normalizers/conversation-providers.js'
import { isRecord } from '../response.js'
import type { ConversationProvider, ConversationProviderBody, ConversationProviderCreateBody } from '../types.js'

const PAGE_SIZE = 100
const MAX_PAGES = 100

/* Listing and deleting go through the marketplace service; creating and
   editing go to the conversations service, as the developer portal does. */
export function withConversationProviders<TBase extends ApiClientConstructor>(Base: TBase) {
  return class extends Base {
    async listConversationProviders(appId: string): Promise<ConversationProvider[]> {
      await this.ensureTeam()
      const providers: ConversationProvider[] = []
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const response = await this.request<unknown>(`/app/${appId}/conversationProviders`, {
          query: { limit: PAGE_SIZE, skip: page * PAGE_SIZE }
        })
        if (
          !isRecord(response) ||
          !Array.isArray(response.conversationProviders) ||
          !response.conversationProviders.every(isConversationProvider) ||
          typeof response.count !== 'number'
        ) {
          throw new Error('Conversation providers API returned an unexpected response.')
        }
        providers.push(...response.conversationProviders)
        if (response.conversationProviders.length < PAGE_SIZE || providers.length >= response.count) break
      }
      return providers
    }

    async createConversationProvider(body: ConversationProviderCreateBody): Promise<ConversationProvider> {
      await this.ensureTeam()
      const response = await this.request<unknown>('/providers', {
        baseUrl: this.config.conversationsUrl,
        method: 'POST',
        body
      })
      const created = isRecord(response) ? response.conversationProvider : undefined
      if (!isConversationProvider(created)) {
        throw new Error('Conversation provider create API returned an unexpected response.')
      }
      return created
    }

    async updateConversationProvider(providerId: string, body: ConversationProviderBody): Promise<void> {
      await this.ensureTeam()
      await this.request<unknown>(`/providers/${providerId}`, {
        baseUrl: this.config.conversationsUrl,
        method: 'PUT',
        body
      })
    }

    async deleteConversationProvider(appId: string, providerId: string): Promise<void> {
      await this.ensureTeam()
      await this.request<unknown>(`/app/${appId}/conversationProviders/${providerId}`, { method: 'DELETE' })
    }
  }
}
