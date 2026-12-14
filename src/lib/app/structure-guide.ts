export const APP_GUIDE_START = '<!-- ghl-cli-app-guide:start -->'
export const APP_GUIDE_END = '<!-- ghl-cli-app-guide:end -->'

export function buildHighLevelAppGuide(): string {
  return `${APP_GUIDE_START}
# HighLevel Marketplace App

## Overview

This directory is the local, code-friendly representation of one HighLevel marketplace app version. Developers edit supported configuration locally and use the GHL CLI to validate, compare, and synchronize it with the developer portal. The portal and marketplace APIs remain the source of truth.

## Workspace structure

\`\`\`text
<app-folder>/
├── ghl-app.json
├── ghl-app.d.ts
├── tsconfig.json
├── tsconfig.actions.json
├── eslint.config.mjs
├── AGENTS.md
├── CLAUDE.md
├── HIGHLEVEL_APP.md
├── .vscode/
│   └── settings.json
├── .ghl/
│   ├── schemas/
│   │   ├── ghl-app.schema.json
│   │   ├── ghl-webhooks.schema.json
│   │   ├── ghl-workflow-action.schema.json
│   │   ├── ghl-workflow-trigger.schema.json
│   │   ├── ghl-conversation-provider.schema.json
│   │   ├── ghl-subscription.schema.json
│   │   ├── ghl-usage-based.schema.json
│   │   └── ghl-external-auth.schema.json
│   ├── types/
│   │   └── actions/
│   │       ├── workflow-action.d.ts
│   │       ├── <action-key>.d.ts
│   │       └── eslint.config.actions.mjs
│   ├── state.json
│   ├── workflow-actions-state.json
│   ├── workflow-triggers-state.json
│   ├── conversations-providers-state.json
│   ├── billing-state.json
│   └── external-auth-state.json
└── src/
    ├── billing/
    │   ├── HIGHLEVEL_BILLING.md
    │   ├── subscription.json
    │   └── usage-based.json
    ├── external-auth/
    │   ├── HIGHLEVEL_EXTERNAL_AUTH.md
    │   └── config.json
    ├── webhooks/
    │   └── ghl-webhooks.json
    └── modules/
        ├── conversations-providers/
        │   ├── HIGHLEVEL_CONVERSATION_PROVIDERS.md
        │   └── <provider-name>.json
        └── workflows/
            ├── actions/
            │   ├── HIGHLEVEL_WORKFLOW_ACTIONS.md
            │   ├── code/
            │   │   └── <action-key>.<version>.(js|ts)
            │   └── <action-name>.json
            └── triggers/
                ├── HIGHLEVEL_WORKFLOW_TRIGGERS.md
                └── <trigger-name>.json
\`\`\`

- The \`billing\`, \`webhooks\`, \`conversations-providers\`, \`actions\`, \`triggers\`, and action \`code\` directories are created only when their corresponding configuration exists. The external-auth directory is always scaffolded so authentication can be configured locally.
- Every pull writes \`.ghl/schemas/\`, adds \`$schema\` references to generated JSON, and creates \`.vscode/settings.json\` when absent. Add \`--with-types\` to generate \`ghl-app.d.ts\`, action declarations, and TypeScript project integration.
- **\`ghl-app.json\`**: Supported app metadata and the app/version binding used by local commands.
- **\`ghl-app.d.ts\`**: Readonly declarations for TypeScript or JavaScript tooling that explicitly imports the generated interfaces; JSON files are validated by the schemas instead.
- **\`tsconfig.json\` / \`jsconfig.json\`**: Developer-owned project settings. Type generation creates \`tsconfig.json\` when neither exists, or adds the declaration to an existing \`include\` or \`files\` list without replacing other settings. When actions exist, broad root projects exclude the isolated action-code directory.
- **\`src/webhooks/ghl-webhooks.json\`**: Configured app-level webhook URL and event subscriptions, kept separate from app metadata.
- **\`.ghl/state.json\`**: Last-pull baseline used for three-way diffing and conflict detection. It is CLI-managed and must not be edited.
- **\`src/modules/workflows/actions/<action-name>.json\`**: One JSON file per action, including every action-owned version. Its required \`key\` must match the key derived from the filename.
- **\`src/modules/workflows/actions/code/<action-key>.<version>.(js|ts)\`**: Checked JavaScript or TypeScript handler for one code-backed action version, referenced by \`executionConfig.codeFile\`.
- **\`.ghl/types/actions/workflow-action.d.ts\` / \`.ghl/types/actions/<key>.d.ts\`**: Generated declarations for verified sandbox helpers and version-specific inputs and outputs.
- **\`tsconfig.actions.json\`**: Isolated \`allowJs\`/ \`checkJs\` settings that prevent unavailable browser and Node globals from appearing valid in action code.
- **\`.ghl/types/actions/eslint.config.actions.mjs\`**: Generated ESLint flat-config override for action JavaScript. A root \`eslint.config.mjs\` is created only when no developer config exists.
- **\`src/modules/workflows/actions/HIGHLEVEL_WORKFLOW_ACTIONS.md\`**: Detailed action schema, naming, validation, and synchronization reference.
- **\`src/modules/workflows/triggers/<trigger-name>.json\`**: One JSON file per trigger, including every trigger-owned version and the filename-derived \`key\`.
- **\`src/modules/workflows/triggers/HIGHLEVEL_WORKFLOW_TRIGGERS.md\`**: Complete trigger schema, callback, execution, validation, and synchronization reference.
- **\`src/modules/conversations-providers/<provider-name>.json\`**: One JSON file per conversation provider. The filename is local only; the portal assigns \`id\` on the first push.
- **\`src/modules/conversations-providers/HIGHLEVEL_CONVERSATION_PROVIDERS.md\`**: Provider fields, immutable fields, prerequisites, and synchronization reference.
- **\`src/billing/subscription.json\`**: App-level marketplace plans; amounts and durations become immutable after creation.
- **\`src/billing/usage-based.json\`**: App-level usage meters and one or more non-overlapping price tiers.
- **\`src/billing/HIGHLEVEL_BILLING.md\`**: Complete billing field, validation, versioning, and synchronization reference.
- **\`src/external-auth/config.json\`**: Complete version-scoped Basic or OAuth 2 provider authentication with secret references instead of plaintext credentials and a generated external-auth schema reference.
- **\`src/external-auth/HIGHLEVEL_EXTERNAL_AUTH.md\`**: External-auth fields, templates, security rules, testing, and synchronization reference.
- **\`.ghl/workflow-actions-state.json\`**: Separate last-pull baseline for workflow-action conflict detection. It is CLI-managed and must not be edited.
- **\`.ghl/workflow-triggers-state.json\`**: Separate last-pull baseline for workflow-trigger conflict detection. It is CLI-managed and must not be edited.
- **\`.ghl/conversations-providers-state.json\`**: Separate last-pull baseline for conversation-provider conflict detection. It is CLI-managed and must not be edited.
- **\`.ghl/billing-state.json\`**: Separate app-level subscription and meter baseline. It is CLI-managed and must not be edited.
- **\`.ghl/schemas/*.schema.json\`**: Offline draft-07 schemas used for autocomplete and structural JSON validation.
- **\`.vscode/settings.json\`**: Schema associations created only when type/schema generation is requested and the file does not already exist; existing editor settings are preserved.
- **\`.ghl/external-auth-state.json\`**: Redacted external-auth baseline and version-lineage capability locks. It is CLI-managed and must not be edited.
- **\`AGENTS.md\`**: Workspace rules and the complete GHL CLI reference for AI coding agents.
- **\`CLAUDE.md\`**: The same operational guidance addressed specifically to Claude Code.
- **\`HIGHLEVEL_APP.md\`**: This structural reference for developers and AI agents.

Developer-owned source files may be added elsewhere in this directory. Pull and push only manage the documented CLI files and preserve unrelated files.

## App configuration sections

### Identity and version binding

- \`schemaVersion\` identifies the local manifest format.
- \`appId\` identifies the marketplace app and uses 1 to 128 letters, numbers, underscores, or hyphens.
- \`versionId\` uses the same identifier format; \`version\` and \`status\` identify the represented portal version, while optional \`createdAt\` is read-only metadata used for portal-parity eligibility checks.
- \`appType\` records the app type returned by the portal.

These values are CLI-managed. Do not edit them to point a workspace at another app or version.

### Basic information

\`basicInfo\` contains the app name, tagline, company and contact details, website, category, subcategories, business niches, and logo URL.

### Listing

\`listing\` controls public/private visibility, agency and sub-account targets, installer behavior, white-label compatibility, and marketplace search keywords.

### Profiles

\`profiles.agency\` contains the agency marketplace description, screenshots, and video. \`profiles.subAccount\` separately controls whether the sub-account profile is enabled and stores its description and media.

### OAuth

\`oauth\` contains required \`allowedScopes\`, installer-deselectable \`optionalScopes\`, redirect URIs, default redirect/client-key references, and non-secret client-key metadata. Scope lists must not overlap and are checked against the live catalog before push. Older manifests may omit \`optionalScopes\`. Scope changes require a draft; the settings API currently requires at least one required scope. Client secrets are one-time values stored in the CLI secret ledger and never written here.

### Support

\`supportConfig\` contains support contact details, documentation, terms, privacy-policy URLs, and supported services required for applicable app types.

### Billing

\`billing\` contains the billing model, external-billing settings, free-trial settings, and plan-derived summary fields. App-level subscription plans live in \`src/billing/subscription.json\`; usage meters and tiers live in \`src/billing/usage-based.json\`. Both files are omitted when empty and are synchronized with \`ghl app billing\` commands.

### Review

\`review\` contains demo URLs, non-secret reviewer notes, and the private-app reason. Review credentials are never exported to local JSON.

### Webhooks

\`src/webhooks/ghl-webhooks.json\` contains the default webhook URL plus subscribed event names and optional per-event URL overrides. Available events depend on the OAuth scopes configured for the app.

The \`webhook url\`, \`subscribe\`, and \`unsubscribe\` shortcuts require this workspace. They update the JSON atomically before the API call, validate and synchronize only webhook settings, verify the remote result, and then advance the baseline. A confirmed remote rejection restores the JSON; an uncertain result remains visible as a pending local change for \`app diff\` and \`app push\`.

### External authentication

\`src/external-auth/config.json\` represents the portal's complete three-step external-auth flow: select Basic or OAuth 2, configure installation fields and provider requests, then exercise the saved configuration. OAuth 2 includes client details, scopes, PKCE, authorization/access/refresh/long-lived/test/user-info requests, identity mapping, multi-auth, Who Am I, refresh propagation, and Code Mode replacements. Basic includes verification, optional account lookup, identity mapping, and the same capability controls.

Pull replaces credentials and secret-bearing request values with \`\${remote}\`; use \`\${env:VARIABLE_NAME}\` for replacements. Validation rejects plaintext secret slots, unsafe templates, XSS-bearing display text, header injection, internal service headers, non-public URLs, invalid JavaScript, and capability reversals. The dedicated validate/diff/push commands use a redacted three-way baseline, and test diagnostics redact submitted and returned credentials.

### Workflow actions

Each JSON file directly under \`src/modules/workflows/actions/\` contains one action and the fields exposed by the workflow-action UI: action information, input fields and conditional option sources, response variables and schema, API or code execution, payload customization, pause behavior, and branching configuration.

The filename uses lowercase letters, numbers, and hyphens ending in \`.json\`. The CLI converts hyphens to underscores, so \`send-contact-sync-payload.json\` requires \`"key": "send_contact_sync_payload"\`. Each file has \`schemaVersion\`, the matching \`key\`, an API-owned \`templateId\` after creation, and a newest-first \`versions\` array. See \`src/modules/workflows/actions/HIGHLEVEL_WORKFLOW_ACTIONS.md\` for the complete contract.

For \`CODE\` execution, JSON stores only a deterministic \`codeFile\` reference. JavaScript uses a checked module wrapper, and the CLI extracts only its handler body before sending it to the portal. TypeScript exports a typed default handler and is type-checked and transpiled in memory. The CLI never writes a compiled file or attempts lossy JavaScript-to-TypeScript conversion.

The generated \`tsconfig.actions.json\` is intentionally separate from the root TypeScript project. Sandbox code must exclude browser and Node ambient globals, while the rest of the app may require them; TypeScript cannot apply both environments from one project configuration. Type generation excludes the action-code directory from broad root-project discovery so each file is checked only by its intended project.

Pull keeps checked JavaScript wrappers, rewrapping portal edits around their new body, and preserves TypeScript while its uploaded JavaScript still matches the portal. Generating types wraps raw portal JavaScript without changing the body sent back to the server. Local edits, and portal edits to TypeScript-backed code, stop pull with conflict paths; \`--force\` explicitly accepts portal JavaScript.

\`customVarsJson\` contains representative response data. Each item in \`customVars\` contains \`name\`, a dot-separated \`reference\` to a selectable value in that response, and its inferred \`fieldType\`: \`string\`, \`boolean\`, \`numerical\`, or \`array\`. Objects and empty arrays cannot be selected as variables.

An empty \`branchesConfig\` means the UI branch toggle is disabled. A configured branch action uses \`info\` for branch-section labels, \`fields\` for unique whitespace-free value references, and \`predefinedBranches.branches\` for paths. Every path requires a unique \`id\`, a \`branchName\`, a \`conditionType\` of \`default\` or \`user-defined\`, and values matching the configured fields. For synchronous execution, the API or code result selects a path by returning \`{ "branchId": "<configured-id>" }\`.

Pulled actions can contain API-supported dynamic branch generators or fetch configuration. The CLI preserves and validates those fields, and branch fetch configuration requires \`serviceName\` and \`route\`. Use the static structure above when creating an action that should match the developer marketplace UI.

Workflow actions belong to the app, not to one marketplace app version. Each action has a stable \`key\`, a server-assigned \`templateId\`, and its own \`versions\` array. Only draft action versions are editable. Create a draft from a published action with \`ghl app actions new-version <key>\`.

Action execution headers can contain credentials. Pull replaces custom-header values with \`\${remote}\`; push preserves the current portal value. Use \`\${env:GHL_VARIABLE_NAME}\` to inject a new value during push without writing it to JSON; only environment variables named \`GHL_*\` resolve. Standard content-negotiation headers may remain literal.

### Workflow triggers

Each JSON file under \`src/modules/workflows/triggers/\` contains one app-scoped trigger. It defines customer-facing information, representative event data in \`customVarsJson\`, workflow filters, downstream custom variables, and the subscription callback that receives workflow \`CREATED\`, \`UPDATED\`, and \`DELETED\` events.

The filename uses lowercase letters, numbers, and hyphens; hyphens map to underscores in the immutable \`key\`. Each existing trigger has a server-owned \`templateId\` and an independent newest-first \`versions\` array. Only drafts are editable. Read \`src/modules/workflows/triggers/HIGHLEVEL_WORKFLOW_TRIGGERS.md\` for every supported key and runtime payload.

Trigger callback, external-option, and dynamic-filter headers use the same \`\${remote}\` and \`\${env:GHL_VARIABLE_NAME}\` secret-reference rules as actions. The app must target locations and configure the \`workflows.readonly\` scope, a redirect URI, and a client key before triggers can be pushed or published.

### Conversation providers

Each JSON file under \`src/modules/conversations-providers/\` contains one SMS, Email, or Call provider that delivers outbound messages to the app's \`deliveryUrl\`. Providers belong to the app, not to a version: a push changes every installed sub-account immediately, without marketplace review. \`type\` and \`isCustom\` cannot change after creation. Creating a provider requires a client key, a redirect URI, scopes, and the \`Location\` user type. Read \`src/modules/conversations-providers/HIGHLEVEL_CONVERSATION_PROVIDERS.md\` for every field.

## Intentionally excluded configuration

The local app model in \`ghl-app.json\` excludes external authentication because it lives in its dedicated module. External configuration, MCP configuration, custom pages, secrets, credentials, install analytics, timestamps, and marketplace review workflow state remain excluded. Manage excluded portal features through their dedicated CLI command when one exists or through the developer portal.

## Version model

An app can have multiple versions in the portal, but one local workspace represents one marketplace app version at a time. Workflow action and trigger versions are independent and remain app-scoped. Run \`ghl app versions\` for marketplace versions, or use the dedicated action and trigger commands for module versions.

## Local workflow

1. Run \`ghl app create\` for a new app or \`ghl app pull <appId>\` for an existing app.
2. Edit \`ghl-app.json\` and the applicable webhook, workflow, billing, or external-auth files under \`src/\`.
3. Run \`ghl app validate\` for local schema and conditional-field validation.
4. Run \`ghl app diff\` to inspect local changes, portal changes, conflicts, and required API sections.
5. Run \`ghl app push\` to validate again and push only supported changed sections.
6. Run \`ghl app validate --remote\` before publishing to check server-side marketplace readiness.
7. Run \`ghl app publish\` when the draft is ready for release or marketplace review.

For workflow actions, run \`ghl app actions validate\`, \`ghl app actions diff\`, and \`ghl app actions push\`. Use \`ghl app actions publish <key>\` only after the action push is clean.

For workflow triggers, run \`ghl app triggers validate\`, \`ghl app triggers diff\`, and \`ghl app triggers push\`. Use \`ghl app triggers publish <key>\` only after the trigger push is clean.

For conversation providers, run \`ghl app conversation-providers validate\`, \`ghl app conversation-providers diff\`, and \`ghl app conversation-providers push\`.

For external authentication, run \`ghl app external-auth validate\`, \`ghl app external-auth diff\`, and \`ghl app external-auth push\`, then exercise the saved provider flow with \`ghl app external-auth test\`.

If the same field changed locally and in the portal, push stops without overwriting either value. Pull the portal version and then reapply the intended local change.

## Getting help

- Run \`ghl help <command>\` or append \`--help\` to any command for its current arguments, flags, and examples.
- Read \`AGENTS.md\` or \`CLAUDE.md\` for the complete categorized command reference and automation safety rules.
- Use the [HighLevel developer marketplace](https://marketplace.gohighlevel.com) to inspect the portal representation of this app.
${APP_GUIDE_END}`
}
