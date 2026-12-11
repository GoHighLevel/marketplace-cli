import path from 'node:path'

import { Flags } from '@oclif/core'

import {
  CONVERSATION_PROVIDER_TYPES,
  createConversationProviderScaffold,
  sortProviders
} from '../../../lib/conversations-providers/manifest.js'
import {
  conversationProviderWorkspacePrerequisiteErrors,
  loadConversationProvidersWorkspace,
  writeLocalConversationProviders
} from '../../../lib/conversations-providers/workspace.js'
import { GhlCommand } from '../../../lib/shared/command.js'
import { confirm, input, select } from '../../../lib/shared/prompts.js'
import { validateHttpsUrl } from '../../../lib/shared/validation.js'

type ProviderType = (typeof CONVERSATION_PROVIDER_TYPES)[number]

export default class AppConversationProvidersCreate extends GhlCommand {
  static description = 'Add a conversation provider file locally; run push to create it in the portal'

  static examples = [
    '<%= config.bin %> app conversation-providers create',
    '<%= config.bin %> app conversation-providers create --name "Acme SMS" --type SMS --delivery-url https://acme.example.com/sms',
    '<%= config.bin %> app conversation-providers create --name "Acme Mail" --type Email --delivery-url https://acme.example.com/mail --custom --alias Acme --always-show --json'
  ]

  static enableJsonFlag = true

  static flags = {
    directory: Flags.string({ description: 'App workspace directory (default: current directory)', default: '.' }),
    name: Flags.string({ description: 'Provider name shown in sub-account settings' }),
    type: Flags.string({ description: 'Message channel', options: [...CONVERSATION_PROVIDER_TYPES] }),
    'delivery-url': Flags.string({ description: 'Public HTTPS URL that receives outbound messages' }),
    custom: Flags.boolean({
      description: 'Replace the default channel with a custom provider (not for Call)',
      allowNo: true
    }),
    alias: Flags.string({ description: 'Custom providers only: name shown in Conversations' }),
    icon: Flags.string({ description: 'Custom providers only: HTTPS URL of the provider logo' }),
    'always-show': Flags.boolean({ description: 'Custom providers only: always show the provider in Conversations' }),
    file: Flags.string({ description: 'Filename without .json (default: derived from the name)' })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(AppConversationProvidersCreate)
    const interactive = Boolean(process.stdin.isTTY) && !this.jsonEnabled()
    if (!interactive && (!flags.name?.trim() || !flags.type || !flags['delivery-url']?.trim())) {
      throw new Error('Pass --name, --type, and --delivery-url when running non-interactively.')
    }
    const workspace = await loadConversationProvidersWorkspace(flags.directory)
    const name =
      flags.name ??
      (await input({ message: 'Provider name:', validate: value => Boolean(value.trim()) || 'Enter a name.' }))
    const type: ProviderType =
      (flags.type as ProviderType | undefined) ??
      (await select({
        message: 'Message channel:',
        choices: CONVERSATION_PROVIDER_TYPES.map(value => ({ name: value, value }))
      }))
    if (type === 'Call' && flags.custom) throw new Error('A Call provider cannot be custom.')
    const deliveryUrl =
      flags['delivery-url'] ??
      (await input({
        message: 'Delivery URL (HTTPS):',
        validate: value => validateHttpsUrl(value.trim(), 'Delivery URL', { publicOnly: true })
      }))
    const isCustom =
      type !== 'Call' &&
      (flags.custom ??
        (interactive &&
          (await confirm({ message: 'Custom provider (replaces the default channel)?', default: false }))))
    const usedCustomFlag = (['alias', 'icon', 'always-show'] as const).find(flag => flags[flag] !== undefined)
    if (!isCustom && usedCustomFlag) throw new Error(`--${usedCustomFlag} is only supported with --custom.`)
    const ask = interactive && isCustom
    const alias = flags.alias ?? (ask ? await input({ message: 'Alias (optional):' }) : undefined)
    const icon =
      flags.icon ??
      (ask
        ? await input({
            message: 'Icon URL (HTTPS, optional):',
            validate: value => !value.trim() || validateHttpsUrl(value.trim(), 'Icon URL')
          })
        : undefined)
    const alwaysShow =
      flags['always-show'] ??
      (ask && (await confirm({ message: 'Always show this provider in Conversations?', default: false })))
    const provider = createConversationProviderScaffold(
      { name, type, deliveryUrl, isCustom, alias, icon, alwaysShow, key: flags.file },
      new Set(workspace.manifest.providers.map(item => item.key))
    )
    const manifest = { ...workspace.manifest, providers: sortProviders([...workspace.manifest.providers, provider]) }
    const files = await writeLocalConversationProviders(workspace.directory, manifest)
    const warnings = conversationProviderWorkspacePrerequisiteErrors(workspace, manifest)
    const file = files.providerFiles.find(candidate => path.basename(candidate) === `${provider.key}.json`)
    if (this.jsonEnabled()) return { appId: workspace.appId, key: provider.key, file, provider, warnings }
    this.log(`Created ${file}.`)
    for (const warning of warnings) this.warn(warning)
    this.log('Run `ghl app conversation-providers push` to create it in the portal.')
  }
}
