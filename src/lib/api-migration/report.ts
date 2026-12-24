import { sanitizeTerminalText } from '../api/response.js'
import { MIGRATION_GUIDE_URL } from '../docs/source.js'
import type { CodeLocation } from './calls.js'
import { endpointLabel } from './endpoints.js'
import type { GuideSection } from './guide.js'
import type { EndpointPlan, MigrationPlan } from './plan.js'

const MAX_LOCATIONS = 25
const MAX_DIFFERENCES = 12
const MAX_LISTED_FILES = 10
/* The two headings of the guide part and the blank lines around them. */
const GUIDE_HEADINGS_LENGTH = 120
const TRUNCATED_NOTE = '\n[Cut to fit. Run plan-api-migration on a subfolder to see the rest.]'

/* Paths and URLs come from the scanned code: each prints as one bounded line. */
function plain(value: string, maxLength = 200): string {
  return sanitizeTerminalText(value, maxLength)
}

function locationText({ file, line, uncertain, versionUnknown, sdkMethod }: CodeLocation): string {
  const details = [
    sdkMethod ? `SDK ${plain(sdkMethod)}` : '',
    uncertain ? 'confirm it calls HighLevel' : '',
    versionUnknown ? 'confirm the version it sends' : ''
  ]
  const note = details.filter(Boolean).join(', ')
  return `${plain(file)}:${line}${note ? ` (${note})` : ''}`
}

function locationsText(locations: readonly CodeLocation[]): string {
  const more = locations.length > MAX_LOCATIONS ? `, +${locations.length - MAX_LOCATIONS} more` : ''
  return `${locations.slice(0, MAX_LOCATIONS).map(locationText).join(', ')}${more}`
}

function block(title: string, lines: readonly string[]): string {
  return lines.length === 0 ? '' : `## ${title}\n${lines.join('\n')}`
}

/* A call already written for the target only lacks its version. */
function needsCodeChange(plan: EndpointPlan, target: string): boolean {
  if (plan.use.version === target) return false
  return plan.renamed || plan.sections.some(section => section.kind === 'change') || plan.differences.length > 0
}

function sectionReference(section: GuideSection): string {
  return `"${section.title}" (#${section.anchor})`
}

/* The SDK names methods after the docs pages, so a renamed endpoint has a
   new method too. */
function sdkMethodHint({ use, replacement, renamed }: EndpointPlan): string[] {
  if (!renamed || !replacement || !use.locations.some(location => location.sdkMethod)) return []
  const page = /\/([^/]+)\.md$/.exec(replacement.url)?.[1] ?? ''
  const method = page.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())
  const service = replacement.service.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())
  return [`  SDK: ${service}.${method}`]
}

function endpointText(plan: EndpointPlan): string {
  const { use, replacement, renamed, sections, differences } = plan
  const arrow = replacement && renamed ? ` -> ${endpointLabel(replacement)}` : ''
  const hidden = differences.length - MAX_DIFFERENCES
  return [
    `${endpointLabel(use.endpoint)} (${use.version})${arrow}`,
    `  In: ${locationsText(use.locations)}`,
    ...sdkMethodHint(plan),
    ...(sections.length > 0 ? [`  Guide: ${sections.map(sectionReference).join(', ')}`] : []),
    ...differences.slice(0, MAX_DIFFERENCES).map(difference => `  Reference: ${difference}`),
    ...(hidden > 0 ? [`  Reference: +${hidden} more; compare both with fetch-doc`] : [])
  ].join('\n')
}

function sdkLines(plan: MigrationPlan): string[] {
  const major = plan.target.replace(/^v/, '')
  return plan.sdkPackages
    .filter(({ version }) => Number.parseInt(version, 10) < Number(major))
    .map(({ file, version }) => {
      const upgrade = `sends older routes. Upgrade to a ${major}.x release; if none is published yet, call these endpoints over HTTP.`
      return `${plain(file)}: HighLevel SDK ${plain(version)} ${upgrade}`
    })
}

function decisionLines(plan: MigrationPlan): string[] {
  const { target } = plan
  return [
    ...plan.endpoints
      .filter(({ replacement }) => !replacement)
      .map(
        ({ use, advice }) =>
          `${endpointLabel(use.endpoint)}: not in ${target}, and no replacement is documented.${advice ? ` Its docs say: "${plain(advice)}"` : ''} Until the user decides, keep sending ${use.version} on this request only. In: ${locationsText(use.locations)}`
      ),
    ...plan.unresolved.map(
      ({ label, reason, locations }) => `${plain(label)}: ${plain(reason)}. In: ${locationsText(locations)}`
    ),
    ...(plan.legacyLocations.length > 0
      ? [
          `API v1 (rest.gohighlevel.com) has no migration data; rewrite these calls for ${target}. In: ${locationsText(plan.legacyLocations)}`
        ]
      : [])
  ]
}

function scopeLines({ missingScopes, scopesChecked }: MigrationPlan): string[] {
  if (missingScopes.length === 0) return []
  const where = scopesChecked
    ? 'Add to oauth.allowedScopes in ghl-app.json'
    : 'Not needed by the old endpoints; add any the app does not request yet'
  return [`${where}: ${missingScopes.join(', ')}. Existing installs must approve new scopes.`]
}

function coverageLines({ skipped, truncated }: MigrationPlan): string[] {
  const names = skipped.slice(0, MAX_LISTED_FILES).map(file => plain(file))
  return [
    ...(truncated
      ? ['The folder has too many files; only the first 5,000 were scanned. Run it on each subfolder.']
      : []),
    ...(skipped.length > 0
      ? [`${skipped.length} file(s) over 1 MB or unreadable were not scanned: ${names.join(', ')}`]
      : [])
  ]
}

function summary(plan: MigrationPlan): string {
  const { target, endpoints, onTarget, unresolved } = plan
  const withReplacement = endpoints.filter(({ replacement }) => replacement)
  const changes = withReplacement.filter(endpoint => needsCodeChange(endpoint, target)).length
  const undocumented = endpoints.length - withReplacement.length + unresolved.length
  const total = endpoints.length + onTarget.length + unresolved.length
  if (total === 0 && plan.legacyLocations.length === 0) {
    return `No HighLevel API calls found in ${plain(plan.directory, 1024)}. URLs built only at run time are not detected.`
  }
  const counts = [
    `${changes} need code changes`,
    `${withReplacement.length - changes} only need the new version`,
    `${onTarget.length} already on ${target}`,
    `${undocumented} need a decision`
  ]
  return `Migration to ${target}: ${total} HighLevel endpoint(s) in use. ${counts.join(', ')}.`
}

function nextSteps(plan: MigrationPlan): string {
  const { target, endpoints, guide } = plan
  if (endpoints.length === 0 && plan.versionLocations.length === 0) return ''
  const olderVersions = [...new Set(endpoints.map(({ use }) => use.version))].filter(
    version => version !== guide?.from && version !== target
  )
  const guideNote = guide
    ? olderVersions.length > 0
      ? ` The guide covers ${guide.from} to ${guide.to}; for ${olderVersions.join(', ')} calls also apply the Reference lines.`
      : ''
    : ` No migration guide leads to ${target}; rely on the Reference lines.`
  return [
    `Edit each call (path, method, input, response and error handling), then send Version: ${target}. A shared client changes version for all its calls at once, so migrate all of them first.${guideNote}`,
    'Reference lines compare the published docs and may be documentation-only: check them against real responses.',
    "Calls built at run time are not detected. Run plan-api-migration again after editing, then run the app's tests against a sandbox."
  ].join('\n')
}

/* Guide text for the endpoints in use, each section once. Sections that do
   not fit are listed as fetch-doc URLs instead of being cut. */
function guideText(plan: MigrationPlan, budget: number): string {
  const sections = [
    ...new Map(plan.endpoints.flatMap(({ sections }) => sections).map(section => [section.anchor, section])).values()
  ]
  const included: string[] = []
  const left: string[] = []
  /* Every section reserves room for its URL, in case it does not fit. */
  let available = budget - GUIDE_HEADINGS_LENGTH
  const listed = sections.map(section => `${MIGRATION_GUIDE_URL}#${section.anchor}`)
  available -= listed.reduce((total, url) => total + url.length + 1, 0)
  sections.forEach((section, index) => {
    const text = `[#${section.anchor}] ${section.text}`
    const cost = text.length + 2 - (listed[index].length + 1)
    if (cost > available) left.push(listed[index])
    else {
      included.push(text)
      available -= cost
    }
  })
  return [
    ...(included.length > 0 ? [`## Guide sections\n${included.join('\n\n')}`] : []),
    ...(left.length > 0 ? [`## More guide sections (read with fetch-doc, up to 5 per call)\n${left.join('\n')}`] : [])
  ].join('\n\n')
}

/* Compact text for the model: what to change and where, then the guide
   sections those changes need. */
export function migrationReport(plan: MigrationPlan, maxLength: number): string {
  const planned = plan.endpoints.filter(({ replacement }) => replacement)
  const versionLines = plan.versionLocations.map(({ version, ...location }) => `${locationText(location)} (${version})`)
  const report = [
    summary(plan),
    nextSteps(plan),
    block('Needs a decision', decisionLines(plan)),
    block('Change these calls', planned.filter(endpoint => needsCodeChange(endpoint, plan.target)).map(endpointText)),
    block(
      `Only send ${plan.target} (and check error handling where a guide section is listed)`,
      planned.filter(endpoint => !needsCodeChange(endpoint, plan.target)).map(endpointText)
    ),
    block('Older versions set in', versionLines),
    block('Scopes', scopeLines(plan)),
    block('SDK', sdkLines(plan)),
    block('Not scanned', coverageLines(plan))
  ]
    .filter(Boolean)
    .join('\n\n')
  if (report.length > maxLength) {
    const end = report.lastIndexOf('\n', maxLength - TRUNCATED_NOTE.length)
    return `${report.slice(0, end)}${TRUNCATED_NOTE}`
  }
  const guide = guideText(plan, maxLength - report.length)
  return guide ? `${report}\n\n${guide}` : report
}
