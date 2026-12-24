import { spawn } from 'node:child_process'
import os from 'node:os'

import { findExecutable, quoteForWindowsShell } from '../shared/executable.js'
import { validateRegistry } from '../mcp/launch.js'

export const MARKETPLACE_CLI_LATEST = '@gohighlevel/marketplace-cli@latest'
/* Pinned so a project .npmrc or user config cannot point the update elsewhere. */
export const NPM_REGISTRY = 'https://registry.npmjs.org/'
/* The package managers whose global install takes a --registry argument. */
export const REGISTRY_PACKAGE_MANAGERS: readonly PackageManager[] = ['npm', 'pnpm', 'yarn']

export const PACKAGE_MANAGERS = ['npm', 'pnpm', 'yarn', 'bun', 'volta'] as const

export type PackageManager = (typeof PACKAGE_MANAGERS)[number]

export interface UpdateInvocation {
  command: string
  args: string[]
  /* Windows package managers are `.cmd` shims, which Node refuses to spawn
     without a shell (CVE-2024-27980). Every argument is a fixed constant, so
     nothing user-controlled reaches the shell. */
  shell: boolean
}

export interface RunUpdateOptions {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  /* The working directory of the package manager; never the project. */
  homeDirectory?: string
}

const INSTALL_PATH_MARKERS: ReadonlyArray<readonly [marker: string, packageManager: PackageManager]> = [
  ['/.volta/', 'volta'],
  ['/pnpm/', 'pnpm'],
  ['/.bun/', 'bun'],
  ['/.yarn/', 'yarn'],
  ['/yarn/', 'yarn']
]

/* Yarn 2+ removed `yarn global`, so only Yarn Classic can own a global install. */
function packageManagerFromUserAgent(userAgent: string | undefined): PackageManager | undefined {
  const [agent, version] = userAgent?.split(' ')[0]?.split('/') ?? []
  const name = agent?.toLowerCase()
  if (!PACKAGE_MANAGERS.includes(name as PackageManager)) return undefined
  if (name === 'yarn' && !/^1\./.test(version ?? '')) return undefined
  return name as PackageManager
}

/* The executable path is the shim the user invoked, which npm and Yarn keep
   outside their package trees, while the install root is the resolved package
   directory. Checking both recognizes every global layout without following
   symbolic links. */
export function detectPackageManager(
  installPaths: ReadonlyArray<string | undefined>,
  userAgent: string | undefined
): PackageManager {
  for (const installPath of installPaths) {
    const normalizedPath = installPath?.replaceAll('\\', '/').toLowerCase() ?? ''
    const match = INSTALL_PATH_MARKERS.find(([marker]) => normalizedPath.includes(marker))
    if (match) return match[1]
  }
  return packageManagerFromUserAgent(userAgent) ?? 'npm'
}

/* The registry argument reaches cmd.exe unquoted on Windows, so a mirror is
   limited to the characters a registry URL needs: a host, a port, and a path. */
export function validateUpdateRegistry(value: string): string {
  const registry = validateRegistry(value)
  if (!/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9._~/-]*)?$/.test(registry)) {
    throw new Error(`--registry must be a plain https URL with only a host, port, and path, got "${value}".`)
  }
  return registry
}

export function buildUpdateInvocation(
  packageManager: PackageManager,
  platform = process.platform,
  registry = NPM_REGISTRY
): UpdateInvocation {
  const registryArg = `--registry=${registry}`
  const argsByManager: Record<PackageManager, string[]> = {
    npm: ['install', '--global', MARKETPLACE_CLI_LATEST, registryArg],
    pnpm: ['add', '--global', MARKETPLACE_CLI_LATEST, registryArg],
    yarn: ['global', 'add', MARKETPLACE_CLI_LATEST, registryArg],
    bun: ['add', '--global', MARKETPLACE_CLI_LATEST],
    volta: ['install', MARKETPLACE_CLI_LATEST]
  }
  return { command: packageManager, args: argsByManager[packageManager], shell: platform === 'win32' }
}

export function formatUpdateInvocation(invocation: UpdateInvocation): string {
  return [invocation.command, ...invocation.args].join(' ')
}

/* cmd.exe looks in the working directory before PATH, so on Windows the
   shim is resolved from PATH here and spawned by its absolute path; other
   platforms spawn without a shell, which searches PATH only. */
export async function resolveUpdateCommand(
  command: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv = process.env,
  locate: typeof findExecutable = findExecutable
): Promise<string> {
  if (platform !== 'win32') return command
  const file = await locate(command, env, platform)
  if (!file) throw new Error(`Package manager "${command}" was not found on PATH.`)
  return quoteForWindowsShell(file)
}

export async function runUpdateInvocation(
  invocation: UpdateInvocation,
  silent: boolean,
  options: RunUpdateOptions = {}
): Promise<void> {
  const platform = options.platform ?? process.platform
  const command = await resolveUpdateCommand(invocation.command, platform, options.env)
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, invocation.args, {
      cwd: options.homeDirectory ?? os.homedir(),
      shell: invocation.shell,
      stdio: silent ? ['ignore', 'ignore', 'pipe'] : 'inherit',
      windowsHide: true
    })
    let stderr = ''

    if (silent) {
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', chunk => {
        stderr = `${stderr}${String(chunk)}`.slice(-16_384)
      })
    }

    child.once('error', error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(new Error(`Package manager "${invocation.command}" was not found on PATH.`))
        return
      }
      reject(error)
    })
    child.once('close', (code, signal) => {
      if (code === 0) {
        resolve()
        return
      }

      const detail = stderr.trim() || (signal ? `terminated by ${signal}` : `exited with code ${code ?? 'unknown'}`)
      reject(new Error(`Package manager failed: ${detail}`))
    })
  })
}
