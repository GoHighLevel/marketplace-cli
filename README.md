# HighLevel Marketplace CLI

`@gohighlevel/marketplace-cli` provides the `ghl` command for the [GoHighLevel marketplace developer portal](https://marketplace.gohighlevel.com). It covers the core developer workflows from the terminal: creating apps, configuring listings, OAuth, webhooks, pricing and media, and publishing to the marketplace.

The CLI is designed to be driven by humans **and** by LLM agents:

- Every interactive prompt has a flag equivalent, so any flow can run non-interactively.
- Every command except `secrets reveal` and `mcp start` supports `--json`: stdout carries one result object, and the command never prompts.
- Destructive commands ask for confirmation on a terminal and require `--force` in scripts.
- Supported workflows apply the same validation rules as the portal, so bad input fails fast with a fix hint **before** a mutating API call.
- One-time secrets are retained in a local ledger until their first reveal, which permanently consumes the local copy.

## Requirements

- Node.js 20.12 or newer
- A GoHighLevel developer account ([sign up](https://marketplace.gohighlevel.com))

## Installation

```bash
npm install -g @gohighlevel/marketplace-cli
```

Verify the install and log in:

```bash
ghl --version
ghl login
```

Run `ghl update` to install the latest published CLI with the detected global package manager. Use `--dry-run` to inspect the command or `--package-manager npm|pnpm|yarn|bun|volta` to override detection.

Use `ghl login --no-browser` to print the approval URL instead of opening a browser, and `--profile <name>` to keep separate login identities. A login can belong to multiple developer accounts; use `ghl account` to list them and `ghl account switch` to change the active account without logging in again.

## Quick start

```bash
ghl login                                 # authenticate via the browser
ghl account                               # list accessible developer accounts
ghl account switch                        # switch account using an interactive picker
ghl app create                            # create the remote app + local JSON folder, then select it
ghl app pull                              # refresh JSON with local schemas and editor validation
ghl app pull --with-types                 # also generate TypeScript declarations and project integration
ghl app types                             # regenerate types and schemas without an API call
# edit ghl-app.json and dedicated modules under src/
ghl app validate                          # validate local JSON without an API call
ghl app validate --json-schema            # print the app configuration schema
ghl app validate --json-schema --schema workflow-action # select another schema
ghl app diff                              # preview local, portal, and conflicting changes
ghl app push                              # update only changed API sections
ghl app actions validate                  # validate every local action and code file
ghl app actions test <key> --input '{}'   # execute a draft configuration through the portal test runner
ghl app actions diff                      # preview workflow-action changes and conflicts
ghl app actions push                      # sync only changed workflow actions
ghl app triggers validate                 # validate every local workflow trigger
ghl app triggers diff                     # preview workflow-trigger changes and conflicts
ghl app triggers push                     # sync only changed workflow triggers
ghl app external-auth pull                # refresh the external-auth file from the portal
ghl app external-auth validate            # validate Basic/OAuth 2 provider authentication
ghl app external-auth diff                # inspect external-auth changes and conflicts
ghl app external-auth push                # sync and verify external authentication
ghl app external-auth test                # run the saved Basic or OAuth 2 flow
ghl app validate --remote                 # optional server publish-readiness check
ghl app publish                           # go live (private) / submit for review (public)
```

## How interactive mode works

Run any mutating command **without arguments on a terminal** and it prompts for what it needs, prefilled with current values where they exist:

- Long lists (OAuth scopes, webhook events) open a **searchable picker**: type to filter, `space`/`tab` to select, `enter` to confirm.
- **`Esc` cancels any prompt** at any step. The command exits with `Cancelled — nothing was changed.` and no API call is made. `Ctrl+C` behaves the same way.
- The same command run **without a terminal** (scripts, CI, agents) never hangs waiting for input — it exits with a usage-hint error naming the exact flags to pass.

## Configuration

The CLI talks to the GoHighLevel production environment.

| Env var | Default | Purpose |
|---|---|---|
| `GHL_CONFIG_DIR` | `~/.config/ghl` | Where credentials/config/secrets are stored |

Local workspace files are written atomically. User-editable files use mode 0644; private state files use mode 0600:

| File | Contents |
|---|---|
| `credentials.json` | Sessions per profile (JWT + refresh token) and the active profile |
| `config.json` | The selected app (appId + versionId) per profile |
| `secrets.json` | The one-time secret ledger (see [One-time secrets](#one-time-secrets)) |

## Local app files

`ghl app create` creates the app in the developer portal and a local folder named from the app. For the first pull of an existing app, run `ghl app pull [appId]` outside an app workspace; the CLI creates the same local representation and asks for the parent directory and folder name on an interactive terminal. Automation can pass `--directory <parent>` and `--folder <name>`.

Inside a directory containing `ghl-app.json`, run `ghl app pull` with no app or destination arguments. The CLI reads `appId` and `versionId` from that manifest and refreshes the current workspace directly without asking for a parent directory or folder. An explicit app ID must match the workspace. Passing `--directory` or `--folder` intentionally switches to the new-destination flow.

JSON Schema editor support is automatic on every pull. The CLI adds local `$schema` references to generated JSON, writes deterministic draft-07 schemas under `.ghl/schemas/`, and creates `.vscode/settings.json` only when that file does not already exist. The same in-memory schema contracts are compiled for CLI validation, so editor and runtime shape rules cannot drift into separate implementations. Add `--with-types` to also generate `ghl-app.d.ts`, action declarations, and JavaScript/TypeScript project integration. Type generation creates `tsconfig.json`, or safely adds the declaration path to an existing `tsconfig.json`/`jsconfig.json` `include` or `files` list while preserving comments and developer settings. Action code uses a separate `tsconfig.actions.json` because its sandbox excludes browser and Node globals. Existing editor settings and developer-owned ESLint configurations are never replaced. Contextual, remote-catalog, security, code, and cross-file business rules remain enforced by focused CLI validators because JSON Schema cannot express them safely.

VS Code uses the JSON Schemas and schema associations to validate JSON automatically. The TypeScript project configuration makes the declaration file available to the compiler, while application code imports the interface it uses:

```typescript
import type { GhlAppManifest } from './ghl-app.js'
```

| File | Contents |
|---|---|
| `ghl-app.json` | App identity/version binding plus listing, profiles, OAuth metadata, support, basic/external billing settings, and review configuration. External configuration, MCP configuration, and custom pages are intentionally excluded. |
| `ghl-app.d.ts` | Optional readonly TypeScript declarations for every supported app, webhook, workflow, and billing JSON shape. |
| `tsconfig.json` | App project configuration created when absent; existing `tsconfig.json` or `jsconfig.json` source lists are extended without replacing developer settings. Workflow action code is excluded from this project. |
| `tsconfig.actions.json` | Isolated `allowJs`/`checkJs` project for JavaScript and TypeScript actions, with only verified ES2022 sandbox capabilities. |
| `src/external-auth/config.json` | Complete version-scoped Basic or OAuth 2 external-auth configuration with a generated `$schema` reference. Secret-bearing values use `${remote}` or `${env:VARIABLE_NAME}` references. |
| `src/external-auth/HIGHLEVEL_EXTERNAL_AUTH.md` | Generated external-auth field, security, testing, and synchronization reference. |
| `src/webhooks/ghl-webhooks.json` | Webhook URL and event subscriptions, created only when a URL or event is configured. |
| `src/modules/workflows/actions/<action-name>.json` | One app-scoped workflow action per file. A name such as `send-contact-sync-payload.json` requires the JSON key `send_contact_sync_payload`. |
| `src/modules/workflows/actions/code/<action-key>.<version>.js` | Checked JavaScript handler for one code-backed action version. The CLI extracts its body before upload. |
| `src/modules/workflows/actions/code/<action-key>.<version>.ts` | Optional typed handler created with `ghl app actions create --typescript`; the CLI type-checks and transpiles it in memory. |
| `.ghl/types/actions/workflow-action.d.ts` / `.ghl/types/actions/<key>.d.ts` | Generated shared runtime, input, output, and versioned handler declarations for JavaScript and TypeScript actions. |
| `.ghl/types/actions/eslint.config.actions.mjs` | Reusable ESLint flat-config override with verified sandbox globals and `no-undef` checking. |
| `eslint.config.mjs` | Generated ESLint entry point only when the app has no ESLint config; an existing developer config is preserved. |
| `src/modules/workflows/actions/HIGHLEVEL_WORKFLOW_ACTIONS.md` | Generated reference created with the actions directory only when the app has an action. |
| `src/modules/workflows/triggers/<trigger-name>.json` | One app-scoped workflow trigger per file. A name such as `contact-status-updated.json` requires the JSON key `contact_status_updated`. |
| `src/modules/workflows/triggers/HIGHLEVEL_WORKFLOW_TRIGGERS.md` | Generated key-by-key reference created with the triggers directory only when the app has a trigger. |
| `src/modules/conversations-providers/<provider-name>.json` | One conversation provider per file. The filename is local only; the portal assigns `id` on the first push. |
| `src/modules/conversations-providers/HIGHLEVEL_CONVERSATION_PROVIDERS.md` | Generated provider reference created only when the app has a provider. |
| `src/billing/subscription.json` | App-level marketplace subscription plans, created only when the app has a plan. |
| `src/billing/usage-based.json` | App-level fixed or dynamic usage meters and their price tiers, created only when the app has a meter. |
| `src/billing/HIGHLEVEL_BILLING.md` | Generated key-by-key billing reference created only when billing source configuration exists. |
| `.ghl/schemas/*.schema.json` | Offline schemas generated on every pull for app, webhook, workflow action/trigger, conversation provider, subscription, usage-based, and external-auth JSON. |
| `.vscode/settings.json` | VS Code schema associations created on pull when no settings file exists; existing settings are preserved. |
| `.ghl/state.json` | Sanitized last-pull baseline used for three-way conflict detection. Keep it with the workspace and do not edit it. |
| `.ghl/workflow-actions-state.json` | Sanitized workflow-action baseline used for separate three-way conflict detection. Do not edit it. |
| `.ghl/workflow-triggers-state.json` | Sanitized workflow-trigger baseline used for separate three-way conflict detection. Do not edit it. |
| `.ghl/conversations-providers-state.json` | Conversation provider baseline used for separate three-way conflict detection. Do not edit it. |
| `.ghl/billing-state.json` | App-level subscription-plan and usage-meter baseline used for separate three-way conflict detection. Do not edit it. |
| `.ghl/external-auth-state.json` | Redacted external-auth baseline and version-lineage capability locks. Do not edit it. |
| `AGENTS.md` | GHL workspace rules and a complete command reference for AI coding agents. |
| `CLAUDE.md` | The same workspace rules and command reference, addressed specifically to Claude Code. |
| `HIGHLEVEL_APP.md` | Structural guide covering workspace files, app configuration sections, exclusions, version binding, and the local synchronization workflow. |

CLI-managed declarations and toolchain configuration contain the marker `Auto generated by @gohighlevel/marketplace-cli` and instructions to run `ghl app types`; regenerate these files instead of editing them. The marker has no timestamp, so identical inputs produce stable output and clean diffs.

These files contain configuration, not credentials. Client secrets, SSO keys, review test credentials, password defaults, and secret-bearing external-auth values are never exported. External-auth and custom workflow action and trigger headers are exported as `${remote}` so a later push preserves the portal value without exposing it; use `${env:GHL_VARIABLE_NAME}` to inject a replacement at push time (only environment variables named `GHL_*` resolve, and push lists every secret bound for a new destination before asking to send it). Standard content-negotiation headers such as `Content-Type` may remain literal. Server-owned analytics, timestamps, install counts, and review workflow state are also excluded. The manifests use schema version `1`, deterministic formatting, atomic writes, and mode 0644; CLI baselines use mode 0600.

The portal is the source of truth. `ghl app diff` performs a three-way comparison between the last pull, local JSON, and the current portal version. `ghl app push` first runs local validation, aborts before authentication when validation fails, rejects same-field conflicts, merges non-overlapping set changes, preserves other portal changes, and calls only the API sections owning local changes. Scope or webhook edits read only the current catalogs required to validate those edits before mutation. Billing and external-auth resources use independent `validate`, `diff`, and `push` lifecycles so unrelated APIs are never called unnecessarily. After a successful push the CLI verifies remote fields and refreshes the corresponding manifests and baseline. Use `--dry-run` to see an API plan without changing remote or local state.

Webhook mutation shortcuts follow the same workspace contract: `url`, `subscribe`, and `unsubscribe` require an app folder (or `--directory`), validate the complete change, write `src/webhooks/ghl-webhooks.json` first, update only webhook settings remotely, verify the result, and then advance the baseline. A confirmed API rejection restores the JSON. If a lost response leaves the remote result uncertain, the desired JSON remains as a visible pending change for `ghl app diff` and `ghl app push`; the CLI never hides an unverified mutation by blindly rolling it back.

In schema version 1, app profile/listing fields, OAuth scopes and redirects, webhook configuration, default redirect/client key, review details (excluding credentials), and billing settings are pushable. Subscription plans and usage meters are pushable through their separate billing manifests. Client-key metadata, server-owned identity/status fields, and plan-derived summary fields in `ghl-app.json` remain pull-only.

Pulling into an existing folder is allowed only when its `ghl-app.json` belongs to the same app; developer-created files and customized agent instructions are preserved. Pull replaces local generated JSON with portal values, so run `ghl app diff` first if the workspace may contain unpushed edits. Legacy root-level webhook files generated by an earlier CLI version are safely migrated to `src/webhooks`. Use `--version <versionId|semver>` to pull a version other than the version bound in `ghl-app.json`.

Workflow actions belong to the app rather than a marketplace app version. Each action has its own versions, and only one draft may exist at a time. `ghl app pull` refreshes the action catalog along with app files. Use the dedicated `ghl app actions validate`, `diff`, and `push` commands for action configuration so action APIs remain independent from app-profile APIs.

Conversation providers are app-scoped and unversioned. `ghl app pull` refreshes them into one JSON file per provider, and the dedicated `ghl app conversation-providers validate`, `diff`, and `push` commands apply them.

Workflow triggers are also app-scoped and independently versioned. `ghl app pull` refreshes them into one JSON file per trigger. The dedicated `ghl app triggers validate`, `diff`, and `push` commands enforce the portal's filter, sample-data, custom-variable, callback, OAuth, version, URL, and secret rules before calling trigger APIs.

Subscription plans and usage meters are app-scoped rather than tied to one app version. `ghl app pull` refreshes both resources. Plan mutations are permitted only while the workspace version is draft or disapproved; a live app can create a new draft and manage the shared plans from that draft. Usage meters match the current portal behavior and remain manageable for live apps, but are unavailable for template apps and external-billed apps.

## Core concepts

**Current app.** Commands resolve an app in this order: an explicit `--app <id>`, the nearest enclosing `ghl-app.json`, then the selection stored by `ghl app use` / `ghl app create`. Running anywhere inside an app folder therefore targets that app automatically; outside a workspace, the stored selection applies. Check the resolved app with `ghl app current`.

**Draft-following.** Editing a live version automatically creates a new pending draft on the server. The CLI detects this and updates your selection to the new draft, printing a note — you keep editing the right version without thinking about it.

**Portal-parity validation.** Supported workflows enforce the corresponding portal rules client-side before a mutating API call: version-bump rules on publish, the 3-day minimum deprecation date, pricing model restrictions, scope catalogs, media dimensions, white-label branding checks, and more. Error messages state the rule and how to fix the input.

**Exit codes.** `0` on success or user cancel (Esc), non-zero on any error. Normal errors and spinners print to stderr; JSON-enabled commands return structured JSON errors on stdout with a non-zero exit — check the exit code before consuming output.

## Command reference

### Authentication

| Command | Description |
|---|---|
| `ghl login` | Browser-based login. Flags: `--no-browser` (print URL instead), `--profile <name>` (store under a named profile, default `default`). |
| `ghl account` | List every developer account available to the active login and mark the active account. Supports `--json`. |
| `ghl account switch [accountId]` | Switch the `teamid` used by subsequent API calls without logging in again. Omitting the ID shows the current account and opens a picker with its entry marked active; scripts must provide the ID. The previous account's stored app selection is cleared; existing app folders remain bound to their original apps. |
| `ghl logout` | Delete the stored tokens (`credentials.json`) and app selection (`config.json`). Every API command fails with `Not logged in` until the next `ghl login`. Unrevealed one-time secrets remain available in the local ledger. |
| `ghl update` | Install the latest published CLI using the detected global package manager. Flags: `--dry-run`, `--package-manager auto\|npm\|pnpm\|yarn\|bun\|volta`, `--json`. |

### App selection

| Command | Description |
|---|---|
| `ghl app list` | List apps. Flags: `--search <text>`, `--limit <n>` (default 50), `--skip <n>`, `--json`. |
| `ghl app create` | Create an app in the portal, create its local JSON folder, and select it. Interactive, or provide `--name`, `--type public\|private`, `--target sub-account\|agency`, and `--listing white-label\|standard`; sub-account targets also require `--installer everyone\|agency-only`. Local flags: `--directory <parent>`, `--folder <name>`. |
| `ghl app pull [appId]` | Refresh the current workspace using its `ghl-app.json`, or create one for an existing app. JSON Schemas and editor associations are always generated; `--with-types` additionally generates TypeScript declarations and project integration. Action conflicts stop refresh; `--force` accepts portal JavaScript. Other flags: `--version <versionId\|semver>`, `--directory <parent>`, `--folder <name>`, `--json`. |
| `ghl app types` | Generate `ghl-app.d.ts`, workflow-action sandbox/version declarations when actions exist, project integration, all seven JSON Schemas, and VS Code associations without authentication. Flags: `--directory <app-folder>`, `--output <file.d.ts>`, `--json`. |
| `ghl app validate` | Validate the local workspace without authentication or API calls. Use `--directory <app-folder>`; `--json-schema` prints the app draft-07 schema, with `--schema <config>` selecting another supported configuration; `--remote` runs the separate server publish-readiness checklist. |
| `ghl app diff` | Read the current portal version and show local changes, portal-only changes, conflicts, and the minimal API section plan. Flags: `--directory <app-folder>`, `--json`. |
| `ghl app push` | Validate, three-way merge, and push only changed sections; then verify and refresh local state. Flags: `--directory <app-folder>`, `--dry-run`, `--json`. |
| `ghl app use [appId]` | Select the app to work on (interactive picker when omitted). Stores appId **and** versionId. |
| `ghl app current` | Show the enclosing workspace app, or the stored selection when outside an app workspace. |
| `ghl app info` | Full detail view of the selected app, including publish readiness. `--json` for the raw object. |

### Listing & profile

All section editors are interactive with current values prefilled, or fully flag-driven. They save the complete section (merged with current values), exactly like the portal pages.

| Command | Description |
|---|---|
| `ghl app basic-info` | Name, tagline (20–170 chars), company, website, categories (1–3), business niches (up to 3), logo URL. |
| `ghl app listing` | App type (`--type public\|private` converts the app), target user, installer, listing type, search keywords (200 chars total). |
| `ghl app profiles` | Agency description (300–5000 chars plain text) + optional separate sub-account profile with its own description/video. Enabling the sub-account profile requires 3+ screenshots and a description in one save. |
| `ghl app support` | Support email/phone (one required to publish), website, docs, terms, privacy URLs. Template apps also require one or more repeatable `--service` values; use `ghl app support --help` to list them. |
| `ghl app review-details` | Demo video URLs required for public review submission (`--demo`, `--scopes-demo`), test credentials, notes, `--private-reason` for private apps. |

### Media

| Command | Description |
|---|---|
| `ghl app media upload <files...>` | Upload and attach. `--logo` for the logo (exactly one file), `--profile agency\|sub-account` for screenshots. Logo: ≤512 KB, square, 400–800 px. Screenshots: ≤5 MB, 600–1000 px wide, 1.5:1–1.8:1 aspect, max 9 per profile. Reaching 3 sub-account screenshots auto-enables that profile. |
| `ghl app media delete <urls...>` | Detach and delete media. Confirms; `--force` in scripts. |

### OAuth (scopes, redirects, keys)

| Command | Description |
|---|---|
| `ghl app scopes` | Show required and optional scopes. `--json` returns `scopes` (required) and `optionalScopes`. |
| `ghl app scopes add [scopes...]` | Add scopes on a draft. `--optional` marks them installer-deselectable; `--required` makes them required again. New scopes default to required; existing optional scopes stay optional unless explicitly reclassified. No args on a terminal → searchable scope picker filtered to the app target. First auth save needs `--redirect <url>` (or prompted). Sensitive scopes require confirmation (`--force` in scripts). |
| `ghl app scopes remove [scopes...]` | Remove scopes (picker when omitted). Webhook events unlocked only by removed scopes are unsubscribed in the same save — confirmed first (`--force` in scripts). |
| `ghl app redirect` | Show redirect URIs. |
| `ghl app redirect add [urls...]` | Add redirect URIs (prompted when omitted). HTTP is allowed (local development); white-label-friendly apps cannot use GHL-branded URLs. |
| `ghl app redirect remove [urls...]` | Remove redirect URIs (picker when omitted). |
| `ghl app redirect default [url]` | Mark a URI as default (picker when omitted). Only for live/deprecating/deprecated versions. |
| `ghl app keys` | Show client keys. |
| `ghl app keys create [name]` | Create a client id + secret pair. By default the secret is masked and retained for one later `ghl secrets reveal`; `--reveal` prints it immediately and does not retain a local copy. |
| `ghl app keys delete [keyId]` | Delete a key (picker when omitted; confirms; `--force` in scripts). Prunes the ledger entry. |
| `ghl app keys default [keyId]` | Mark a key as default (picker when omitted). |
| `ghl app sso-key` | Generate or rotate the SSO key (confirms rotation; masked and retained for one later reveal). Scripts must pass `--force --reveal`; that immediate display is the only display. |

Scope classification is also editable in `ghl-app.json`: `oauth.allowedScopes` contains required scopes and `oauth.optionalScopes` contains optional scopes. Use `ghl app validate`, `ghl app diff`, and `ghl app push` to validate and synchronize draft changes. A scope must appear in only one list. The current settings API requires at least one required scope. Keep scopes required when your app cannot function without them; installers may decline optional scopes.

```sh
ghl app scopes add contacts.readonly locations.readonly --optional --app <app-id>
ghl app scopes add contacts.readonly --required --app <app-id>
ghl app scopes --app <app-id> --json
```

### Webhooks

| Command | Description |
|---|---|
| `ghl app webhook` | Show webhook configuration. |
| `ghl app webhook url [url]` | Set the app webhook URL from its local workspace (prompted when omitted). Must be public HTTPS. |
| `ghl app webhook events` | List events your current scopes unlock. |
| `ghl app webhook subscribe [events...]` | Update local JSON first, then subscribe to scope-compatible events (searchable picker when omitted). `--url` sets a per-event override URL. |
| `ghl app webhook unsubscribe [events...]` | Update local JSON first, then unsubscribe (picker of current subscriptions when omitted). |

### External authentication

External authentication uses `src/external-auth/config.json` to represent all three portal steps: choose Basic or OAuth 2, configure every request/capability/identity option, and test the saved provider flow. Pull redacts OAuth client credentials, password defaults, authorization headers, and sensitive request values to `${remote}`. Commit-safe replacements use `${env:VARIABLE_NAME}` and are resolved only in memory during push.

| Command | Description |
|---|---|
| `ghl app external-auth` | Show the remote configuration in redacted form, including authentication type, installation fields, capabilities, and version-lineage locks. |
| `ghl app external-auth pull` | Refresh `config.json`, its generated guide, and the private redacted conflict baseline. |
| `ghl app external-auth validate` | Validate schema, conditional fields, code syntax/size, templates, secret references, public URLs, XSS, header injection, and capability locks without authentication. |
| `ghl app external-auth diff` | Three-way comparison of local, last-pull, and portal configuration with exact changed paths and conflicts. |
| `ghl app external-auth push` | Resolve secret references in memory, update only a draft version, refetch, verify, and advance the redacted baseline. Supports `--dry-run`. |
| `ghl app external-auth test` | Run the saved Basic verification request or OAuth 2 browser flow. Use `--input-file` for field values and `--no-browser` to print the authorization URL; returned credentials are redacted. |

### Workflow actions

Workflow actions use one JSON file per action under `src/modules/workflows/actions/`. Every file contains a required `key`, while its filename independently derives the expected value: lowercase letters, numbers, and hyphens are allowed, and each hyphen becomes an underscore. For example, `send-contact-sync-payload.json` requires `"key": "send_contact_sync_payload"`. A mismatch fails local validation. App-version IDs are intentionally not duplicated into the module model.

Code execution is stored separately as `code/<action-key>.<version>.js` or `.ts`, and the matching version uses `executionConfig.codeFile`. JavaScript uses a generated `// @ts-check` module wrapper with action-specific declaration references; the editor project type-checks it, while the CLI validates the wrapper and extracts only its handler body before upload. TypeScript exports one typed default handler and is fully type-checked and transpiled in memory. Both formats send JavaScript as inline `executionConfig.code`, and no compiled file is written. Source must be UTF-8, at most 1 MiB, canonical for the action key and version, and cannot be a symlink or unreferenced file.

The action sandbox intentionally has no `fetch`, Node APIs, timers, `crypto`, `URL`, or module loading. Typed handlers receive `inputData`, `customRequest`, `console`, Lodash (`_`), Moment (`moment`), `fileDownloader`, `_csv`, `_base64`, and `_uuid` through their context. Runtime imports are rejected; type-only imports are erased before upload. Run `tsc -p tsconfig.actions.json` for CI checking. The isolated action project is required because TypeScript cannot apply different ambient libraries to one folder inside the app's root project.

The portal stores JavaScript, so JavaScript-to-TypeScript reconstruction is not lossless. A normal pull keeps local JavaScript wrappers, rewrapping a portal edit around its new body, and preserves TypeScript while its uploaded JavaScript still matches the portal. When types are generated, raw portal JavaScript is placed inside the checked wrapper without changing the body that will be uploaded. Local edits, and portal edits to TypeScript-backed code, stop pull with conflict paths; `--force` explicitly accepts portal JavaScript.

| Command | Description |
|---|---|
| `ghl app actions` | List remotely registered actions. Resolves the app from the current workspace, `--app`, or the selected app; supports `--json`. |
| `ghl app actions pull` | Refresh action files and preserve compatible checked JavaScript or TypeScript sources. Conflicts stop the pull; `--force` accepts portal JavaScript. |
| `ghl app actions create [name]` | Add a local version `1.0` draft with a checked JavaScript handler. Automation passes `--key <stable_key>`; add `--typescript` for native TypeScript instead. |
| `ghl app actions validate` | Validate JavaScript wrapper/sandbox syntax or fully type-check and transpile TypeScript without executing it, then validate every local action and the required `workflows.readonly` scope. Run `tsc -p tsconfig.actions.json` for strict JavaScript checking; `--publishable` adds release requirements. |
| `ghl app actions test [key]` | Execute one local action version through the portal test runner. Accepts a JSON object through `--input` or `--input-file`; use `--location` when installed-location context is required. API actions call their configured endpoint and may cause real side effects. |
| `ghl app actions diff` | Three-way action comparison with field conflicts and exact create/update/delete API operations; supports `--json`. |
| `ghl app actions push` | Validate all files first, then apply each planned action independently and report total/succeeded/failed counts. Successful actions are verified; failed actions stay pending. `--dry-run` previews, and deletions require `--force` in automation. |
| `ghl app actions delete [key]` | Stage deletion in local JSON. Run `ghl app actions push --force` to apply it remotely; supports `--json`. |
| `ghl app actions new-version [key]` | Create a server-assigned draft from a published action. Refuses when a draft or unpushed local edit already exists. |
| `ghl app actions publish [key]` | Publish a complete draft. Automation must pass `--notes <change-log> --force`; local changes must be pushed first. Re-running repairs an incomplete workflow/registry publication without republishing the workflow version. |

An action version supports the UI fields for information, all portal input types, conditional option sources, dynamic POST-generated fields, response variables/schema, API or code execution, payload customization, pause behavior, branches, section ordering, and group configuration. Select inputs use exactly one of `options`, `mappedTo`, or `fetchOptions`; paginated backend-compatible selects use `dynamicSource`. An action may contain at most one `DYNAMIC` input. Published and in-review versions are immutable; create a new draft before editing them. The generated `HIGHLEVEL_WORKFLOW_ACTIONS.md` is the canonical key-by-key authoring reference.

Response data and custom variables are separate from action `inputs`. Add representative output to `customVarsJson`, then map selectable primitive values or non-empty arrays through `customVars`. References use dot notation and their type must match the sample value:

```json
{
  "customVarsJson": {
    "result": { "status": "delivered", "attempts": 2, "tags": ["priority"] }
  },
  "customVars": [
    { "name": "Status", "reference": "result.status", "fieldType": "string" },
    { "name": "Attempts", "reference": "result.attempts", "fieldType": "numerical" },
    { "name": "Tags", "reference": "result.tags", "fieldType": "array" }
  ]
}
```

An empty `branchesConfig` disables branching. To enable it, define optional UI labels in `info`, unique whitespace-free references in `fields`, and static paths in `predefinedBranches.branches`. Each path needs a unique `id`, `branchName`, `conditionType` (`default` or `user-defined`), and values matching the field definitions. A synchronous action selects the next path by returning `{ "branchId": "<configured-id>" }`.

Pulled actions may also contain advanced dynamic branch generators or fetch configuration. The CLI preserves and validates those API-supported fields; branch fetch configuration requires `serviceName` and `route`. New UI-equivalent actions should use the static branch structure above.

### Workflow triggers

Workflow triggers use one JSON file per trigger under `src/modules/workflows/triggers/`. Filenames are lowercase and hyphenated; every hyphen maps to an underscore in the required immutable `key`. Trigger versions are app-scoped, independently versioned, and editable only while in draft.

| Command | Description |
|---|---|
| `ghl app triggers` | List remote triggers for the current workspace, `--app`, or selected app. |
| `ghl app triggers pull` | Refresh all per-trigger JSON files, regenerate the guide, and reset the trigger conflict baseline. |
| `ghl app triggers create [name]` | Add a local `1.0` draft with `--key <stable_key>`; push creates it remotely. |
| `ghl app triggers validate` | Validate app prerequisites, information, sample data, filter references and option sources, custom variables, callbacks, URLs, secrets, and versions locally. Add `--publishable`, `--trigger`, and optional `--version` for release checks. |
| `ghl app triggers diff` | Three-way comparison with field conflicts and exact create/update/delete operations. |
| `ghl app triggers push` | Validate everything, then push each changed trigger independently. `--dry-run` previews; deletions require `--force` in automation. |
| `ghl app triggers delete [key]` | Stage deletion locally; `ghl app triggers push --force` applies the permanent remote deletion. |
| `ghl app triggers new-version [key]` | Create the next server-assigned draft from a published trigger. |
| `ghl app triggers publish [key]` | Publish after a clean push. Automation requires `--notes <change-log> --force`. |

Put representative event payload data in `customVarsJson`. Filter fields and custom-variable references use dot paths into that data. The UI supports `string`, `select`, `multiselect`, and one `DYNAMIC` filter; select-like fields require exactly one of `options`, `mappedTo`, or `fetchOptions`.

The subscription callback receives workflow trigger `CREATED`, `UPDATED`, and `DELETED` events, including a server-issued `targetUrl`. Store that URL and POST real event data to it to start the configured workflow. The generated `HIGHLEVEL_WORKFLOW_TRIGGERS.md` contains every key, request/response shape, internal reference, callback payload, secret rule, and lifecycle detail.

### Conversation providers

Conversation providers let an app deliver SMS, email, or call messages for sub-accounts through its own `deliveryUrl`. Each provider is one JSON file under `src/modules/conversations-providers/`; the filename is local only. Providers belong to the app, not to a version: a push changes every installed sub-account immediately, with no marketplace review, so `push` asks for confirmation (`--force` in automation).

| Command | Description |
|---|---|
| `ghl app conversation-providers` | List remote providers for the current workspace, `--app`, or selected app. |
| `ghl app conversation-providers pull` | Refresh one JSON file per provider and reset the provider baseline. Refuses to overwrite unpushed edits without `--force`. |
| `ghl app conversation-providers create` | Add a local provider: `--name`, `--type SMS\|Email\|Call`, `--delivery-url`, and for custom providers `--custom`, `--alias`, `--icon`, `--always-show`. |
| `ghl app conversation-providers validate` | Validate fields, immutable fields, white-label names, and the OAuth/user-type prerequisites for new providers, offline. |
| `ghl app conversation-providers diff` | Three-way comparison with portal conflicts and the create/update/delete operations. |
| `ghl app conversation-providers push` | Apply the changes, verify them, and write the portal ids into the files. `--dry-run` previews. |
| `ghl app conversation-providers delete [provider]` | Stage a deletion by filename or id; `push` deletes it in the portal. The portal refuses to delete a provider that an installed sub-account uses; the deletion stays pending until `pull --force` discards it. |

`type` and `isCustom` cannot change after creation; delete the provider and create a new one instead. `alias`, `icon`, and `alwaysShow` apply only to custom providers, and a `Call` provider cannot be custom. Creating a provider requires a client key, a redirect URI, scopes, and the `Location` user type in `ghl-app.json`. See the generated `HIGHLEVEL_CONVERSATION_PROVIDERS.md` for every key.

### Billing and pricing

The billing model, external-billing URL, and trial settings remain under `billing` in `ghl-app.json` and are synchronized with `ghl app push`. External billing follows the portal cutoff and is unavailable for apps created after June 17, 2026. Subscription plans and usage meters have an independent JSON-first lifecycle.

| Command | Description |
|---|---|
| `ghl app billing` | Show remote subscription plans and usage meters for the workspace or selected app. |
| `ghl app billing pull` | Refresh both local billing manifests and the private billing baseline. Empty source files/directories are omitted. |
| `ghl app billing validate` | Validate every plan, meter, tier, conditional field, product reference, version restriction, and immutable field locally. |
| `ghl app billing diff` | Three-way comparison with portal conflicts and the exact plan/meter/tier API operations. |
| `ghl app billing push` | Validate, merge, call only required APIs, verify remote state, and retain failed local intent. Use `--dry-run`; deletions require `--force` in automation. |
| `ghl app billing plan` | List local plans. |
| `ghl app billing plan create [name]` | Stage a plan in `subscription.json`; supports free, split agency/location, monthly, yearly, and life-time pricing. Paid amounts start at USD 0.01. |
| `ghl app billing plan delete [plan]` | Stage plan deletion by id or exact name. |
| `ghl app billing meter` | List local usage meters. |
| `ghl app billing meter create [name]` | Stage fixed/dynamic pricing for conversation providers, workflow actions/triggers, or custom products. |
| `ghl app billing meter delete [meter]` | Stage meter deletion by meter id or unambiguous product id. |
| `ghl app pricing` | Show the portal billing model, external billing and trial settings, and pricing plans. Supports `--json`. |
| `ghl app pricing setup` | Directly configure free, paid, or freemium portal pricing. Supports external billing and trials; switching to paid may require `--force` to delete existing free plans. |
| `ghl app pricing add` | Directly add a portal plan with a name, price or free flag, interval, optional sub-account price, and up to five features. |
| `ghl app pricing remove [planId]` | Directly remove a portal plan. Automation must provide the plan id and `--force`. |

Plans allow up to five features and six total plans (one life-time plan for template apps). After creation, only plan name and features are editable; amounts, duration/type, and free flags are immutable. Meter prices range from 0 through 200 with six-decimal precision. A meter's daily usage limit (`--execution-limit` / `executionLimitPerCycle`) accepts any whole number from 0, where 0 means no daily limit. Dynamic pricing is custom-product-only and requires minimum/default/maximum prices plus a public HTTPS pricing page. See generated `src/billing/HIGHLEVEL_BILLING.md` for every JSON key.

Workflow action, trigger, and conversation provider meters must reference components already registered in the portal; a provider meter's `productId` is the provider's `id`. Pull the matching component state first and push new actions, triggers, and providers before staging a meter; billing validation checks a new meter's local key and last synchronized remote baseline before creating it. Existing meters are not re-checked, because the portal keeps a meter after its provider is deleted.

The `ghl app pricing` commands remain available for compatibility and mutate the portal directly. New plan workflows should use `ghl app billing` so local JSON and conflict baselines stay authoritative.

### Versions & lifecycle

| Command | Description |
|---|---|
| `ghl app versions` | List all versions and statuses. |
| `ghl app validate --remote` | Server publish-readiness checklist with fix hints. Local `ghl app validate` is documented under app selection. |
| `ghl app analyze` | Analyze the draft and suggest the next version (semver; scope changes force a major bump). |
| `ghl app publish` | Publish the draft. The new version must be a **patch/minor/major bump of the current live version** — interactively you pick from the three computed options (minimum bump comes from the analyze API; major is blocked at 7 active versions). The first publish is always `1.0.0` and needs no release notes. Flags: `--version <x.y.z>`, `--agency-notes`, `--sub-account-notes`, `--force`. Private apps go **live immediately**; public apps are **submitted for review** (requires review details; only one version can be in review at a time). |
| `ghl app draft` | Create and select a draft from the latest live version. Blocked when another pending version exists or the app has reached 8 total versions. |
| `ghl app withdraw` | Pull a version out of marketplace review back to draft (confirms; `--force`). |
| `ghl app deprecate` | Schedule deprecation of a **live** version. Date must be ≥ 3 days from today (`--date YYYY-MM-DD`), `--reason` shown to installed users, `--timezone` defaults to your local timezone. The newest live version cannot be deprecated, and at least one live version must remain (unless it is the app's only version). |
| `ghl app security-review` | Request a security review after four qualifying agency installs (private live apps; validates readiness; confirms; `--force`). |

### Sandbox

| Command | Description |
|---|---|
| `ghl sandbox` | List sandbox agency accounts and connected apps. `--json`. |
| `ghl sandbox create` | Create a sandbox agency (`--name`, `--password` — 12+ chars with upper/lower/number/special). One active sandbox per developer; your developer profile needs a phone number. The password is saved to the ledger. |
| `ghl sandbox delete [companyId]` | Delete a sandbox (picker when omitted; confirms; `--force`). Prunes the ledgered password. |

### Secrets

| Command | Description |
|---|---|
| `ghl secrets` | List one-time secrets captured for the selected app (values masked). Add `--include-account` to include sandbox passwords. |
| `ghl secrets reveal` | Print each actual value once, atomically removing its local copy before output. Interactive terminals only — pass `--force` to allow it in scripts; add `--include-account` for sandbox passwords. |

### AI coding clients (MCP)

| Command | Description |
|---|---|
| `ghl mcp setup` | Register the `HighLevelMarketplaceDev` MCP server with AI coding clients. Interactive use lists every client, marks the ones not detected, and configures only the ones you tick; scripts pass `--client claude\|codex\|cursor\|gemini\|vscode\|windsurf` (repeatable). `--standalone` launches through npx, pinned to this version or `--cli-version <version\|latest>` and to `--registry <https-url>` (default: the public npm registry). Supports `--json`. |
| `ghl mcp start` | Run the MCP server over stdio. Clients start it automatically after `ghl mcp setup`; it never writes anything but protocol messages to stdout. |

### Discovery

| Command | Description |
|---|---|
| `ghl help [command]` | Help for any command or topic. |
| `ghl commands` | Flat list of every command (`--json` available). |

## One-time secrets

Client secrets, SSO keys, and sandbox passwords **cannot be retrieved from the API after creation**. Commands retain them in `~/.config/ghl/secrets.json` (0600) under the active profile until the first `ghl secrets reveal`. Reveal atomically removes matching values before printing them, so neither the CLI nor a later command can display them again. If local storage fails, generated values are shown automatically only when both input and output are interactive terminals; automation must opt in with `--reveal`.

- When the ledger write succeeds, creation output shows a masked value (`****last4`). Pass `--reveal` when a script legitimately needs the value inline; this counts as the one display and no local copy is retained. A failed write may reveal a generated value only on a fully interactive terminal, never automatically in redirected or non-interactive output.
- `ghl secrets` is scoped to the selected app — it never shows another app's client secrets. Account-level sandbox passwords appear only with `--include-account` (or when no app is selected).
- Deleting a key or rotating an SSO key prunes the old ledger entry, so the ledger only lists credentials that still work.
- Values created outside this CLI were never captured and can only be replaced by rotating.

## Using the CLI from an LLM agent

The CLI is built to be agent-operable end to end:

1. **Always pass flags** — agents run without a TTY, and every prompt has a flag equivalent. Missing input produces a deterministic error naming the exact flags to pass.
2. **Use `--json`** and parse stdout: reads return the object, and changes return what changed (`appId`, the `versionId` they ended on, and `notes` such as a move to a new draft). JSON mode never prompts, and progress goes to stderr.
3. **Pass `--force`** on destructive or irreversible actions (delete, publish, deprecate, withdraw…) — without it, non-TTY runs refuse rather than guess.
4. **Trust the errors** — validation runs before the API call and error messages contain the rule and the fix (e.g. which scopes are unknown, which checklist fields are missing, which versions are allowed).
5. **Secrets are reveal-once** — one-time values are masked and retained for a single `ghl secrets reveal`; agents should never consume them unless the user explicitly requests it.

## AI coding clients (MCP)

`ghl mcp setup` connects AI coding clients to `HighLevelMarketplaceDev`, an MCP server that runs inside this CLI:

```bash
ghl mcp setup                               # pick from detected clients
ghl mcp setup --client claude --client cursor
```

| Client | Where the server is registered |
|---|---|
| Claude Code | `claude mcp add --scope user` |
| Codex CLI | `codex mcp add` (`~/.codex/config.toml`) |
| Cursor | `~/.cursor/mcp.json` |
| Gemini CLI | `~/.gemini/settings.json` |
| VS Code | the user-level `mcp.json` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |

Config files are edited in place, so comments, formatting, and other servers are preserved; re-running setup updates the existing entry. The registration launches this installation by absolute path, so editors opened from a dock or launcher work even when `node` comes from nvm, volta, or asdf. Re-run `ghl mcp setup` after reinstalling Node.js or the CLI in a different location. Use `--standalone` on machines without a global install; the client then starts the server through `npx`, pinned to a version and to an npm registry so a project's own `.npmrc` cannot redirect it. Pass `--registry` for a private mirror.

Restart open clients after setup. The server covers the whole app journey except secrets, in 20 tools. Each tool that writes says so, and clients ask before running it:

| Tool | Purpose |
|---|---|
| `search-docs` | Rank HighLevel developer guides (OAuth, scopes, webhooks, billing, external auth, modules, publishing), API endpoints, and this CLI's workspace guides and JSON Schemas (`kind: "cli"`). Returns a compact list whose top excerpt often answers the question on its own. |
| `fetch-doc` | Read up to five pages in one call: docs URLs, API endpoints such as `POST /contacts/` (no search needed), or CLI references such as `ghl-cli:workflow-actions#dynamic-input` and `ghl-cli:schema/app`. Endpoints are served from the compact API reference, typically 80–93% smaller than the full page; an unknown endpoint returns the closest documented ones. Endpoints come from the latest API version unless `version` names an older one; one that only an older version has is returned with a note. A page that fails is reported in place without failing the batch. |
| `plan-api-migration` | Plan a move to the latest API version. Reads the HighLevel API and SDK calls in a source folder (JavaScript, TypeScript, Python, PHP, Go, Java, workflow action JSON, and more) and returns, per endpoint, the file lines, the replacement, the migration guide's breaking changes, reference differences the guide leaves out, and the scopes to add. Calls without a documented replacement are listed for a decision. Changes no files; run it again after the edits. URLs built only at run time are not detected. |
| `get-account` | Who is logged in, the active developer account and the others available, and the apps in the active account. |
| `switch-account` | Switch the active developer account for the CLI and the tools, then list its apps. |
| `login` | Open the portal so the user can approve a CLI login. Waits up to 45 seconds; a later approval still completes in the background. Does nothing while the stored session works. |
| `manage-sandbox` | List, create, or delete sandbox agencies for testing installs. A new sandbox's password is generated and kept in the local secrets ledger, never in the conversation. |
| `get-app` | One app version as the portal has it: status, versions, scopes, redirect URIs, client keys, media, webhooks, billing, support, workflow modules, conversation providers, external auth, and for drafts the publish-readiness gaps with fixes and the next version number. |
| `create-app` | Create an app in the portal and its local workspace. |
| `pull-app` | Write an app version (the latest, by default) into a new workspace or refresh one; refuses to overwrite unpushed local changes unless `force` is set. `withTypes` adds TypeScript declarations. |
| `list-scopes` | The exact scope names the portal accepts, their token types, and the webhook events each unlocks. |
| `check-workspace` | Validate every module of a workspace (app, webhooks, workflow actions and triggers, conversation providers, billing, external auth) and compare it with the portal: local changes, portal changes, conflicts, the API operations a push would run, and a plan id. Works offline with `remote: false`. |
| `test-workflow-action` | Run a workflow action's local configuration through the portal test runner with sample input and return its output and console logs. |
| `test-external-auth` | Run the pushed external-auth configuration: Basic with the installer's field values (asked through the client's own form, or read from a JSON file), or the OAuth 2 browser flow; returns the portal's report with credentials redacted. |
| `push-workspace` | Apply the plan the user reviewed: pushes every module in the order the portal requires, verifies it, and updates the local baseline. Refuses if the files or the portal changed after `check-workspace`. |
| `scaffold-workflow-module` | Add up to ten draft workflow actions or triggers to a workspace in one call, with what the app still needs before they can be pushed. |
| `release-app` | Publish a version (private apps go live, public apps enter review), withdraw a review, create a draft from the live version, schedule deprecation, or request a security review. |
| `release-workflow-module` | Publish a workflow action or trigger version, or start a new draft version of a published one. |
| `update-media` | Set the logo, add screenshots to either profile, and delete attached media, in one call. |
| `manage-client-keys` | Create a client key (its secret goes to the local secrets ledger), delete one, or make one the default. |

App settings such as listing, profiles, support, review notes, scopes, redirect URIs, webhooks, pricing, billing plans, and external authentication are edited in the workspace files and applied with `check-workspace` and `push-workspace`; `fetch-doc ghl-cli:external-auth` serves the external-auth guide with examples. Secrets stay CLI-only: `ghl secrets`, `ghl secrets reveal`, `ghl app sso-key`, and review test credentials (`ghl app review-details`).

The documentation index is cached under `~/.config/ghl/cache/docs`, revalidated with ETags, and served from cache when the docs site is unreachable. Tools are designed for the fewest calls and tokens; contributors follow [src/lib/mcp/GUIDELINES.md](src/lib/mcp/GUIDELINES.md).

## License

[MIT](LICENSE)
