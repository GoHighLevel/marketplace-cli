import { promises as fs } from 'node:fs'
import path from 'node:path'

import { isRecord } from '../api/response.js'
import { assertWorkspaceDocumentationFilesWritable, writeWorkspaceDocumentation } from '../app/instructions.js'
import { validateJsonSchema, withJsonSchemaReference, writeJsonSchemaWorkspace } from '../app/json-schema.js'
import { requireRegularFile } from '../app/local-workspace.js'
import { readPullWorkspaceBinding } from '../app/pull.js'
import { APP_MANIFEST_FILENAME } from '../app/workspace.js'
import { writeTextFileAtomic } from '../shared/atomic-file.js'
import { readJsonFile, writeJsonFileAtomic } from '../shared/json-file.js'
import { removeEmptyDirectoryTree, removeRegularFileIfPresent } from '../shared/workspace-files.js'
import { conversationProviderPrerequisiteErrors } from './contract.js'
import { buildConversationProvidersGuide, CONVERSATION_PROVIDERS_GUIDE_FILENAME } from './guide.js'
import {
  type ConversationProviderDefinition,
  conversationProviderKeyErrors,
  type ConversationProvidersManifest,
  normalizeConversationProvider,
  sortProviders
} from './manifest.js'
import { validateConversationProvidersManifest } from './schema.js'

export const CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH = path.join('src', 'modules', 'conversations-providers')
export const CONVERSATION_PROVIDERS_STATE_RELATIVE_PATH = path.join('.ghl', 'conversations-providers-state.json')

const STATE_LABEL = '.ghl/conversations-providers-state.json'

export interface ConversationProvidersState {
  schemaVersion: 1
  appId: string
  baseline: ConversationProvidersManifest
}

interface AppBinding {
  directory: string
  appId: string
  whiteLabel: boolean
  allowedScopes: string[]
  redirectUris: string[]
  clientKeyCount: number
  userTypes: string[]
}

export interface ConversationProvidersWorkspace {
  directory: string
  appId: string
  whiteLabel: boolean
  allowedScopes: string[]
  redirectUris: string[]
  clientKeyCount: number
  userTypes: string[]
  providerDirectory: string
  providerFiles: string[]
  guideFile: string
  stateFile: string
  manifest: ConversationProvidersManifest
  state: ConversationProvidersState
}

export interface ConversationProvidersWorkspaceResult {
  providerDirectory: string
  providerFiles: string[]
  providerGuideFile: string
  providerStateFile: string
}

export interface WriteConversationProvidersWorkspaceOptions {
  includeJsonSchema?: boolean
}

type ProviderFile = Omit<ConversationProviderDefinition, 'key'> & { $schema?: string }

async function stat(target: string): Promise<Awaited<ReturnType<typeof fs.lstat>> | undefined> {
  try {
    return await fs.lstat(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

async function assertSafeDirectoryPath(directory: string, relativePath: string): Promise<void> {
  let current = directory
  for (const part of relativePath.split(path.sep)) {
    current = path.join(current, part)
    const currentStat = await stat(current)
    if (!currentStat) continue
    if (currentStat.isSymbolicLink())
      throw new Error(`Conversation provider path "${current}" cannot be a symbolic link.`)
    if (!currentStat.isDirectory()) throw new Error(`Conversation provider path "${current}" is not a directory.`)
  }
}

async function assertWorkspacePathsSafe(binding: AppBinding): Promise<void> {
  await requireRegularFile(path.join(binding.directory, APP_MANIFEST_FILENAME), 'App manifest (ghl-app.json)')
  await Promise.all([
    assertSafeDirectoryPath(binding.directory, CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH),
    assertSafeDirectoryPath(binding.directory, path.dirname(CONVERSATION_PROVIDERS_STATE_RELATIVE_PATH))
  ])
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

async function appBinding(inputDirectory: string): Promise<AppBinding> {
  const workspace = await readPullWorkspaceBinding(inputDirectory)
  if (!workspace) {
    throw new Error(
      `No ${APP_MANIFEST_FILENAME} was found in "${path.resolve(inputDirectory)}" or a parent directory. ` +
        'Run this command inside an app workspace or pass `--directory <app-folder>`.'
    )
  }
  const appFile = path.join(workspace.directory, APP_MANIFEST_FILENAME)
  const app = await readJsonFile<unknown>(appFile)
  if (!isRecord(app)) throw new Error(`App manifest "${appFile}" must contain a JSON object.`)
  const listing = isRecord(app.listing) ? app.listing : undefined
  const oauth = isRecord(app.oauth) ? app.oauth : undefined
  return {
    directory: workspace.directory,
    appId: workspace.appId,
    whiteLabel: listing?.isWhiteLabelFriendly !== false,
    allowedScopes: strings(oauth?.allowedScopes),
    redirectUris: strings(oauth?.redirectUris),
    clientKeyCount: Array.isArray(oauth?.clientKeys)
      ? oauth.clientKeys.filter(value => isRecord(value) && value.deleted !== true).length
      : 0,
    userTypes: strings(listing?.userTypes)
  }
}

export function conversationProviderKeyFromFilename(filename: string): string {
  if (!filename.endsWith('.json'))
    throw new Error(`Conversation provider file "${filename}" must use the .json extension.`)
  const key = filename.slice(0, -'.json'.length)
  const errors = conversationProviderKeyErrors(key)
  if (errors.length > 0) throw new Error(`Conversation provider filename "${filename}" ${errors.join(' and ')}.`)
  return key
}

function assertValidManifest(manifest: ConversationProvidersManifest, binding: AppBinding, contextual: boolean): void {
  const files = manifest.providers.map(provider => ({
    relativeFile: path.join(CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH, `${provider.key}.json`)
  }))
  const errors = validateConversationProvidersManifest(manifest, { whiteLabel: binding.whiteLabel, contextual }).map(
    error => mapManifestError(error, files)
  )
  // Local edits are written only if the files they produce load again.
  if (contextual) {
    manifest.providers.forEach((provider, index) => {
      errors.push(...validateJsonSchema('conversation-provider', providerFile(provider), files[index].relativeFile))
    })
  }
  if (manifest.appId !== binding.appId) {
    errors.push(`Conversation provider configuration belongs to app "${manifest.appId}", not "${binding.appId}".`)
  }
  if (errors.length > 0) throw new Error(`Conversation provider configuration is invalid:\n- ${errors.join('\n- ')}`)
}

async function providerJsonEntries(providerDirectory: string): Promise<string[]> {
  const directoryStat = await stat(providerDirectory)
  if (!directoryStat) return []
  if (directoryStat.isSymbolicLink()) {
    throw new Error(`Conversation provider directory "${providerDirectory}" cannot be a symbolic link.`)
  }
  if (!directoryStat.isDirectory())
    throw new Error(`Conversation provider path "${providerDirectory}" is not a directory.`)
  const entries = await fs.readdir(providerDirectory, { withFileTypes: true })
  return entries
    .filter(entry => entry.name.toLowerCase().endsWith('.json'))
    .map(entry => {
      const filePath = path.join(providerDirectory, entry.name)
      if (entry.isSymbolicLink()) throw new Error(`Conversation provider file "${filePath}" cannot be a symbolic link.`)
      if (!entry.isFile()) throw new Error(`Conversation provider file "${filePath}" is not a regular file.`)
      return entry.name
    })
    .sort()
}

function mapManifestError(error: string, files: ReadonlyArray<{ relativeFile: string }>): string {
  const match = /^conversations-providers\.json\.providers\[(\d+)\](?:\.key)?(.*)$/.exec(error)
  if (!match) return error.replace('conversations-providers.json', 'conversation provider configuration')
  const source = files[Number(match[1])]
  return source ? `${source.relativeFile}${match[2]}` : error
}

async function readProviders(binding: AppBinding): Promise<{
  manifest: ConversationProvidersManifest
  providerFiles: string[]
}> {
  const providerDirectory = path.join(binding.directory, CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH)
  const filenames = await providerJsonEntries(providerDirectory)
  const errors: string[] = []
  const sources: Array<{ relativeFile: string; definition: ConversationProviderDefinition }> = []
  for (const filename of filenames) {
    const relativeFile = path.join(CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH, filename)
    const filePath = path.join(providerDirectory, filename)
    let key: string | undefined
    try {
      key = conversationProviderKeyFromFilename(filename)
    } catch (error) {
      errors.push((error as Error).message)
    }
    await requireRegularFile(filePath, 'Conversation provider file')
    const value = await readJsonFile<unknown>(filePath)
    if (!isRecord(value)) {
      errors.push(`${relativeFile} must contain a JSON object.`)
      continue
    }
    const schemaErrors = validateJsonSchema('conversation-provider', value, relativeFile)
    errors.push(...schemaErrors)
    if (!key || schemaErrors.length > 0) continue
    const { $schema: _schema, ...fields } = value as ProviderFile
    sources.push({ relativeFile, definition: normalizeConversationProvider({ key, ...fields }) })
  }
  const manifest: ConversationProvidersManifest = {
    schemaVersion: 1,
    appId: binding.appId,
    providers: sources.map(source => source.definition)
  }
  errors.push(
    ...validateConversationProvidersManifest(manifest, { whiteLabel: binding.whiteLabel }).map(error =>
      mapManifestError(error, sources)
    )
  )
  if (errors.length > 0) {
    throw new Error(`Conversation provider configuration is invalid:\n- ${[...new Set(errors)].join('\n- ')}`)
  }
  return { manifest, providerFiles: filenames.map(filename => path.join(providerDirectory, filename)) }
}

function providerFile(definition: ConversationProviderDefinition): Omit<ProviderFile, '$schema'> {
  const normalized = normalizeConversationProvider(definition)
  return {
    ...(normalized.id ? { id: normalized.id } : {}),
    name: normalized.name,
    type: normalized.type,
    deliveryUrl: normalized.deliveryUrl,
    isCustom: normalized.isCustom,
    ...(normalized.alias !== undefined ? { alias: normalized.alias } : {}),
    ...(normalized.icon !== undefined ? { icon: normalized.icon } : {}),
    ...(normalized.alwaysShow !== undefined ? { alwaysShow: normalized.alwaysShow } : {})
  }
}

async function writeProviderSources(
  binding: AppBinding,
  manifest: ConversationProvidersManifest,
  options: WriteConversationProvidersWorkspaceOptions = {}
): Promise<ConversationProvidersWorkspaceResult> {
  assertValidManifest(manifest, binding, false)
  await Promise.all([assertWorkspacePathsSafe(binding), assertWorkspaceDocumentationFilesWritable(binding.directory)])
  const includeJsonSchema = options.includeJsonSchema !== false
  if (includeJsonSchema) await writeJsonSchemaWorkspace(binding.directory)
  const providerDirectory = path.join(binding.directory, CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH)
  if (manifest.providers.length > 0) await fs.mkdir(providerDirectory, { recursive: true, mode: 0o755 })
  const expected = new Set<string>()
  for (const provider of sortProviders(manifest.providers)) {
    const filename = `${provider.key}.json`
    expected.add(filename)
    const file = providerFile(provider)
    await writeJsonFileAtomic(
      path.join(providerDirectory, filename),
      includeJsonSchema ? withJsonSchemaReference(file, 'conversation-provider') : file,
      0o644
    )
  }
  const existing = await providerJsonEntries(providerDirectory)
  await Promise.all(
    existing
      .filter(filename => !expected.has(filename))
      .map(filename => fs.rm(path.join(providerDirectory, filename), { force: true }))
  )
  const guideFile = path.join(providerDirectory, CONVERSATION_PROVIDERS_GUIDE_FILENAME)
  if (manifest.providers.length > 0) await writeTextFileAtomic(guideFile, buildConversationProvidersGuide())
  else await removeRegularFileIfPresent(guideFile, 'Conversation provider guide')
  await removeEmptyDirectoryTree(providerDirectory, binding.directory)
  await writeWorkspaceDocumentation(binding.directory)
  return {
    providerDirectory,
    providerFiles: [...expected].sort().map(filename => path.join(providerDirectory, filename)),
    providerGuideFile: guideFile,
    providerStateFile: path.join(binding.directory, CONVERSATION_PROVIDERS_STATE_RELATIVE_PATH)
  }
}

function validateState(value: unknown, binding: AppBinding): string[] {
  if (!isRecord(value)) return [`${STATE_LABEL} must be an object.`]
  const errors: string[] = []
  for (const key of Object.keys(value)) {
    if (!['schemaVersion', 'appId', 'baseline'].includes(key)) errors.push(`${STATE_LABEL}.${key} is not supported.`)
  }
  if (value.schemaVersion !== 1) errors.push(`${STATE_LABEL}.schemaVersion must be 1.`)
  if (value.appId !== binding.appId || !isRecord(value.baseline) || value.baseline.appId !== binding.appId) {
    errors.push(`${STATE_LABEL} does not match this app. Run \`ghl app conversation-providers pull\` first.`)
  }
  errors.push(
    ...validateConversationProvidersManifest(value.baseline, { whiteLabel: binding.whiteLabel, contextual: false }).map(
      error => error.replace('conversations-providers.json', `${STATE_LABEL}.baseline`)
    )
  )
  return errors
}

export async function loadConversationProvidersWorkspace(directory: string): Promise<ConversationProvidersWorkspace> {
  const binding = await appBinding(directory)
  await assertWorkspacePathsSafe(binding)
  const providerDirectory = path.join(binding.directory, CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH)
  const stateFile = path.join(binding.directory, CONVERSATION_PROVIDERS_STATE_RELATIVE_PATH)
  if (!(await requireRegularFile(stateFile, 'Conversation provider state', true))) {
    throw new Error(
      'Conversation provider state is missing. Run `ghl app conversation-providers pull` before editing providers.'
    )
  }
  const [{ manifest, providerFiles }, stateValue] = await Promise.all([
    readProviders(binding),
    readJsonFile<unknown>(stateFile)
  ])
  const stateErrors = validateState(stateValue, binding)
  if (stateErrors.length > 0) {
    throw new Error(`Conversation provider state is invalid:\n- ${stateErrors.join('\n- ')}`)
  }
  return {
    directory: binding.directory,
    appId: binding.appId,
    whiteLabel: binding.whiteLabel,
    allowedScopes: binding.allowedScopes,
    redirectUris: binding.redirectUris,
    clientKeyCount: binding.clientKeyCount,
    userTypes: binding.userTypes,
    providerDirectory,
    providerFiles,
    guideFile: path.join(providerDirectory, CONVERSATION_PROVIDERS_GUIDE_FILENAME),
    stateFile,
    manifest,
    state: stateValue as ConversationProvidersState
  }
}

/* Undefined when the workspace has no provider files or state, as in a
   workspace pulled before the CLI managed conversation providers. */
export async function loadConversationProvidersWorkspaceIfPresent(
  directory: string
): Promise<ConversationProvidersWorkspace | undefined> {
  const workspace = await readPullWorkspaceBinding(directory)
  if (!workspace) return undefined
  const [directoryStat, stateStat] = await Promise.all([
    stat(path.join(workspace.directory, CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH)),
    stat(path.join(workspace.directory, CONVERSATION_PROVIDERS_STATE_RELATIVE_PATH))
  ])
  if (!directoryStat && !stateStat) return undefined
  if (directoryStat?.isDirectory() && !stateStat) {
    const entries = await fs.readdir(path.join(workspace.directory, CONVERSATION_PROVIDERS_DIRECTORY_RELATIVE_PATH))
    if (!entries.some(entry => entry.toLowerCase().endsWith('.json'))) return undefined
  }
  return loadConversationProvidersWorkspace(workspace.directory)
}

// Writes the provider files and records `baseline` as the last pull.
export async function writeConversationProvidersWorkspace(
  directory: string,
  manifest: ConversationProvidersManifest,
  baseline: ConversationProvidersManifest = manifest,
  options: WriteConversationProvidersWorkspaceOptions = {}
): Promise<ConversationProvidersWorkspaceResult> {
  const binding = await appBinding(directory)
  assertValidManifest(baseline, binding, false)
  const result = await writeProviderSources(binding, manifest, options)
  await writeJsonFileAtomic(
    result.providerStateFile,
    { schemaVersion: 1, appId: binding.appId, baseline } satisfies ConversationProvidersState,
    0o600
  )
  return result
}

/* Writes the provider files only; the last-pull baseline is unchanged, so
   the edit stays pending until a push. */
export async function writeLocalConversationProviders(
  directory: string,
  manifest: ConversationProvidersManifest
): Promise<ConversationProvidersWorkspaceResult> {
  const binding = await appBinding(directory)
  assertValidManifest(manifest, binding, true)
  return writeProviderSources(binding, manifest, {})
}

export async function assertConversationProvidersWorkspaceWritable(
  directory: string,
  manifest?: ConversationProvidersManifest
): Promise<void> {
  const binding = await appBinding(directory)
  await Promise.all([assertWorkspacePathsSafe(binding), assertWorkspaceDocumentationFilesWritable(binding.directory)])
  if (manifest) assertValidManifest(manifest, binding, false)
}

export function conversationProviderWorkspacePrerequisiteErrors(
  workspace: ConversationProvidersWorkspace,
  manifest: ConversationProvidersManifest = workspace.manifest
): string[] {
  return conversationProviderPrerequisiteErrors({
    newProviderCount: manifest.providers.filter(provider => !provider.id).length,
    allowedScopes: workspace.allowedScopes,
    redirectUris: workspace.redirectUris,
    clientKeyCount: workspace.clientKeyCount,
    userTypes: workspace.userTypes
  })
}
