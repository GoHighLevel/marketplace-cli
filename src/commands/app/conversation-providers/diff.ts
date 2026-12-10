import { Flags } from '@oclif/core'

import { loadConversationProvidersSyncContext } from '../../../lib/conversations-providers/command-context.js'
import { conversationProviderOperationLabel } from '../../../lib/conversations-providers/sync.js'
import { GhlCommand } from '../../../lib/shared/command.js'
import { withSpinner } from '../../../lib/shared/spinner.js'

export default class AppConversationProvidersDiff extends GhlCommand {
  static description = 'Compare local conversation provider files with the last pull and the portal'

  static examples = [
    '<%= config.bin %> app conversation-providers diff',
    '<%= config.bin %> app conversation-providers diff --directory ./my-app --json'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppConversationProvidersDiff)
    const { appId, plan } = await withSpinner(
      'Comparing conversation providers...',
      () => loadConversationProvidersSyncContext(flags.directory),
      { quiet: this.jsonEnabled() }
    )
    const result = {
      appId,
      localChanges: plan.localChanges,
      portalChanges: plan.remoteChanges,
      conflicts: plan.conflicts,
      errors: plan.errors,
      operations: plan.operations.map(conversationProviderOperationLabel)
    }
    if (this.jsonEnabled()) {
      if (plan.conflicts.length > 0 || plan.errors.length > 0) process.exitCode = 1
      return result
    }
    this.log(`Local changes: ${result.localChanges.length}`)
    for (const change of result.localChanges) this.log(`  local    ${change}`)
    this.log(`Portal changes: ${result.portalChanges.length}`)
    for (const change of result.portalChanges) this.log(`  portal   ${change}`)
    for (const conflict of result.conflicts) this.log(`  conflict ${conflict}`)
    for (const error of result.errors) this.log(`  invalid  ${error}`)
    this.log(`API operations: ${result.operations.join(', ') || 'none'}`)
    if (plan.conflicts.length > 0 || plan.errors.length > 0) process.exitCode = 1
  }
}
