import { promises as fs } from 'node:fs'
import path from 'node:path'

import { isRecord } from '../api/response.js'
import { CodedError } from '../shared/errors.js'
import { readSource, type SourceFacts } from './source.js'

export interface ScannedFile extends SourceFacts {
  /* Relative to the scanned folder, with forward slashes. */
  file: string
}

export interface SdkPackage {
  file: string
  version: string
}

export interface ProjectScan {
  files: ScannedFile[]
  sdkPackages: SdkPackage[]
  /* The scopes ghl-app.json requests, when the folder has an app workspace. */
  requestedScopes?: ReadonlySet<string>
  /* Files left out because of the limits below. */
  skipped: string[]
  truncated: boolean
}

const SOURCE_EXTENSIONS = new Set(
  'js jsx mjs cjs ts tsx mts cts vue svelte astro py php rb go java kt kts scala cs rs swift dart ex exs sh bash zsh json yaml yml http rest'
    .split(' ')
    .map(extension => `.${extension}`)
)
const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  'bower_components',
  'vendor',
  'dist',
  'build',
  'out',
  'target',
  'coverage',
  'venv',
  'env',
  '__pycache__',
  'site-packages'
])
const IGNORED_FILE = /(?:\.min\.[cm]?js|\.d\.[cm]?ts|\.map|[-.]lock\.(?:json|yaml)|^composer\.lock)$/
const PACKAGE_MANIFEST = /^(?:package\.json|composer\.json|pyproject\.toml|Pipfile|requirements[\w.-]*\.txt)$/
const SDK_DEPENDENCY =
  /gohighlevel[/-]api-client(?:\[[^\]]*\])?["']?\s*[:=@~^<>!,({\s]*(?:version\s*=\s*)?["']?[v^~<>=\s]*(\d[\w.-]*)/i
const APP_MANIFEST = 'ghl-app.json'
const MAX_FILES = 5_000
const MAX_FILE_BYTES = 1024 * 1024
const MAX_DIRECTORY_DEPTH = 25
const READ_CONCURRENCY = 16

interface Listing {
  files: string[]
  truncated: boolean
}

function isIgnoredDirectory(name: string): boolean {
  return name.startsWith('.') || IGNORED_DIRECTORIES.has(name)
}

function isScannedFile(name: string): boolean {
  if (PACKAGE_MANIFEST.test(name)) return true
  return !name.startsWith('.') && !IGNORED_FILE.test(name) && SOURCE_EXTENSIONS.has(path.extname(name).toLowerCase())
}

/* Lists source files, skipping dependencies, build output, hidden files
   (which include .env secrets), and symbolic links. */
async function listFiles(root: string, signal?: AbortSignal): Promise<Listing> {
  const files: string[] = []
  const visit = async (directory: string, depth: number): Promise<boolean> => {
    signal?.throwIfAborted()
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
      if (directory === root) throw error
      return []
    })
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const target = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        if (isIgnoredDirectory(entry.name) || depth >= MAX_DIRECTORY_DEPTH) continue
        if (!(await visit(target, depth + 1))) return false
      } else if (entry.isFile() && isScannedFile(entry.name)) {
        if (files.length === MAX_FILES) return false
        files.push(target)
      }
    }
    return true
  }
  const complete = await visit(root, 0)
  return { files, truncated: !complete }
}

async function assertDirectory(directory: string): Promise<void> {
  const stat = await fs.stat(directory).catch(() => undefined)
  if (!stat?.isDirectory())
    throw new CodedError('NOT_FOUND', `"${directory}" is not a folder. Pass the app's source folder.`)
}

/* Undefined for a file too large to be hand-written source. */
async function readText(file: string): Promise<string | undefined> {
  const stat = await fs.stat(file)
  return stat.size > MAX_FILE_BYTES ? undefined : fs.readFile(file, 'utf8')
}

function appScopes(text: string): string[] {
  try {
    const manifest: unknown = JSON.parse(text)
    const oauth = isRecord(manifest) && isRecord(manifest.oauth) ? manifest.oauth : {}
    return [oauth.allowedScopes, oauth.optionalScopes]
      .flatMap(scopes => (Array.isArray(scopes) ? scopes : []))
      .filter((scope): scope is string => typeof scope === 'string')
  } catch {
    return []
  }
}

async function mapInBatches<Item, Result>(
  items: readonly Item[],
  run: (item: Item) => Promise<Result>,
  signal?: AbortSignal
): Promise<Result[]> {
  const results: Result[] = []
  for (let start = 0; start < items.length; start += READ_CONCURRENCY) {
    signal?.throwIfAborted()
    results.push(...(await Promise.all(items.slice(start, start + READ_CONCURRENCY).map(run))))
  }
  return results
}

/* Reads an app's source for HighLevel API use. Nothing is executed, written,
   or sent anywhere. */
export async function scanProject(
  directory: string,
  published: ReadonlySet<string>,
  signal?: AbortSignal
): Promise<ProjectScan> {
  await assertDirectory(directory)
  const listing = await listFiles(directory, signal)
  const texts = await mapInBatches(
    listing.files,
    async file => ({
      file: path.relative(directory, file).split(path.sep).join('/'),
      name: path.basename(file),
      text: await readText(file).catch(() => undefined)
    }),
    signal
  )
  const readable = texts.flatMap(({ file, name, text }) => (text === undefined ? [] : [{ file, name, text }]))
  const manifests = readable.filter(({ name }) => name === APP_MANIFEST)
  return {
    files: readable
      .filter(({ name }) => name !== APP_MANIFEST && !PACKAGE_MANIFEST.test(name))
      .map(({ file, text }) => ({ file, ...readSource(text, published) })),
    sdkPackages: readable.flatMap(({ file, name, text }) => {
      const version = PACKAGE_MANIFEST.test(name) ? SDK_DEPENDENCY.exec(text)?.[1] : undefined
      return version ? [{ file, version }] : []
    }),
    ...(manifests.length > 0 ? { requestedScopes: new Set(manifests.flatMap(({ text }) => appScopes(text))) } : {}),
    skipped: texts.filter(({ text }) => text === undefined).map(({ file }) => file),
    truncated: listing.truncated
  }
}
