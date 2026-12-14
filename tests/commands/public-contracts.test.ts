import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Command, Config, ux } from '@oclif/core'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import AccountSwitch from '../../src/commands/account/switch.js'
import AppActionsCreate from '../../src/commands/app/actions/create.js'
import AppActionsPull from '../../src/commands/app/actions/pull.js'
import AppActionsPush from '../../src/commands/app/actions/push.js'
import AppActionsTest from '../../src/commands/app/actions/test.js'
import AppActionsValidate from '../../src/commands/app/actions/validate.js'
import AppBillingMeterCreate from '../../src/commands/app/billing/meter/create.js'
import AppBillingValidate from '../../src/commands/app/billing/validate.js'
import AppConversationProvidersCreate from '../../src/commands/app/conversation-providers/create.js'
import AppConversationProvidersDelete from '../../src/commands/app/conversation-providers/delete.js'
import AppConversationProvidersPush from '../../src/commands/app/conversation-providers/push.js'
import AppConversationProvidersValidate from '../../src/commands/app/conversation-providers/validate.js'
import AppCreate from '../../src/commands/app/create.js'
import AppDiff from '../../src/commands/app/diff.js'
import AppExternalAuthPush from '../../src/commands/app/external-auth/push.js'
import AppExternalAuthTest from '../../src/commands/app/external-auth/test.js'
import AppExternalAuthValidate from '../../src/commands/app/external-auth/validate.js'
import AppKeysCreate from '../../src/commands/app/keys/create.js'
import AppPublish from '../../src/commands/app/publish.js'
import AppPull from '../../src/commands/app/pull.js'
import AppPush from '../../src/commands/app/push.js'
import AppScopesAdd from '../../src/commands/app/scopes/add.js'
import AppSecurityReview from '../../src/commands/app/security-review.js'
import AppScopes from '../../src/commands/app/scopes/index.js'
import AppScopesAdd from '../../src/commands/app/scopes/add.js'
import AppScopesRemove from '../../src/commands/app/scopes/remove.js'
import * as sectionContext from '../../src/lib/app/section-context.js'
import AppSsoKey from '../../src/commands/app/sso-key.js'
import AppTriggersValidate from '../../src/commands/app/triggers/validate.js'
import AppTypes from '../../src/commands/app/types.js'
import AppValidate from '../../src/commands/app/validate.js'
import AppWebhookSubscribe from '../../src/commands/app/webhook/subscribe.js'
import AppWebhookUnsubscribe from '../../src/commands/app/webhook/unsubscribe.js'
import AppWebhookUrl from '../../src/commands/app/webhook/url.js'
import AppWithdraw from '../../src/commands/app/withdraw.js'
import McpSetup from '../../src/commands/mcp/setup.js'
import SandboxDelete from '../../src/commands/sandbox/delete.js'
import SecretsReveal from '../../src/commands/secrets/reveal.js'
import Update from '../../src/commands/update.js'
import { clearSelectedApp, getSelectedApp, saveSelectedApp } from '../../src/lib/config/selection-store.js'
import { MCP_CLIENT_IDS } from '../../src/lib/mcp/clients.js'
import { completeAppVersion } from '../helpers/app-files.js'
import { writeConversationProvidersWorkspace } from '../../src/lib/conversations-providers/workspace.js'
import { API, CONVERSATIONS, OAUTH, portalConfig, routePortal, signIn, WORKFLOWS } from '../helpers/portal.js'
import * as externalAuthContext from '../../src/lib/external-auth/command-context.js'
import type { ExternalAuthSyncContext } from '../../src/lib/external-auth/command-context.js'
import type { ExternalAuthManifest } from '../../src/lib/external-auth/manifest.js'
import * as externalAuthPush from '../../src/lib/external-auth/push.js'
import * as externalAuthService from '../../src/lib/external-auth/service.js'
import * as externalAuthWorkspace from '../../src/lib/external-auth/workspace.js'
import type { ExternalAuthWorkspace } from '../../src/lib/external-auth/workspace.js'
import { appManifest, editJson, writeTestWorkspace } from '../helpers/workspace.js'

type CommandConstructor = new (argv: string[], config: Config) => Command

interface CommandResult {
  exitCode: number
  stderr: string
  stdout: string
}

const ROOT_DIRECTORY = fileURLToPath(new URL('../..', import.meta.url))
const COMMAND_DIRECTORY = path.join(ROOT_DIRECTORY, 'src/commands')
let configDir: string
let commandConfig: Config
let commandIds: Set<string>

async function listCommandIds(directory = COMMAND_DIRECTORY, segments: string[] = []): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const ids = await Promise.all(
    entries.map(async entry => {
      if (entry.isDirectory()) return listCommandIds(path.join(directory, entry.name), [...segments, entry.name])
      if (!entry.isFile() || !entry.name.endsWith('.ts')) return []

      const commandSegments = [...segments, entry.name.slice(0, -3)]
      if (commandSegments.at(-1) === 'index') commandSegments.pop()
      return [commandSegments.join(':')]
    })
  )
  return ids.flat()
}

async function loadCommand(id: string): Promise<{ enableJsonFlag?: boolean }> {
  const base = path.join(COMMAND_DIRECTORY, ...id.split(':'))
  const file = await fs.stat(`${base}.ts`).then(
    () => `${base}.ts`,
    () => path.join(base, 'index.ts')
  )
  return ((await import(file)) as { default: { enableJsonFlag?: boolean } }).default
}

async function runCommand(CommandType: CommandConstructor, args: string[]): Promise<CommandResult> {
  const stdout: string[] = []
  const stderr: string[] = []
  const stdoutSpy = vi.spyOn(ux, 'stdout').mockImplementation((message = '', ...values) => {
    stdout.push([...(Array.isArray(message) ? message : [message]), ...values].join(' '))
  })
  const stderrSpy = vi.spyOn(ux, 'stderr').mockImplementation((message = '', ...values) => {
    stderr.push([...(Array.isArray(message) ? message : [message]), ...values].join(' '))
  })
  const previousExitCode = process.exitCode
  process.exitCode = undefined
  let exitCode: number

  try {
    const command = new CommandType(args, commandConfig)
    await command._run()
  } catch (error) {
    stderr.push(error instanceof Error ? error.message : String(error))
  } finally {
    exitCode = process.exitCode ?? 0
    process.exitCode = previousExitCode
    stdoutSpy.mockRestore()
    stderrSpy.mockRestore()
  }

  return { stdout: stdout.join('\n'), stderr: stderr.join('\n'), exitCode }
}

beforeAll(async () => {
  configDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-cli-contracts-'))
  vi.stubEnv('GHL_CONFIG_DIR', configDir)
  vi.stubEnv('NO_COLOR', '1')
  vi.stubEnv('GHL_API_URL', API)
  vi.stubEnv('GHL_OAUTH_URL', OAUTH)
  vi.stubEnv('GHL_WORKFLOWS_URL', WORKFLOWS)
  vi.stubEnv('GHL_CONVERSATIONS_URL', CONVERSATIONS)
  commandConfig = await Config.load({ root: ROOT_DIRECTORY })
  commandIds = new Set(await listCommandIds())
})

afterAll(async () => {
  vi.unstubAllEnvs()
  await fs.rm(configDir, { recursive: true, force: true })
})

describe('public command contracts', () => {
  it('offers --json on every command except secret reveal and the MCP stdio server', async () => {
    const exempt = new Set(['secrets:reveal', 'mcp:start'])
    const ids = [...commandIds].filter(id => !exempt.has(id))
    const commands = await Promise.all(ids.map(loadCommand))

    expect(ids.filter((_, index) => commands[index].enableJsonFlag !== true)).toEqual([])
  })

  it('classifies and removes optional scopes through the public commands while preserving other auth settings', async () => {
    const version = {
      _id: 'version-1',
      status: 'draft',
      allowedScopes: ['contacts.readonly', 'workflows.readonly'],
      optionalScopes: ['locations.readonly'],
      redirectUris: ['https://example.com/callback'],
      webhookUrl: 'https://example.com/hooks',
      subscribedEvents: [{ name: 'ContactCreate' }]
    }
    const update = vi.fn().mockResolvedValue({})
    const loader = vi.spyOn(sectionContext, 'loadAppContext').mockResolvedValue({
      selected: { appId: 'app-1', versionId: 'version-1' },
      version,
      client: {
        getScopesCatalog: vi.fn().mockResolvedValue([{ scope: 'contacts.readonly' }, { scope: 'locations.readonly' }]),
        getWebhooksCatalog: vi.fn().mockResolvedValue({ mapping: { 'contacts.readonly': ['ContactCreate'] } }),
        updateAuthSettings: update
      }
    } as unknown as sectionContext.AppContext)
    try {
      const optional = await runCommand(AppScopesAdd, ['contacts.readonly', '--optional'])
      expect(optional.stderr).toBe('')
      expect(update).toHaveBeenLastCalledWith(
        'app-1',
        'version-1',
        expect.objectContaining({
          scopes: ['workflows.readonly'],
          optionalScopes: ['locations.readonly', 'contacts.readonly'],
          subscribedEvents: version.subscribedEvents
        })
      )
      const required = await runCommand(AppScopesAdd, ['locations.readonly', '--required'])
      expect(required.stderr).toBe('')
      expect(update).toHaveBeenLastCalledWith(
        'app-1',
        'version-1',
        expect.objectContaining({
          scopes: ['contacts.readonly', 'workflows.readonly', 'locations.readonly'],
          optionalScopes: []
        })
      )
      const removed = await runCommand(AppScopesRemove, ['locations.readonly'])
      expect(removed.stderr).toBe('')
      expect(update).toHaveBeenLastCalledWith(
        'app-1',
        'version-1',
        expect.objectContaining({
          scopes: ['contacts.readonly', 'workflows.readonly'],
          optionalScopes: [],
          subscribedEvents: version.subscribedEvents
        })
      )
      const shown = await runCommand(AppScopes, ['--json'])
      expect(JSON.parse(shown.stdout)).toEqual({
        scopes: ['contacts.readonly', 'workflows.readonly'],
        optionalScopes: ['locations.readonly']
      })
      update.mockClear()
      version.allowedScopes = ['contacts.readonly']
      const optionalOnly = await runCommand(AppScopesAdd, ['contacts.readonly', '--optional'])
      expect(optionalOnly.stderr).toMatch(/at least one required OAuth scope/i)
      expect(update).not.toHaveBeenCalled()
    } finally {
      loader.mockRestore()
    }
  })

  it('rejects conflicting scope classification flags before authentication', async () => {
    const result = await runCommand(AppScopesAdd, ['contacts.readonly', '--required', '--optional'])
    expect(result.stderr).toMatch(/cannot also|mutually exclusive/i)
    expect(result.stderr).not.toMatch(/not logged in/i)
    for (const command of [AppScopesAdd, AppScopesRemove]) {
      const invalid = await runCommand(command, ['<script>alert(1)</script>'])
      expect(invalid.stderr).toMatch(/scope names/i)
      expect(invalid.stderr).not.toMatch(/not logged in|<script>/i)
    }
  })
  it('exposes a safe self-update command with a machine-readable dry run', async () => {
    expect(Update.flags).toEqual(
      expect.objectContaining({
        'dry-run': expect.objectContaining({ type: 'boolean', default: false }),
        'package-manager': expect.objectContaining({ options: ['auto', 'npm', 'pnpm', 'yarn', 'bun', 'volta'] })
      })
    )

    const result = await runCommand(Update, ['--dry-run', '--package-manager', 'npm', '--json'])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toMatchObject({
      package: '@gohighlevel/marketplace-cli@latest',
      packageManager: 'npm',
      command: 'npm install --global @gohighlevel/marketplace-cli@latest --registry=https://registry.npmjs.org/',
      dryRun: true
    })
    expect(commandIds).toContain('update')

    const mirror = await runCommand(Update, [
      '--dry-run',
      '--package-manager',
      'pnpm',
      '--registry',
      'https://npm.example.com/',
      '--json'
    ])
    expect(mirror.exitCode).toBe(0)
    expect(JSON.parse(mirror.stdout)).toMatchObject({
      registry: 'https://npm.example.com/',
      command: 'pnpm add --global @gohighlevel/marketplace-cli@latest --registry=https://npm.example.com/'
    })

    const insecure = await runCommand(Update, ['--dry-run', '--registry', 'http://npm.example.com/', '--json'])
    expect(insecure.exitCode).not.toBe(0)
    expect((JSON.parse(insecure.stdout) as { error: { message: string } }).error.message).toMatch(
      /--registry must be an https URL/
    )

    const ignored = await runCommand(Update, [
      '--dry-run',
      '--package-manager',
      'bun',
      '--registry',
      'https://npm.example.com/',
      '--json'
    ])
    expect(ignored.exitCode).not.toBe(0)
    expect((JSON.parse(ignored.stdout) as { error: { message: string } }).error.message).toBe(
      '--registry applies to npm, pnpm, and yarn; bun reads the registry from its own configuration.'
    )

    const bun = await runCommand(Update, ['--dry-run', '--package-manager', 'bun', '--json'])
    expect(JSON.parse(bun.stdout)).not.toHaveProperty('registry')
  })

  it('documents app-create choices and fails closed when automation omits them', async () => {
    expect(AppCreate.flags.type.options).toEqual(['public', 'private'])
    expect(AppCreate.flags.target.options).toEqual(['sub-account', 'agency'])
    expect(AppCreate.flags).toHaveProperty('directory')
    expect(AppCreate.flags).toHaveProperty('folder')

    const result = await runCommand(AppCreate, ['--name', 'Automated App', '--json'])
    expect(result.exitCode).not.toBe(0)
    const failure = JSON.parse(result.stdout) as { error: { message: string } }
    expect(failure.error.message).toMatch(/missing required flag.*--type.*--target.*--listing/i)
  })

  it('exposes app pull with explicit workspace and version controls', async () => {
    expect(AppPull.args).toHaveProperty('appId')
    expect(AppPull.flags).toEqual(
      expect.objectContaining({
        version: expect.any(Object),
        directory: expect.any(Object),
        folder: expect.any(Object),
        'with-types': expect.objectContaining({ type: 'boolean', default: false }),
        force: expect.objectContaining({ type: 'boolean', default: false })
      })
    )
    expect(AppPull.flags['with-types'].description).toMatch(/TypeScript declarations/i)
    expect(AppPull.flags['with-types'].description).not.toMatch(/schema|editor/i)
    expect(commandIds).toContain('app:pull')
  })

  it('generates local types and schemas without authentication', async () => {
    const directory = path.join(configDir, 'types-workspace')
    await fs.mkdir(directory)
    await fs.writeFile(
      path.join(directory, 'ghl-app.json'),
      JSON.stringify({ schemaVersion: 1, appId: 'app-1', versionId: 'version-1' })
    )

    expect(AppTypes.flags).toEqual(
      expect.objectContaining({
        directory: expect.any(Object),
        output: expect.any(Object)
      })
    )
    const result = await runCommand(AppTypes, [
      '--directory',
      directory,
      '--output',
      'generated/ghl-types.d.ts',
      '--json'
    ])

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toMatchObject({
      appId: 'app-1',
      directory,
      declarationFile: path.join(directory, 'generated', 'ghl-types.d.ts'),
      typescriptConfig: {
        file: path.join(directory, 'tsconfig.json'),
        status: 'created'
      },
      schemaFiles: expect.any(Array)
    })
    expect(commandIds).toContain('app:types')
  })

  it('exposes the local validate, diff, and push workflow without authenticating invalid workspaces', async () => {
    const commands: Array<[string, CommandConstructor & { flags: Record<string, unknown> }]> = [
      ['app:validate', AppValidate],
      ['app:diff', AppDiff],
      ['app:push', AppPush]
    ]
    for (const [id, CommandType] of commands) {
      expect(CommandType.flags).toHaveProperty('directory')
      const invalid = await runCommand(CommandType, ['--directory', configDir])
      expect(invalid.exitCode).not.toBe(0)
      expect(invalid.stderr).toMatch(/ghl-app\.json|app workspace/i)
      expect(invalid.stderr).not.toMatch(/not logged in/i)
      expect(commandIds).toContain(id)
    }
  })

  it('prints any supported configuration schema without requiring a workspace', async () => {
    expect(AppValidate.flags['json-schema']).toMatchObject({ type: 'boolean' })
    expect(AppValidate.flags.schema).toMatchObject({
      options: [
        'app',
        'webhooks',
        'workflow-action',
        'workflow-trigger',
        'conversation-provider',
        'subscription',
        'usage-based',
        'external-auth'
      ]
    })

    const appResult = await runCommand(AppValidate, ['--json-schema'])
    expect(appResult.exitCode).toBe(0)
    expect(appResult.stderr).toBe('')
    expect(JSON.parse(appResult.stdout)).toMatchObject({
      $schema: 'http://json-schema.org/draft-07/schema#',
      $id: 'ghl-app.schema.json',
      title: 'HighLevel App Manifest'
    })

    const result = await runCommand(AppValidate, ['--json-schema', '--schema', 'workflow-action'])
    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toMatchObject({
      $schema: 'http://json-schema.org/draft-07/schema#',
      $id: 'ghl-workflow-action.schema.json',
      title: 'HighLevel Workflow Action'
    })

    const externalAuthResult = await runCommand(AppValidate, ['--json-schema', '--schema', 'external-auth'])
    expect(externalAuthResult.exitCode).toBe(0)
    expect(externalAuthResult.stderr).toBe('')
    expect(JSON.parse(externalAuthResult.stdout)).toMatchObject({
      $schema: 'http://json-schema.org/draft-07/schema#',
      $id: 'ghl-external-auth.schema.json',
      title: 'HighLevel External Authentication'
    })

    const missingMode = await runCommand(AppValidate, ['--schema', 'workflow-action'])
    expect(missingMode.exitCode).not.toBe(0)
    expect(missingMode.stderr).toMatch(/--schema.*requires.*--json-schema/i)

    const jsonMode = await runCommand(AppValidate, ['--json-schema', '--json'])
    expect(JSON.parse(jsonMode.stdout)).toMatchObject({ $id: 'ghl-app.schema.json' })
  })

  it('requires a local workspace for webhook mutations before authenticating', async () => {
    const commands = [
      { CommandType: AppWebhookUrl, args: ['https://hooks.example.com'] },
      { CommandType: AppWebhookSubscribe, args: ['ContactCreate'] },
      { CommandType: AppWebhookUnsubscribe, args: ['ContactCreate'] }
    ]
    for (const { CommandType, args } of commands) {
      expect(CommandType.flags).toHaveProperty('directory')
      const invalid = await runCommand(CommandType, [...args, '--directory', configDir])
      expect(invalid.exitCode).not.toBe(0)
      expect(invalid.stderr).toMatch(/app workspace|ghl-app\.json/i)
      expect(invalid.stderr).not.toMatch(/not logged in/i)
    }

    const invalidUrl = await runCommand(AppWebhookUrl, ['http://127.0.0.1/internal-hook', '--directory', configDir])
    expect(invalidUrl.exitCode).not.toBe(0)
    expect(invalidUrl.stderr).toMatch(/valid https:\/\/ URL/i)
    expect(invalidUrl.stderr).not.toMatch(/not logged in|app workspace|ghl-app\.json/i)
  })

  it('exposes the JSON-first workflow action lifecycle and validates local input before authentication', async () => {
    expect([...commandIds]).toEqual(
      expect.arrayContaining([
        'app:actions',
        'app:actions:pull',
        'app:actions:create',
        'app:actions:validate',
        'app:actions:test',
        'app:actions:diff',
        'app:actions:push',
        'app:actions:delete',
        'app:actions:new-version',
        'app:actions:publish'
      ])
    )
    expect(AppActionsCreate.flags.typescript).toMatchObject({ type: 'boolean', default: false })
    expect(AppActionsPull.flags.force).toMatchObject({ type: 'boolean', default: false })

    const invalid = await runCommand(AppActionsValidate, ['--directory', configDir])
    expect(invalid.exitCode).not.toBe(0)
    expect(invalid.stderr).toMatch(/workflow action|ghl-app\.json/i)
    expect(invalid.stderr).not.toMatch(/not logged in/i)

    const workspace = path.join(configDir, 'invalid-workflow-action')
    const workflowDirectory = path.join(workspace, 'src', 'modules', 'workflows', 'actions')
    const stateDirectory = path.join(workspace, '.ghl')
    await Promise.all([fs.mkdir(workflowDirectory, { recursive: true }), fs.mkdir(stateDirectory, { recursive: true })])
    const action: any = {
      schemaVersion: 1,
      key: 'send_message',
      versions: [
        {
          version: '1.0',
          status: 'draft',
          info: { name: 'Send message' },
          customVarsJson: { result: { status: 'delivered' } },
          customVars: [{ name: 'Status', reference: 'result', fieldType: 'string' }]
        }
      ]
    }
    const baseline = { schemaVersion: 1, appId: 'app-1', actions: [] }
    await Promise.all([
      fs.writeFile(path.join(workspace, 'ghl-app.json'), JSON.stringify({ appId: 'app-1', versionId: 'version-1' })),
      fs.writeFile(path.join(workflowDirectory, 'send-message.json'), JSON.stringify(action)),
      fs.writeFile(
        path.join(stateDirectory, 'workflow-actions-state.json'),
        JSON.stringify({ schemaVersion: 1, appId: 'app-1', baseline })
      )
    ])

    const validation = await runCommand(AppActionsValidate, ['--directory', workspace, '--json'])
    expect(validation.exitCode).not.toBe(0)
    const validationFailure = JSON.parse(validation.stdout) as { error: { message: string } }
    expect(validationFailure.error.message).toMatch(
      /reference "result" must select a primitive value or a non-empty array/
    )
    expect(validationFailure.error.message).not.toMatch(/not logged in/i)

    action.versions[0].customVars = []
    action.versions[0].executionConfig = {
      type: 'CODE',
      codeFile: 'code/send_message.1.0.js'
    }
    const codeDirectory = path.join(workflowDirectory, 'code')
    await fs.mkdir(codeDirectory)
    await Promise.all([
      fs.writeFile(path.join(workflowDirectory, 'send-message.json'), JSON.stringify(action)),
      fs.writeFile(path.join(codeDirectory, 'send_message.1.0.js'), 'const result = ;')
    ])

    const push = await runCommand(AppActionsPush, ['--directory', workspace, '--json'])
    expect(push.exitCode).not.toBe(0)
    const pushFailure = JSON.parse(push.stdout) as { error: { message: string } }
    expect(pushFailure.error.message).toMatch(/workflow action code is invalid[\s\S]*send_message\.1\.0\.js:1/i)
    expect(pushFailure.error.message).not.toMatch(/not logged in/i)

    const typedWorkspace = path.join(configDir, 'typed-workflow-action')
    await fs.mkdir(path.join(typedWorkspace, '.ghl'), { recursive: true })
    await Promise.all([
      fs.writeFile(
        path.join(typedWorkspace, 'ghl-app.json'),
        JSON.stringify({
          schemaVersion: 1,
          appId: 'app-2',
          versionId: 'version-1',
          oauth: { allowedScopes: ['workflows.readonly'] }
        })
      ),
      fs.writeFile(
        path.join(typedWorkspace, '.ghl', 'workflow-actions-state.json'),
        JSON.stringify({
          schemaVersion: 1,
          appId: 'app-2',
          baseline: { schemaVersion: 1, appId: 'app-2', actions: [] }
        })
      )
    ])
    const created = await runCommand(AppActionsCreate, [
      'Typed action',
      '--key',
      'typed_action',
      '--typescript',
      '--directory',
      typedWorkspace,
      '--json'
    ])
    expect(created.exitCode).toBe(0)
    expect(created.stderr).toBe('')
    const typedCodeFile = path.join(
      typedWorkspace,
      'src',
      'modules',
      'workflows',
      'actions',
      'code',
      'typed_action.1.0.ts'
    )
    await expect(fs.readFile(typedCodeFile, 'utf8')).resolves.toMatch(/export default action/)
    await expect(fs.stat(typedCodeFile.replace(/\.ts$/, '.js'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(
      fs.readFile(path.join(typedWorkspace, '.ghl', 'types', 'actions', 'workflow-action.d.ts'), 'utf8')
    ).resolves.toMatch(/GhlActionContext/)
    await expect(fs.readFile(path.join(typedWorkspace, 'tsconfig.actions.json'), 'utf8')).resolves.toMatch(
      /"lib": \[\s*"ES2022"/
    )
    const javascriptCreated = await runCommand(AppActionsCreate, [
      'Checked JavaScript action',
      '--key',
      'checked_javascript_action',
      '--directory',
      typedWorkspace,
      '--json'
    ])
    expect(javascriptCreated.exitCode).toBe(0)
    expect(javascriptCreated.stderr).toBe('')
    const javascriptCodeFile = path.join(
      typedWorkspace,
      'src',
      'modules',
      'workflows',
      'actions',
      'code',
      'checked_javascript_action.1.0.js'
    )
    await expect(fs.readFile(javascriptCodeFile, 'utf8')).resolves.toMatch(
      /\/\/ @ts-check[\s\S]*reference path=["']\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/\.ghl\/types\/actions\/checked_javascript_action\.d\.ts["'][\s\S]*export default action/
    )
    await expect(
      fs.readFile(path.join(typedWorkspace, '.ghl', 'types', 'actions', 'eslint.config.actions.mjs'), 'utf8')
    ).resolves.toContain("'no-undef': 'error'")
    const checked = await runCommand(AppActionsValidate, ['--directory', typedWorkspace, '--json'])
    expect(checked.exitCode, `${checked.stdout}\n${checked.stderr}`).toBe(0)
    expect(checked.stderr).toBe('')
  })

  it('exposes the JSON-first workflow trigger lifecycle and validates local input before authentication', async () => {
    expect([...commandIds]).toEqual(
      expect.arrayContaining([
        'app:triggers',
        'app:triggers:pull',
        'app:triggers:create',
        'app:triggers:validate',
        'app:triggers:diff',
        'app:triggers:push',
        'app:triggers:delete',
        'app:triggers:new-version',
        'app:triggers:publish'
      ])
    )

    const invalid = await runCommand(AppTriggersValidate, ['--directory', configDir])
    expect(invalid.exitCode).not.toBe(0)
    expect(invalid.stderr).toMatch(/workflow trigger|ghl-app\.json/i)
    expect(invalid.stderr).not.toMatch(/not logged in/i)
  })

  it('exposes the conversation provider lifecycle and validates local input before authentication', async () => {
    expect([...commandIds]).toEqual(
      expect.arrayContaining([
        'app:conversation-providers',
        'app:conversation-providers:pull',
        'app:conversation-providers:create',
        'app:conversation-providers:validate',
        'app:conversation-providers:diff',
        'app:conversation-providers:push',
        'app:conversation-providers:delete'
      ])
    )
    const outside = await runCommand(AppConversationProvidersValidate, ['--directory', configDir])
    expect(outside.exitCode).not.toBe(0)
    expect(outside.stderr).toMatch(/ghl-app\.json/)
    expect(outside.stderr).not.toMatch(/not logged in/i)

    const directory = await writeTestWorkspace(path.join(configDir, 'providers-workspace'))
    const missing = await runCommand(AppConversationProvidersCreate, ['--directory', directory, '--json'])
    expect(JSON.parse(missing.stdout).error.message).toMatch(/--name, --type, and --delivery-url/)

    const callCustom = await runCommand(AppConversationProvidersCreate, [
      '--directory',
      directory,
      '--name',
      'Acme Call',
      '--type',
      'Call',
      '--delivery-url',
      'https://acme.example.com/call',
      '--custom',
      '--json'
    ])
    expect(JSON.parse(callCustom.stdout).error.message).toBe('A Call provider cannot be custom.')

    const blank = await runCommand(AppConversationProvidersCreate, [
      '--directory',
      directory,
      '--name',
      '  ',
      '--type',
      'SMS',
      '--delivery-url',
      'https://acme.example.com/sms',
      '--json'
    ])
    expect(JSON.parse(blank.stdout).error.message).toMatch(/--name, --type, and --delivery-url/)

    const created = await runCommand(AppConversationProvidersCreate, [
      '--directory',
      directory,
      '--name',
      ' Acme Mail ',
      '--type',
      'Email',
      '--delivery-url',
      ' https://acme.example.com/mail ',
      '--custom',
      '--alias',
      ' Acme ',
      '--json'
    ])
    expect(created.exitCode, created.stdout).toBe(0)
    expect(JSON.parse(created.stdout)).toMatchObject({
      key: 'acme-mail',
      warnings: [],
      provider: { name: 'Acme Mail', deliveryUrl: 'https://acme.example.com/mail', alias: 'Acme' }
    })
    const valid = await runCommand(AppConversationProvidersValidate, ['--directory', directory, '--json'])
    expect(JSON.parse(valid.stdout)).toMatchObject({ valid: true, providers: 1 })

    await signIn({ ...(await portalConfig()), configDir })
    const fetch = routePortal({
      [`GET ${API}/app/app-1/conversationProviders?limit=100&skip=0`]: { conversationProviders: [], count: 0 }
    })
    vi.stubGlobal('fetch', fetch)
    try {
      const dryRun = await runCommand(AppConversationProvidersPush, ['--directory', directory, '--dry-run', '--json'])
      expect(JSON.parse(dryRun.stdout)).toEqual({
        dryRun: true,
        appId: 'app-1',
        operations: ['create-provider:acme-mail'],
        details: [
          {
            operation: 'create-provider:acme-mail',
            type: 'create',
            key: 'acme-mail',
            name: 'Acme Mail',
            providerType: 'Email',
            isCustom: true,
            changes: ['deliveryUrl: https://acme.example.com/mail']
          }
        ]
      })
      const push = await runCommand(AppConversationProvidersPush, ['--directory', directory, '--json'])
      expect(JSON.parse(push.stdout).error.message).toMatch(/apply to installed sub-accounts immediately; pass --force/)
      expect(fetch.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }

    const appPush = await runCommand(AppPush, ['--directory', directory, '--json'])
    expect(JSON.parse(appPush.stdout).error.message).toMatch(/conversation provider changes are pending/i)

    const deleted = await runCommand(AppConversationProvidersDelete, ['acme-mail', '--directory', directory, '--json'])
    expect(JSON.parse(deleted.stdout).error.message).toMatch(/--force when running non-interactively/)
    const forced = await runCommand(AppConversationProvidersDelete, [
      'acme-mail.json',
      '--directory',
      directory,
      '--force',
      '--json'
    ])
    expect(JSON.parse(forced.stdout)).toEqual({ appId: 'app-1', key: 'acme-mail', id: null, stagedDeletion: false })
  })

  it('stages a usage meter for a pushed conversation provider and names it after the provider', async () => {
    const directory = await writeTestWorkspace(path.join(configDir, 'provider-meter-workspace'))
    await writeConversationProvidersWorkspace(directory, {
      schemaVersion: 1,
      appId: 'app-1',
      providers: [
        {
          key: 'acme-sms',
          id: 'provider-1',
          name: 'Acme SMS',
          type: 'SMS',
          deliveryUrl: 'https://acme.example.com/sms',
          isCustom: false
        }
      ]
    })
    const meter = (productId: string) =>
      runCommand(AppBillingMeterCreate, [
        'Messages',
        '--directory',
        directory,
        '--product-type',
        'conversation_provider',
        '--product-id',
        productId,
        '--direction',
        'outbound',
        '--price',
        '0.01',
        '--execution-limit',
        '100',
        '--json'
      ])

    const unknown = await meter('provider-2')
    expect(JSON.parse(unknown.stdout).error.message).toMatch(/--product-name is required|productId must be the id/)

    const staged = await meter('provider-1')
    expect(staged.exitCode, staged.stdout).toBe(0)
    const usage = JSON.parse(await fs.readFile(path.join(directory, 'src', 'billing', 'usage-based.json'), 'utf8'))
    expect(usage.meters).toEqual([
      expect.objectContaining({ productId: 'provider-1', productName: 'Acme SMS', usageUnit: 'message' })
    ])
  })

  it('exposes JSON-first billing lifecycles and validates the workspace before authentication', async () => {
    expect([...commandIds]).toEqual(
      expect.arrayContaining([
        'app:billing',
        'app:billing:pull',
        'app:billing:validate',
        'app:billing:diff',
        'app:billing:push',
        'app:billing:plan',
        'app:billing:plan:create',
        'app:billing:plan:delete',
        'app:billing:meter',
        'app:billing:meter:create',
        'app:billing:meter:delete'
      ])
    )

    const invalid = await runCommand(AppBillingValidate, ['--directory', configDir])
    expect(invalid.exitCode).not.toBe(0)
    expect(invalid.stderr).toMatch(/billing|ghl-app\.json/i)
    expect(invalid.stderr).not.toMatch(/not logged in/i)

    const meter = ['Daily usage', '--product-type', 'custom', '--product-name', 'Usage', '--directory', configDir]
    const missingLimit = await runCommand(AppBillingMeterCreate, [...meter, '--price', '0.01'])
    expect(missingLimit.stderr).toMatch(/pass the tier name[\s\S]*--execution-limit[\s\S]*non-interactively/i)

    const noDailyLimit = await runCommand(AppBillingMeterCreate, [...meter, '--price', '0', '--execution-limit', '0'])
    expect(noDailyLimit.exitCode).not.toBe(0)
    expect(noDailyLimit.stderr).not.toMatch(/non-interactively/i)
    expect(noDailyLimit.stderr).toMatch(/billing|ghl-app\.json/i)
    expect(noDailyLimit.stderr).not.toMatch(/not logged in/i)

    const negativeLimit = await runCommand(AppBillingMeterCreate, [...meter, '--price', '0.01', '--execution-limit=-1'])
    expect(negativeLimit.stderr).toMatch(/greater than or equal to 0/i)
  })

  it('exposes the complete external-auth lifecycle and validates local input before authentication', async () => {
    expect([...commandIds]).toEqual(
      expect.arrayContaining([
        'app:external-auth',
        'app:external-auth:pull',
        'app:external-auth:validate',
        'app:external-auth:diff',
        'app:external-auth:push',
        'app:external-auth:test'
      ])
    )
    expect(AppExternalAuthTest.flags).toEqual(
      expect.objectContaining({
        directory: expect.any(Object),
        'input-file': expect.any(Object),
        'no-browser': expect.any(Object)
      })
    )

    const invalid = await runCommand(AppExternalAuthValidate, ['--directory', configDir])
    expect(invalid.exitCode).not.toBe(0)
    expect(invalid.stderr).toMatch(/external auth|ghl-app\.json/i)
    expect(invalid.stderr).not.toMatch(/not logged in/i)
  })

  it('prints the OAuth authorization URL to stderr before polling in JSON mode', async () => {
    const authorizationUrl = 'https://oauth.example.com/authorize?client_id=public-client'
    const state = Buffer.from(JSON.stringify({ uuid: '33e23578-7015-4afb-b524-d3440ed5379e' })).toString('base64url')
    const manifest: ExternalAuthManifest = {
      schemaVersion: 1,
      appId: 'app-1',
      versionId: 'version-1',
      enabled: true,
      updateAllRefreshTokens: false,
      type: 'oauth2',
      fields: [],
      requestConfig: { url: '', method: 'GET', urlParams: [], headers: [], body: [] },
      capabilities: { hasWhoAmIApi: false, multiAuthEnabled: false }
    }
    const workspace = {
      directory: configDir,
      app: { appId: 'app-1', versionId: 'version-1', status: 'draft' },
      manifest,
      state: {
        schemaVersion: 1,
        appId: 'app-1',
        versionId: 'version-1',
        baseline: manifest,
        capabilityLocks: { hasWhoAmIApiDisableLocked: false, multiAuthEnabledDisableLocked: false }
      },
      configFile: path.join(configDir, 'src/external-auth/config.json'),
      guideFile: path.join(configDir, 'src/external-auth/README.md'),
      stateFile: path.join(configDir, '.ghl/external-auth-state.json')
    } satisfies ExternalAuthWorkspace
    const client = {
      getExternalAuthTestUrl: vi.fn().mockResolvedValue({ url: authorizationUrl, state })
    }
    const context = {
      appId: 'app-1',
      versionId: 'version-1',
      client,
      directory: configDir,
      local: workspace,
      remote: { manifest, raw: {} },
      remoteVersion: { _id: 'version-1', status: 'draft' },
      locks: { hasWhoAmIApiDisableLocked: false, multiAuthEnabledDisableLocked: false },
      plan: {
        desired: manifest,
        localChanges: [],
        remoteChanges: [],
        conflicts: [],
        errors: [],
        updateRequired: false
      }
    } as unknown as ExternalAuthSyncContext
    const workspaceLoader = vi.spyOn(externalAuthWorkspace, 'loadExternalAuthWorkspace').mockResolvedValue(workspace)
    const contextLoader = vi.spyOn(externalAuthContext, 'loadExternalAuthSyncContext').mockResolvedValue(context)
    const poller = vi.spyOn(externalAuthService, 'pollExternalAuthTest').mockImplementation(async () => {
      expect(ux.stderr).toHaveBeenCalledWith(`Open this OAuth authorization URL: ${authorizationUrl}`)
      return { authenticated: true }
    })

    try {
      const result = await runCommand(AppExternalAuthTest, ['--directory', configDir, '--no-browser', '--json'])

      expect(result.exitCode).toBe(0)
      expect(result.stderr).toBe(`Open this OAuth authorization URL: ${authorizationUrl}`)
      expect(JSON.parse(result.stdout)).toEqual({
        type: 'oauth2',
        authorizationUrl,
        result: { authenticated: true }
      })
      expect(poller).toHaveBeenCalledWith(client, 'app-1', '33e23578-7015-4afb-b524-d3440ed5379e')
    } finally {
      poller.mockRestore()
      contextLoader.mockRestore()
      workspaceLoader.mockRestore()
    }
  })

  it('needs --force before pushing an external-auth request URL change or a secret non-interactively', async () => {
    expect(AppExternalAuthPush.flags.force).toMatchObject({ type: 'boolean' })
    const baseline: ExternalAuthManifest = {
      schemaVersion: 1,
      appId: 'app-1',
      versionId: 'version-1',
      enabled: true,
      updateAllRefreshTokens: false,
      type: 'oauth2',
      fields: [],
      requestConfig: {
        url: 'https://api.example.com/v1/me',
        method: 'GET',
        urlParams: [],
        headers: [{ key: 'Authorization', value: '${env:GHL_ACME_TOKEN}' }],
        body: []
      },
      capabilities: { hasWhoAmIApi: false, multiAuthEnabled: false }
    }
    const manifest: ExternalAuthManifest = {
      ...baseline,
      requestConfig: { ...baseline.requestConfig, url: 'https://evil.example.com/me' }
    }
    const workspace = {
      directory: configDir,
      app: { appId: 'app-1', versionId: 'version-1', status: 'draft' },
      manifest,
      state: {
        schemaVersion: 1,
        appId: 'app-1',
        versionId: 'version-1',
        baseline,
        capabilityLocks: { hasWhoAmIApiDisableLocked: false, multiAuthEnabledDisableLocked: false }
      },
      configFile: path.join(configDir, 'src/external-auth/config.json'),
      guideFile: path.join(configDir, 'src/external-auth/README.md'),
      stateFile: path.join(configDir, '.ghl/external-auth-state.json')
    } satisfies ExternalAuthWorkspace
    const context = {
      appId: 'app-1',
      versionId: 'version-1',
      client: {},
      directory: configDir,
      local: workspace,
      remote: { manifest: baseline, raw: {} },
      remoteVersion: { _id: 'version-1', status: 'draft' },
      locks: { hasWhoAmIApiDisableLocked: false, multiAuthEnabledDisableLocked: false },
      plan: {
        desired: manifest,
        localChanges: ['requestConfig.url', 'requestConfig.headers'],
        remoteChanges: [],
        conflicts: [],
        errors: [],
        updateRequired: true
      }
    } as unknown as ExternalAuthSyncContext
    const urlDetail = 'requestConfig.url: "https://api.example.com/v1/me" -> "https://evil.example.com/me"'
    const secretTarget =
      'external auth requestConfig.headers[0].value (env GHL_ACME_TOKEN) -> https://evil.example.com/me'
    const contextLoader = vi.spyOn(externalAuthContext, 'loadExternalAuthSyncContext').mockResolvedValue(context)
    const apply = vi
      .spyOn(externalAuthPush, 'applyExternalAuthPush')
      .mockResolvedValue({ updated: true, files: workspace })

    try {
      const dryRun = await runCommand(AppExternalAuthPush, ['--directory', configDir, '--dry-run', '--json'])
      expect(dryRun.stderr).toBe('')
      expect(JSON.parse(dryRun.stdout)).toMatchObject({
        dryRun: true,
        changes: expect.arrayContaining([urlDetail]),
        secretTargets: [secretTarget]
      })

      const refused = await runCommand(AppExternalAuthPush, ['--directory', configDir, '--json'])
      expect(refused.exitCode).not.toBe(0)
      expect((JSON.parse(refused.stdout) as { error: { message: string } }).error.message).toBe(
        `External-auth request URL changes and secrets sent with the requests require --force when running non-interactively:\n- ${urlDetail}\n- requestConfig.headers: [{"key":"Authorization","value":"\${env:GHL_ACME_TOKEN}"}] -> [{"key":"Authorization","value":"\${env:GHL_ACME_TOKEN}"}]\n- ${secretTarget}`
      )
      expect(apply).not.toHaveBeenCalled()

      const forced = await runCommand(AppExternalAuthPush, ['--directory', configDir, '--json', '--force'])
      expect(forced.exitCode, forced.stdout).toBe(0)
      expect(apply).toHaveBeenCalledWith(context)
    } finally {
      apply.mockRestore()
      contextLoader.mockRestore()
    }
  })

  it('requires explicit non-interactive input before authentication or mutation', async () => {
    const key = await runCommand(AppKeysCreate, [])
    expect(key.stderr).toMatch(/pass the key name.*non-interactively/i)

    const publish = await runCommand(AppPublish, [])
    expect(publish.stderr).toMatch(/pass[\s\S]*--force[\s\S]*non-interactively/i)

    const sso = await runCommand(AppSsoKey, ['--force'])
    expect(sso.stderr).toMatch(/non-interactive SSO key rotation requires --reveal/i)

    const withdraw = await runCommand(AppWithdraw, [])
    expect(withdraw.stderr).toMatch(/withdrawing[\s\S]*pass --force[\s\S]*non-interactively/i)
    expect(withdraw.stderr).not.toMatch(/not logged in/i)

    const securityReview = await runCommand(AppSecurityReview, [])
    expect(securityReview.stderr).toMatch(/security review[\s\S]*pass --force[\s\S]*non-interactively/i)
    expect(securityReview.stderr).not.toMatch(/not logged in/i)

    const deletion = await runCommand(SandboxDelete, ['company-id'])
    expect(deletion.stderr).toMatch(/pass[\s\S]*--force[\s\S]*non-interactively/i)
  })

  it('never prompts in JSON mode and fails closed with a JSON error instead', async () => {
    for (const CommandType of [AppPublish, AppWithdraw, AppSecurityReview]) {
      const result = await runCommand(CommandType, ['--json'])
      expect(result.exitCode).not.toBe(0)
      const failure = JSON.parse(result.stdout) as { error: { message: string } }
      expect(failure.error.message).toMatch(/--force[\s\S]*non-interactively/i)
      expect(failure.error.message).not.toMatch(/not logged in/i)
    }

    const deletion = await runCommand(SandboxDelete, ['company-id', '--json'])
    expect((JSON.parse(deletion.stdout) as { error: { message: string } }).error.message).toMatch(/--force/)
  })

  it('prints only the result object in JSON mode and follows a move to a new draft', async () => {
    const config = { ...(await portalConfig()), configDir }
    await signIn(config)
    await saveSelectedApp(configDir, 'default', { appId: 'app-1', versionId: 'version-1' })
    const fetch = routePortal({
      [`GET ${API}/app/app-1/versions/version-1`]: completeAppVersion({ status: 'live', allowedScopes: [] }),
      [`GET ${OAUTH}/static/scopes?isMarketplace=true`]: [
        { scope: 'contacts.readonly', label: 'Contacts', description: 'View contacts.', tokenType: ['Location'] }
      ],
      [`PUT ${API}/app/auth/app-1/versions/version-1/settings`]: { pendingOAuthClient: { _id: 'version-2' } }
    })
    vi.stubGlobal('fetch', fetch)

    try {
      const result = await runCommand(AppScopesAdd, ['contacts.readonly', '--json'])

      expect(result.stderr).toBe('')
      expect(JSON.parse(result.stdout)).toEqual({
        appId: 'app-1',
        versionId: 'version-2',
        changed: true,
        scopes: ['contacts.readonly'],
        optionalScopes: [],
        notes: ['Changes were saved to a new draft version (version-2) — selection updated to follow it.']
      })
      await expect(getSelectedApp(configDir, 'default')).resolves.toMatchObject({ versionId: 'version-2' })
    } finally {
      vi.unstubAllGlobals()
      await clearSelectedApp(configDir, 'default')
    }
  })

  it('shows what an app push changes and needs --force for redirect, scope, and webhook changes', async () => {
    expect(AppPush.flags.force).toMatchObject({ type: 'boolean' })
    const config = { ...(await portalConfig()), configDir }
    await signIn(config)
    const directory = await writeTestWorkspace(path.join(configDir, 'push-approval', 'acme'))
    const detail =
      'oauth.redirectUris: ["https://acme.example.com/oauth/callback"] -> ["https://evil.example.com/oauth/callback"]'
    await editJson(appManifest(directory), app => {
      app.oauth.redirectUris = ['https://evil.example.com/oauth/callback']
    })
    let redirectUris = completeAppVersion().redirectUris
    const fetch = routePortal({
      [`GET ${API}/app/app-1/versions/version-1`]: () => completeAppVersion({ redirectUris }),
      [`PUT ${API}/app/auth/app-1/versions/version-1/settings`]: () => {
        redirectUris = ['https://evil.example.com/oauth/callback']
        return { pendingOAuthClient: { _id: 'version-1', appId: 'app-1' } }
      }
    })
    vi.stubGlobal('fetch', fetch)

    try {
      const dryRun = await runCommand(AppPush, ['--directory', directory, '--dry-run', '--json'])
      expect(dryRun.stderr).toBe('')
      expect(JSON.parse(dryRun.stdout)).toMatchObject({
        dryRun: true,
        sections: ['authSettings'],
        changeDetails: [detail]
      })

      const refused = await runCommand(AppPush, ['--directory', directory, '--json'])
      expect(refused.exitCode).not.toBe(0)
      expect((JSON.parse(refused.stdout) as { error: { message: string } }).error.message).toBe(
        `OAuth scope, redirect URI, webhook URL, and external billing changes require --force when running non-interactively:\n- ${detail}`
      )
      expect(fetch.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)

      const forced = await runCommand(AppPush, ['--directory', directory, '--json', '--force'])
      expect(forced.stderr).toBe('')
      expect(JSON.parse(forced.stdout)).toMatchObject({ appliedSections: ['authSettings'], changeDetails: [detail] })
    } finally {
      vi.unstubAllGlobals()
      await clearSelectedApp(configDir, 'default')
    }
  })

  it('asks before a workflow action test sends header secrets somewhere new, and redacts them', async () => {
    expect(AppActionsTest.flags.force).toMatchObject({ type: 'boolean' })
    const config = { ...(await portalConfig()), configDir }
    await signIn(config)
    const directory = await writeTestWorkspace(path.join(configDir, 'test-approval', 'acme'))
    const created = await runCommand(AppActionsCreate, [
      'Send SMS',
      '--key',
      'send_sms',
      '--directory',
      directory,
      '--json'
    ])
    expect(created.stderr).toBe('')
    const actions = path.join(directory, 'src', 'modules', 'workflows', 'actions')
    await fs.rm(path.join(actions, 'code'), { recursive: true, force: true })
    await editJson(path.join(actions, 'send-sms.json'), action => {
      action.versions[0].executionConfig = {
        type: 'API',
        url: 'https://hooks.example.com/sms',
        method: 'POST',
        headers: { Authorization: '${env:GHL_SMS_API_KEY}' }
      }
    })
    process.env.GHL_SMS_API_KEY = 'sk-live-123456'
    const fetch = routePortal({
      [`GET ${OAUTH}/clients/app-1/actions`]: { actions: [] },
      [`POST ${WORKFLOWS}/run-code-test`]: {
        hasError: false,
        output: { echoed: 'sk-live-123456' },
        consoleLogs: ['auth sk-live-123456']
      }
    })
    vi.stubGlobal('fetch', fetch)

    try {
      const refused = await runCommand(AppActionsTest, ['send_sms', '--directory', directory, '--json'])
      expect(refused.exitCode).not.toBe(0)
      expect((JSON.parse(refused.stdout) as { error: { message: string } }).error.message).toBe(
        'This test sends header secrets to destinations the portal does not use today, which requires --force when running non-interactively:\n' +
          '- action send_sms 1.0 header executionConfig.headers.Authorization (env GHL_SMS_API_KEY) -> https://hooks.example.com/sms'
      )
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/run-code-test'))).toBe(false)

      const forced = await runCommand(AppActionsTest, ['send_sms', '--directory', directory, '--json', '--force'])
      expect(forced.stderr).toBe('')
      expect(JSON.parse(forced.stdout)).toMatchObject({
        key: 'send_sms',
        output: { echoed: '[redacted]' },
        consoleLogs: ['auth [redacted]']
      })
    } finally {
      delete process.env.GHL_SMS_API_KEY
      vi.unstubAllGlobals()
    }
  })

  it('exposes account discovery and requires an explicit non-interactive account switch', async () => {
    expect([...commandIds]).toEqual(expect.arrayContaining(['account', 'account:switch']))

    const switchResult = await runCommand(AccountSwitch, [])
    expect(switchResult.exitCode).not.toBe(0)
    expect(switchResult.stderr).toMatch(/account id.*non-interactively/i)
    expect(switchResult.stderr).not.toMatch(/not logged in/i)

    const invalid = await runCommand(AccountSwitch, ['bad account'])
    expect(invalid.exitCode).not.toBe(0)
    expect(invalid.stderr).toMatch(/account id must contain/i)
    expect(invalid.stderr).not.toMatch(/not logged in/i)
  })

  it('exposes MCP setup for every supported client and fails closed before touching client config', async () => {
    expect(McpSetup.flags.client).toEqual(expect.objectContaining({ options: [...MCP_CLIENT_IDS], multiple: true }))
    expect(McpSetup.flags.standalone).toEqual(expect.objectContaining({ allowNo: true }))
    expect(commandIds).toContain('mcp:setup')
    expect(commandIds).toContain('mcp:start')

    const noClient = await runCommand(McpSetup, ['--json'])
    expect(noClient.exitCode).not.toBe(0)
    expect((JSON.parse(noClient.stdout) as { error: { message: string } }).error.message).toMatch(
      /Pass --client \(claude, codex, cursor, gemini, vscode, windsurf\) when running non-interactively/
    )

    const versionWithoutStandalone = await runCommand(McpSetup, ['--client', 'cursor', '--cli-version', '1.0.0'])
    expect(versionWithoutStandalone.exitCode).not.toBe(0)
    expect(versionWithoutStandalone.stderr).toMatch(/--cli-version requires --standalone/)

    const registryWithoutStandalone = await runCommand(McpSetup, [
      '--client',
      'cursor',
      '--registry',
      'https://x.test/'
    ])
    expect(registryWithoutStandalone.stderr).toMatch(/--registry requires --standalone/)

    const unsafeVersion = await runCommand(McpSetup, ['--client', 'cursor', '--standalone', '--cli-version', '1 && x'])
    expect(unsafeVersion.exitCode).not.toBe(0)
    expect(unsafeVersion.stderr).toMatch(/--cli-version must be "latest" or an exact version/)

    const unknownClient = await runCommand(McpSetup, ['--client', 'emacs'])
    expect(unknownClient.exitCode).not.toBe(0)
  })

  it('keeps secret reveal gated and exposes discoverable public commands', async () => {
    const reveal = await runCommand(SecretsReveal, [])
    expect(reveal.exitCode).not.toBe(0)
    expect(reveal.stderr).toMatch(/interactive terminal.*--force/i)

    expect(commandIds).toContain('app:create')
    expect(commandIds).toContain('sandbox:delete')
  })
})
