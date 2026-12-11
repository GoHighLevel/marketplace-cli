import { Flags } from '@oclif/core'

import { loadBillingRemoteContext } from '../../../lib/billing/command-context.js'
import { fetchConversationProvidersManifest } from '../../../lib/conversations-providers/service.js'
import { loadConversationProvidersWorkspaceIfPresent } from '../../../lib/conversations-providers/workspace.js'
import { GhlCommand } from '../../../lib/shared/command.js'
import { withSpinner } from '../../../lib/shared/spinner.js'
import { renderTable } from '../../../lib/shared/table.js'

export default class AppConversationProviders extends GhlCommand {
  static description = 'List the conversation providers registered for an app'

  static examples = [
    '<%= config.bin %> app conversation-providers',
    '<%= config.bin %> app conversation-providers --app 67ee6752f753647b1c9ae06e --json'
  ]

  static enableJsonFlag = true

  static flags = {
    app: Flags.string({ description: 'App id (defaults to the current workspace or selected app)' }),
    directory: Flags.string({ description: 'App workspace directory used to resolve the app id', default: '.' })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppConversationProviders)
    const context = await loadBillingRemoteContext({ appId: flags.app, directory: flags.directory })
    /* The local files only supply filenames for the listing; a broken
       workspace still lists the portal providers under derived names. */
    const local = context.directory
      ? await loadConversationProvidersWorkspaceIfPresent(context.directory).catch(() => undefined)
      : undefined
    const manifest = await withSpinner(
      'Loading conversation providers...',
      () => fetchConversationProvidersManifest(context.client, context.appId, [local?.manifest, local?.state.baseline]),
      { quiet: this.jsonEnabled() }
    )
    if (this.jsonEnabled()) return manifest
    if (manifest.providers.length === 0) {
      this.log('This app has no conversation providers.')
      return
    }
    this.log(
      renderTable(
        ['ID', 'FILE', 'NAME', 'TYPE', 'CUSTOM', 'DELIVERY URL'],
        manifest.providers.map(provider => [
          provider.id ?? '',
          `${provider.key}.json`,
          provider.name,
          provider.type,
          provider.isCustom ? 'yes' : 'no',
          provider.deliveryUrl
        ])
      )
    )
  }
}
