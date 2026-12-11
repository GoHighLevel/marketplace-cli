import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  buildUpdateInvocation,
  detectPackageManager,
  formatUpdateInvocation,
  resolveUpdateCommand,
  runUpdateInvocation,
  validateUpdateRegistry
} from '../../../src/lib/update/service.js'

const REGISTRY = '--registry=https://registry.npmjs.org/'
let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-cli-update-'))
})

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('CLI self-update', () => {
  it.each([
    [['/Users/test/.volta/tools/image/packages/marketplace-cli/bin/ghl'], undefined, 'volta'],
    [['/Users/test/Library/pnpm/global/5/node_modules/marketplace-cli/bin/ghl'], undefined, 'pnpm'],
    [['/Users/test/.bun/install/global/node_modules/marketplace-cli/bin/ghl'], undefined, 'bun'],
    [['/Users/test/.yarn/bin/ghl'], undefined, 'yarn'],
    [
      ['/usr/local/bin/ghl', '/Users/test/.config/yarn/global/node_modules/@gohighlevel/marketplace-cli'],
      undefined,
      'yarn'
    ],
    [['/usr/local/bin/ghl', 'C:\\Users\\test\\AppData\\Local\\pnpm\\global\\5\\node_modules\\x'], undefined, 'pnpm'],
    [['/usr/local/bin/ghl'], 'yarn/1.22.22 npm/? node/v20', 'yarn'],
    [['/usr/local/bin/ghl'], 'yarn/4.1.0 npm/? node/v20', 'npm'],
    [['/usr/local/bin/ghl'], 'npm/10.8.2 node/v20', 'npm'],
    [['/usr/local/bin/ghl'], undefined, 'npm'],
    [[undefined], undefined, 'npm']
  ])('detects the installer from %j and %s', (installPaths, userAgent, expected) => {
    expect(detectPackageManager(installPaths, userAgent)).toBe(expected)
  })

  it.each([
    ['npm', `npm install --global @gohighlevel/marketplace-cli@latest ${REGISTRY}`],
    ['pnpm', `pnpm add --global @gohighlevel/marketplace-cli@latest ${REGISTRY}`],
    ['yarn', `yarn global add @gohighlevel/marketplace-cli@latest ${REGISTRY}`],
    ['bun', 'bun add --global @gohighlevel/marketplace-cli@latest'],
    ['volta', 'volta install @gohighlevel/marketplace-cli@latest']
  ] as const)('builds the %s global update command against the public registry', (packageManager, expected) => {
    const invocation = buildUpdateInvocation(packageManager, 'darwin')
    expect(formatUpdateInvocation(invocation)).toBe(expected)
    expect(invocation.shell).toBe(false)
  })

  it('installs from a mirror when one is given', () => {
    expect(formatUpdateInvocation(buildUpdateInvocation('yarn', 'darwin', 'https://npm.example.com/'))).toBe(
      'yarn global add @gohighlevel/marketplace-cli@latest --registry=https://npm.example.com/'
    )
  })

  it('accepts only a plain https mirror, since the argument reaches the Windows shell unquoted', () => {
    expect(validateUpdateRegistry('https://npm.example.com:8443/npm/')).toBe('https://npm.example.com:8443/npm/')
    expect(validateUpdateRegistry(' https://npm.example.com ')).toBe('https://npm.example.com/')
    for (const value of [
      'https://a.example.com/?x=1&calc.exe',
      'https://a.example.com/x|whoami',
      'https://a.example.com/x^%PATH%',
      'https://a.example.com/x#frag',
      'https://a.example.com/x y',
      'http://a.example.com/'
    ]) {
      expect(() => validateUpdateRegistry(value), value).toThrow(/--registry must be/)
    }
  })

  it('runs Windows package-manager shims through the shell with fixed arguments', () => {
    expect(buildUpdateInvocation('npm', 'win32')).toEqual({
      command: 'npm',
      args: ['install', '--global', '@gohighlevel/marketplace-cli@latest', REGISTRY],
      shell: true
    })
  })

  it('spawns the Windows shim by the absolute path found on PATH, quoted for cmd.exe', async () => {
    const env = { Path: 'C:\\Program Files\\nodejs', PATHEXT: '.EXE;.CMD' }
    const located = vi.fn(async () => 'C:\\Program Files\\nodejs\\npm.cmd')

    await expect(resolveUpdateCommand('npm', 'win32', env, located)).resolves.toBe(
      '"C:\\Program Files\\nodejs\\npm.cmd"'
    )
    expect(located).toHaveBeenCalledWith('npm', env, 'win32')
    await expect(resolveUpdateCommand('npm', 'win32', env, async () => undefined)).rejects.toThrow(
      'Package manager "npm" was not found on PATH.'
    )
    await expect(resolveUpdateCommand('npm', 'win32', { PATH: '', PATHEXT: '.EXE;.CMD' })).rejects.toThrow(
      'Package manager "npm" was not found on PATH.'
    )
    await expect(resolveUpdateCommand('npm', 'darwin', env, located)).resolves.toBe('npm')
    expect(located).toHaveBeenCalledTimes(1)
  })

  it('runs the package manager from the home directory, not the project', async () => {
    const invocation = { command: 'sh', args: ['-c', 'pwd >&2; exit 3'], shell: false }
    /* Resolved before the call: an await inside the matcher's arguments would
       leave the rejection unhandled while the child exits. */
    const home = await fs.realpath(dir)
    await expect(runUpdateInvocation(invocation, true, { platform: 'linux', homeDirectory: home })).rejects.toThrow(
      `Package manager failed: ${home}`
    )
  })
})
