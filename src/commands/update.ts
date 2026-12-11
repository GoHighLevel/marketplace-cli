import { Flags } from '@oclif/core'

import { GhlCommand } from '../lib/shared/command.js'
import {
  buildUpdateInvocation,
  detectPackageManager,
  formatUpdateInvocation,
  MARKETPLACE_CLI_LATEST,
  NPM_REGISTRY,
  PACKAGE_MANAGERS,
  type PackageManager,
  REGISTRY_PACKAGE_MANAGERS,
  runUpdateInvocation,
  validateUpdateRegistry
} from '../lib/update/service.js'

export default class Update extends GhlCommand {
  static description = 'Update the GHL Marketplace CLI to the latest published version'

  static examples = [
    '<%= config.bin %> update',
    '<%= config.bin %> update --dry-run',
    '<%= config.bin %> update --package-manager npm',
    '<%= config.bin %> update --registry https://npm.example.com/'
  ]

  static enableJsonFlag = true

  static flags = {
    'dry-run': Flags.boolean({ description: 'Print the package-manager command without running it', default: false }),
    'package-manager': Flags.string({
      description: 'Package manager used to update the global CLI installation',
      options: ['auto', ...PACKAGE_MANAGERS],
      default: 'auto'
    }),
    registry: Flags.string({
      description: `npm registry the update installs from with npm, pnpm, or yarn. Defaults to ${NPM_REGISTRY}; set it for a private mirror.`
    })
  }

  protected async execute(): Promise<unknown> {
    const { flags } = await this.parse(Update)
    const packageManager =
      flags['package-manager'] === 'auto'
        ? detectPackageManager([process.argv[1], this.config.root], process.env.npm_config_user_agent)
        : (flags['package-manager'] as PackageManager)
    const registry = flags.registry === undefined ? NPM_REGISTRY : validateUpdateRegistry(flags.registry)
    const honoursRegistry = REGISTRY_PACKAGE_MANAGERS.includes(packageManager)
    if (flags.registry !== undefined && !honoursRegistry) {
      throw new Error(
        `--registry applies to npm, pnpm, and yarn; ${packageManager} reads the registry from its own configuration.`
      )
    }
    const invocation = buildUpdateInvocation(packageManager, process.platform, registry)
    const command = formatUpdateInvocation(invocation)
    const result = {
      package: MARKETPLACE_CLI_LATEST,
      currentVersion: this.config.version,
      packageManager,
      ...(honoursRegistry ? { registry } : {}),
      command,
      dryRun: flags['dry-run']
    }

    if (flags['dry-run']) {
      if (this.jsonEnabled()) return result
      this.log(command)
      return
    }

    if (!this.jsonEnabled()) this.log(`Updating ${MARKETPLACE_CLI_LATEST} with ${packageManager}...`)
    await runUpdateInvocation(invocation, this.jsonEnabled())

    if (this.jsonEnabled()) return { ...result, updated: true }
    this.log('Update complete. Run `ghl --version` to verify the installed version.')
    return
  }
}
