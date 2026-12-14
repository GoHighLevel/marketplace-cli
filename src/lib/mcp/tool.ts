import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import type { z } from 'zod'

import { CodedError, codedErrorText } from '../shared/errors.js'

/* The user's answer: accept, decline, or cancel when the dialog was closed
   without an answer (headless clients close it without showing it). */
export type Confirmation = 'accept' | 'decline' | 'cancel'

/* A text field of a form the client shows the user. */
export interface FormField {
  type: 'string'
  title?: string
  description?: string
}

export interface FormAnswer {
  action: Confirmation
  /* The values the user entered, on accept. */
  content?: Record<string, unknown>
}

export interface ToolContext {
  signal: AbortSignal
  /* Asks the user directly through the client (MCP elicitation), so the model
     can neither see nor answer the question. Resolves to undefined when the
     client cannot ask. */
  confirm: (message: string) => Promise<Confirmation | undefined>
  /* Asks the user for values through the client's own form; they reach the
     server without passing through the model or the tool arguments. */
  ask: (
    message: string,
    fields: Record<string, FormField>,
    required: readonly string[]
  ) => Promise<FormAnswer | undefined>
}

export interface ConfirmationOptions {
  /* What did not happen, e.g. "nothing was published". */
  outcome: string
  /* The CLI command the user can run instead, e.g. "run `ghl app publish`". */
  alternative: string
}

/* The user's direct yes for a step that cannot be undone, asked through the
   client's own dialog so the model can neither see nor answer it. Fails
   closed: a declined, closed, or impossible dialog stops the step. */
export async function requireConfirmation(
  confirm: ToolContext['confirm'],
  question: string,
  options: ConfirmationOptions
): Promise<void> {
  const answer = await confirm(question)
  if (answer === 'accept') return
  if (answer === 'decline') throw new CodedError('DECLINED', `The user declined, so ${options.outcome}.`)
  if (answer === 'cancel') {
    throw new CodedError(
      'CONFIRMATION_REQUIRED',
      `The approval dialog was closed without an answer, so ${options.outcome}. Ask the user to approve it in an interactive session, or to ${options.alternative}.`
    )
  }
  throw new CodedError(
    'CONFIRMATION_REQUIRED',
    `This needs the user's direct approval, which this client cannot ask for, so ${options.outcome}. The user can ${options.alternative} instead.`
  )
}

export interface ToolSpec<Input extends z.ZodRawShape> {
  name: string
  title: string
  description: string
  input: Input
  annotations: ToolAnnotations
  run: (input: z.infer<z.ZodObject<Input>>, context: ToolContext) => Promise<CallToolResult>
}

/* Binds a tool to a server; keeps heterogeneous tool specs in one list. */
export type ToolRegistration = (server: McpServer) => void

/* A group of related tools plus the server-instruction lines that teach a
   client when and in which order to call them. */
export interface Toolset {
  name: string
  instructions: readonly string[]
  tools: readonly ToolRegistration[]
}

/* Results are compact text written for the model. JSON envelopes repeat
   field names in every item and some clients pass both forms to the model;
   see src/lib/mcp/GUIDELINES.md. */
export function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] }
}

/* Failures are tool results, not protocol errors, so the model can read the
   code and recover (for example by fixing an argument). */
export function errorResult(error: unknown, signal?: AbortSignal): CallToolResult {
  const text = codedErrorText(error, signal?.aborted ? 'CANCELLED' : 'FAILED')
  return { isError: true, content: [{ type: 'text', text }] }
}

function form(server: McpServer, signal: AbortSignal): ToolContext['ask'] {
  return async (message, fields, required) => {
    if (!server.server.getClientCapabilities()?.elicitation?.form) return undefined
    const answer = await server.server.elicitInput(
      { mode: 'form', message, requestedSchema: { type: 'object', properties: fields, required: [...required] } },
      { signal }
    )
    return { action: answer.action, ...(answer.content ? { content: answer.content } : {}) }
  }
}

export function defineTool<Input extends z.ZodRawShape>(spec: ToolSpec<Input>): ToolRegistration {
  /* The SDK validates arguments against this shape before the callback runs,
     which is what makes the narrowing cast below sound. */
  const inputSchema: Readonly<Record<string, z.core.$ZodType>> = spec.input
  return server => {
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema,
        annotations: spec.annotations
      },
      async (input, extra) => {
        const ask = form(server, extra.signal)
        try {
          return await spec.run(input as z.infer<z.ZodObject<Input>>, {
            signal: extra.signal,
            confirm: async message => (await ask(message, {}, []))?.action,
            ask
          })
        } catch (error) {
          return errorResult(error, extra.signal)
        }
      }
    )
  }
}
