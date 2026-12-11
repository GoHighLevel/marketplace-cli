import { Flags } from '@oclif/core'

import { validateLocalConversationProviders } from '../../../lib/conversations-providers/command-context.js'
import { loadConversationProvidersWorkspace } from '../../../lib/conversations-providers/workspace.js'
import { GhlCommand } from '../../../lib/shared/command.js'

export default class AppConversationProvidersValidate extends GhlCommand {
  static description = 'Validate local conversation provider files without calling an API'

  static examples = [
    '<%= config.bin %> app conversation-providers validate',
    '<%= config.bin %> app conversation-providers validate --directory ./my-app --json'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppConversationProvidersValidate)
    const workspace = await loadConversationProvidersWorkspace(flags.directory)
    const errors = validateLocalConversationProviders(workspace)
    if (errors.length > 0) throw new Error(`Conversation provider configuration is invalid:\n- ${errors.join('\n- ')}`)
    const result = { valid: true, appId: workspace.appId, providers: workspace.manifest.providers.length, errors: [] }
    if (this.jsonEnabled()) return result
    this.log(`Conversation provider configuration is valid (${result.providers} provider(s)).`)
  }
}
