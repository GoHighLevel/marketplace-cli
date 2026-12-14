import { Flags } from '@oclif/core'

import { sanitizeTerminalLines } from '../../../lib/api/response.js'
import { applyExternalAuthPush, planExternalAuthPush } from '../../../lib/external-auth/push.js'
import { isExternalAuthUrlChange } from '../../../lib/external-auth/sync.js'
import { GhlCommand } from '../../../lib/shared/command.js'
import { withSpinner } from '../../../lib/shared/spinner.js'

export default class AppExternalAuthPush extends GhlCommand {
  static description = 'Validate and push changed external-auth configuration to a draft app version'

  static examples = [
    '<%= config.bin %> app external-auth push',
    '<%= config.bin %> app external-auth push --dry-run --json',
    '<%= config.bin %> app external-auth push --force'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    'dry-run': Flags.boolean({
      description: 'Validate and show changed paths without updating the portal or local state'
    }),
    force: Flags.boolean({
      description: 'Approve request URL changes and secrets sent with the requests without prompting'
    })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppExternalAuthPush)
    const { context, changeDetails, secretTargets } = await withSpinner(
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
    const lines = [...changeDetails, ...secretTargets].map(line => sanitizeTerminalLines(line, 1_000))
    if (flags['dry-run']) {
      if (this.jsonEnabled()) return { dryRun: true, ...preview, changes: changeDetails, secretTargets }
      this.log(`Validation passed. API update: ${preview.updateRequired ? 'required' : 'none'}.`)
      for (const line of lines) this.log(`  ${line}`)
      return
    }

    /* A request URL is where installer credentials and `${env:GHL_*}` values go,
       so changing one, or sending a secret, needs the user's yes. */
    if (secretTargets.length > 0 || changeDetails.some(isExternalAuthUrlChange)) {
      const approved = await this.approve({
        details: lines,
        question: 'Push this external-auth configuration to the developer portal?',
        nonInteractive:
          'External-auth request URL changes and secrets sent with the requests require --force when running non-interactively:',
        force: flags.force
      })
      if (!approved) {
        this.log('Cancelled — nothing was changed.')
        return
      }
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
