import { Flags } from '@oclif/core'

import { GhlCommand } from '../../../lib/shared/command.js'
import { applyExternalAuthPush, planExternalAuthPush } from '../../../lib/external-auth/push.js'
import { withSpinner } from '../../../lib/shared/spinner.js'

export default class AppExternalAuthPush extends GhlCommand {
  static description = 'Validate and push changed external-auth configuration to a draft app version'

  static examples = [
    '<%= config.bin %> app external-auth push',
    '<%= config.bin %> app external-auth push --dry-run --json'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    'dry-run': Flags.boolean({
      description: 'Validate and show changed paths without updating the portal or local state'
    })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppExternalAuthPush)
    const { context, changeDetails } = await withSpinner(
      'Validating and planning external-auth push...',
      () => planExternalAuthPush(flags.directory),
      { quiet: this.jsonEnabled() }
    )
    const preview = {
      appId: context.appId,
      versionId: context.versionId,
      updateRequired: context.plan.updateRequired,
      changedPaths: context.plan.localChanges
    }
    if (flags['dry-run']) {
      if (this.jsonEnabled()) return { dryRun: true, ...preview, changes: changeDetails }
      this.log(`Validation passed. API update: ${preview.updateRequired ? 'required' : 'none'}.`)
      for (const change of changeDetails) this.log(`  ${change}`)
      return
    }

    const outcome = await withSpinner('Pushing external authentication...', () => applyExternalAuthPush(context), {
      quiet: this.jsonEnabled()
    })
    const result = { ...preview, files: outcome.files }
    if (this.jsonEnabled()) return result
    this.log(
      outcome.updated
        ? 'External authentication was updated and verified.'
        : 'No external-auth API update was required; local files are synchronized.'
    )
  }
}
