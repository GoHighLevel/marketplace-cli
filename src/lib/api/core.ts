import { isExpired, loadActiveSession, refreshSession, SessionExpiredError } from '../auth/session.js'
import { saveProfile, type StoredProfile } from '../auth/token-store.js'
import type { CliConfig } from '../config/environment.js'
import { isDeveloperTeamId } from '../shared/validation.js'
import { isTimeoutError, REQUEST_TIMEOUT_MS, secureRequestInit } from './request-defaults.js'
import { isRecord, readApiResponse } from './response.js'
import type { DeveloperTeam } from './types.js'
import { CLI_VERSION_HEADERS } from './version-header.js'

interface RequestOptions {
  method?: string
  query?: Record<string, string | number | undefined>
  body?: unknown
  headers?: Record<string, string>
  /* Overrides the marketplace base URL, e.g. for oauth-service file uploads. */
  baseUrl?: string
  /* Replaces the default request timeout, e.g. for file uploads. */
  timeoutMs?: number
}

const DEVELOPER_TEAM_ROLE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

/* fetch reports a refused redirect as a TypeError whose cause names it. */
function isRefusedRedirect(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined
  return cause instanceof Error && /redirect/i.test(cause.message)
}

/* Session, headers, request plumbing, and developer-team resolution shared by
   every portal resource. Resource methods are added through the mixins in
   ./resources and composed into ApiClient. */
export class ApiClientCore {
  private profileName = ''

  private profile!: StoredProfile

  private refreshPromise?: Promise<StoredProfile>

  constructor(protected readonly config: CliConfig) {}

  get activeProfileName(): string {
    return this.profileName
  }

  get activeTeamId(): string | undefined {
    return this.profile.teamId
  }

  get activeTeamName(): string | undefined {
    return this.profile.teamName
  }

  get activeEmail(): string | undefined {
    return this.profile.email
  }

  /* The environment this client talks to, including the config directory its
     session and app selection live in. */
  get cliConfig(): CliConfig {
    return this.config
  }

  async init(): Promise<void> {
    const session = await loadActiveSession(this.config)
    this.profileName = session.name
    this.profile = session.profile
    if (isExpired(this.profile.accessToken, this.profile.expiresAt)) {
      await this.refreshProfile()
    }
  }

  /* Concurrent requests share token rotation so a single-use refresh token
     is never submitted more than once by the same client. */
  private async refreshProfile(): Promise<void> {
    const operation = (this.refreshPromise ??= refreshSession(this.config, this.profileName, this.profile))
    try {
      this.profile = await operation
    } finally {
      if (this.refreshPromise === operation) this.refreshPromise = undefined
    }
  }

  private headers(json = true, additional: Record<string, string> = {}): Record<string, string> {
    const headers: Record<string, string> = {
      ...CLI_VERSION_HEADERS,
      authorization: `Bearer ${this.profile.accessToken}`,
      channel: 'APP',
      source: 'DEVELOPER_WEB_USER',
      version: '2023-02-21'
    }
    if (json) headers['content-type'] = 'application/json'
    if (this.profile.teamId) headers.teamid = this.profile.teamId
    return { ...additional, ...headers }
  }

  /* The setting that points the CLI at the service a request went to. */
  private settingFor(baseUrl: string | undefined): string {
    const target = baseUrl ?? this.config.apiUrl
    if (target === this.config.oauthUrl) return 'GHL_OAUTH_URL'
    if (target === this.config.workflowsUrl) return 'GHL_WORKFLOWS_URL'
    if (target === this.config.conversationsUrl) return 'GHL_CONVERSATIONS_URL'
    return 'GHL_API_URL'
  }

  /* On 401 the token is refreshed once and the request retried;
     a second 401 surfaces as a login error. */
  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    if (isExpired(this.profile.accessToken, this.profile.expiresAt)) {
      await this.refreshProfile()
    }
    const url = new URL(`${options.baseUrl ?? this.config.apiUrl}${path}`)
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
    }

    const isForm = options.body instanceof FormData
    const method = options.method ?? 'GET'
    const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
    const init = (): RequestInit => ({
      method,
      headers: this.headers(!isForm, options.headers),
      ...secureRequestInit(timeoutMs),
      ...(options.body !== undefined
        ? { body: isForm ? (options.body as FormData) : JSON.stringify(options.body) }
        : {})
    })

    const describeFailure = (error: unknown): Error => {
      if (isTimeoutError(error)) {
        const warning = method === 'GET' ? '' : ' The portal may have applied it anyway; check before retrying.'
        return new Error(
          `The request to ${url.origin} timed out after ${Math.round(timeoutMs / 1000)} seconds.${warning}`
        )
      }
      const setting = this.settingFor(options.baseUrl)
      if (isRefusedRedirect(error)) {
        return new Error(
          `${url.origin} redirected the request, which the CLI refuses for requests that carry your login token. Check the ${setting} setting.`
        )
      }
      return new Error(`Cannot reach ${url.origin}. Check your network connection or the ${setting} setting.`)
    }
    const doFetch = async (): Promise<Response> => {
      try {
        return await fetch(url, init())
      } catch (error) {
        throw describeFailure(error)
      }
    }

    const requestToken = this.profile.accessToken
    let res = await doFetch()
    if (res.status === 401) {
      if (this.profile.accessToken === requestToken) await this.refreshProfile()
      res = await doFetch()
    }
    if (res.status === 401) throw new SessionExpiredError()
    try {
      return (await readApiResponse(res, { failureLabel: 'API request failed', responseLabel: 'API request' })) as T
    } catch (error) {
      if (isTimeoutError(error)) throw describeFailure(error)
      throw error
    }
  }

  async listDeveloperTeams(): Promise<DeveloperTeam[]> {
    const response = await this.request<unknown>('/users/teams')
    if (!Array.isArray(response)) throw new Error('Developer teams API returned an unexpected response.')
    if (
      !response.every(
        team =>
          isRecord(team) &&
          isDeveloperTeamId(team.team) &&
          (team.name === undefined || typeof team.name === 'string') &&
          (team.role === undefined || (typeof team.role === 'string' && DEVELOPER_TEAM_ROLE.test(team.role)))
      )
    ) {
      throw new Error('Developer teams API returned an unexpected response.')
    }
    return response as DeveloperTeam[]
  }

  async selectDeveloperTeam(teamId: string, memberships?: DeveloperTeam[]): Promise<DeveloperTeam> {
    if (!isDeveloperTeamId(teamId)) {
      throw new Error('Account id must contain 1-128 letters, numbers, underscores, or hyphens.')
    }
    const teams = memberships ?? (await this.listDeveloperTeams())
    const selected = teams.find(membership => membership.team === teamId)
    if (!selected) {
      throw new Error(
        `Account ${JSON.stringify(teamId)} is not available to this developer. Run \`ghl account\` to list accessible accounts.`
      )
    }
    const nextProfile = { ...this.profile, teamId: selected.team }
    if (selected.name) nextProfile.teamName = selected.name
    else delete nextProfile.teamName
    await saveProfile(this.config.configDir, this.profileName, nextProfile)
    this.profile = nextProfile
    return selected
  }

  /* Apps in the portal are owned by the developer's team, so the teamid
     header is resolved once and cached in the profile. */
  async ensureTeam(memberships?: DeveloperTeam[]): Promise<void> {
    if (this.profile.teamId && (!memberships || memberships.some(team => team.team === this.profile.teamId))) return
    const teams = memberships ?? (await this.listDeveloperTeams())
    if (teams.length === 0) {
      throw new Error('No developer account is available. Ask an account owner to add you, then retry.')
    }
    const own = teams.find(membership => membership.role?.toUpperCase() === 'OWNER') ?? teams[0]
    await this.selectDeveloperTeam(own.team, teams)
  }
}

/* Class-expression mixins must accept an any[] rest parameter in their
   constructor constraint; this is the one place the codebase needs `any`. */
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
export type ApiClientConstructor = new (...args: any[]) => ApiClientCore
