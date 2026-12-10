import { Command, Errors } from '@oclif/core'

import { sanitizeTerminalLines } from '../api/response.js'
import { errorMessage } from './errors.js'
import { confirm, isPromptCancel } from './prompts.js'

const MAX_ERROR_LENGTH = 20_000

export interface ApprovalRequest {
  /* One line per change the user is approving, printed before the question. */
  details: readonly string[]
  question: string
  /* Why --force is needed when nobody can answer, followed by the details. */
  nonInteractive: string
  force: boolean
}

/* Base class for every CLI command. `run` owns the shared failure handling so
   commands only implement `execute`: a cancelled prompt exits cleanly, oclif
   errors (including explicit exits) pass through, and anything else becomes a
   command error with the thrown message. */
export abstract class GhlCommand extends Command {
  protected readonly failureMessage = 'Command failed.'

  async run(): Promise<unknown> {
    try {
      return await this.execute()
    } catch (error) {
      if (isPromptCancel(error)) {
        this.log(error.message)
        return undefined
      }
      if (error instanceof Errors.CLIError) throw error
      /* Messages echo workspace file content, which may carry escape sequences. */
      this.error(sanitizeTerminalLines(errorMessage(error, this.failureMessage), MAX_ERROR_LENGTH))
    }
  }

  protected get interactive(): boolean {
    return process.stdin.isTTY === true && !this.jsonEnabled()
  }

  /* The user's direct yes to changes that could leak secrets or redirect
     traffic. Without a terminal to ask on, --force stands in; otherwise the
     command fails closed. Resolves false when the user declines. */
  protected async approve(request: ApprovalRequest): Promise<boolean> {
    if (request.force) return true
    if (!this.interactive) throw new Error(`${request.nonInteractive}\n- ${request.details.join('\n- ')}`)
    for (const detail of request.details) this.log(detail)
    return confirm({ message: request.question, default: false })
  }

  protected abstract execute(): Promise<unknown>
}
