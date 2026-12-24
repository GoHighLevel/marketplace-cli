import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { scanProject } from '../../../src/lib/api-migration/scan.js'

const PUBLISHED = new Set(['v4', 'v3'])
const CALL = "fetch('https://services.leadconnectorhq.com/contacts/')"
let root: string

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ghl-cli-migration-scan-'))
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

async function write(file: string, text: string): Promise<void> {
  const target = path.join(root, file)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, text)
}

describe('scanProject', () => {
  it('reads source files only: no dependencies, build output, hidden files, or links', async () => {
    await write('src/a.ts', CALL)
    await write('api/b.py', CALL)
    for (const file of [
      'node_modules/x/a.js',
      'dist/a.js',
      '.next/a.js',
      '.env',
      'a.min.js',
      'types.d.ts',
      'notes.md'
    ]) {
      await write(file, CALL)
    }
    await fs.symlink(path.join(root, 'src/a.ts'), path.join(root, 'linked.ts'))

    const scan = await scanProject(root, PUBLISHED)
    expect(scan.files.map(({ file }) => file)).toEqual(['api/b.py', 'src/a.ts'])
    expect(scan).toMatchObject({ truncated: false, skipped: [] })
  })

  it.each([
    ['package.json', '{ "dependencies": { "@gohighlevel/api-client": "^3.1.1" } }', '3.1.1'],
    ['composer.json', '{ "require": { "gohighlevel/api-client": "~3.0" } }', '3.0'],
    ['requirements.txt', 'gohighlevel-api-client==3.0.0', '3.0.0'],
    ['pyproject.toml', 'gohighlevel-api-client = "^3.0.0"', '3.0.0']
  ])('reads the SDK version from %s', async (file, text, version) => {
    await write(file, text)
    expect((await scanProject(root, PUBLISHED)).sdkPackages).toEqual([{ file, version }])
  })

  it('reads the scopes an app workspace requests', async () => {
    await write('ghl-app.json', '{ "oauth": { "allowedScopes": ["a.write"], "optionalScopes": ["b.readonly", 3] } }')
    expect([...((await scanProject(root, PUBLISHED)).requestedScopes ?? [])]).toEqual(['a.write', 'b.readonly'])
  })

  it('names files too large to scan and refuses a missing folder', async () => {
    await write('big.js', 'x'.repeat(1024 * 1024 + 1))
    expect((await scanProject(root, PUBLISHED)).skipped).toEqual(['big.js'])
    await expect(scanProject(path.join(root, 'missing'), PUBLISHED)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
