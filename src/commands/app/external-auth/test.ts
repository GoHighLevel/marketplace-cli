import path from 'node:path'

import { Flags, ux } from '@oclif/core'
import open from 'open'

import { GhlCommand } from '../../../lib/shared/command.js'
import { sanitizeTerminalText } from '../../../lib/api/response.js'
import { requireRegularFile } from '../../../lib/app/local-workspace.js'
import type { ExternalAuthField } from '../../../lib/external-auth/manifest.js'
import { validateExternalAuthTestUserData } from '../../../lib/external-auth/service.js'
import {
  canOpenAuthorizationUrl,
  type ExternalAuthTestResult,
  finishExternalAuthOAuthTest,
  loadExternalAuthTestTarget,
  runExternalAuthBasicTest,
  startExternalAuthOAuthTest
} from '../../../lib/external-auth/test-run.js'
import { readJsonFile } from '../../../lib/shared/json-file.js'
import { input, password } from '../../../lib/shared/prompts.js'
import { withSpinner } from '../../../lib/shared/spinner.js'

export default class AppExternalAuthTest extends GhlCommand {
  static description = 'Test the saved Basic or OAuth 2 external-auth flow with sanitized field input'

  static examples = [
    '<%= config.bin %> app external-auth test --input-file ./external-auth-test.json',
    '<%= config.bin %> app external-auth test --no-browser'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    'input-file': Flags.string({ description: 'JSON object containing values for configured external-auth fields' }),
    'no-browser': Flags.boolean({ description: 'Print the OAuth authorization URL instead of opening it' })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppExternalAuthTest)
    /* The saved configuration decides which fields exist, so it is loaded before any prompt. */
    const target = await withSpinner(
      'Checking saved external authentication...',
      () => loadExternalAuthTestTarget(flags.directory),
      { quiet: this.jsonEnabled() }
    )
    const inputValue = await this.collectUserData(target.manifest.fields, flags['input-file'])
    const userData = validateExternalAuthTestUserData(target.manifest.fields, inputValue)
    if (target.manifest.type === 'basic') {
      const outcome = await withSpinner(
        'Testing Basic external authentication...',
        () => runExternalAuthBasicTest(target, userData),
        { quiet: this.jsonEnabled() }
      )
      return this.renderResult(outcome)
    }

    const test = await startExternalAuthOAuthTest(target, userData)
    const opened =
      !flags['no-browser'] && canOpenAuthorizationUrl(target, test.authorizationUrl)
        ? await open(test.authorizationUrl).then(
            () => true,
            () => false
          )
        : false
    if (!opened) {
      if (this.jsonEnabled()) ux.stderr(`Open this OAuth authorization URL: ${test.authorizationUrl}`)
      else this.log(`Open this OAuth authorization URL:\n${test.authorizationUrl}`)
    }
    const outcome = await withSpinner(
      'Waiting for OAuth authentication...',
      () => finishExternalAuthOAuthTest(target.client, target.appId, test, userData),
      { quiet: this.jsonEnabled() }
    )
    return this.renderResult(outcome)
  }

  private async collectUserData(fields: ExternalAuthField[], inputFile?: string): Promise<unknown> {
    if (inputFile) {
      const filePath = path.resolve(inputFile)
      await requireRegularFile(filePath, 'External auth test input')
      const value = await readJsonFile<unknown>(filePath)
      if (value === undefined) throw new Error(`External auth test input "${filePath}" could not be read.`)
      return value
    }
    if (fields.length === 0) return {}
    if (!process.stdin.isTTY || this.jsonEnabled()) {
      throw new Error('External auth test fields require --input-file when running non-interactively or with --json.')
    }
    const value: Record<string, string> = Object.create(null) as Record<string, string>
    for (const field of fields) {
      const label = sanitizeTerminalText(field.label || field.key)
      const promptOptions = {
        message: `${label}${field.required ? ' (required)' : ''}:`,
        validate: (answer: string) => (field.required && !answer.trim() ? `${label} is required.` : true)
      }
      value[field.key] =
        field.type === 'password' ? await password({ ...promptOptions, mask: '*' }) : await input(promptOptions)
    }
    return value
  }

  private renderResult(outcome: ExternalAuthTestResult): unknown {
    if (this.jsonEnabled()) return outcome
    this.log(`${outcome.type === 'oauth2' ? 'OAuth 2' : 'Basic'} external authentication test completed.`)
    this.log(JSON.stringify(outcome.result, null, 2))
    return
  }
}
