import { Flags } from '@oclif/core'

import {
  applyConversationProvidersPush,
  planConversationProvidersPush
} from '../../../lib/conversations-providers/push.js'
import { GhlCommand } from '../../../lib/shared/command.js'
import { confirm } from '../../../lib/shared/prompts.js'
import { withSpinner } from '../../../lib/shared/spinner.js'

export default class AppConversationProvidersPush extends GhlCommand {
  static description = 'Create, update, and delete conversation providers to match the local files'

  static examples = [
    '<%= config.bin %> app conversation-providers push',
    '<%= config.bin %> app conversation-providers push --dry-run --json',
    '<%= config.bin %> app conversation-providers push --force'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    'dry-run': Flags.boolean({ description: 'Validate and show the API plan without changing remote or local files' }),
    force: Flags.boolean({ description: 'Apply the changes without prompting' })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppConversationProvidersPush)
    const { context, operations } = await withSpinner(
      'Validating and planning conversation provider push...',
      () => planConversationProvidersPush(flags.directory),
      { quiet: this.jsonEnabled() }
    )
    if (flags['dry-run']) {
      const result = { dryRun: true, appId: context.appId, operations }
      if (this.jsonEnabled()) return result
      this.log(`Validation passed. API operations: ${operations.join(', ') || 'none'}.`)
      return
    }
    if (operations.length > 0 && !flags.force) {
      if (!process.stdin.isTTY || this.jsonEnabled()) {
        throw new Error(
          'Conversation provider changes apply to installed sub-accounts immediately; pass --force to push them non-interactively.'
        )
      }
      this.log(`API operations: ${operations.join(', ')}`)
      const approved = await confirm({
        message: `Apply ${operations.length} conversation provider change(s)? They take effect for installed sub-accounts immediately.`,
        default: false
      })
      if (!approved) {
        this.log('Cancelled — nothing was changed.')
        return
      }
    }
    const { execution, files } = await withSpinner(
      'Pushing conversation providers...',
      () => applyConversationProvidersPush(context),
      { quiet: this.jsonEnabled() }
    )
    if (execution.failed > 0) process.exitCode = 1
    if (this.jsonEnabled()) return { appId: context.appId, ...execution, files }
    if (execution.total === 0) {
      this.log('No conversation provider API updates were required; local files are synchronized.')
      return
    }
    this.log(`Conversation provider push complete: ${execution.succeeded} succeeded, ${execution.failed} failed.`)
    for (const item of execution.results) {
      this.log(`  ${item.success ? 'succeeded' : 'failed'}  ${item.operation}${item.error ? ` — ${item.error}` : ''}`)
    }
    if (execution.failed > 0) {
      this.log(
        'Failed changes stay pending in the local files. Fix them and push again, or run ' +
          '`ghl app conversation-providers pull --force` to discard them.'
      )
    }
  }
}
