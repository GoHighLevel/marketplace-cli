import { Flags } from '@oclif/core'

import { GhlCommand } from '../../lib/shared/command.js'
import { loadValidatedLocalWorkspace } from '../../lib/app/sync-context.js'
import { validateLocalBillingIntent } from '../../lib/billing/command-context.js'
import { loadBillingWorkspaceIfPresent } from '../../lib/billing/workspace.js'
import { validateLocalConversationProviders } from '../../lib/conversations-providers/command-context.js'
import { loadConversationProvidersWorkspaceIfPresent } from '../../lib/conversations-providers/workspace.js'
import { loadExternalAuthWorkspaceIfPresent } from '../../lib/external-auth/workspace.js'
import { loadAppContext } from '../../lib/app/section-context.js'
import { withSpinner } from '../../lib/shared/spinner.js'
import { loadWorkflowActionsWorkspaceIfPresent } from '../../lib/workflows/actions/workspace.js'
import { workflowTriggerPrerequisiteErrors } from '../../lib/workflows/triggers/contract.js'
import { loadWorkflowTriggersWorkspaceIfPresent } from '../../lib/workflows/triggers/workspace.js'
import { getJsonSchema, JSON_SCHEMA_NAMES } from '../../lib/app/json-schema.js'
import type { JsonSchemaName } from '../../lib/app/json-schema.js'
import { READINESS_FIX_HINTS } from '../../lib/app/publish-readiness.js'

export default class AppValidate extends GhlCommand {
  static description = 'Validate local app JSON before pushing it to the developer portal'

  static examples = [
    '<%= config.bin %> app validate',
    '<%= config.bin %> app validate --directory ./my-app',
    '<%= config.bin %> app validate --json-schema',
    '<%= config.bin %> app validate --json-schema --schema workflow-action',
    '<%= config.bin %> app validate --remote --app 67ee6752f753647b1c9ae06e'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    remote: Flags.boolean({ description: 'Run the server-side publish-readiness validation instead' }),
    app: Flags.string({ description: 'App id for --remote (defaults to the selected app)', dependsOn: ['remote'] }),
    'json-schema': Flags.boolean({
      description: 'Print a local configuration schema and exit'
    }),
    schema: Flags.string({
      description: 'Configuration schema to print with --json-schema (default: app)',
      helpValue: 'config',
      options: [...JSON_SCHEMA_NAMES]
    })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppValidate)
    if (flags.schema && !flags['json-schema']) {
      throw new Error('--schema requires --json-schema.')
    }
    if (flags['json-schema'] && flags.remote) {
      throw new Error('--json-schema cannot be combined with --remote.')
    }
    if (flags['json-schema']) {
      const schema = getJsonSchema((flags.schema ?? 'app') as JsonSchemaName)
      if (this.jsonEnabled()) return schema
      this.log(JSON.stringify(schema, null, 2))
      return
    }
    if (!flags.remote) {
      const workspace = await loadValidatedLocalWorkspace(flags.directory)
      const [workflowActions, workflowTriggers, billing, conversationProviders, externalAuth] = await Promise.all([
        loadWorkflowActionsWorkspaceIfPresent(flags.directory),
        loadWorkflowTriggersWorkspaceIfPresent(flags.directory),
        loadBillingWorkspaceIfPresent(flags.directory),
        loadConversationProvidersWorkspaceIfPresent(flags.directory),
        loadExternalAuthWorkspaceIfPresent(flags.directory)
      ])
      const triggerErrors = workflowTriggers
        ? workflowTriggerPrerequisiteErrors({
            triggerCount: workflowTriggers.manifest.triggers.length,
            allowedScopes: workflowTriggers.allowedScopes,
            redirectUris: workflowTriggers.redirectUris,
            clientKeyCount: workflowTriggers.clientKeyCount,
            userTypes: workflowTriggers.userTypes
          })
        : []
      if (triggerErrors.length > 0) {
        throw new Error(`Workflow trigger prerequisites are not satisfied:\n- ${triggerErrors.join('\n- ')}`)
      }
      const providerErrors = conversationProviders ? validateLocalConversationProviders(conversationProviders) : []
      if (providerErrors.length > 0) {
        throw new Error(`Conversation provider configuration is invalid:\n- ${providerErrors.join('\n- ')}`)
      }
      const billingErrors = billing ? await validateLocalBillingIntent(billing) : []
      if (billingErrors.length > 0) {
        throw new Error(`Billing configuration is invalid:\n- ${billingErrors.join('\n- ')}`)
      }
      const result = {
        valid: true,
        directory: workspace.directory,
        sections: workspace.validation.sections,
        workflowActions: workflowActions?.manifest.actions.length ?? 0,
        workflowTriggers: workflowTriggers?.manifest.triggers.length ?? 0,
        subscriptionPlans: billing?.subscriptions.plans.length ?? 0,
        usageMeters: billing?.usage.meters.length ?? 0,
        conversationProviders: conversationProviders?.manifest.providers.length ?? 0,
        externalAuth: externalAuth
          ? { enabled: externalAuth.manifest.enabled, type: externalAuth.manifest.type }
          : null,
        errors: []
      }
      if (this.jsonEnabled()) return result
      this.log(
        `Local app configuration is valid (${workspace.validation.sections.length} app section(s), ` +
          `${result.workflowActions} workflow action(s), ${result.workflowTriggers} workflow trigger(s), ` +
          `${result.subscriptionPlans} subscription plan(s), ${result.usageMeters} usage meter(s), ` +
          `${result.conversationProviders} conversation provider(s), ` +
          `external auth ${result.externalAuth?.enabled ? 'enabled' : 'disabled'}).`
      )
      return
    }

    const context = await loadAppContext(flags.app, this.jsonEnabled())
    const validation = await withSpinner(
      'Validating publish readiness...',
      () => context.client.preSubmitValidation(context.selected.appId, context.selected.versionId),
      { quiet: this.jsonEnabled() }
    )

    const missing = Object.entries(validation.mandatoryFields ?? {}).filter(([, valid]) => !valid)
    if (this.jsonEnabled()) {
      if (!validation.success || missing.length > 0) process.exitCode = 1
      return validation
    }

    if (!validation.success || !validation.mandatoryFields) {
      this.error(validation.message ?? 'Remote validation could not run; confirm that the selected version is a draft.')
    }

    const entries = Object.entries(validation.mandatoryFields)
    for (const [field, ok] of entries) {
      const hint = !ok && Object.hasOwn(READINESS_FIX_HINTS, field) ? `  -> ${READINESS_FIX_HINTS[field]}` : ''
      this.log(`  ${ok ? '[x]' : '[ ]'} ${field}${hint}`)
    }
    if (missing.length === 0) {
      this.log('\nAll remote publish-readiness checks passed.')
    } else {
      this.error(`${missing.length} requirement(s) are missing before this app can be published.`)
    }
  }
}
