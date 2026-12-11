import { promises as fs } from 'node:fs'
import path from 'node:path'

import type { ApiClient } from '../api/client.js'
import type { AppVersion, ConversationProvider, VersionListItem } from '../api/types.js'
import { type BillingSnapshot, fetchBillingSnapshot } from '../billing/service.js'
import {
  assertBillingWorkspaceWritable,
  synchronizeUsageBillingSummary,
  writeBillingWorkspace
} from '../billing/workspace.js'
import type { CliConfig } from '../config/environment.js'
import { getSelectedApp, type SelectedApp } from '../config/selection-store.js'
import {
  buildConversationProvidersManifest,
  type ConversationProvidersManifest,
  preferredProviderKeys
} from '../conversations-providers/manifest.js'
import { planConversationProvidersSync } from '../conversations-providers/sync.js'
import {
  assertConversationProvidersWorkspaceWritable,
  type ConversationProvidersWorkspace,
  loadConversationProvidersWorkspaceIfPresent,
  writeConversationProvidersWorkspace
} from '../conversations-providers/workspace.js'
import type { ExternalAuthCapabilityLocks } from '../external-auth/manifest.js'
import { planExternalAuthSync } from '../external-auth/sync.js'
import {
  type ExternalAuthSnapshot,
  fetchExternalAuthSnapshot,
  resolveExternalAuthLocks
} from '../external-auth/service.js'
import {
  assertExternalAuthWorkspaceWritable,
  type ExternalAuthWorkspace,
  loadExternalAuthWorkspaceIfPresent,
  writeExternalAuthWorkspace
} from '../external-auth/workspace.js'
import { errorMessage } from '../shared/errors.js'
import type { WorkflowActionsManifest } from '../workflows/actions/manifest.js'
import { validateWorkflowActionsManifest } from '../workflows/actions/schema.js'
import { fetchWorkflowActionsManifest } from '../workflows/actions/service.js'
import { planWorkflowActionsSync } from '../workflows/actions/sync.js'
import {
  assertWorkflowActionsWorkspaceWritable,
  loadWorkflowActionsPullBaseline,
  type WorkflowActionsWorkspace,
  writeWorkflowActionsWorkspace
} from '../workflows/actions/workspace.js'
import type { WorkflowTriggersManifest } from '../workflows/triggers/manifest.js'
import { validateWorkflowTriggersManifest } from '../workflows/triggers/schema.js'
import { fetchWorkflowTriggersManifest } from '../workflows/triggers/service.js'
import {
  assertWorkflowTriggersWorkspaceWritable,
  writeWorkflowTriggersWorkspace
} from '../workflows/triggers/workspace.js'
import { findAppItemById, toSelectedApp } from './context.js'
import {
  buildPullFilesOutput,
  loadAppVersionForExport,
  pullArtifactPlan,
  type PullWorkspaceBinding,
  resolveVersionId
} from './pull.js'
import { writeTypesWorkspace } from './types.js'
import { APP_MANIFEST_FILENAME, writeAppWorkspace } from './workspace.js'

export interface PullSnapshot {
  selected: SelectedApp
  version: AppVersion
  versions: VersionListItem[]
  workflowActions: WorkflowActionsManifest
  workflowTriggers: WorkflowTriggersManifest
  billing: BillingSnapshot
  conversationProviders: ConversationProvider[]
  externalAuth: ExternalAuthSnapshot
  externalAuthLocks: ExternalAuthCapabilityLocks
}

export interface PullSource {
  /* The workspace being refreshed; its app and version are the defaults. */
  workspace?: PullWorkspaceBinding
  appId?: string
  /* Version id or semantic version. */
  version?: string
}

export interface PullWriteOptions {
  /* True when `directory` is an existing workspace being refreshed. */
  refresh: boolean
  /* Replace local workflow-action changes and conflicts with the portal state. */
  force: boolean
  withTypes: boolean
}

/* Everything a workspace holds, read from the portal in one parallel round. */
export async function loadPullSnapshot(
  client: ApiClient,
  config: CliConfig,
  source: PullSource
): Promise<PullSnapshot> {
  const selected = source.workspace
    ? { appId: source.workspace.appId, versionId: source.workspace.versionId, name: source.workspace.name }
    : source.appId
      ? toSelectedApp(await findAppItemById(client, source.appId))
      : await getSelectedApp(config.configDir, client.activeProfileName)
  if (!selected) {
    throw new Error('No app selected. Pass an app id (`ghl app pull <appId>`) or run `ghl app use` first.')
  }
  const versions = await client.listVersions(selected.appId)
  const versionId = resolveVersionId(versions, source.version, selected.versionId)
  const [version, workflowActions, workflowTriggers, billing, conversationProviders, externalAuth] = await Promise.all([
    loadAppVersionForExport(client, selected.appId, versionId),
    fetchWorkflowActionsManifest(client, selected.appId),
    fetchWorkflowTriggersManifest(client, selected.appId),
    fetchBillingSnapshot(client, selected.appId),
    client.listConversationProviders(selected.appId),
    fetchExternalAuthSnapshot(client, selected.appId, versionId)
  ])
  const externalAuthLocks = await resolveExternalAuthLocks(client, selected.appId, {
    versionId,
    response: externalAuth.raw,
    versions
  })
  return {
    selected,
    version,
    versions,
    workflowActions,
    workflowTriggers,
    billing,
    conversationProviders,
    externalAuth,
    externalAuthLocks
  }
}

// The portal's providers under the filenames the workspace already uses.
function pulledConversationProviders(
  snapshot: PullSnapshot,
  existing: ConversationProvidersWorkspace | undefined
): ConversationProvidersManifest {
  return buildConversationProvidersManifest(
    snapshot.selected.appId,
    snapshot.conversationProviders,
    preferredProviderKeys(existing?.manifest, existing?.state.baseline)
  )
}

/* A pull into a workspace that already has provider files, whether it is a
   refresh or an explicit destination, keeps unpushed provider edits unless
   forced: providers apply to installed sub-accounts as soon as they are
   pushed, so losing an edit silently is worse than stopping. Only the
   destination itself counts, never a parent workspace. */
async function existingConversationProviders(
  directory: string,
  force: boolean
): Promise<ConversationProvidersWorkspace | undefined> {
  const manifestStat = await fs.lstat(path.join(directory, APP_MANIFEST_FILENAME)).catch(() => undefined)
  if (!manifestStat) return undefined
  try {
    return await loadConversationProvidersWorkspaceIfPresent(directory)
  } catch (error) {
    if (force) return undefined
    throw new Error(
      `${errorMessage(error, 'The local conversation provider files could not be read.')}\n` +
        'Fix them first, or pass --force to replace them with the portal state.'
    )
  }
}

/* The external-auth file at the destination, when the destination is a
   workspace; an unreadable file stops the pull unless forced. */
async function existingExternalAuth(directory: string, force: boolean): Promise<ExternalAuthWorkspace | undefined> {
  const manifestStat = await fs.lstat(path.join(directory, APP_MANIFEST_FILENAME)).catch(() => undefined)
  if (!manifestStat) return undefined
  try {
    return await loadExternalAuthWorkspaceIfPresent(directory)
  } catch (error) {
    if (force) return undefined
    throw new Error(
      `${errorMessage(error, 'The local external-auth files could not be read.')}\n` +
        'Fix them first, or pass --force to replace them with the portal state.'
    )
  }
}

/* Refuses a pull that would overwrite local or conflicting workflow-action
   work unless forced, and returns the local action sources to preserve. */
export async function preparePullDestination(
  directory: string,
  snapshot: PullSnapshot,
  options: Pick<PullWriteOptions, 'refresh' | 'force'>
): Promise<WorkflowActionsWorkspace | undefined> {
  const whiteLabel = snapshot.version.isWhiteLabelFriendly !== false
  const actionErrors = validateWorkflowActionsManifest(snapshot.workflowActions, { whiteLabel })
  if (actionErrors.length > 0) {
    throw new Error(`Workflow action configuration is invalid:\n- ${actionErrors.join('\n- ')}`)
  }
  const triggerErrors = validateWorkflowTriggersManifest(snapshot.workflowTriggers, { whiteLabel })
  if (triggerErrors.length > 0) {
    throw new Error(`Workflow trigger configuration is invalid:\n- ${triggerErrors.join('\n- ')}`)
  }
  const existingActions =
    options.refresh && !options.force ? await loadWorkflowActionsPullBaseline(directory) : undefined
  if (existingActions) {
    const actionPlan = planWorkflowActionsSync(
      existingActions.state.baseline,
      existingActions.manifest,
      snapshot.workflowActions,
      { codeSources: existingActions.codeSources }
    )
    const conflicts = [...new Set([...actionPlan.localChanges, ...actionPlan.conflicts])].sort()
    if (conflicts.length > 0) {
      throw new Error(
        `App pull would overwrite local or conflicting workflow-action changes:\n- ${conflicts.join('\n- ')}\n` +
          'Resolve them first, or pass --force to replace local sources with the portal state.'
      )
    }
  }
  const existingProviders = await existingConversationProviders(directory, options.force)
  const providers = pulledConversationProviders(snapshot, existingProviders)
  if (existingProviders && !options.force) {
    const { baseline } = existingProviders.state
    const pending = planConversationProvidersSync(baseline, existingProviders.manifest, providers).localChanges
    if (pending.length > 0) {
      throw new Error(
        `App pull would overwrite local conversation provider changes:\n- ${pending.join('\n- ')}\n` +
          'Push them first, or pass --force to replace local sources with the portal state.'
      )
    }
  }
  const externalAuth = await existingExternalAuth(directory, options.force)
  if (externalAuth && !options.force) {
    const { baseline } = externalAuth.state
    const pending = planExternalAuthSync(baseline, externalAuth.manifest, baseline).localChanges
    if (pending.length > 0) {
      throw new Error(
        `App pull would overwrite local external-auth changes:\n- ${pending.join('\n- ')}\n` +
          'Push them first (`ghl app external-auth push`), or pass --force to replace them with the portal state.'
      )
    }
  }
  if (options.refresh) {
    await Promise.all([
      assertWorkflowActionsWorkspaceWritable(directory, snapshot.workflowActions),
      assertWorkflowTriggersWorkspaceWritable(directory, snapshot.workflowTriggers),
      assertBillingWorkspaceWritable(directory, snapshot.billing.subscriptions, snapshot.billing.usage),
      assertConversationProvidersWorkspaceWritable(directory, providers),
      assertExternalAuthWorkspaceWritable(directory, snapshot.externalAuth.manifest)
    ])
  }
  return existingActions
}

/* Writes every module of the snapshot; modules without items keep only
   their state files, so the result lists just what the app uses. */
export async function writePulledWorkspace(
  directory: string,
  snapshot: PullSnapshot,
  existingActions: WorkflowActionsWorkspace | undefined,
  options: PullWriteOptions
): Promise<Record<string, unknown>> {
  const { includeJsonSchema, includeTypeDeclarations } = pullArtifactPlan(options.withTypes)
  const { workflowActions, workflowTriggers, billing } = snapshot
  const appFiles = await writeAppWorkspace({ directory, version: snapshot.version, includeJsonSchema })
  const actionFiles = await writeWorkflowActionsWorkspace(directory, workflowActions, workflowActions, {
    includeJsonSchema,
    preserveCodeSources: options.force ? undefined : existingActions?.codeSources
  })
  const triggerFiles = await writeWorkflowTriggersWorkspace(directory, workflowTriggers, workflowTriggers, {
    includeJsonSchema
  })
  const billingFiles = await writeBillingWorkspace(
    directory,
    billing.subscriptions,
    billing.usage,
    { subscriptions: billing.subscriptions, usage: billing.usage },
    { includeJsonSchema }
  )
  await synchronizeUsageBillingSummary(directory, billing.usage.meters.length > 0, { includeJsonSchema })
  /* Only the existing filenames are read here; unreadable files were already
     refused by preparePullDestination unless the pull is forced. */
  const existingProviders = await loadConversationProvidersWorkspaceIfPresent(directory).catch(() => undefined)
  const providers = pulledConversationProviders(snapshot, existingProviders)
  const providerFiles = await writeConversationProvidersWorkspace(directory, providers, providers, {
    includeJsonSchema
  })
  const { externalAuth, externalAuthLocks } = snapshot
  const externalAuthFiles = await writeExternalAuthWorkspace(
    directory,
    externalAuth.manifest,
    externalAuth.manifest,
    externalAuthLocks,
    { includeJsonSchema }
  )
  const files = buildPullFilesOutput({
    app: appFiles,
    ...(workflowActions.actions.length > 0 ? { actions: actionFiles } : {}),
    ...(workflowTriggers.triggers.length > 0 ? { triggers: triggerFiles } : {}),
    ...(billing.subscriptions.plans.length > 0 || billing.usage.meters.length > 0 ? { billing: billingFiles } : {}),
    ...(providers.providers.length > 0 ? { conversationProviders: providerFiles } : {}),
    externalAuth: externalAuthFiles
  })
  return includeTypeDeclarations ? { ...files, ...(await writeTypesWorkspace(directory)) } : files
}

/* The selection a pull leaves behind: the pulled version of the app. */
export function pulledSelection(snapshot: PullSnapshot): SelectedApp {
  return {
    ...snapshot.selected,
    versionId: snapshot.version._id,
    name: snapshot.version.name ?? snapshot.selected.name ?? snapshot.selected.appId
  }
}
