import { planApiMigration } from '../../api-migration/plan.js'
import { migrationReport } from '../../api-migration/report.js'
import type { DocsService } from '../../docs/service.js'
import { absolutePath } from '../inputs.js'
import { defineTool, textResult, type Toolset } from '../tool.js'

const MAX_REPORT_LENGTH = 30_000

const planInput = {
  directory: absolutePath().describe("Absolute path of the app's source code: its backend repository or a subfolder.")
}

export function migrationToolset(docs: DocsService): Toolset {
  return {
    name: 'migration',
    instructions: [
      'To move an app to the latest API version: plan-api-migration on its source folder, edit, then run it again.'
    ],
    tools: [
      defineTool({
        name: 'plan-api-migration',
        title: 'Plan a migration to the latest HighLevel API version',
        description:
          'Finds the HighLevel API and SDK calls in a source folder and returns, per endpoint, the file lines, its replacement in the latest API version, the breaking changes, and new scopes. Lists what has no documented replacement. Changes no files.',
        input: planInput,
        annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
        run: async ({ directory }, { signal }) =>
          textResult(migrationReport(await planApiMigration(docs, directory, signal), MAX_REPORT_LENGTH))
      })
    ]
  }
}
