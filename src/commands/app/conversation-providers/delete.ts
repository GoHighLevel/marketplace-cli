import { Args, Flags } from '@oclif/core'

import {
  loadConversationProvidersWorkspace,
  writeLocalConversationProviders
} from '../../../lib/conversations-providers/workspace.js'
import { GhlCommand } from '../../../lib/shared/command.js'
import { confirm, select } from '../../../lib/shared/prompts.js'

export default class AppConversationProvidersDelete extends GhlCommand {
  static description = 'Remove a conversation provider file locally; run push to delete it in the portal'

  static examples = [
    '<%= config.bin %> app conversation-providers delete acme-sms',
    '<%= config.bin %> app conversation-providers delete 6650a1b2c3d4e5f6a7b8c9d0 --force --json'
  ]

  static enableJsonFlag = true

  static args = {
    provider: Args.string({ description: 'Provider filename (without .json) or id; prompted when omitted' })
  }

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    force: Flags.boolean({ description: 'Remove the file without prompting' })
  }

  protected async execute(): Promise<unknown> {
    const { args, flags } = await this.parse(AppConversationProvidersDelete)
    const interactive = Boolean(process.stdin.isTTY) && !this.jsonEnabled()
    if (!interactive && (!args.provider?.trim() || !flags.force)) {
      throw new Error('Pass the provider filename or id and --force when running non-interactively.')
    }
    const workspace = await loadConversationProvidersWorkspace(flags.directory)
    if (workspace.manifest.providers.length === 0) throw new Error('This app has no local conversation providers.')
    const selector =
      args.provider?.trim().replace(/\.json$/, '') ??
      (await select({
        message: 'Conversation provider to remove:',
        choices: workspace.manifest.providers.map(provider => ({
          name: `${provider.name} (${provider.key}.json)`,
          value: provider.key
        }))
      }))
    const provider = workspace.manifest.providers.find(item => item.key === selector || item.id === selector)
    if (!provider) throw new Error(`Conversation provider "${selector}" was not found in the local files.`)
    if (!flags.force) {
      const approved = await confirm({ message: `Remove ${provider.key}.json ("${provider.name}")?`, default: false })
      if (!approved) {
        this.log('Cancelled — nothing was changed.')
        return
      }
    }
    const manifest = {
      ...workspace.manifest,
      providers: workspace.manifest.providers.filter(item => item.key !== provider.key)
    }
    await writeLocalConversationProviders(workspace.directory, manifest)
    const result = {
      appId: workspace.appId,
      key: provider.key,
      id: provider.id ?? null,
      stagedDeletion: Boolean(provider.id)
    }
    if (this.jsonEnabled()) return result
    this.log(
      provider.id
        ? `Removed ${provider.key}.json. Run \`ghl app conversation-providers push\` to delete it in the portal.`
        : `Removed ${provider.key}.json; it was never pushed, so nothing changes in the portal.`
    )
  }
}
