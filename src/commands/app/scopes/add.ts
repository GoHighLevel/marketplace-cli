import { Flags } from '@oclif/core'

import { GhlCommand } from '../../../lib/shared/command.js'
import { errorMessage } from '../../../lib/shared/errors.js'
import { checkboxSearch, confirm, input } from '../../../lib/shared/prompts.js'
import { normalizeVariadicArgs } from '../../../lib/shared/arguments.js'
import {
  type AuthSettingsChanges,
  buildAuthSettingsBody,
  configuredOAuthScopes,
  requireAuthPrereqs,
  scopeCatalogEntries,
  updateOAuthScopes,
  validateOAuthScopeNames
} from '../../../lib/auth/settings.js'
import { followVersionChangeNotes, loadAppContext, versionResult } from '../../../lib/app/section-context.js'
import { withSpinner } from '../../../lib/shared/spinner.js'
import { validateHttpUrl } from '../../../lib/shared/validation.js'

const SENSITIVE_SCOPES = ['users.write', 'locations.write']

export default class AppScopesAdd extends GhlCommand {
  static description = 'Add or classify required and optional OAuth scopes on the selected draft'

  static examples = [
    '<%= config.bin %> app scopes add',
    '<%= config.bin %> app scopes add contacts.readonly locations.readonly',
    '<%= config.bin %> app scopes add contacts.readonly --optional',
    '<%= config.bin %> app scopes add contacts.readonly --required',
    '<%= config.bin %> app scopes add contacts.readonly --redirect https://acme.com/oauth/callback'
  ]

  static enableJsonFlag = true

  static strict = false

  static flags = {
    app: Flags.string({ description: 'App id (defaults to the selected app)' }),
    optional: Flags.boolean({
      description: 'Mark these scopes optional (installers may deselect them)',
      exclusive: ['required']
    }),
    required: Flags.boolean({
      description: 'Mark these scopes required, including previously optional scopes',
      exclusive: ['optional']
    }),
    redirect: Flags.string({
      description: 'Redirect URI to add in the same save (required for the first auth setup)'
    }),
    force: Flags.boolean({ description: 'Skip confirmation for sensitive scopes', default: false })
  }

  protected async execute(): Promise<unknown> {
    const { argv, flags } = await this.parse(AppScopesAdd)
    const json = this.jsonEnabled()
    const interactive = process.stdin.isTTY === true && !json
    let scopes: string[]
    try {
      scopes = normalizeVariadicArgs(argv as string[], 'scope')
      validateOAuthScopeNames(scopes)
    } catch (error) {
      this.error(errorMessage(error, 'Invalid scope arguments'))
    }
    if (scopes.length === 0 && !interactive) {
      this.error('Pass at least one scope, e.g. `ghl app scopes add contacts.readonly`.')
    }

    const context = await loadAppContext(flags.app, json)
    const catalog = scopeCatalogEntries(await context.client.getScopesCatalog(), context.version.userTypes ?? [])
    const availableScopes = new Set(catalog.map(entry => entry.scope))
    const current = configuredOAuthScopes(context.version)
    const mode = flags.optional ? 'optional' : flags.required ? 'required' : undefined

    if (scopes.length === 0) {
      const selected = new Set(
        mode === 'optional'
          ? (context.version.optionalScopes ?? [])
          : mode === 'required'
            ? (context.version.allowedScopes ?? [])
            : current
      )
      const addable = catalog.filter(entry => !selected.has(entry.scope))
      if (addable.length === 0) this.error('Every available scope is already added.')
      scopes = await checkboxSearch({
        message: 'Which scopes should be added?',
        choices: addable.map(entry => ({
          name: SENSITIVE_SCOPES.includes(entry.scope) ? `${entry.scope} (sensitive)` : entry.scope,
          value: entry.scope,
          ...(entry.description ? { description: entry.description } : {})
        })),
        pageSize: 15,
        validate: choices => (choices.length > 0 ? true : 'Select at least one scope.')
      })
    }

    const unknownScopes = scopes.filter(scope => !availableScopes.has(scope))
    if (unknownScopes.length > 0) {
      this.error(`Unknown marketplace OAuth scope(s): ${unknownScopes.join(', ')}.`)
    }
    const next = updateOAuthScopes(context.version, scopes, mode)
    const sensitive = scopes.filter(
      scope =>
        SENSITIVE_SCOPES.includes(scope) &&
        (!current.includes(scope) || (mode === 'required' && context.version.optionalScopes?.includes(scope)))
    )
    if (sensitive.length > 0 && !flags.force) {
      if (!interactive) {
        this.error(`Sensitive scope(s) ${sensitive.join(', ')} require confirmation; pass --force non-interactively.`)
      }
      const ok = await confirm({
        message: `Add sensitive OAuth scope(s) ${sensitive.join(', ')}? These grant broad write access.`,
        default: false
      })
      if (!ok) return
    }

    /* The first auth save must include a redirect URI — collect it here
       instead of failing the prereq check. */
    let redirect = flags.redirect
    if (redirect === undefined && (context.version.redirectUris ?? []).length === 0 && interactive) {
      redirect = await input({
        message: 'First auth setup needs a redirect URI — enter one (http(s)):',
        validate: value => validateHttpUrl(value, 'Redirect URI')
      })
    }

    const changes: AuthSettingsChanges = { ...next }
    if (redirect) {
      changes.redirectUris = [...new Set([...(context.version.redirectUris ?? []), redirect])]
    }
    const unchanged =
      next.scopes.length === (context.version.allowedScopes ?? []).length &&
      next.optionalScopes.length === (context.version.optionalScopes ?? []).length
    if (unchanged && !redirect) {
      if (json) {
        return versionResult(context, {
          changed: false,
          scopes: context.version.allowedScopes ?? [],
          optionalScopes: context.version.optionalScopes ?? []
        })
      }
      this.log('All given scopes are already selected.')
      return
    }

    requireAuthPrereqs(context.version, changes)
    const body = buildAuthSettingsBody(context.version, changes)
    const result = await withSpinner(
      'Saving scopes...',
      () => context.client.updateAuthSettings(context.selected.appId, context.selected.versionId, body),
      { quiet: json }
    )
    if (!json) this.log(`Scopes updated (${next.scopes.length} required, ${next.optionalScopes.length} optional).`)
    const notes = await followVersionChangeNotes(context, result)
    if (!json) {
      for (const note of notes) this.log(note)
      return
    }
    const redirectUris = changes.redirectUris ? { redirectUris: changes.redirectUris } : {}
    return versionResult(context, { changed: true, ...next, ...redirectUris }, notes)
  }
}
