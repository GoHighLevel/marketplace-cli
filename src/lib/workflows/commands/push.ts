import { Flags } from '@oclif/core'

import { sanitizeTerminalLines } from '../../api/response.js'
import { withSpinner } from '../../shared/spinner.js'
import {
  applyWorkflowPush,
  describeWorkflowPushPlan,
  planWorkflowPush,
  workflowOperationLines,
  workflowOperationNeedsApproval
} from '../shared/push.js'
import {
  type WorkflowResourceManifest,
  type WorkflowResourceNaming,
  type WorkflowResourcePlan,
  type WorkflowResourceWorkspace
} from '../shared/resource.js'
import { workflowDirectoryFlag, WorkflowResourceCommand } from './base.js'

export function workflowPushFlags(resource: WorkflowResourceNaming) {
  return {
    directory: workflowDirectoryFlag(),
    'dry-run': Flags.boolean({ description: 'Validate and show the API plan without changing remote or local files' }),
    force: Flags.boolean({
      description: `Approve ${resource.singular} deletions, URL changes, and header secrets sent to new destinations without prompting`
    })
  }
}

export interface WorkflowPushInput {
  directory: string
  dryRun: boolean
  force: boolean
}

export abstract class WorkflowPushCommand<
  M extends WorkflowResourceManifest,
  P extends WorkflowResourcePlan,
  W extends WorkflowResourceWorkspace<M>,
  F,
  S
> extends WorkflowResourceCommand<M, P, W, F, S> {
  protected async push(options: WorkflowPushInput): Promise<unknown> {
    const { singular, plural } = this.resource
    const context = await withSpinner(
      `Validating and planning workflow ${singular} push...`,
      () => planWorkflowPush(this.resource, options.directory),
      this.spinnerOptions
    )
    const operations = describeWorkflowPushPlan(this.resource, context)
    if (options.dryRun) {
      const result = { dryRun: true, appId: context.appId, operations, changes: context.plan.localChanges }
      if (this.jsonEnabled()) return result
      this.log(`Validation passed. API operations:${operations.length === 0 ? ' none.' : ''}`)
      for (const line of operations.flatMap(workflowOperationLines)) this.log(`  ${sanitizeTerminalLines(line, 1_000)}`)
      return
    }
    const reviewed = operations.filter(workflowOperationNeedsApproval)
    if (reviewed.length > 0) {
      const approved = await this.approve({
        details: reviewed.flatMap(workflowOperationLines).map(line => sanitizeTerminalLines(line, 1_000)),
        question: `Push these workflow ${singular} changes to the app?`,
        nonInteractive: `Workflow ${singular} deletions, URL changes, and header secrets sent to new destinations require --force when running non-interactively:`,
        force: options.force
      })
      if (!approved) {
        this.log('Cancelled — nothing was changed.')
        return
      }
    }

    const { execution: verified, files } = await withSpinner(
      `Pushing workflow ${plural}...`,
      () => applyWorkflowPush(this.resource, context),
      this.spinnerOptions
    )
    const result = { appId: context.appId, ...verified, files }
    if (verified.failed > 0) process.exitCode = 1
    if (this.jsonEnabled()) return result
    if (verified.total === 0) {
      this.log(`No workflow ${singular} API updates were required.`)
      return
    }
    this.log(`Workflow ${singular} push complete: ${verified.succeeded} succeeded, ${verified.failed} failed.`)
    for (const item of verified.results) {
      this.log(`  ${item.success ? 'succeeded' : 'failed'}  ${item.operation}${item.error ? ` — ${item.error}` : ''}`)
    }
  }
}
