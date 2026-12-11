import { Flags } from '@oclif/core'

import { sanitizeTerminalLines } from '../../lib/api/response.js'
import { GhlCommand } from '../../lib/shared/command.js'
import { appChangeDetails, sensitiveAppChanges } from '../../lib/app/workspace-check.js'
import { applyAppPush, planAppPush } from '../../lib/app/workspace-push.js'
import { withSpinner } from '../../lib/shared/spinner.js'

export default class AppPush extends GhlCommand {
  static description = 'Validate and push changed local app sections to the developer portal'

  static examples = [
    '<%= config.bin %> app push',
    '<%= config.bin %> app push --directory ./my-app',
    '<%= config.bin %> app push --directory ./my-app --dry-run --json'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    'dry-run': Flags.boolean({ description: 'Validate and show the API plan without changing remote or local files' }),
    force: Flags.boolean({
      description: 'Approve OAuth scope, redirect URI, webhook URL, and external billing changes without prompting'
    })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppPush)
    const context = await withSpinner('Validating and planning app push...', () => planAppPush(flags.directory), {
      quiet: this.jsonEnabled()
    })
    const changeDetails = appChangeDetails(context.plan)

    if (flags['dry-run']) {
      const result = {
        dryRun: true,
        appId: context.plan.appId,
        versionId: context.plan.versionId,
        sections: context.plan.sections,
        changes: context.plan.localChanges,
        changeDetails
      }
      if (this.jsonEnabled()) return result
      this.log(`Validation passed. API sections: ${context.plan.sections.join(', ') || 'none'}.`)
      for (const detail of changeDetails) this.log(`  ${sanitizeTerminalLines(detail, 1_000)}`)
      return
    }

    if (sensitiveAppChanges(context.plan).length > 0) {
      const approved = await this.approve({
        details: changeDetails.map(detail => sanitizeTerminalLines(detail, 1_000)),
        question: 'Push these changes to the developer portal?',
        nonInteractive:
          'OAuth scope, redirect URI, webhook URL, and external billing changes require --force when running non-interactively:',
        force: flags.force
      })
      if (!approved) {
        this.log('Cancelled — nothing was changed.')
        return
      }
    }

    const pushed = await withSpinner('Pushing app changes...', () => applyAppPush(context), {
      quiet: this.jsonEnabled()
    })
    const result = {
      appId: context.plan.appId,
      versionId: pushed.versionId,
      appliedSections: pushed.appliedSections,
      changeDetails,
      files: pushed.files
    }
    if (this.jsonEnabled()) return result
    if (pushed.appliedSections.length === 0) {
      this.log('No local changes required an API update; local files are synchronized.')
    } else {
      this.log(`Pushed and verified: ${pushed.appliedSections.join(', ')}.`)
    }
  }
}
