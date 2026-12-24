import { Args, Flags } from '@oclif/core'
import path from 'node:path'

import { sanitizeTerminalLines } from '../../../lib/api/response.js'
import { GhlCommand } from '../../../lib/shared/command.js'
import { isRecord } from '../../../lib/api/response.js'
import { readJsonFile } from '../../../lib/shared/json-file.js'
import { PromptCancelledError } from '../../../lib/shared/prompts.js'
import { runWorkflowActionTest } from '../../../lib/workflows/actions/test-run.js'
import { type SpinnerHandle, withSpinner } from '../../../lib/shared/spinner.js'

async function testInput(flags: { input?: string; 'input-file'?: string }): Promise<Record<string, unknown>> {
  if (flags.input !== undefined && flags['input-file'] !== undefined) {
    throw new Error('Use either --input or --input-file, not both.')
  }
  let value: unknown = {}
  if (flags.input !== undefined) {
    try {
      value = JSON.parse(flags.input)
    } catch (error) {
      throw new Error(`--input contains invalid JSON: ${(error as Error).message}`)
    }
  } else if (flags['input-file'] !== undefined) {
    const file = path.resolve(flags['input-file'])
    value = await readJsonFile<unknown>(file)
    if (value === undefined) throw new Error(`Input JSON file "${file}" does not exist.`)
  }
  if (!isRecord(value)) throw new Error('Workflow action test input must be a JSON object.')
  return value
}

export default class AppActionsTest extends GhlCommand {
  static description = 'Execute a local workflow action configuration through the portal test runner'

  static examples = [
    '<%= config.bin %> app actions test send_message --input \'{"email":"developer@example.com"}\'',
    '<%= config.bin %> app actions test send_message --input-file ./test-input.json --location locationId',
    '<%= config.bin %> app actions test send_message --version 1.1 --json'
  ]

  static enableJsonFlag = true

  static args = {
    action: Args.string({ required: true, description: 'Action key or template id to test' })
  }

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    version: Flags.string({ description: 'Action version (defaults to its draft or newest local version)' }),
    input: Flags.string({ description: 'Test input as a JSON object' }),
    'input-file': Flags.string({ description: 'Path to a JSON object containing test input' }),
    location: Flags.string({ description: 'Installed location id for external-auth values and location context' }),
    force: Flags.boolean({
      description: 'Send header secrets to destinations the portal does not use today without prompting'
    })
  }

  protected async execute(): Promise<unknown> {
    const { args, flags } = await this.parse(AppActionsTest)
    const inputData = await testInput(flags)
    const result = await withSpinner(
      'Running workflow action test...',
      spinner =>
        runWorkflowActionTest({
          directory: flags.directory,
          action: args.action,
          version: flags.version,
          inputData,
          locationId: flags.location,
          approveSecrets: targets => this.approveSecretTargets(targets, flags.force, spinner),
          redactSecrets: true
        }),
      { quiet: this.jsonEnabled() }
    )
    if (this.jsonEnabled()) return result
    this.log(`Workflow action test passed for "${result.key}" version ${result.version}.`)
    this.log(JSON.stringify(result.output, null, 2))
    if (result.consoleLogs.length > 0) {
      this.log(`Console output:\n${result.consoleLogs.join('\n')}`)
    }
  }

  /* The test would send header secrets somewhere the portal does not send
     them today; that needs the user's direct yes before the run starts. */
  private async approveSecretTargets(targets: string[], force: boolean, spinner: SpinnerHandle): Promise<void> {
    spinner.pause()
    try {
      const approved = await this.approve({
        details: targets.map(target => sanitizeTerminalLines(target, 1_000)),
        question: 'Send these header secrets to new destinations for this test?',
        nonInteractive:
          'This test sends header secrets to destinations the portal does not use today, which requires --force when running non-interactively:',
        force
      })
      if (!approved) throw new PromptCancelledError()
    } finally {
      spinner.resume()
    }
  }
}
