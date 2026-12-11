import { Flags } from '@oclif/core'

import { readPullWorkspaceBinding } from '../../../lib/app/pull.js'
import { loadBillingRemoteContext } from '../../../lib/billing/command-context.js'
import { fetchConversationProvidersManifest } from '../../../lib/conversations-providers/service.js'
import { planConversationProvidersSync } from '../../../lib/conversations-providers/sync.js'
import {
  type ConversationProvidersWorkspace,
  loadConversationProvidersWorkspaceIfPresent,
  writeConversationProvidersWorkspace
} from '../../../lib/conversations-providers/workspace.js'
import { GhlCommand } from '../../../lib/shared/command.js'
import { errorMessage } from '../../../lib/shared/errors.js'
import { withSpinner } from '../../../lib/shared/spinner.js'

export default class AppConversationProvidersPull extends GhlCommand {
  static description = 'Pull the conversation providers into local JSON files'

  static examples = [
    '<%= config.bin %> app conversation-providers pull',
    '<%= config.bin %> app conversation-providers pull --directory ./my-app --force --json'
  ]

  static enableJsonFlag = true

  static flags = {
    app: Flags.string({ description: 'App id; must match the workspace app' }),
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    force: Flags.boolean({ description: 'Replace local provider changes with the portal state' })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppConversationProvidersPull)
    const binding = await readPullWorkspaceBinding(flags.directory)
    if (!binding) {
      throw new Error('No ghl-app.json was found. Run this command inside an app workspace or pass --directory.')
    }
    let existing: ConversationProvidersWorkspace | undefined
    try {
      existing = await loadConversationProvidersWorkspaceIfPresent(binding.directory)
    } catch (error) {
      if (!flags.force) {
        throw new Error(
          `${errorMessage(error, 'The local provider files could not be read.')}\n` +
            'Fix the files, or pass --force to replace them with the portal state.'
        )
      }
    }
    const context = await loadBillingRemoteContext({
      appId: flags.app,
      directory: binding.directory,
      requireWorkspaceMatch: true
    })
    const remote = await withSpinner(
      'Pulling conversation providers...',
      () =>
        fetchConversationProvidersManifest(context.client, context.appId, [
          existing?.manifest,
          existing?.state.baseline
        ]),
      { quiet: this.jsonEnabled() }
    )
    if (existing && !flags.force) {
      const pending = planConversationProvidersSync(existing.state.baseline, existing.manifest, remote).localChanges
      if (pending.length > 0) {
        throw new Error(
          `Pull would overwrite local conversation provider changes:\n- ${pending.join('\n- ')}\n` +
            'Push them first, or pass --force to replace them with the portal state.'
        )
      }
    }
    const files = await writeConversationProvidersWorkspace(binding.directory, remote)
    const result = { appId: context.appId, providers: remote.providers.length, files }
    if (this.jsonEnabled()) return result
    this.log(`Pulled ${result.providers} conversation provider(s).`)
    for (const file of files.providerFiles) this.log(`  ${file}`)
  }
}
