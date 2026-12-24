// Team-Based Alert Rules, Resolution Engine, Activity Evaluation, Alert Logs & Notifications

import {
  buildAlertEmailContent,
  sendAlertEmailWithRetry,
  type EmailTransportFn,
} from '../_shared/emailService.ts'
import {
  buildShiftWindow,
  diffSeconds,
  getLocalDate,
  localDayRangeIso,
  resolveEmployeeShift,
} from './attendance.ts'
import {
  getAncestorChain,
  getAuthorizedTeamIds,
  getAuthorizedUserIdsForManager,
  getDescendantIds,
  isValidUuid,
  loadTeamHierarchy,
  resolveEffectiveTeamTrackingSettings,
  type TeamActor,
  type TeamHierarchyContext,
} from './teams.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AlertDbClient = any

export type AlertRuleType = 'overtime_break' | 'inactivity' | 'restricted_website' | 'job_portal'
export type WebsiteMatchType = 'exact_domain' | 'domain_and_subdomains' | 'specific_url_path'
export type RecipientType = 'org_admin' | 'team_manager' | 'hr_user' | 'custom_email'
export type DurationUnit = 'minutes' | 'hours'

export const SUPPORTED_ALERT_TYPES: readonly AlertRuleType[] = [
  'overtime_break',
  'inactivity',
  'restricted_website',
  'job_portal',
] as const

const MATCH_TYPES: readonly WebsiteMatchType[] = [
  'exact_domain',
  'domain_and_subdomains',
  'specific_url_path',
] as const

const RECIPIENT_TYPES: readonly RecipientType[] = [
  'org_admin',
  'team_manager',
  'hr_user',
  'custom_email',
] as const

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/

export interface AlertHelpers {
  db: AlertDbClient
  fail: (status: number, message: string) => never
  checked: <T>(result: { data: T; error: unknown }) => T
  adminAudit: (entry: {
    actor_user_id: string
    actor_email: string
    actor_role: string
    organization_id?: string | null
    action: string
    target_id?: string | null
    details?: string | null
    metadata?: Record<string, unknown>
  }) => Promise<void>
  emailTransport: EmailTransportFn | null
  scheduleBackground?: (promise: Promise<unknown>) => void
}

export interface AlertRuleRow {
  id: string
  organization_id: string
  name: string
  description: string | null
  rule_type: AlertRuleType
  scope_type: 'all_teams' | 'selected_teams'
  include_child_teams: boolean
  in_app_notification: boolean
  email_notification: boolean
  cooldown_minutes: number
  priority: number
  is_active: boolean
  max_duration_value: number | null
  duration_unit: DurationUnit | null
  grace_period_minutes: number
  use_shift_break_policy: boolean
  default_match_type: WebsiteMatchType | null
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
}

export interface AlertRuleWebsiteRow {
  id?: string
  rule_id: string
  organization_id: string
  website_name: string | null
  url_pattern: string
  match_type: WebsiteMatchType
}

export interface AlertRuleRecipientRow {
  id?: string
  rule_id: string
  organization_id: string
  recipient_type: RecipientType
  user_id: string | null
  email: string | null
}

export interface AlertRuleExceptionRow {
  id?: string
  rule_id: string
  organization_id: string
  user_id: string
  reason: string | null
}

export interface HydratedAlertRule extends AlertRuleRow {
  team_ids: string[]
  websites: AlertRuleWebsiteRow[]
  recipients: AlertRuleRecipientRow[]
  exception_user_ids: string[]
}

export interface NormalizedWebsitePattern {
  website_name: string | null
  url_pattern: string
  match_type: WebsiteMatchType
}

/**
 * Strips protocol, credentials, query strings, and fragments so no sensitive URL parameters are stored.
 */
export function sanitizeVisitedUrl(rawUrl: string): { host: string; path: string; canonical: string } | null {
  const trimmed = rawUrl.trim()
  if (!trimmed || /\s/.test(trimmed)) return null
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
    if (!host || !HOST_RE.test(host)) return null
    const cleanPath = parsed.pathname.replace(/\/+$/, '') || '/'
    const canonical = cleanPath === '/' ? `https://${host}` : `https://${host}${cleanPath}`
    return { host, path: cleanPath, canonical }
  } catch {
    return null
  }
}

export function normalizeWebsiteRuleEntry(
  rawUrl: string,
  matchTypeInput?: string | null,
  websiteNameInput?: string | null,
): NormalizedWebsitePattern | null {
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > 300) return null
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.username || parsed.password) return null
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '')
    if (!host || !HOST_RE.test(host) || host.length > 253) return null
    const rawPath = parsed.pathname.replace(/\/+$/, '')
    const hasPath = Boolean(rawPath && rawPath !== '/')
    let matchType: WebsiteMatchType =
      matchTypeInput && MATCH_TYPES.includes(matchTypeInput as WebsiteMatchType)
        ? (matchTypeInput as WebsiteMatchType)
        : (hasPath ? 'specific_url_path' : 'domain_and_subdomains')

    // When a URL explicitly contains a path (e.g. linkedin.com/jobs), honor path-level matching
    if (hasPath && matchType === 'domain_and_subdomains') {
      matchType = 'specific_url_path'
    } else if (matchType === 'specific_url_path' && !hasPath) {
      matchType = 'domain_and_subdomains'
    }
    const pattern = matchType === 'specific_url_path' ? `${host}${rawPath.toLowerCase()}` : host
    const name = typeof websiteNameInput === 'string' && websiteNameInput.trim()
      ? websiteNameInput.trim().slice(0, 120)
      : host.replace(/^www\./, '')
    return {
      website_name: name,
      url_pattern: pattern.slice(0, 300),
      match_type: matchType,
    }
  } catch {
    return null
  }
}

export function parseBulkWebsiteInput(
  rawInput: string,
  defaultMatchType: WebsiteMatchType = 'domain_and_subdomains',
): { valid: NormalizedWebsitePattern[]; invalid: string[] } {
  const tokens = rawInput
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const valid: NormalizedWebsitePattern[] = []
  const invalid: string[] = []
  const seen = new Set<string>()
  for (const token of tokens) {
    const norm = normalizeWebsiteRuleEntry(token, defaultMatchType)
    if (!norm) {
      invalid.push(token)
      continue
    }
    const key = `${norm.url_pattern}|${norm.match_type}`
    if (!seen.has(key)) {
      seen.add(key)
      valid.push(norm)
    }
  }
  return { valid, invalid }
}

/**
 * Matches a visited URL against a website alert rule pattern.
 * - exact_domain: matches domain (plus www.<domain> when pattern has no subdomain www) but NOT other subdomains.
 * - domain_and_subdomains: matches domain and any subdomain (e.g. m.facebook.com for facebook.com).
 * - specific_url_path: matches domain/subdomain AND path prefix segment boundary (e.g. linkedin.com/jobs matches /jobs and /jobs/view/123, not /feed or /jobs2).
 */
export function matchWebsitePattern(
  visited: { host: string; path: string },
  pattern: { url_pattern: string; match_type: WebsiteMatchType },
): boolean {
  const host = visited.host.toLowerCase()
  const visitedPath = visited.path.toLowerCase().replace(/\/+$/, '') || '/'

  const slashIdx = pattern.url_pattern.indexOf('/')
  const patternHost = (slashIdx >= 0 ? pattern.url_pattern.slice(0, slashIdx) : pattern.url_pattern).toLowerCase()
  const patternPath = slashIdx >= 0 ? pattern.url_pattern.slice(slashIdx).toLowerCase().replace(/\/+$/, '') : ''

  if (pattern.match_type === 'exact_domain') {
    const barePattern = patternHost.replace(/^www\./, '')
    if (patternHost.startsWith('www.')) {
      return host === patternHost
    }
    return host === barePattern || host === `www.${barePattern}`
  }

  const hostMatches =
    host === patternHost ||
    host.endsWith(`.${patternHost}`) ||
    (patternHost.startsWith('www.') && host === patternHost.slice(4))

  if (!hostMatches) return false

  if (pattern.match_type === 'domain_and_subdomains') {
    return true
  }

  // specific_url_path
  if (!patternPath || patternPath === '/') return true
  return visitedPath === patternPath || visitedPath.startsWith(`${patternPath}/`)
}

export function durationToSeconds(value: number | null | undefined, unit: DurationUnit | null | undefined): number {
  const n = Number(value ?? 0)
  if (!Number.isFinite(n) || n <= 0) return 0
  return unit === 'hours' ? Math.round(n * 3600) : Math.round(n * 60)
}

export function formatDurationHuman(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds))
  const h = Math.floor(safe / 3600)
  const m = Math.floor((safe % 3600) / 60)
  const s = safe % 60
  if (h > 0 && m > 0) return `${h}h ${m}m`
  if (h > 0) return `${h}h`
  if (m > 0) return `${m}m`
  return `${s}s`
}

export async function loadHydratedAlertRules(
  db: AlertDbClient,
  checked: <T>(res: { data: T; error: unknown }) => T,
  orgId: string,
  activeOnly = false,
): Promise<HydratedAlertRule[]> {
  let rulesQuery = db.from('alert_rules').select('*').eq('organization_id', orgId)
  if (activeOnly) rulesQuery = rulesQuery.eq('is_active', true)

  const rules = (checked(await rulesQuery.order('updated_at', { ascending: false })) ?? []) as AlertRuleRow[]
  if (rules.length === 0) return []

  const ruleIds = rules.map((r) => r.id)
  const scoped = <Q extends { in: (col: string, vals: string[]) => Q }>(q: Q) =>
    activeOnly ? q.in('rule_id', ruleIds) : q

  const [teamsRes, websitesRes, recipientsRes, exceptionsRes] = await Promise.all([
    scoped(db.from('alert_rule_teams').select('rule_id,team_id').eq('organization_id', orgId)),
    scoped(db.from('alert_rule_websites').select('*').eq('organization_id', orgId)),
    scoped(db.from('alert_rule_recipients').select('*').eq('organization_id', orgId)),
    scoped(db.from('alert_rule_exceptions').select('*').eq('organization_id', orgId)),
  ])

  const ruleTeams = (checked(teamsRes) ?? []) as Array<{ rule_id: string; team_id: string }>
  const ruleWebsites = (checked(websitesRes) ?? []) as AlertRuleWebsiteRow[]
  const ruleRecipients = (checked(recipientsRes) ?? []) as AlertRuleRecipientRow[]
  const ruleExceptions = (checked(exceptionsRes) ?? []) as AlertRuleExceptionRow[]

  const teamsMap = new Map<string, string[]>()
  for (const rt of ruleTeams) {
    const arr = teamsMap.get(rt.rule_id) ?? []
    arr.push(rt.team_id)
    teamsMap.set(rt.rule_id, arr)
  }
  const webMap = new Map<string, AlertRuleWebsiteRow[]>()
  for (const rw of ruleWebsites) {
    const arr = webMap.get(rw.rule_id) ?? []
    arr.push(rw)
    webMap.set(rw.rule_id, arr)
  }
  const recMap = new Map<string, AlertRuleRecipientRow[]>()
  for (const rr of ruleRecipients) {
    const arr = recMap.get(rr.rule_id) ?? []
    arr.push(rr)
    recMap.set(rr.rule_id, arr)
  }
  const excMap = new Map<string, string[]>()
  for (const re of ruleExceptions) {
    const arr = excMap.get(re.rule_id) ?? []
    arr.push(re.user_id)
    excMap.set(re.rule_id, arr)
  }

  return rules.map((r) => ({
    ...r,
    team_ids: teamsMap.get(r.id) ?? [],
    websites: webMap.get(r.id) ?? [],
    recipients: recMap.get(r.id) ?? [],
    exception_user_ids: excMap.get(r.id) ?? [],
  }))
}

export interface ResolvedRuleMatch {
  rule: HydratedAlertRule
  specificity: number // 0 = direct team, 1..N = ancestor depth, 1000 = organization-wide
  source: 'direct_team' | 'inherited_parent' | 'organization_wide'
}

/**
 * Computes rule applicability & specificity for an employee in `ctx`.
 * Specificity hierarchy:
 *  - 0: directly assigned team rule
 *  - 1..k: inherited parent team rule (only when include_child_teams = true)
 *  - 1000: organization-wide rule (scope_type = 'all_teams')
 * Unassigned employees (teamId === null) only receive organization-wide rules.
 */
export function resolveRuleSpecificityForTeam(
  rule: HydratedAlertRule,
  teamId: string | null,
  ctx: TeamHierarchyContext,
): { specificity: number; source: ResolvedRuleMatch['source'] } | null {
  if (rule.scope_type === 'all_teams') {
    return { specificity: 1000, source: 'organization_wide' }
  }
  if (!teamId) return null

  const assignedSet = new Set(rule.team_ids)
  const chain = getAncestorChain(ctx, teamId)
  if (chain.length === 0) return null

  if (assignedSet.has(chain[0].id)) {
    return { specificity: 0, source: 'direct_team' }
  }
  if (rule.include_child_teams) {
    for (let depth = 1; depth < chain.length; depth++) {
      if (assignedSet.has(chain[depth].id)) {
        return { specificity: depth, source: 'inherited_parent' }
      }
    }
  }
  return null
}

/**
 * Resolves applicable rules for a given employee & rule type, applying:
 * 1. Employee-specific exceptions (highest priority)
 * 2. Directly assigned team rules
 * 3. Inherited parent team rules (closest ancestor first)
 * 4. Organization-wide rules
 */
export function resolveApplicableRulesForEmployee(
  allActiveRules: HydratedAlertRule[],
  userId: string,
  teamId: string | null,
  ctx: TeamHierarchyContext,
  ruleType: AlertRuleType,
): { applicable: ResolvedRuleMatch[]; exempted: ResolvedRuleMatch[] } {
  const applicable: ResolvedRuleMatch[] = []
  const exempted: ResolvedRuleMatch[] = []

  for (const rule of allActiveRules) {
    if (!rule.is_active || rule.rule_type !== ruleType) continue
    const match = resolveRuleSpecificityForTeam(rule, teamId, ctx)
    if (!match) continue
    const entry: ResolvedRuleMatch = {
      rule,
      specificity: match.specificity,
      source: match.source,
    }
    if (rule.exception_user_ids.includes(userId)) {
      exempted.push(entry)
    } else {
      applicable.push(entry)
    }
  }

  const sortRules = (a: ResolvedRuleMatch, b: ResolvedRuleMatch) =>
    a.specificity - b.specificity ||
    (a.rule.priority ?? 100) - (b.rule.priority ?? 100) ||
    String(b.rule.updated_at).localeCompare(String(a.rule.updated_at)) ||
    a.rule.id.localeCompare(b.rule.id)

  applicable.sort(sortRules)
  exempted.sort(sortRules)
  return { applicable, exempted }
}

/**
 * For threshold rules (overtime_break, inactivity):
 * If an employee has an exception at a higher (or equal) specificity tier than the winning rule,
 * the exception suppresses the rule; otherwise the most specific + highest-priority rule wins.
 */
export function selectWinningThresholdRule(
  allActiveRules: HydratedAlertRule[],
  userId: string,
  teamId: string | null,
  ctx: TeamHierarchyContext,
  ruleType: 'overtime_break' | 'inactivity',
): ResolvedRuleMatch | null {
  const { applicable, exempted } = resolveApplicableRulesForEmployee(allActiveRules, userId, teamId, ctx, ruleType)
  if (applicable.length === 0) return null
  const best = applicable[0]
  // If a higher-specificity (or equal specificity + higher/equal priority) rule explicitly exempts this employee, honor the exception
  const overriddenByException = exempted.some(
    (ex) =>
      ex.specificity < best.specificity ||
      (ex.specificity === best.specificity && (ex.rule.priority ?? 100) <= (best.rule.priority ?? 100)),
  )
  if (overriddenByException) return null
  return best
}

/**
 * Checks whether an active threshold rule conflicts ambiguously with another active rule
 * at the same specificity tier and same priority on any team in the organization.
 */
export function detectThresholdRuleConflict(
  candidate: {
    id?: string | null
    rule_type: AlertRuleType
    scope_type: 'all_teams' | 'selected_teams'
    include_child_teams: boolean
    team_ids: string[]
    priority: number
    is_active: boolean
  },
  existingRules: HydratedAlertRule[],
  ctx: TeamHierarchyContext,
): string | null {
  if (!candidate.is_active) return null
  if (candidate.rule_type !== 'overtime_break' && candidate.rule_type !== 'inactivity') return null

  const candidateAsRule = {
    ...candidate,
    id: candidate.id || '__candidate__',
  } as HydratedAlertRule

  for (const other of existingRules) {
    if (!other.is_active || other.rule_type !== candidate.rule_type) continue
    if (candidate.id && other.id === candidate.id) continue
    if ((other.priority ?? 100) !== candidate.priority) continue

    // Check organization-wide collision
    if (candidate.scope_type === 'all_teams' && other.scope_type === 'all_teams') {
      return `Conflicts with active organization-wide rule "${other.name}" at the same priority (${candidate.priority}). Set a distinct rule priority or deactivate one rule.`
    }

    // Check every team in org to see if both rules hit the exact same specificity tier on that team
    for (const team of ctx.teams) {
      const m1 = resolveRuleSpecificityForTeam(candidateAsRule, team.id, ctx)
      const m2 = resolveRuleSpecificityForTeam(other, team.id, ctx)
      if (m1 && m2 && m1.specificity === m2.specificity) {
        return `Conflicts with active rule "${other.name}" on team "${team.name}" at the same specificity and priority (${candidate.priority}). Set a distinct rule priority to resolve ambiguity.`
      }
    }
  }
  return null
}

/**
 * Resolves authorized email recipients strictly within `orgId` and sends alert emails
 * with cooldown checks, duplicate prevention, and retry handling.
 */
export async function dispatchAlertNotifications(
  h: Pick<AlertHelpers, 'db' | 'checked' | 'emailTransport'>,
  params: {
    orgId: string
    orgName: string
    timeZone: string
    alertLogId: string
    rule: HydratedAlertRule
    employee: { user_id: string; name: string; email: string; employee_code?: string | null }
    teamId: string | null
    teamName: string
    ctx: TeamHierarchyContext
    triggeredAtIso: string
    details: string
    durationLabel?: string | null
  },
): Promise<{ status: 'sent' | 'partial' | 'failed' | 'skipped' | 'in_app_only'; sentCount: number }> {
  const { db, checked, emailTransport } = h
  const { orgId, orgName, timeZone, alertLogId, rule, employee, teamId, teamName, ctx, triggeredAtIso, details, durationLabel } = params

  if (!rule.email_notification) {
    const nextStatus = rule.in_app_notification ? 'in_app_only' : 'skipped'
    await db.from('alert_logs').update({ notification_status: nextStatus, updated_at: new Date().toISOString() })
      .eq('id', alertLogId).eq('organization_id', orgId)
    return { status: nextStatus, sentCount: 0 }
  }

  // Load organization users and check ONLY custom email candidates against other organizations
  const customEmailCandidates = [
    ...new Set(
      rule.recipients
        .filter((r) => r.recipient_type === 'custom_email' && r.email)
        .map((r) => String(r.email).trim().toLowerCase())
        .filter((e) => EMAIL_RE.test(e)),
    ),
  ]
  const [orgUsersRes, crossOrgMatchesRes] = await Promise.all([
    db.from('approved_users')
      .select('user_id,name,email,role,status,is_hr,organization_id')
      .eq('organization_id', orgId),
    customEmailCandidates.length > 0
      ? db.from('approved_users')
        .select('email')
        .in('email', customEmailCandidates)
        .neq('organization_id', orgId)
      : Promise.resolve({ data: [], error: null }),
  ])

  const orgUsers = (checked(orgUsersRes) ?? []) as Array<{
    user_id: string
    name: string
    email: string
    role: string
    status: string
    is_hr?: boolean
    organization_id: string
  }>
  const crossOrgMatches = (checked(crossOrgMatchesRes) ?? []) as Array<{ email: string }>

  const orgUserById = new Map(orgUsers.map((u) => [u.user_id, u]))
  const otherOrgEmails = new Set(
    crossOrgMatches.map((u) => String(u.email).trim().toLowerCase()),
  )

  const resolvedMap = new Map<string, { email: string; recipientType: RecipientType }>()
  const addRecipient = (email: string | null | undefined, recipientType: RecipientType) => {
    if (!email) return
    const norm = email.trim().toLowerCase()
    if (!EMAIL_RE.test(norm)) return
    // Security guard: NEVER send alert data to an email belonging to another organization
    if (otherOrgEmails.has(norm)) return
    if (!resolvedMap.has(norm)) {
      resolvedMap.set(norm, { email: norm, recipientType })
    }
  }

  for (const rec of rule.recipients) {
    if (rec.recipient_type === 'org_admin') {
      if (rec.user_id) {
        const u = orgUserById.get(rec.user_id)
        if (u && u.status === 'active' && u.role === 'admin') addRecipient(u.email, 'org_admin')
      } else {
        for (const u of orgUsers) {
          if (u.status === 'active' && u.role === 'admin') addRecipient(u.email, 'org_admin')
        }
      }
    } else if (rec.recipient_type === 'team_manager') {
      if (teamId) {
        const chain = getAncestorChain(ctx, teamId)
        for (const node of chain) {
          if (node.manager_user_id) {
            const mgr = orgUserById.get(node.manager_user_id)
            if (mgr && mgr.status === 'active') {
              addRecipient(mgr.email, 'team_manager')
              break
            }
          }
        }
      }
    } else if (rec.recipient_type === 'hr_user') {
      if (rec.user_id) {
        const u = orgUserById.get(rec.user_id)
        if (u && u.status === 'active' && u.is_hr === true) addRecipient(u.email, 'hr_user')
      } else {
        for (const u of orgUsers) {
          if (u.status === 'active' && u.is_hr === true) addRecipient(u.email, 'hr_user')
        }
      }
    } else if (rec.recipient_type === 'custom_email') {
      addRecipient(rec.email, 'custom_email')
    }
  }

  const recipients = [...resolvedMap.values()]
  if (recipients.length === 0) {
    const nextStatus = rule.in_app_notification ? 'in_app_only' : 'skipped'
    await db.from('alert_logs').update({ notification_status: nextStatus, updated_at: new Date().toISOString() })
      .eq('id', alertLogId).eq('organization_id', orgId)
    return { status: nextStatus, sentCount: 0 }
  }

  const cooldownMinutes = Math.max(0, Number(rule.cooldown_minutes ?? 30))
  const cooldownCutoffIso = cooldownMinutes > 0
    ? new Date(Date.now() - cooldownMinutes * 60_000).toISOString()
    : null

  // Check both 'queued' and 'sent' inside the cooldown window to prevent concurrent bypass
  const recentSentRes = cooldownCutoffIso
    ? await db.from('alert_notification_logs')
      .select('recipient_email,sent_at,created_at,status')
      .eq('organization_id', orgId)
      .eq('rule_id', rule.id)
      .eq('user_id', employee.user_id)
      .in('status', ['queued', 'sent'])
      .gte('created_at', cooldownCutoffIso)
    : { data: [], error: null }
  const recentSentEmails = new Set(
    ((checked(recentSentRes) ?? []) as Array<{ recipient_email: string; sent_at?: string | null; created_at?: string | null; status: string }>)
      .filter((r) => {
        if (!cooldownCutoffIso) return false
        const refTs = r.status === 'sent' ? (r.sent_at ?? r.created_at) : r.created_at
        return Boolean(refTs && refTs >= cooldownCutoffIso)
      })
      .map((r) => String(r.recipient_email).trim().toLowerCase()),
  )

  let sentCount = 0
  let failedCount = 0
  let skippedCount = 0

  const processRecipient = async (target: { email: string; recipientType: RecipientType }) => {
    const emailPayload = buildAlertEmailContent({
      to: target.email,
      organizationName: orgName,
      employeeName: employee.name,
      employeeId: employee.employee_code || employee.user_id,
      teamName,
      ruleName: rule.name,
      alertType: rule.rule_type,
      triggeredAtIso,
      timeZone,
      details,
      durationLabel,
    })

    const nowIso = new Date().toISOString()
    if (recentSentEmails.has(target.email)) {
      const skipRes = await db.from('alert_notification_logs').insert({
        organization_id: orgId,
        alert_log_id: alertLogId,
        rule_id: rule.id,
        user_id: employee.user_id,
        channel: 'email',
        recipient_email: target.email,
        recipient_type: target.recipientType,
        status: 'skipped_cooldown',
        attempt_count: 0,
        subject: emailPayload.subject,
        last_error: `Suppressed by ${cooldownMinutes}-minute notification cooldown`,
        updated_at: nowIso,
      })
      if (skipRes.error && skipRes.error.code !== '23505') {
        console.error('Failed to insert skipped_cooldown log')
      }
      skippedCount++
      return
    }

    // Reserve recipient row first (unique index on alert_log_id + channel + lower(recipient_email) deduplicates atomically)
    const logInsert = await db.from('alert_notification_logs').insert({
      organization_id: orgId,
      alert_log_id: alertLogId,
      rule_id: rule.id,
      user_id: employee.user_id,
      channel: 'email',
      recipient_email: target.email,
      recipient_type: target.recipientType,
      status: 'queued',
      attempt_count: 0,
      subject: emailPayload.subject,
      updated_at: nowIso,
    }).select('id').maybeSingle()

    if (logInsert.error?.code === '23505') {
      skippedCount++
      return
    }
    const notifRow = checked(logInsert)
    recentSentEmails.add(target.email)
    const sendResult = await sendAlertEmailWithRetry(emailPayload, emailTransport)
    const finishedAt = new Date().toISOString()

    if (notifRow?.id) {
      await db.from('alert_notification_logs').update({
        status: sendResult.status,
        attempt_count: sendResult.attempts,
        provider_message_id: sendResult.providerMessageId ?? null,
        last_error: sendResult.error ?? null,
        sent_at: sendResult.status === 'sent' ? finishedAt : null,
        updated_at: finishedAt,
      }).eq('id', notifRow.id).eq('organization_id', orgId)
    }

    if (sendResult.status === 'sent') {
      sentCount++
    } else if (sendResult.status === 'failed') {
      failedCount++
    } else {
      skippedCount++
    }
  }

  // Send notifications in bounded concurrent batches of 5 instead of serial N+1 loops
  const BATCH_SIZE = 5
  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE)
    const results = await Promise.allSettled(batch.map((target) => processRecipient(target)))
    for (const r of results) {
      if (r.status === 'rejected') failedCount++
    }
  }

  let finalStatus: 'sent' | 'partial' | 'failed' | 'skipped' | 'in_app_only'
  if (sentCount > 0 && failedCount === 0) finalStatus = 'sent'
  else if (sentCount > 0 && failedCount > 0) finalStatus = 'partial'
  else if (failedCount > 0) finalStatus = 'failed'
  else if (skippedCount > 0) finalStatus = 'skipped'
  else finalStatus = rule.in_app_notification ? 'in_app_only' : 'skipped'

  await db.from('alert_logs').update({
    notification_status: finalStatus,
    updated_at: new Date().toISOString(),
  }).eq('id', alertLogId).eq('organization_id', orgId)

  return { status: finalStatus, sentCount }
}

/**
 * Helper to create or update an alert log (atomic deduplication via session_key).
 * If an alert for `session_key` already exists, updates its duration/details WITHOUT re-triggering emails.
 */
async function upsertAlertLogAndNotify(
  h: Pick<AlertHelpers, 'db' | 'checked' | 'emailTransport' | 'scheduleBackground'>,
  params: {
    orgId: string
    orgName: string
    timeZone: string
    localDate: string
    rule: HydratedAlertRule
    employee: { user_id: string; name: string; email: string; employee_code?: string | null }
    teamId: string | null
    teamName: string
    ctx: TeamHierarchyContext
    sessionKey: string
    triggeredAtIso: string
    title: string
    details: string
    matchedUrl?: string | null
    matchedDomain?: string | null
    appName?: string | null
    durationSeconds?: number | null
    allowedSeconds?: number | null
    exceededSeconds?: number | null
    metadata?: Record<string, unknown>
    updateExistingOnResume?: boolean
  },
): Promise<{ alertId: string; created: boolean }> {
  const { db, checked, scheduleBackground } = h
  const existing = checked(
    await db.from('alert_logs')
      .select('id,duration_seconds,exceeded_seconds,details')
      .eq('organization_id', params.orgId)
      .eq('session_key', params.sessionKey)
      .maybeSingle(),
  )

  const nowIso = new Date().toISOString()
  if (existing) {
    if (params.updateExistingOnResume) {
      await db.from('alert_logs').update({
        details: params.details,
        duration_seconds: params.durationSeconds ?? existing.duration_seconds,
        allowed_seconds: params.allowedSeconds ?? null,
        exceeded_seconds: params.exceededSeconds ?? existing.exceeded_seconds,
        metadata: params.metadata ?? {},
        updated_at: nowIso,
      }).eq('id', existing.id).eq('organization_id', params.orgId)
    }
    return { alertId: existing.id, created: false }
  }

  const eventClassification = params.rule.rule_type === 'job_portal' ? 'policy_event' : 'policy_alert'
  const initialNotifStatus = params.rule.email_notification
    ? 'pending'
    : (params.rule.in_app_notification ? 'in_app_only' : 'skipped')

  const insertRes = await db.from('alert_logs').insert({
    organization_id: params.orgId,
    rule_id: params.rule.id,
    rule_name_snapshot: params.rule.name,
    rule_type: params.rule.rule_type,
    event_classification: eventClassification,
    user_id: params.employee.user_id,
    employee_name_snapshot: params.employee.name,
    employee_email_snapshot: params.employee.email,
    employee_code_snapshot: params.employee.employee_code ?? null,
    team_id: params.teamId,
    team_name_snapshot: params.teamName,
    local_date: params.localDate,
    triggered_at: params.triggeredAtIso,
    session_key: params.sessionKey,
    title: params.title,
    details: params.details,
    matched_url: params.matchedUrl ?? null,
    matched_domain: params.matchedDomain ?? null,
    app_name: params.appName ?? null,
    duration_seconds: params.durationSeconds ?? null,
    allowed_seconds: params.allowedSeconds ?? null,
    exceeded_seconds: params.exceededSeconds ?? null,
    notification_status: initialNotifStatus,
    review_status: 'open',
    metadata: params.metadata ?? {},
    updated_at: nowIso,
  }).select('id').maybeSingle()

  if (insertRes.error?.code === '23505') {
    const raced = checked(
      await db.from('alert_logs')
        .select('id')
        .eq('organization_id', params.orgId)
        .eq('session_key', params.sessionKey)
        .maybeSingle(),
    )
    return { alertId: raced?.id ?? '', created: false }
  }

  const createdRow = checked(insertRes)
  const alertId = createdRow?.id as string

  const durationLabel = params.durationSeconds != null
    ? params.allowedSeconds != null && params.exceededSeconds != null
      ? `Actual ${formatDurationHuman(params.durationSeconds)} (Allowed ${formatDurationHuman(params.allowedSeconds)}, Exceeded ${formatDurationHuman(params.exceededSeconds)})`
      : formatDurationHuman(params.durationSeconds)
    : null

  const dispatchPromise = dispatchAlertNotifications(h, {
    orgId: params.orgId,
    orgName: params.orgName,
    timeZone: params.timeZone,
    alertLogId: alertId,
    rule: params.rule,
    employee: params.employee,
    teamId: params.teamId,
    teamName: params.teamName,
    ctx: params.ctx,
    triggeredAtIso: params.triggeredAtIso,
    details: params.details,
    durationLabel,
  }).catch((err) => {
    console.error('Alert email dispatch failed:', err instanceof Error ? err.message : 'unknown')
  })

  if (scheduleBackground) {
    scheduleBackground(dispatchPromise)
  } else {
    await dispatchPromise
  }

  return { alertId, created: true }
}

/**
 * Evaluates overtime break rules for a specific employee on `localDate`.
 * Called from both `desktop_sync` and `employee_end_break`.
 * Generates ONE alert per continuous break session and updates its duration when the employee resumes work.
 */
export async function evaluateOvertimeBreakAlerts(
  h: Pick<AlertHelpers, 'db' | 'checked' | 'emailTransport' | 'scheduleBackground'>,
  params: {
    orgId: string
    userId: string
    localDate: string
    nowIso?: string
    preloaded?: {
      ctx: TeamHierarchyContext
      activeRules: HydratedAlertRule[]
      employee: { user_id: string; name: string; email: string; employee_code?: string | null; status: string }
      orgName: string
      ws: Record<string, unknown> | null
      attendanceRecord: { id: string } | null
    }
  },
): Promise<void> {
  const { db, checked } = h
  const { orgId, userId, localDate } = params
  const nowIso = params.nowIso ?? new Date().toISOString()

  let ctx: TeamHierarchyContext
  let activeRules: HydratedAlertRule[]
  let employee: { user_id: string; name: string; email: string; employee_code?: string | null; status: string } | null
  let orgName: string
  let ws: Record<string, unknown> | null
  let attendanceRecord: { id: string } | null

  if (params.preloaded) {
    ({ ctx, activeRules, employee, orgName, ws, attendanceRecord } = params.preloaded)
  } else {
    const [loadedCtx, loadedRules, empRes, orgRes, wsRes, attRes] = await Promise.all([
      loadTeamHierarchy(db, checked, orgId),
      loadHydratedAlertRules(db, checked, orgId, true),
      db.from('approved_users')
        .select('user_id,name,email,employee_code,status,role,organization_id')
        .eq('user_id', userId)
        .eq('organization_id', orgId)
        .maybeSingle(),
      db.from('organizations').select('id,name').eq('id', orgId).maybeSingle(),
      db.from('workspace_settings').select('*').eq('organization_id', orgId).maybeSingle(),
      db.from('attendance_records')
        .select('*')
        .eq('organization_id', orgId)
        .eq('user_id', userId)
        .eq('attendance_date', localDate)
        .maybeSingle(),
    ])
    ctx = loadedCtx
    activeRules = loadedRules
    employee = checked(empRes)
    orgName = checked(orgRes)?.name || 'Organization'
    ws = checked(wsRes)
    attendanceRecord = checked(attRes)
  }

  if (!employee || employee.status !== 'active') return
  const timeZone = (typeof ws?.timezone === 'string' && ws.timezone) || 'Asia/Kolkata'

  const teamId = ctx.memberTeamByUserId.get(userId) ?? null
  const teamName = teamId ? ctx.teamById.get(teamId)?.name ?? 'Unassigned' : 'Unassigned'
  const effectiveTracking = resolveEffectiveTeamTrackingSettings(ctx, teamId, ws)
  if (!effectiveTracking.alert_monitoring || !effectiveTracking.break_tracking) return

  const winning = selectWinningThresholdRule(activeRules, userId, teamId, ctx, 'overtime_break')
  if (!winning) return
  const rule = winning.rule

  if (!attendanceRecord) return

  const breaks = (checked(
    await db.from('break_sessions')
      .select('*')
      .eq('organization_id', orgId)
      .eq('attendance_record_id', attendanceRecord.id)
      .order('start_at', { ascending: true }),
  ) ?? []) as Array<{
    id: string
    break_type_name: string
    allowed_minutes: number
    start_at: string
    end_at: string | null
    duration_minutes: number
  }>

  if (breaks.length === 0) return

  let shiftBreakMinutes: number | null = null
  if (rule.use_shift_break_policy) {
    const shift = await resolveEmployeeShift({ db, checked }, orgId, userId, localDate, ctx)
    if (shift && Number(shift.break_duration_minutes) > 0) {
      shiftBreakMinutes = Number(shift.break_duration_minutes)
    }
  }

  const ruleBaseSeconds = durationToSeconds(rule.max_duration_value, rule.duration_unit)
  const graceSeconds = Math.max(0, Number(rule.grace_period_minutes ?? 0)) * 60

  for (const brk of breaks) {
    const baseAllowedSeconds =
      rule.use_shift_break_policy && shiftBreakMinutes !== null
        ? shiftBreakMinutes * 60
        : ruleBaseSeconds > 0
          ? ruleBaseSeconds
          : Math.max(0, Number(brk.allowed_minutes ?? 30)) * 60

    if (baseAllowedSeconds <= 0) continue

    const effectiveThresholdSeconds = baseAllowedSeconds + graceSeconds
    const endIso = brk.end_at ?? nowIso
    const actualSeconds = diffSeconds(brk.start_at, endIso)
    if (actualSeconds <= effectiveThresholdSeconds) continue

    const exceededSeconds = Math.max(1, actualSeconds - baseAllowedSeconds)
    const statusLabel = brk.end_at ? 'Resumed work' : 'Break ongoing'
    const details = `${brk.break_type_name || 'Break'} • Allowed: ${formatDurationHuman(baseAllowedSeconds)}${graceSeconds > 0 ? ` (+${formatDurationHuman(graceSeconds)} grace)` : ''} • Actual: ${formatDurationHuman(actualSeconds)} • Exceeded: ${formatDurationHuman(exceededSeconds)} (${statusLabel})`

    await upsertAlertLogAndNotify(h, {
      orgId,
      orgName,
      timeZone,
      localDate,
      rule,
      employee,
      teamId,
      teamName,
      ctx,
      sessionKey: `overtime_break:${userId}:${brk.id}`,
      triggeredAtIso: brk.end_at ?? nowIso,
      title: `Overtime Break: ${formatDurationHuman(exceededSeconds)} exceeded`,
      details,
      durationSeconds: actualSeconds,
      allowedSeconds: baseAllowedSeconds,
      exceededSeconds,
      metadata: {
        break_session_id: brk.id,
        break_type_name: brk.break_type_name,
        break_start_at: brk.start_at,
        break_end_at: brk.end_at,
        grace_seconds: graceSeconds,
        used_shift_break_policy: rule.use_shift_break_policy && shiftBreakMinutes !== null,
      },
      updateExistingOnResume: true,
    })
  }
}

/**
 * Evaluates all applicable team-based alert rules (Inactivity, Restricted Website, Job Portal, Overtime Break)
 * when desktop activity events arrive on `desktop_sync`.
 */
export async function evaluateDesktopSyncAlerts(
  h: Pick<AlertHelpers, 'db' | 'checked' | 'emailTransport' | 'scheduleBackground'>,
  params: {
    orgId: string
    userId: string
    localDate: string
    status: string
    historical: boolean
    explicitCheckout: boolean
    legacyCheckout: boolean
    segments: Array<{
      id: string
      type: string
      start_at: string
      end_at: string | null
      duration_seconds: number
      reason: string | null
    }>
    applicationLogs: Array<{
      id: string
      window_start: string
      window_end: string
      app_name: string
      window_title: string | null
      url: string | null
      duration_seconds: number
    }>
    nowIso?: string
  },
): Promise<void> {
  const { db, checked } = h
  const { orgId, userId, localDate, status, historical, explicitCheckout, legacyCheckout } = params
  const nowIso = params.nowIso ?? new Date().toISOString()

  // Step 1: Identify employee, organization, team hierarchy, and active alert rules
  const [ctx, activeRules, empRes, orgRes, wsRes, attSettingsRes, attRecordRes, holidayRes, leaveRes] = await Promise.all([
    loadTeamHierarchy(db, checked, orgId),
    loadHydratedAlertRules(db, checked, orgId, true),
    db.from('approved_users')
      .select('user_id,name,email,employee_code,status,role,organization_id')
      .eq('user_id', userId)
      .eq('organization_id', orgId)
      .maybeSingle(),
    db.from('organizations').select('id,name').eq('id', orgId).maybeSingle(),
    db.from('workspace_settings').select('*').eq('organization_id', orgId).maybeSingle(),
    db.from('organization_attendance_settings').select('*').eq('organization_id', orgId).maybeSingle(),
    db.from('attendance_records')
      .select('*')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .eq('attendance_date', localDate)
      .maybeSingle(),
    db.from('organization_holidays')
      .select('id')
      .eq('organization_id', orgId)
      .eq('holiday_date', localDate)
      .maybeSingle(),
    db.from('leave_requests')
      .select('id,is_half_day')
      .eq('organization_id', orgId)
      .eq('user_id', userId)
      .eq('status', 'approved')
      .lte('from_date', localDate)
      .gte('to_date', localDate)
      .maybeSingle(),
  ])

  const employee = checked(empRes)
  if (!employee || employee.status !== 'active') return
  if (activeRules.length === 0) return

  const orgName = checked(orgRes)?.name || 'Organization'
  const ws = checked(wsRes)
  const attSettings = checked(attSettingsRes)
  const timeZone = ws?.timezone || attSettings?.timezone || 'Asia/Kolkata'
  const teamId = ctx.memberTeamByUserId.get(userId) ?? null
  const teamName = teamId ? ctx.teamById.get(teamId)?.name ?? 'Unassigned' : 'Unassigned'

  // Check effective team tracking settings
  const effectiveTracking = resolveEffectiveTeamTrackingSettings(ctx, teamId, ws)
  if (!effectiveTracking.alert_monitoring) return

  const attendanceRecord = checked(attRecordRes)
  const isHoliday = Boolean(checked(holidayRes))
  const approvedLeave = checked(leaveRes)
  const isFullDayLeave = Boolean(approvedLeave && !approvedLeave.is_half_day)

  // Always check Overtime Break alerts reusing preloaded hierarchy/rules/org context
  if (effectiveTracking.break_tracking) {
    await evaluateOvertimeBreakAlerts(h, {
      orgId,
      userId,
      localDate,
      nowIso,
      preloaded: { ctx, activeRules, employee, orgName, ws, attendanceRecord },
    })
  }

  // Step 2: Verify employee has an authorized active working session (not on full-day leave)
  const isCheckedIn = Boolean(attendanceRecord?.check_in_at)
  const checkedOutAtMs = attendanceRecord?.check_out_at ? Date.parse(attendanceRecord.check_out_at) : null
  const isCurrentlyCheckedOut = explicitCheckout || legacyCheckout || (!historical && status === 'idle')

  // --- INACTIVITY EVALUATION ---
  if (
    effectiveTracking.inactivity_tracking &&
    !isFullDayLeave &&
    !isHoliday &&
    isCheckedIn &&
    status !== 'paused_manual'
  ) {
    const inactivityWin = selectWinningThresholdRule(activeRules, userId, teamId, ctx, 'inactivity')
    if (inactivityWin) {
      const rule = inactivityWin.rule
      const thresholdSeconds = durationToSeconds(rule.max_duration_value, rule.duration_unit)
      if (thresholdSeconds > 0) {
        const shift = await resolveEmployeeShift({ db, checked }, orgId, userId, localDate, ctx)
        const workingDays: string[] = (shift?.working_days ?? ws?.working_days ?? ['mon', 'tue', 'wed', 'thu', 'fri'])
          .map((d: string) => d.toLowerCase())
        const weekdayIdx = new Date(`${localDate}T00:00:00Z`).getUTCDay()
        const weekdayName = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][weekdayIdx]
        const weeklyOffs: string[] = (attSettings?.weekly_offs ?? []).map((d: string) => d.toLowerCase())
        const isWorkingDay = workingDays.includes(weekdayName) && !weeklyOffs.includes(weekdayName)

        const startTime = shift?.start_time ?? ws?.working_hours_start ?? '09:00'
        const endTime = shift?.end_time ?? ws?.working_hours_end ?? '18:00'
        const enforceHours = ws?.enforce_working_hours === true || Boolean(shift)
        const window = buildShiftWindow(localDate, startTime, endTime, timeZone)
        const workStartMs = Date.parse(window.scheduledStartAt)
        const workEndMs = Date.parse(window.scheduledEndAt)

        const breaks = attendanceRecord
          ? ((checked(
            await db.from('break_sessions')
              .select('start_at,end_at')
              .eq('organization_id', orgId)
              .eq('attendance_record_id', attendanceRecord.id),
          ) ?? []) as Array<{ start_at: string; end_at: string | null }>)
          : []
        const hasOpenBreak = breaks.some((b) => !b.end_at)

        const checkInMs = Date.parse(attendanceRecord.check_in_at)
        const idleSegments = params.segments.filter((s) => s.type === 'idle')

        if (isWorkingDay && !hasOpenBreak) {
          for (const seg of idleSegments) {
            // Do not generate inactivity alerts after checkout for an open segment
            if (!seg.end_at && isCurrentlyCheckedOut) continue
            const segStartMs = Date.parse(seg.start_at)
            const segEndMs = seg.end_at ? Date.parse(seg.end_at) : Date.parse(nowIso)
            if (!Number.isFinite(segStartMs) || !Number.isFinite(segEndMs) || segEndMs <= segStartMs) continue

            // Guard: before check-in or after check-out
            if (Number.isFinite(checkInMs) && segStartMs < checkInMs - 60_000) continue
            if (checkedOutAtMs !== null && segStartMs >= checkedOutAtMs) continue

            // Guard: outside authorized working hours (when shift / working hours configured)
            if (enforceHours && Number.isFinite(workStartMs) && Number.isFinite(workEndMs)) {
              if (segEndMs <= workStartMs || segStartMs >= workEndMs) continue
            }

            // Guard: overlapping any approved break session
            const overlapsBreak = breaks.some((b) => {
              const bs = Date.parse(b.start_at)
              const be = b.end_at ? Date.parse(b.end_at) : Date.parse(nowIso)
              return segStartMs < be && segEndMs > bs
            })
            if (overlapsBreak) continue

            const actualSeconds = Math.max(seg.duration_seconds || 0, Math.floor((segEndMs - segStartMs) / 1000))
            if (actualSeconds < thresholdSeconds) continue

            const exceededSeconds = Math.max(0, actualSeconds - thresholdSeconds)
            const stateNote = seg.end_at ? 'Activity resumed' : 'Currently inactive'
            const details = `No keyboard or mouse activity for ${formatDurationHuman(actualSeconds)} • Threshold: ${formatDurationHuman(thresholdSeconds)} (${stateNote})`

            await upsertAlertLogAndNotify(h, {
              orgId,
              orgName,
              timeZone,
              localDate,
              rule,
              employee,
              teamId,
              teamName,
              ctx,
              sessionKey: `inactivity:${userId}:${seg.id}`,
              triggeredAtIso: seg.start_at,
              title: `Inactivity Alert: ${formatDurationHuman(actualSeconds)} idle`,
              details,
              durationSeconds: actualSeconds,
              allowedSeconds: thresholdSeconds,
              exceededSeconds,
              metadata: {
                segment_id: seg.id,
                idle_start_at: seg.start_at,
                idle_end_at: seg.end_at,
              },
              updateExistingOnResume: true,
            })
          }
        }
      }
    }
  }

  // --- RESTRICTED WEBSITE & JOB PORTAL EVALUATION ---
  if (
    effectiveTracking.website_tracking &&
    !isFullDayLeave &&
    params.applicationLogs.length > 0 &&
    (isCheckedIn || status === 'monitoring')
  ) {
    const restrictedResolved = resolveApplicableRulesForEmployee(activeRules, userId, teamId, ctx, 'restricted_website')
    const jobPortalResolved = resolveApplicableRulesForEmployee(activeRules, userId, teamId, ctx, 'job_portal')

    if (restrictedResolved.applicable.length === 0 && jobPortalResolved.applicable.length === 0) {
      return
    }

    const findWinningWebsiteMatch = (
      visited: { host: string; path: string; canonical: string },
      resolved: { applicable: ResolvedRuleMatch[]; exempted: ResolvedRuleMatch[] },
    ): { match: ResolvedRuleMatch; pattern: AlertRuleWebsiteRow } | null => {
      for (const candidate of resolved.applicable) {
        for (const pattern of candidate.rule.websites) {
          if (!matchWebsitePattern(visited, pattern)) continue
          // Check if an explicit higher-priority (more specific or same-specificity higher-priority) exception rule covers this URL
          const suppressedByHigherException = resolved.exempted.some(
            (ex) =>
              (ex.specificity < candidate.specificity ||
                (ex.specificity === candidate.specificity &&
                  (ex.rule.priority ?? 100) <= (candidate.rule.priority ?? 100))) &&
              ex.rule.websites.some((ep) => matchWebsitePattern(visited, ep)),
          )
          if (suppressedByHigherException) continue
          return { match: candidate, pattern }
        }
      }
      return null
    }

    for (const log of params.applicationLogs) {
      if (!log.url) continue
      const visited = sanitizeVisitedUrl(log.url)
      if (!visited) continue

      // Evaluate both website categories and prevent duplicate alerts if multiple rules match the same URL visit
      const restrictedHit = findWinningWebsiteMatch(visited, restrictedResolved)
      const jobPortalHit = findWinningWebsiteMatch(visited, jobPortalResolved)

      let winner: { match: ResolvedRuleMatch; pattern: AlertRuleWebsiteRow } | null = null
      if (restrictedHit && jobPortalHit) {
        // Pick the higher-specificity / higher-priority matching rule so only ONE alert is generated per visit
        const cmp =
          restrictedHit.match.specificity - jobPortalHit.match.specificity ||
          (restrictedHit.match.rule.priority ?? 100) - (jobPortalHit.match.rule.priority ?? 100)
        winner = cmp <= 0 ? restrictedHit : jobPortalHit
      } else {
        winner = restrictedHit ?? jobPortalHit
      }

      if (!winner) continue

      const rule = winner.match.rule
      const isJobPortal = rule.rule_type === 'job_portal'
      const siteLabel = winner.pattern.website_name || visited.host
      const details = isJobPortal
        ? `Job portal access recorded (policy event): ${visited.canonical} via ${log.app_name} (matched ${winner.pattern.url_pattern})`
        : `Restricted website accessed: ${visited.canonical} via ${log.app_name} (matched ${winner.pattern.url_pattern})`

      await upsertAlertLogAndNotify(h, {
        orgId,
        orgName,
        timeZone,
        localDate,
        rule,
        employee,
        teamId,
        teamName,
        ctx,
        sessionKey: `${rule.rule_type}:${userId}:${localDate}:${winner.pattern.url_pattern}:${log.window_start}`,
        triggeredAtIso: log.window_start,
        title: isJobPortal ? `Job Portal Access: ${siteLabel}` : `Restricted Website: ${siteLabel}`,
        details,
        matchedUrl: visited.canonical,
        matchedDomain: visited.host,
        appName: log.app_name,
        durationSeconds: log.duration_seconds > 0 ? log.duration_seconds : null,
        metadata: {
          matched_pattern: winner.pattern.url_pattern,
          match_type: winner.pattern.match_type,
          website_name: siteLabel,
          classification: isJobPortal ? 'policy_event' : 'policy_alert',
        },
        updateExistingOnResume: true,
      })
    }
  }
}

export async function handleAlertAction(
  action: string,
  body: Record<string, unknown>,
  actor: TeamActor,
  orgId: string,
  h: AlertHelpers,
): Promise<Record<string, unknown> | undefined> {
  const { db, fail, checked, adminAudit } = h

  if (
    action !== 'alerts' &&
    action !== 'list_alert_logs' &&
    action !== 'get_alert_log_details' &&
    action !== 'update_alert_log_status' &&
    action !== 'export_alert_logs' &&
    action !== 'list_alert_rules' &&
    action !== 'get_alert_rule' &&
    action !== 'save_alert_rule' &&
    action !== 'duplicate_alert_rule' &&
    action !== 'toggle_alert_rule' &&
    action !== 'delete_alert_rule'
  ) {
    return undefined
  }

  const ctx = await loadTeamHierarchy(db, checked, orgId)
  const authorizedTeamIds = getAuthorizedTeamIds(actor, ctx)
  const authorizedUserIds = getAuthorizedUserIdsForManager(actor, ctx)
  const isFullAdmin = authorizedTeamIds === null

  function ruleVisibleToActor(rule: HydratedAlertRule): boolean {
    if (isFullAdmin) return true
    if (rule.scope_type === 'all_teams') return true
    if (rule.team_ids.some((tid) => authorizedTeamIds!.has(tid))) return true
    if (rule.include_child_teams) {
      for (const tid of authorizedTeamIds!) {
        const ancestors = getAncestorChain(ctx, tid)
        if (ancestors.some((a) => rule.team_ids.includes(a.id))) return true
      }
    }
    return false
  }

  function assertCanManageRule(scopeType: string, teamIds: string[]) {
    if (isFullAdmin) return
    if (scopeType === 'all_teams') {
      fail(403, 'Only organization administrators can manage organization-wide alert rules')
    }
    if (teamIds.length === 0 || teamIds.some((tid) => !authorizedTeamIds!.has(tid))) {
      fail(403, 'Team managers can only manage alert rules scoped to their authorized teams')
    }
  }

  // =========================================================================
  // ALERT RULES MANAGEMENT
  // =========================================================================

  if (action === 'list_alert_rules') {
    const [rules, orgUsersRes] = await Promise.all([
      loadHydratedAlertRules(db, checked, orgId, false),
      db.from('approved_users')
        .select('user_id,name,email,role,is_hr')
        .eq('organization_id', orgId)
        .neq('role', 'super_admin'),
    ])
    const orgUsers = (checked(orgUsersRes) ?? []) as Array<{
      user_id: string
      name: string
      email: string
      role: string
      is_hr: boolean
    }>
    const userMap = new Map(orgUsers.map((u) => [u.user_id, u]))

    const search = typeof body.search === 'string' ? body.search.trim().toLowerCase() : ''
    const ruleTypeFilter = typeof body.ruleType === 'string' ? body.ruleType.trim() : 'all'
    const teamFilter = typeof body.teamId === 'string' ? body.teamId.trim() : 'all'
    const statusFilter = typeof body.status === 'string' ? body.status.trim() : 'all'
    const sortBy = typeof body.sortBy === 'string' ? body.sortBy : 'updated_at'
    const sortDir = body.sortDir === 'asc' ? 1 : -1

    let list = rules.filter(ruleVisibleToActor).map((rule) => {
      const canEdit = isFullAdmin || (rule.scope_type === 'selected_teams' && rule.team_ids.length > 0 && rule.team_ids.every((tid) => authorizedTeamIds!.has(tid)))
      const visibleTeamIds = isFullAdmin
        ? rule.team_ids
        : rule.team_ids.filter((tid) => authorizedTeamIds!.has(tid))
      const assignedTeams = visibleTeamIds
        .map((tid) => ctx.teamById.get(tid))
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .map((t) => ({ id: t.id, name: t.name }))

      const visibleRecipients = isFullAdmin || canEdit
        ? rule.recipients
        : rule.recipients.map((rec) =>
          rec.recipient_type === 'custom_email'
            ? { ...rec, email: null }
            : rec,
        )

      const recipientSummary = visibleRecipients.map((rec) => {
        if (rec.recipient_type === 'org_admin') return 'Organization Admin'
        if (rec.recipient_type === 'team_manager') return 'Team Manager'
        if (rec.recipient_type === 'hr_user') {
          if (rec.user_id && userMap.has(rec.user_id)) return `HR: ${userMap.get(rec.user_id)!.name}`
          return 'Authorized HR Users'
        }
        return rec.email || 'Custom Email'
      })

      const visibleExceptionIds = isFullAdmin
        ? rule.exception_user_ids
        : rule.exception_user_ids.filter((uid) => authorizedUserIds?.has(uid))

      const exceptionEmployees = visibleExceptionIds
        .map((uid) => userMap.get(uid))
        .filter((u): u is NonNullable<typeof u> => Boolean(u))
        .map((u) => ({ user_id: u.user_id, name: u.name, email: u.email }))

      return {
        ...rule,
        team_ids: visibleTeamIds,
        recipients: visibleRecipients,
        exception_user_ids: visibleExceptionIds,
        assigned_teams: assignedTeams,
        recipient_summary: [...new Set(recipientSummary)],
        exception_employees: exceptionEmployees,
        can_edit: canEdit,
      }
    })

    if (ruleTypeFilter !== 'all' && SUPPORTED_ALERT_TYPES.includes(ruleTypeFilter as AlertRuleType)) {
      list = list.filter((r) => r.rule_type === ruleTypeFilter)
    }
    if (statusFilter === 'active') list = list.filter((r) => r.is_active)
    else if (statusFilter === 'inactive') list = list.filter((r) => !r.is_active)

    if (teamFilter !== 'all') {
      if (teamFilter === 'all_teams') {
        list = list.filter((r) => r.scope_type === 'all_teams')
      } else if (isValidUuid(teamFilter)) {
        const ancestors = getAncestorChain(ctx, teamFilter).slice(1).map((a) => a.id)
        list = list.filter(
          (r) =>
            r.scope_type === 'all_teams' ||
            r.team_ids.includes(teamFilter) ||
            (r.include_child_teams && ancestors.some((aid) => r.team_ids.includes(aid))),
        )
      }
    }

    if (search) {
      list = list.filter((r) => {
        const teamNames = r.assigned_teams.map((t) => t.name.toLowerCase()).join(' ')
        const recText = r.recipient_summary.join(' ').toLowerCase()
        const webText = r.websites.map((w) => `${w.website_name ?? ''} ${w.url_pattern}`).join(' ').toLowerCase()
        return (
          r.name.toLowerCase().includes(search) ||
          (r.description ?? '').toLowerCase().includes(search) ||
          r.rule_type.toLowerCase().includes(search) ||
          teamNames.includes(search) ||
          recText.includes(search) ||
          webText.includes(search)
        )
      })
    }

    list.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name) * sortDir
      if (sortBy === 'rule_type') return a.rule_type.localeCompare(b.rule_type) * sortDir
      if (sortBy === 'status') return (Number(a.is_active) - Number(b.is_active)) * sortDir
      if (sortBy === 'priority') return ((a.priority ?? 100) - (b.priority ?? 100)) * sortDir
      return String(a.updated_at).localeCompare(String(b.updated_at)) * sortDir
    })

    const total = list.length
    const page = Number.isInteger(body.page) && Number(body.page) >= 1 ? Number(body.page) : 1
    const pageSize = Number.isInteger(body.pageSize) && Number(body.pageSize) >= 1
      ? Math.min(Number(body.pageSize), 200)
      : 50
    const start = (page - 1) * pageSize
    const items = body.paginate === false ? list : list.slice(start, start + pageSize)

    return {
      rules: items,
      total,
      page,
      pageSize,
      canManageOrgWideRules: isFullAdmin,
    }
  }

  if (action === 'get_alert_rule') {
    const ruleId = String(body.ruleId ?? '').trim()
    if (!isValidUuid(ruleId)) fail(400, 'Invalid alert rule ID')
    const rules = await loadHydratedAlertRules(db, checked, orgId, false)
    const rule = rules.find((r) => r.id === ruleId)
    if (!rule || !ruleVisibleToActor(rule)) fail(404, 'Alert rule not found')
    if (!isFullAdmin) {
      const canEdit = rule.scope_type === 'selected_teams' && rule.team_ids.length > 0 && rule.team_ids.every((tid) => authorizedTeamIds!.has(tid))
      return {
        rule: {
          ...rule,
          team_ids: rule.team_ids.filter((tid) => authorizedTeamIds!.has(tid)),
          exception_user_ids: rule.exception_user_ids.filter((uid) => authorizedUserIds?.has(uid)),
          recipients: canEdit
            ? rule.recipients
            : rule.recipients.map((rec) => (rec.recipient_type === 'custom_email' ? { ...rec, email: null } : rec)),
        },
      }
    }
    return { rule }
  }

  if (action === 'save_alert_rule') {
    const ruleId = body.ruleId ? String(body.ruleId).trim() : null
    if (ruleId && !isValidUuid(ruleId)) fail(400, 'Invalid alert rule ID')

    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 140) fail(400, 'Rule name is required (1–140 characters)')

    const description = typeof body.description === 'string' && body.description.trim()
      ? body.description.trim().slice(0, 600)
      : null

    const ruleType = String(body.ruleType ?? '').trim() as AlertRuleType
    if (!SUPPORTED_ALERT_TYPES.includes(ruleType)) {
      fail(400, 'Alert rule type must be Overtime Break, Inactivity, Restricted Website, or Job Portal')
    }

    const scopeType = body.scopeType === 'all_teams' ? 'all_teams' : 'selected_teams'
    const includeChildTeams = scopeType === 'selected_teams' && Boolean(body.includeChildTeams)
    const inAppNotification = body.inAppNotification !== false
    const emailNotification = body.emailNotification !== false
    const isActive = body.isActive !== false

    const cooldownMinutes = body.cooldownMinutes === undefined || body.cooldownMinutes === null || body.cooldownMinutes === ''
      ? 30
      : Number(body.cooldownMinutes)
    if (!Number.isInteger(cooldownMinutes) || cooldownMinutes < 0 || cooldownMinutes > 1440) {
      fail(400, 'Notification cooldown must be an integer between 0 and 1440 minutes')
    }

    const priority = body.priority === undefined || body.priority === null || body.priority === ''
      ? 100
      : Number(body.priority)
    if (!Number.isInteger(priority) || priority < 1 || priority > 1000) {
      fail(400, 'Rule priority must be an integer between 1 and 1000')
    }

    // Validate selected teams
    const rawTeamIds = Array.isArray(body.teamIds) ? body.teamIds : []
    const teamIds = scopeType === 'all_teams'
      ? []
      : [...new Set(rawTeamIds.map((v) => String(v ?? '').trim()).filter(Boolean))]
    if (scopeType === 'selected_teams') {
      if (teamIds.length === 0) fail(400, 'Select at least one team or choose All Teams')
      if (teamIds.length > 200) fail(400, 'A single rule supports at most 200 teams')
      for (const tid of teamIds) {
        if (!isValidUuid(tid) || !ctx.teamById.has(tid)) {
          fail(404, 'One or more selected teams do not exist in this organization')
        }
      }
    }

    assertCanManageRule(scopeType, teamIds)

    const existingRules = await loadHydratedAlertRules(db, checked, orgId, false)
    if (ruleId) {
      const existing = existingRules.find((r) => r.id === ruleId)
      if (!existing) fail(404, 'Alert rule not found')
      assertCanManageRule(existing.scope_type, existing.team_ids)
    }

    // Dynamic rule-type-specific validation
    let maxDurationValue: number | null = null
    let durationUnit: DurationUnit | null = null
    let gracePeriodMinutes = 0
    let useShiftBreakPolicy = false
    let defaultMatchType: WebsiteMatchType | null = null
    const websites: NormalizedWebsitePattern[] = []

    if (ruleType === 'overtime_break') {
      useShiftBreakPolicy = Boolean(body.useShiftBreakPolicy)
      const grace = body.gracePeriodMinutes === undefined || body.gracePeriodMinutes === null || body.gracePeriodMinutes === ''
        ? 0
        : Number(body.gracePeriodMinutes)
      if (!Number.isInteger(grace) || grace < 0 || grace > 240) {
        fail(400, 'Grace period must be between 0 and 240 minutes')
      }
      gracePeriodMinutes = grace

      if (!useShiftBreakPolicy || (body.maxDurationValue !== undefined && body.maxDurationValue !== null && body.maxDurationValue !== '')) {
        const val = Number(body.maxDurationValue)
        const unit = body.durationUnit === 'hours' ? 'hours' : 'minutes'
        if (!Number.isInteger(val) || val < 1 || (unit === 'hours' ? val > 12 : val > 720)) {
          fail(400, 'Maximum allowed break duration must be a valid positive number')
        }
        maxDurationValue = val
        durationUnit = unit
      }
    } else if (ruleType === 'inactivity') {
      const val = Number(body.maxDurationValue)
      const unit = body.durationUnit === 'hours' ? 'hours' : 'minutes'
      if (!Number.isInteger(val) || val < 1 || (unit === 'hours' ? val > 12 : val > 720)) {
        fail(400, 'Maximum inactivity duration must be a valid positive number')
      }
      maxDurationValue = val
      durationUnit = unit
    } else if (ruleType === 'restricted_website' || ruleType === 'job_portal') {
      defaultMatchType = MATCH_TYPES.includes(body.defaultMatchType as WebsiteMatchType)
        ? (body.defaultMatchType as WebsiteMatchType)
        : 'domain_and_subdomains'
      const rawWebsites = Array.isArray(body.websites) ? body.websites : []
      const seenPatterns = new Set<string>()
      for (const entry of rawWebsites) {
        if (typeof entry === 'string') {
          const norm = normalizeWebsiteRuleEntry(entry, defaultMatchType)
          if (!norm) fail(400, `Invalid website URL or domain: ${entry}`)
          const key = `${norm.url_pattern}|${norm.match_type}`
          if (!seenPatterns.has(key)) {
            seenPatterns.add(key)
            websites.push(norm)
          }
        } else if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>
          const rawUrl = String(obj.url_pattern ?? obj.url ?? obj.domain ?? '').trim()
          const mt = typeof obj.match_type === 'string'
            ? obj.match_type
            : typeof obj.matchType === 'string'
              ? obj.matchType
              : defaultMatchType
          const wName = typeof obj.website_name === 'string'
            ? obj.website_name
            : typeof obj.websiteName === 'string'
              ? obj.websiteName
              : null
          const norm = normalizeWebsiteRuleEntry(rawUrl, mt, wName)
          if (!norm) fail(400, `Invalid website URL or domain: ${rawUrl}`)
          const key = `${norm.url_pattern}|${norm.match_type}`
          if (!seenPatterns.has(key)) {
            seenPatterns.add(key)
            websites.push(norm)
          }
        }
      }
      if (websites.length === 0) fail(400, 'Add at least one website URL or domain')
      if (websites.length > 500) fail(400, 'A single rule supports at most 500 websites')
    }

    // Validate employee exceptions belong strictly to this organization (and manager's scope)
    const rawExceptions = Array.isArray(body.exceptionUserIds) ? body.exceptionUserIds : []
    const exceptionUserIds = [...new Set(rawExceptions.map((v) => String(v ?? '').trim()).filter(Boolean))]
    if (exceptionUserIds.length > 500) fail(400, 'A single rule supports at most 500 employee exceptions')
    if (exceptionUserIds.length > 0) {
      if (!isFullAdmin) {
        for (const uid of exceptionUserIds) {
          if (!authorizedUserIds?.has(uid)) {
            fail(403, 'Team managers can only exempt employees within their authorized teams')
          }
        }
      }
      const excUsers = (checked(
        await db.from('approved_users')
          .select('user_id')
          .eq('organization_id', orgId)
          .in('user_id', exceptionUserIds),
      ) ?? []) as Array<{ user_id: string }>
      if (excUsers.length !== exceptionUserIds.length) {
        fail(404, 'One or more exception employees do not belong to this organization')
      }
    }

    // Validate recipients & reject cross-organization custom emails via targeted lookup (no full-table scan)
    const rawRecipients = Array.isArray(body.recipients) ? body.recipients : []
    if (rawRecipients.length > 100) fail(400, 'A single rule supports at most 100 recipients')

    const customEmailsToCheck = [
      ...new Set(
        rawRecipients
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .filter((obj) => String(obj.recipient_type ?? obj.recipientType ?? '').trim() === 'custom_email')
          .map((obj) => String(obj.email ?? '').trim().toLowerCase())
          .filter((e) => EMAIL_RE.test(e) && e.length <= 254),
      ),
    ]

    const [orgUsersRes, crossOrgMatchesRes] = await Promise.all([
      db.from('approved_users').select('user_id,email,role,status,is_hr').eq('organization_id', orgId),
      customEmailsToCheck.length > 0
        ? db.from('approved_users').select('email').in('email', customEmailsToCheck).neq('organization_id', orgId)
        : Promise.resolve({ data: [], error: null }),
    ])
    const orgUsers = (checked(orgUsersRes) ?? []) as Array<{ user_id: string; email: string; role: string; status: string; is_hr?: boolean }>
    const orgUserMap = new Map(orgUsers.map((u) => [u.user_id, u]))
    const otherOrgEmails = new Set(
      ((checked(crossOrgMatchesRes) ?? []) as Array<{ email: string }>)
        .map((u) => String(u.email).trim().toLowerCase()),
    )

    const recipientsToSave: Array<{ recipient_type: RecipientType; user_id: string | null; email: string | null }> = []
    const seenRecKeys = new Set<string>()

    for (const item of rawRecipients) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const rType = String(obj.recipient_type ?? obj.recipientType ?? '').trim() as RecipientType
      if (!RECIPIENT_TYPES.includes(rType)) fail(400, `Invalid recipient type: ${rType}`)

      if (rType === 'org_admin' || rType === 'team_manager') {
        const uid = obj.user_id || obj.userId ? String(obj.user_id ?? obj.userId).trim() : null
        if (uid) {
          const target = orgUserMap.get(uid)
          if (!target) fail(404, 'Selected recipient user does not belong to this organization')
          if (rType === 'org_admin' && target.role !== 'admin') {
            fail(400, 'Selected org_admin recipient must have the administrator role')
          }
          if (!isFullAdmin && rType === 'team_manager' && uid !== actor.user_id && !authorizedUserIds?.has(uid)) {
            fail(403, 'Selected recipient user is outside your management scope')
          }
        }
        const key = `${rType}:${uid ?? 'all'}`
        if (!seenRecKeys.has(key)) {
          seenRecKeys.add(key)
          recipientsToSave.push({ recipient_type: rType, user_id: uid, email: uid ? orgUserMap.get(uid)!.email : null })
        }
      } else if (rType === 'hr_user') {
        const uid = obj.user_id || obj.userId ? String(obj.user_id ?? obj.userId).trim() : null
        if (uid) {
          const target = orgUserMap.get(uid)
          if (!target) fail(404, 'Selected HR user does not belong to this organization')
          if (target.is_hr !== true) {
            fail(400, 'Selected user is not designated as an authorized HR user')
          }
        }
        const key = `hr_user:${uid ?? 'all'}`
        if (!seenRecKeys.has(key)) {
          seenRecKeys.add(key)
          recipientsToSave.push({ recipient_type: 'hr_user', user_id: uid, email: uid ? orgUserMap.get(uid)!.email : null })
        }
      } else if (rType === 'custom_email') {
        const email = String(obj.email ?? '').trim().toLowerCase()
        if (!EMAIL_RE.test(email) || email.length > 254) fail(400, `Invalid recipient email address: ${email}`)
        if (otherOrgEmails.has(email)) {
          fail(403, 'Recipient email is not permitted for this organization')
        }
        const key = `custom_email:${email}`
        if (!seenRecKeys.has(key)) {
          seenRecKeys.add(key)
          recipientsToSave.push({ recipient_type: 'custom_email', user_id: null, email })
        }
      }
    }

    // Conflict check for equally specific active threshold rules with same priority
    const conflictError = detectThresholdRuleConflict(
      {
        id: ruleId,
        rule_type: ruleType,
        scope_type: scopeType,
        include_child_teams: includeChildTeams,
        team_ids: teamIds,
        priority,
        is_active: isActive,
      },
      existingRules,
      ctx,
    )
    if (conflictError) fail(409, conflictError)

    const nowIso = new Date().toISOString()
    let savedRuleId = ruleId

    if (savedRuleId) {
      checked(
        await db.from('alert_rules')
          .update({
            name,
            description,
            rule_type: ruleType,
            scope_type: scopeType,
            include_child_teams: includeChildTeams,
            in_app_notification: inAppNotification,
            email_notification: emailNotification,
            cooldown_minutes: cooldownMinutes,
            priority,
            is_active: isActive,
            max_duration_value: maxDurationValue,
            duration_unit: durationUnit,
            grace_period_minutes: gracePeriodMinutes,
            use_shift_break_policy: useShiftBreakPolicy,
            default_match_type: defaultMatchType,
            updated_by: actor.user_id,
            updated_at: nowIso,
          })
          .eq('id', savedRuleId)
          .eq('organization_id', orgId),
      )

      // Replace child junction tables cleanly and verify every delete succeeded
      const [delTeams, delWebs, delRecs, delExcs] = await Promise.all([
        db.from('alert_rule_teams').delete().eq('rule_id', savedRuleId).eq('organization_id', orgId),
        db.from('alert_rule_websites').delete().eq('rule_id', savedRuleId).eq('organization_id', orgId),
        db.from('alert_rule_recipients').delete().eq('rule_id', savedRuleId).eq('organization_id', orgId),
        db.from('alert_rule_exceptions').delete().eq('rule_id', savedRuleId).eq('organization_id', orgId),
      ])
      checked(delTeams)
      checked(delWebs)
      checked(delRecs)
      checked(delExcs)
    } else {
      const inserted = checked(
        await db.from('alert_rules')
          .insert({
            organization_id: orgId,
            name,
            description,
            rule_type: ruleType,
            scope_type: scopeType,
            include_child_teams: includeChildTeams,
            in_app_notification: inAppNotification,
            email_notification: emailNotification,
            cooldown_minutes: cooldownMinutes,
            priority,
            is_active: isActive,
            max_duration_value: maxDurationValue,
            duration_unit: durationUnit,
            grace_period_minutes: gracePeriodMinutes,
            use_shift_break_policy: useShiftBreakPolicy,
            default_match_type: defaultMatchType,
            created_by: actor.user_id,
            updated_by: actor.user_id,
            updated_at: nowIso,
          })
          .select('id')
          .single(),
      )
      savedRuleId = inserted.id as string
    }

    const childInsertOps: Array<Promise<{ data: unknown; error: unknown }>> = []
    if (teamIds.length > 0) {
      childInsertOps.push(
        db.from('alert_rule_teams').insert(
          teamIds.map((tid) => ({
            organization_id: orgId,
            rule_id: savedRuleId,
            team_id: tid,
          })),
        ),
      )
    }
    if (websites.length > 0) {
      childInsertOps.push(
        db.from('alert_rule_websites').insert(
          websites.map((w) => ({
            organization_id: orgId,
            rule_id: savedRuleId,
            website_name: w.website_name,
            url_pattern: w.url_pattern,
            match_type: w.match_type,
          })),
        ),
      )
    }
    if (recipientsToSave.length > 0) {
      childInsertOps.push(
        db.from('alert_rule_recipients').insert(
          recipientsToSave.map((r) => ({
            organization_id: orgId,
            rule_id: savedRuleId,
            recipient_type: r.recipient_type,
            user_id: r.user_id,
            email: r.email,
          })),
        ),
      )
    }
    if (exceptionUserIds.length > 0) {
      childInsertOps.push(
        db.from('alert_rule_exceptions').insert(
          exceptionUserIds.map((uid) => ({
            organization_id: orgId,
            rule_id: savedRuleId,
            user_id: uid,
          })),
        ),
      )
    }
    if (childInsertOps.length > 0) {
      const insertResults = await Promise.all(childInsertOps)
      for (const r of insertResults) checked(r)
    }

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: ruleId ? 'alert_rule_updated' : 'alert_rule_created',
      target_id: savedRuleId,
      details: `${ruleId ? 'Updated' : 'Created'} ${ruleType} alert rule "${name}"`,
      metadata: {
        rule_type: ruleType,
        scope_type: scopeType,
        team_count: teamIds.length,
        website_count: websites.length,
        recipient_count: recipientsToSave.length,
        exception_count: exceptionUserIds.length,
        is_active: isActive,
      },
    })

    const refreshed = (await loadHydratedAlertRules(db, checked, orgId, false)).find((r) => r.id === savedRuleId)
    return { ok: true, ruleId: savedRuleId, rule: refreshed }
  }

  if (action === 'duplicate_alert_rule') {
    const ruleId = String(body.ruleId ?? '').trim()
    if (!isValidUuid(ruleId)) fail(400, 'Invalid alert rule ID')
    const rules = await loadHydratedAlertRules(db, checked, orgId, false)
    const source = rules.find((r) => r.id === ruleId)
    if (!source) fail(404, 'Alert rule not found')
    assertCanManageRule(source.scope_type, source.team_ids)

    const nowIso = new Date().toISOString()
    const copyName = `${source.name.slice(0, 128)} (Copy)`
    const inserted = checked(
      await db.from('alert_rules')
        .insert({
          organization_id: orgId,
          name: copyName,
          description: source.description,
          rule_type: source.rule_type,
          scope_type: source.scope_type,
          include_child_teams: source.include_child_teams,
          in_app_notification: source.in_app_notification,
          email_notification: source.email_notification,
          cooldown_minutes: source.cooldown_minutes,
          priority: Math.min(1000, (source.priority ?? 100) + 10),
          // Inactive by default so duplicating threshold rules doesn't conflict before review
          is_active: false,
          max_duration_value: source.max_duration_value,
          duration_unit: source.duration_unit,
          grace_period_minutes: source.grace_period_minutes,
          use_shift_break_policy: source.use_shift_break_policy,
          default_match_type: source.default_match_type,
          created_by: actor.user_id,
          updated_by: actor.user_id,
          updated_at: nowIso,
        })
        .select('id')
        .single(),
    )
    const newId = inserted.id as string

    if (source.team_ids.length) {
      checked(await db.from('alert_rule_teams').insert(
        source.team_ids.map((tid) => ({ organization_id: orgId, rule_id: newId, team_id: tid })),
      ))
    }
    if (source.websites.length) {
      checked(await db.from('alert_rule_websites').insert(
        source.websites.map((w) => ({
          organization_id: orgId,
          rule_id: newId,
          website_name: w.website_name,
          url_pattern: w.url_pattern,
          match_type: w.match_type,
        })),
      ))
    }
    if (source.recipients.length) {
      checked(await db.from('alert_rule_recipients').insert(
        source.recipients.map((r) => ({
          organization_id: orgId,
          rule_id: newId,
          recipient_type: r.recipient_type,
          user_id: r.user_id,
          email: r.email,
        })),
      ))
    }
    if (source.exception_user_ids.length) {
      checked(await db.from('alert_rule_exceptions').insert(
        source.exception_user_ids.map((uid) => ({ organization_id: orgId, rule_id: newId, user_id: uid })),
      ))
    }

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'alert_rule_duplicated',
      target_id: newId,
      details: `Duplicated alert rule "${source.name}" as "${copyName}"`,
    })

    const refreshed = (await loadHydratedAlertRules(db, checked, orgId, false)).find((r) => r.id === newId)
    return { ok: true, ruleId: newId, rule: refreshed }
  }

  if (action === 'toggle_alert_rule') {
    const ruleId = String(body.ruleId ?? '').trim()
    if (!isValidUuid(ruleId)) fail(400, 'Invalid alert rule ID')
    const isActive = Boolean(body.isActive)
    const existingRules = await loadHydratedAlertRules(db, checked, orgId, false)
    const rule = existingRules.find((r) => r.id === ruleId)
    if (!rule) fail(404, 'Alert rule not found')
    assertCanManageRule(rule.scope_type, rule.team_ids)

    if (isActive) {
      const conflictError = detectThresholdRuleConflict(
        {
          id: rule.id,
          rule_type: rule.rule_type,
          scope_type: rule.scope_type,
          include_child_teams: rule.include_child_teams,
          team_ids: rule.team_ids,
          priority: rule.priority ?? 100,
          is_active: true,
        },
        existingRules,
        ctx,
      )
      if (conflictError) fail(409, conflictError)
    }

    checked(
      await db.from('alert_rules')
        .update({ is_active: isActive, updated_by: actor.user_id, updated_at: new Date().toISOString() })
        .eq('id', ruleId)
        .eq('organization_id', orgId),
    )

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: isActive ? 'alert_rule_enabled' : 'alert_rule_disabled',
      target_id: ruleId,
      details: `${isActive ? 'Enabled' : 'Disabled'} alert rule "${rule.name}"`,
    })

    return { ok: true, ruleId, is_active: isActive }
  }

  if (action === 'delete_alert_rule') {
    const ruleId = String(body.ruleId ?? '').trim()
    if (!isValidUuid(ruleId)) fail(400, 'Invalid alert rule ID')
    const existingRules = await loadHydratedAlertRules(db, checked, orgId, false)
    const rule = existingRules.find((r) => r.id === ruleId)
    if (!rule) fail(404, 'Alert rule not found')
    assertCanManageRule(rule.scope_type, rule.team_ids)

    checked(await db.from('alert_rules').delete().eq('id', ruleId).eq('organization_id', orgId))

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'alert_rule_deleted',
      target_id: ruleId,
      details: `Deleted alert rule "${rule.name}"`,
    })

    return { ok: true, ruleId }
  }

  // =========================================================================
  // ALERT LOGS (LIST, FILTER, SUMMARY COUNTERS, DETAILS, REVIEW/RESOLVE, EXPORT)
  // =========================================================================

  if (action === 'alerts' || action === 'list_alert_logs' || action === 'export_alert_logs') {
    const settings = checked(await db.from('workspace_settings').select('timezone').eq('organization_id', orgId).maybeSingle())
    const tz = settings?.timezone || 'Asia/Kolkata'

    const singleDate = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : undefined
    const startDate = typeof body.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate)
      ? body.startDate
      : singleDate
    const endDate = typeof body.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.endDate)
      ? body.endDate
      : singleDate
    const userIdFilter = typeof body.userId === 'string' && body.userId && body.userId !== 'all' ? body.userId.trim() : undefined
    const teamIdFilter = typeof body.teamId === 'string' && body.teamId && body.teamId !== 'all' ? body.teamId.trim() : undefined
    const ruleTypeFilter = typeof body.ruleType === 'string' && body.ruleType && body.ruleType !== 'all'
      ? body.ruleType.trim()
      : (typeof body.alertType === 'string' && body.alertType && body.alertType !== 'all' ? body.alertType.trim() : undefined)
    const ruleIdFilter = typeof body.ruleId === 'string' && body.ruleId && body.ruleId !== 'all' ? body.ruleId.trim() : undefined
    const reviewStatusFilter = typeof body.reviewStatus === 'string' && body.reviewStatus && body.reviewStatus !== 'all'
      ? body.reviewStatus.trim()
      : undefined
    const search = typeof body.search === 'string' ? body.search.trim().toLowerCase() : ''

    if (userIdFilter) {
      const targetUser = checked(
        await db.from('approved_users')
          .select('user_id,organization_id')
          .eq('user_id', userIdFilter)
          .maybeSingle(),
      )
      if (!targetUser || targetUser.organization_id !== orgId) {
        fail(403, 'Access denied')
      }
      if (authorizedUserIds !== null && !authorizedUserIds.has(userIdFilter)) {
        fail(403, 'Access denied')
      }
    }
    if (teamIdFilter && teamIdFilter !== 'unassigned') {
      if (!isValidUuid(teamIdFilter)) fail(400, 'Invalid team filter')
      if (!ctx.teamById.has(teamIdFilter)) fail(403, 'Access denied')
      if (authorizedTeamIds !== null && !authorizedTeamIds.has(teamIdFilter)) fail(403, 'Access denied')
    }

    const buildBaseAlertQuery = () => {
      let query = db.from('alert_logs')
        .select('*')
        .eq('organization_id', orgId)
        .order('triggered_at', { ascending: false })

      if (startDate && endDate) {
        const startIso = localDayRangeIso(startDate, tz).startIso
        const endNextIso = localDayRangeIso(endDate, tz).nextDayStartIso
        query = query.gte('triggered_at', startIso).lt('triggered_at', endNextIso)
      } else if (startDate) {
        query = query.gte('triggered_at', localDayRangeIso(startDate, tz).startIso)
      } else if (endDate) {
        query = query.lt('triggered_at', localDayRangeIso(endDate, tz).nextDayStartIso)
      }

      if (userIdFilter) query = query.eq('user_id', userIdFilter)
      if (ruleIdFilter && isValidUuid(ruleIdFilter)) query = query.eq('rule_id', ruleIdFilter)
      if (reviewStatusFilter && ['open', 'reviewed', 'resolved'].includes(reviewStatusFilter)) {
        query = query.eq('review_status', reviewStatusFilter)
      }
      if (teamIdFilter === 'unassigned') {
        query = query.is('team_id', null)
      } else if (teamIdFilter) {
        const includeSubtree = body.includeChildTeams !== false
        const targetTeams = includeSubtree ? [...getDescendantIds(ctx, teamIdFilter, true)] : [teamIdFilter]
        query = query.in('team_id', targetTeams)
      }
      return query
    }

    const rowLimit = action === 'export_alert_logs' ? 2000 : 1000
    let rawRows: Array<Record<string, unknown>>
    if (authorizedTeamIds !== null && !userIdFilter && !teamIdFilter) {
      // Push manager scope to SQL before limit so other teams' alerts cannot truncate manager results
      const teamIdsArr = [...authorizedTeamIds]
      const userIdsArr = [...(authorizedUserIds ?? [])]
      const [byTeamRes, byUserRes] = await Promise.all([
        teamIdsArr.length > 0
          ? buildBaseAlertQuery().in('team_id', teamIdsArr).limit(rowLimit)
          : Promise.resolve({ data: [], error: null }),
        userIdsArr.length > 0
          ? buildBaseAlertQuery().in('user_id', userIdsArr).limit(rowLimit)
          : Promise.resolve({ data: [], error: null }),
      ])
      const merged = new Map<string, Record<string, unknown>>()
      for (const r of ((checked(byTeamRes) ?? []) as Array<Record<string, unknown>>)) {
        merged.set(String(r.id), r)
      }
      for (const r of ((checked(byUserRes) ?? []) as Array<Record<string, unknown>>)) {
        merged.set(String(r.id), r)
      }
      rawRows = [...merged.values()]
        .sort((a, b) => String(b.triggered_at ?? '').localeCompare(String(a.triggered_at ?? '')))
        .slice(0, rowLimit)
    } else {
      rawRows = (checked(await buildBaseAlertQuery().limit(rowLimit)) ?? []) as Array<Record<string, unknown>>
    }

    // Apply manager RBAC + team subtree filter + search
    let scoped = rawRows.filter((row) => {
      // Only include the four supported alert types
      if (!SUPPORTED_ALERT_TYPES.includes(row.rule_type as AlertRuleType)) return false
      if (authorizedTeamIds !== null) {
        const rowTeamId = row.team_id ? String(row.team_id) : null
        const rowUserId = String(row.user_id)
        const inAuthorizedTeam = rowTeamId ? authorizedTeamIds.has(rowTeamId) : false
        const inAuthorizedUsers = authorizedUserIds?.has(rowUserId) ?? false
        if (!inAuthorizedTeam && !inAuthorizedUsers) return false
      }
      return true
    })

    if (teamIdFilter) {
      if (teamIdFilter === 'unassigned') {
        scoped = scoped.filter((r) => !r.team_id)
      } else {
        const includeSubtree = body.includeChildTeams !== false
        const targetTeams = includeSubtree ? getDescendantIds(ctx, teamIdFilter, true) : new Set([teamIdFilter])
        scoped = scoped.filter((r) => r.team_id && targetTeams.has(String(r.team_id)))
      }
    }

    if (search) {
      scoped = scoped.filter((r) => {
        const haystack = [
          r.rule_name_snapshot,
          r.employee_name_snapshot,
          r.employee_email_snapshot,
          r.employee_code_snapshot,
          r.team_name_snapshot,
          r.title,
          r.details,
          r.matched_url,
          r.matched_domain,
          r.app_name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        return haystack.includes(search)
      })
    }

    // Compute summary counters BEFORE ruleType filter so summary cards reflect all 4 alert categories accurately
    const summary = {
      total: scoped.length,
      overtime_break: 0,
      restricted_website: 0,
      inactivity: 0,
      job_portal: 0,
    }
    for (const r of scoped) {
      if (r.rule_type === 'overtime_break') summary.overtime_break++
      else if (r.rule_type === 'restricted_website') summary.restricted_website++
      else if (r.rule_type === 'inactivity') summary.inactivity++
      else if (r.rule_type === 'job_portal') summary.job_portal++
    }

    const filtered = ruleTypeFilter && SUPPORTED_ALERT_TYPES.includes(ruleTypeFilter as AlertRuleType)
      ? scoped.filter((r) => r.rule_type === ruleTypeFilter)
      : scoped

    return {
      alerts: filtered,
      summary,
      total: filtered.length,
    }
  }

  if (action === 'get_alert_log_details') {
    const alertId = String(body.alertId ?? '').trim()
    if (!isValidUuid(alertId)) fail(400, 'Invalid alert ID')
    const alert = checked(
      await db.from('alert_logs').select('*').eq('id', alertId).eq('organization_id', orgId).maybeSingle(),
    )
    if (!alert) fail(404, 'Alert not found')
    if (authorizedTeamIds !== null) {
      const okTeam = alert.team_id && authorizedTeamIds.has(String(alert.team_id))
      const okUser = authorizedUserIds?.has(String(alert.user_id))
      if (!okTeam && !okUser) fail(403, 'Access denied')
    }
    const notifications = checked(
      await db.from('alert_notification_logs')
        .select('*')
        .eq('organization_id', orgId)
        .eq('alert_log_id', alertId)
        .order('created_at', { ascending: false }),
    ) ?? []

    return { alert, notifications }
  }

  if (action === 'update_alert_log_status') {
    const alertId = String(body.alertId ?? '').trim()
    if (!isValidUuid(alertId)) fail(400, 'Invalid alert ID')
    const nextStatus = String(body.reviewStatus ?? '').trim()
    if (!['open', 'reviewed', 'resolved'].includes(nextStatus)) {
      fail(400, 'Review status must be open, reviewed, or resolved')
    }
    const resolutionNotes = typeof body.resolutionNotes === 'string' && body.resolutionNotes.trim()
      ? body.resolutionNotes.trim().slice(0, 600)
      : null

    const alert = checked(
      await db.from('alert_logs').select('*').eq('id', alertId).eq('organization_id', orgId).maybeSingle(),
    )
    if (!alert) fail(404, 'Alert not found')
    if (authorizedTeamIds !== null) {
      const okTeam = alert.team_id && authorizedTeamIds.has(String(alert.team_id))
      const okUser = authorizedUserIds?.has(String(alert.user_id))
      if (!okTeam && !okUser) fail(403, 'Access denied')
    }

    const nowIso = new Date().toISOString()
    const update: Record<string, unknown> = {
      review_status: nextStatus,
      updated_at: nowIso,
    }
    if (nextStatus === 'reviewed') {
      update.reviewed_by = actor.email
      update.reviewed_at = nowIso
    } else if (nextStatus === 'resolved') {
      update.reviewed_by = alert.reviewed_by || actor.email
      update.reviewed_at = alert.reviewed_at || nowIso
      update.resolved_by = actor.email
      update.resolved_at = nowIso
      if (resolutionNotes !== null) update.resolution_notes = resolutionNotes
    } else {
      update.resolved_by = null
      update.resolved_at = null
    }

    const updated = checked(
      await db.from('alert_logs')
        .update(update)
        .eq('id', alertId)
        .eq('organization_id', orgId)
        .select('*')
        .single(),
    )

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: `alert_marked_${nextStatus}`,
      target_id: alertId,
      details: `Marked alert "${alert.title}" (${alert.employee_name_snapshot}) as ${nextStatus}`,
      metadata: { previous_status: alert.review_status, next_status: nextStatus, resolution_notes: resolutionNotes },
    })

    return { ok: true, alert: updated }
  }

  return undefined
}
