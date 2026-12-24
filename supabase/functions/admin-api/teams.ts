// Hierarchical Team Management, Members, Tracking Settings & RBAC Helpers

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TeamDbClient = any

export interface TeamActor {
  user_id: string
  email: string
  role: string
  status: string
  organization_id: string | null
}

export interface TeamHelpers {
  db: TeamDbClient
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
}

export interface TeamRow {
  id: string
  organization_id: string
  name: string
  code: string | null
  description: string | null
  parent_team_id: string | null
  manager_user_id: string | null
  default_shift_id: string | null
  is_active: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface TeamMemberRow {
  id: string
  organization_id: string
  team_id: string
  user_id: string
  assigned_by: string | null
  assigned_at: string
  updated_at: string
}

export interface TeamTrackingSettingsRow {
  team_id: string
  organization_id: string
  inherit_from_parent: boolean
  screenshot_tracking: boolean | null
  screenshot_interval_seconds: number | null
  activity_tracking: boolean | null
  website_tracking: boolean | null
  inactivity_tracking: boolean | null
  break_tracking: boolean | null
  alert_monitoring: boolean | null
  updated_by: string | null
  created_at?: string
  updated_at?: string
}

export interface EffectiveTrackingSettings {
  screenshot_tracking: boolean
  screenshot_interval_seconds: number
  activity_tracking: boolean
  website_tracking: boolean
  inactivity_tracking: boolean
  break_tracking: boolean
  alert_monitoring: boolean
  inherited_from: 'organization' | 'parent_team' | 'team'
  source_team_id: string | null
  source_team_name: string | null
}

export interface TeamHierarchyContext {
  teams: TeamRow[]
  teamById: Map<string, TeamRow>
  childrenByParent: Map<string | null, TeamRow[]>
  members: TeamMemberRow[]
  memberTeamByUserId: Map<string, string>
  memberUserIdsByTeamId: Map<string, string[]>
  trackingByTeamId: Map<string, TeamTrackingSettingsRow>
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim())
}

export async function loadTeamHierarchy(
  db: TeamDbClient,
  checked: <T>(res: { data: T; error: unknown }) => T,
  orgId: string,
): Promise<TeamHierarchyContext> {
  const [teamsRes, membersRes, trackingRes] = await Promise.all([
    db.from('teams').select('*').eq('organization_id', orgId).order('name'),
    db.from('team_members').select('*').eq('organization_id', orgId),
    db.from('team_tracking_settings').select('*').eq('organization_id', orgId),
  ])
  const teams = (checked(teamsRes) ?? []) as TeamRow[]
  const members = (checked(membersRes) ?? []) as TeamMemberRow[]
  const trackingRows = (checked(trackingRes) ?? []) as TeamTrackingSettingsRow[]

  const teamById = new Map<string, TeamRow>()
  const childrenByParent = new Map<string | null, TeamRow[]>()
  for (const t of teams) {
    teamById.set(t.id, t)
    const key = t.parent_team_id ?? null
    const list = childrenByParent.get(key) ?? []
    list.push(t)
    childrenByParent.set(key, list)
  }

  const memberTeamByUserId = new Map<string, string>()
  const memberUserIdsByTeamId = new Map<string, string[]>()
  for (const m of members) {
    if (!teamById.has(m.team_id)) continue
    memberTeamByUserId.set(m.user_id, m.team_id)
    const list = memberUserIdsByTeamId.get(m.team_id) ?? []
    list.push(m.user_id)
    memberUserIdsByTeamId.set(m.team_id, list)
  }

  const trackingByTeamId = new Map<string, TeamTrackingSettingsRow>()
  for (const row of trackingRows) {
    trackingByTeamId.set(row.team_id, row)
  }

  return {
    teams,
    teamById,
    childrenByParent,
    members,
    memberTeamByUserId,
    memberUserIdsByTeamId,
    trackingByTeamId,
  }
}

/**
 * Returns [teamId, parentId, grandparentId, ...] safely guarding against cycles.
 */
export function getAncestorChain(ctx: TeamHierarchyContext, teamId: string): TeamRow[] {
  const chain: TeamRow[] = []
  const visited = new Set<string>()
  let cur: string | null = teamId
  while (cur && !visited.has(cur)) {
    visited.add(cur)
    const team = ctx.teamById.get(cur)
    if (!team) break
    chain.push(team)
    cur = team.parent_team_id
  }
  return chain
}

/**
 * Returns all descendant team IDs (excluding teamId itself unless includeSelf=true).
 */
export function getDescendantIds(ctx: TeamHierarchyContext, teamId: string, includeSelf = false): Set<string> {
  const result = new Set<string>()
  if (includeSelf && ctx.teamById.has(teamId)) result.add(teamId)
  const queue: string[] = [teamId]
  const seen = new Set<string>([teamId])
  while (queue.length > 0) {
    const current = queue.shift()!
    const children = ctx.childrenByParent.get(current) ?? []
    for (const child of children) {
      if (!seen.has(child.id)) {
        seen.add(child.id)
        result.add(child.id)
        queue.push(child.id)
      }
    }
  }
  return result
}

/**
 * Checks whether setting `teamId`'s parent to `candidateParentId` would create a cycle.
 */
export function wouldCreateTeamCycle(
  ctx: TeamHierarchyContext,
  teamId: string,
  candidateParentId: string | null,
): boolean {
  if (!candidateParentId) return false
  if (candidateParentId === teamId) return true
  const descendants = getDescendantIds(ctx, teamId, true)
  return descendants.has(candidateParentId)
}

/**
 * Computes backend-enforced authorized team IDs for the actor.
 * Returns `null` when actor has full organization access (`admin` / `super_admin`).
 * For `manager`, returns the set of teams they directly manage plus all descendant teams.
 */
export function getAuthorizedTeamIds(actor: TeamActor, ctx: TeamHierarchyContext): Set<string> | null {
  if (actor.role === 'super_admin' || actor.role === 'admin') return null
  const allowed = new Set<string>()
  for (const team of ctx.teams) {
    if (team.manager_user_id === actor.user_id) {
      const subtree = getDescendantIds(ctx, team.id, true)
      for (const id of subtree) allowed.add(id)
    }
  }
  return allowed
}

export function getAuthorizedUserIdsForManager(
  actor: TeamActor,
  ctx: TeamHierarchyContext,
): Set<string> | null {
  const allowedTeams = getAuthorizedTeamIds(actor, ctx)
  if (allowedTeams === null) return null
  const allowedUsers = new Set<string>()
  for (const teamId of allowedTeams) {
    for (const uid of ctx.memberUserIdsByTeamId.get(teamId) ?? []) {
      allowedUsers.add(uid)
    }
  }
  return allowedUsers
}

export function resolveEffectiveTeamTrackingSettings(
  ctx: TeamHierarchyContext,
  teamId: string | null,
  orgSettings: { screenshot_interval_seconds?: number } | null | undefined,
): EffectiveTrackingSettings {
  const orgDefaults: EffectiveTrackingSettings = {
    screenshot_tracking: true,
    screenshot_interval_seconds: Number(orgSettings?.screenshot_interval_seconds ?? 300),
    activity_tracking: true,
    website_tracking: true,
    inactivity_tracking: true,
    break_tracking: true,
    alert_monitoring: true,
    inherited_from: 'organization',
    source_team_id: null,
    source_team_name: null,
  }

  if (!teamId) return orgDefaults

  // Walk from root ancestor down to the target team so closer overrides win.
  const chain = getAncestorChain(ctx, teamId).reverse()
  const resolved: EffectiveTrackingSettings = { ...orgDefaults }

  for (const node of chain) {
    const cfg = ctx.trackingByTeamId.get(node.id)
    if (!cfg || cfg.inherit_from_parent) continue
    const isDirect = node.id === teamId
    resolved.inherited_from = isDirect ? 'team' : 'parent_team'
    resolved.source_team_id = node.id
    resolved.source_team_name = node.name
    if (typeof cfg.screenshot_tracking === 'boolean') resolved.screenshot_tracking = cfg.screenshot_tracking
    if (typeof cfg.screenshot_interval_seconds === 'number') resolved.screenshot_interval_seconds = cfg.screenshot_interval_seconds
    if (typeof cfg.activity_tracking === 'boolean') resolved.activity_tracking = cfg.activity_tracking
    if (typeof cfg.website_tracking === 'boolean') resolved.website_tracking = cfg.website_tracking
    if (typeof cfg.inactivity_tracking === 'boolean') resolved.inactivity_tracking = cfg.inactivity_tracking
    if (typeof cfg.break_tracking === 'boolean') resolved.break_tracking = cfg.break_tracking
    if (typeof cfg.alert_monitoring === 'boolean') resolved.alert_monitoring = cfg.alert_monitoring
  }

  return resolved
}

export function resolveTeamDefaultShiftId(ctx: TeamHierarchyContext, teamId: string | null): string | null {
  if (!teamId) return null
  const chain = getAncestorChain(ctx, teamId)
  for (const team of chain) {
    if (team.is_active && team.default_shift_id) return team.default_shift_id
  }
  return null
}

function cleanOptionalText(value: unknown, maxLen: number): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxLen) : null
}

export async function handleTeamAction(
  action: string,
  body: Record<string, unknown>,
  actor: TeamActor,
  orgId: string,
  h: TeamHelpers,
): Promise<Record<string, unknown> | undefined> {
  const { db, fail, checked, adminAudit } = h

  if (
    action !== 'list_teams' &&
    action !== 'get_team_details' &&
    action !== 'save_team' &&
    action !== 'delete_team' &&
    action !== 'add_team_members' &&
    action !== 'remove_team_members' &&
    action !== 'move_team_members' &&
    action !== 'save_team_tracking_settings' &&
    action !== 'assign_user_team' &&
    action !== 'bulk_update_users_team'
  ) {
    return undefined
  }

  const ctx = await loadTeamHierarchy(db, checked, orgId)
  const authorizedTeamIds = getAuthorizedTeamIds(actor, ctx)
  const isFullAdmin = authorizedTeamIds === null

  function assertTeamAccess(teamId: string) {
    if (!ctx.teamById.has(teamId)) fail(404, 'Team not found')
    if (authorizedTeamIds !== null && !authorizedTeamIds.has(teamId)) {
      fail(403, 'You do not have access to this team')
    }
  }

  if (action === 'list_teams') {
    const [usersRes, shiftsRes, orgSettingsRes, rulesRes, ruleTeamsRes] = await Promise.all([
      db.from('approved_users')
        .select('user_id,name,email,employee_code,role,status,department,is_hr,created_at')
        .eq('organization_id', orgId)
        .neq('role', 'super_admin')
        .order('name'),
      db.from('work_shifts')
        .select('id,name,start_time,end_time,break_duration_minutes,is_default,is_active')
        .eq('organization_id', orgId)
        .eq('is_active', true)
        .order('name'),
      db.from('workspace_settings').select('*').eq('organization_id', orgId).maybeSingle(),
      db.from('alert_rules').select('id,scope_type,include_child_teams,is_active').eq('organization_id', orgId),
      db.from('alert_rule_teams').select('rule_id,team_id').eq('organization_id', orgId),
    ])

    const allUsers = (checked(usersRes) ?? []) as Array<{
      user_id: string
      name: string
      email: string
      employee_code: string | null
      role: string
      status: string
      department: string | null
      is_hr: boolean
      created_at: string
    }>
    const shifts = (checked(shiftsRes) ?? []) as Array<{
      id: string
      name: string
      start_time: string
      end_time: string
      break_duration_minutes: number
      is_default: boolean
      is_active: boolean
    }>
    const orgSettings = checked(orgSettingsRes)
    const rules = (checked(rulesRes) ?? []) as Array<{
      id: string
      scope_type: string
      include_child_teams: boolean
      is_active: boolean
    }>
    const ruleTeams = (checked(ruleTeamsRes) ?? []) as Array<{ rule_id: string; team_id: string }>

    const userById = new Map(allUsers.map((u) => [u.user_id, u]))
    const shiftById = new Map(shifts.map((s) => [s.id, s]))

    const ruleTeamsByRule = new Map<string, Set<string>>()
    for (const rt of ruleTeams) {
      const s = ruleTeamsByRule.get(rt.rule_id) ?? new Set<string>()
      s.add(rt.team_id)
      ruleTeamsByRule.set(rt.rule_id, s)
    }

    const visibleTeams = ctx.teams.filter((t) => authorizedTeamIds === null || authorizedTeamIds.has(t.id))
    const enrichedTeams = visibleTeams.map((team) => {
      const directUserIds = (ctx.memberUserIdsByTeamId.get(team.id) ?? []).filter((uid) => userById.has(uid))
      const subtreeIds = getDescendantIds(ctx, team.id, true)
      let totalMemberCount = 0
      for (const sid of subtreeIds) {
        totalMemberCount += (ctx.memberUserIdsByTeamId.get(sid) ?? []).filter((uid) => userById.has(uid)).length
      }

      const ancestors = getAncestorChain(ctx, team.id)
      const ancestorIds = new Set(ancestors.slice(1).map((a) => a.id))
      let applicableRulesCount = 0
      for (const rule of rules) {
        if (!rule.is_active) continue
        if (rule.scope_type === 'all_teams') {
          applicableRulesCount++
        } else {
          const assigned = ruleTeamsByRule.get(rule.id) ?? new Set<string>()
          if (assigned.has(team.id)) {
            applicableRulesCount++
          } else if (rule.include_child_teams) {
            for (const aid of ancestorIds) {
              if (assigned.has(aid)) {
                applicableRulesCount++
                break
              }
            }
          }
        }
      }

      const mgr = team.manager_user_id ? userById.get(team.manager_user_id) ?? null : null
      const shift = team.default_shift_id ? shiftById.get(team.default_shift_id) ?? null : null
      const ownTracking = ctx.trackingByTeamId.get(team.id) ?? null
      const effectiveTracking = resolveEffectiveTeamTrackingSettings(ctx, team.id, orgSettings)

      return {
        ...team,
        parent_team_name: team.parent_team_id ? ctx.teamById.get(team.parent_team_id)?.name ?? null : null,
        manager_name: mgr?.name ?? null,
        manager_email: mgr?.email ?? null,
        default_shift_name: shift?.name ?? null,
        direct_member_count: directUserIds.length,
        total_member_count: totalMemberCount,
        child_count: (ctx.childrenByParent.get(team.id) ?? []).filter((c) => authorizedTeamIds === null || authorizedTeamIds.has(c.id)).length,
        applicable_rules_count: applicableRulesCount,
        tracking_settings: ownTracking,
        effective_tracking_settings: effectiveTracking,
      }
    })

    const employeeUsers = allUsers.filter((u) => u.role === 'employee' || u.role === 'manager')
    const unassignedEmployees = isFullAdmin
      ? employeeUsers.filter((u) => !ctx.memberTeamByUserId.has(u.user_id))
      : []

    const authorizedUserIds = getAuthorizedUserIdsForManager(actor, ctx)
    const visibleManagerIds = new Set<string>()
    if (!isFullAdmin) {
      visibleManagerIds.add(actor.user_id)
      if (authorizedUserIds) {
        for (const uid of authorizedUserIds) visibleManagerIds.add(uid)
      }
      for (const team of visibleTeams) {
        if (team.manager_user_id) visibleManagerIds.add(team.manager_user_id)
      }
    }

    return {
      teams: enrichedTeams,
      totalTeams: enrichedTeams.length,
      unassignedCount: unassignedEmployees.length,
      canManageAllTeams: isFullAdmin,
      shifts,
      managers: allUsers.filter(
        (u) => u.status === 'active' && (isFullAdmin || visibleManagerIds.has(u.user_id)),
      ),
    }
  }

  if (action === 'get_team_details') {
    const isUnassigned = body.teamId === 'unassigned' || body.teamId === null
    if (isUnassigned && !isFullAdmin) {
      fail(403, 'Only organization administrators can view unassigned employees')
    }

    const teamId = isUnassigned ? null : String(body.teamId ?? '').trim()
    if (teamId) {
      if (!isValidUuid(teamId)) fail(400, 'Invalid team ID')
      assertTeamAccess(teamId)
    }

    const [usersRes, shiftsRes, shiftAssignRes, orgSettingsRes, rulesRes, ruleTeamsRes, ruleExceptionsRes] = await Promise.all([
      db.from('approved_users')
        .select('user_id,name,email,employee_code,role,status,department,is_hr,created_at,last_login_at')
        .eq('organization_id', orgId)
        .neq('role', 'super_admin')
        .order('name'),
      db.from('work_shifts')
        .select('id,name,start_time,end_time,break_duration_minutes,is_default,is_active')
        .eq('organization_id', orgId)
        .eq('is_active', true),
      db.from('employee_shift_assignments')
        .select('user_id,shift_id,effective_from,effective_to')
        .eq('organization_id', orgId)
        .order('effective_from', { ascending: false }),
      db.from('workspace_settings').select('*').eq('organization_id', orgId).maybeSingle(),
      db.from('alert_rules').select('*').eq('organization_id', orgId).order('updated_at', { ascending: false }),
      db.from('alert_rule_teams').select('rule_id,team_id').eq('organization_id', orgId),
      db.from('alert_rule_exceptions').select('rule_id,user_id').eq('organization_id', orgId),
    ])

    const allUsers = (checked(usersRes) ?? []) as Array<{
      user_id: string
      name: string
      email: string
      employee_code: string | null
      role: string
      status: string
      department: string | null
      is_hr: boolean
      created_at: string
      last_login_at: string | null
    }>
    const shifts = (checked(shiftsRes) ?? []) as Array<{
      id: string
      name: string
      start_time: string
      end_time: string
      break_duration_minutes: number
      is_default: boolean
    }>
    const shiftAssigns = (checked(shiftAssignRes) ?? []) as Array<{
      user_id: string
      shift_id: string
      effective_from: string
      effective_to: string | null
    }>
    const orgSettings = checked(orgSettingsRes)
    const rules = (checked(rulesRes) ?? []) as Array<Record<string, unknown>>
    const ruleTeams = (checked(ruleTeamsRes) ?? []) as Array<{ rule_id: string; team_id: string }>
    const ruleExceptions = (checked(ruleExceptionsRes) ?? []) as Array<{ rule_id: string; user_id: string }>

    const shiftById = new Map(shifts.map((s) => [s.id, s]))
    const defaultOrgShift = shifts.find((s) => s.is_default) ?? shifts[0] ?? null
    const todayStr = new Date().toISOString().slice(0, 10)
    const userDirectShiftMap = new Map<string, string>()
    for (const a of shiftAssigns) {
      if (userDirectShiftMap.has(a.user_id)) continue
      if (a.effective_from <= todayStr && (!a.effective_to || a.effective_to >= todayStr)) {
        if (shiftById.has(a.shift_id)) userDirectShiftMap.set(a.user_id, a.shift_id)
      }
    }

    const resolveShiftName = (uid: string, assignedTeamId: string | null) => {
      const explicitShiftId = userDirectShiftMap.get(uid)
      if (explicitShiftId) return shiftById.get(explicitShiftId)?.name ?? null
      const teamShiftId = resolveTeamDefaultShiftId(ctx, assignedTeamId)
      if (teamShiftId && shiftById.has(teamShiftId)) return shiftById.get(teamShiftId)!.name
      return defaultOrgShift?.name ?? null
    }

    if (isUnassigned) {
      const members = allUsers
        .filter((u) => (u.role === 'employee' || u.role === 'manager') && !ctx.memberTeamByUserId.has(u.user_id))
        .map((u) => ({
          ...u,
          team_id: null,
          team_name: 'Unassigned',
          assigned_shift_name: resolveShiftName(u.user_id, null),
        }))

      const orgWideRules = rules
        .filter((r) => r.scope_type === 'all_teams')
        .map((r) => ({
          ...r,
          assignment_source: 'organization_wide',
        }))

      return {
        team: null,
        isUnassigned: true,
        members,
        trackingSettings: null,
        effectiveTrackingSettings: resolveEffectiveTeamTrackingSettings(ctx, null, orgSettings),
        alertRules: orgWideRules,
        childTeams: [],
      }
    }

    const team = ctx.teamById.get(teamId!)!
    const memberIds = new Set(ctx.memberUserIdsByTeamId.get(team.id) ?? [])
    const memberAssignedAt = new Map(
      ctx.members.filter((m) => m.team_id === team.id).map((m) => [m.user_id, m.assigned_at]),
    )
    const members = allUsers
      .filter((u) => memberIds.has(u.user_id))
      .map((u) => ({
        ...u,
        team_id: team.id,
        team_name: team.name,
        assigned_at: memberAssignedAt.get(u.user_id) ?? null,
        assigned_shift_name: resolveShiftName(u.user_id, team.id),
      }))

    const ancestors = getAncestorChain(ctx, team.id)
    const ancestorMap = new Map(ancestors.slice(1).map((a) => [a.id, a]))
    const ruleTeamsByRule = new Map<string, Set<string>>()
    for (const rt of ruleTeams) {
      const s = ruleTeamsByRule.get(rt.rule_id) ?? new Set<string>()
      s.add(rt.team_id)
      ruleTeamsByRule.set(rt.rule_id, s)
    }
    const exceptionCountByRule = new Map<string, number>()
    for (const ex of ruleExceptions) {
      exceptionCountByRule.set(ex.rule_id, (exceptionCountByRule.get(ex.rule_id) ?? 0) + 1)
    }

    const applicableRules: Array<Record<string, unknown>> = []
    for (const rule of rules) {
      const rid = String(rule.id)
      if (rule.scope_type === 'all_teams') {
        applicableRules.push({
          ...rule,
          assignment_source: 'organization_wide',
          inherited_from_team_name: null,
          exception_count: exceptionCountByRule.get(rid) ?? 0,
        })
        continue
      }
      const assigned = ruleTeamsByRule.get(rid) ?? new Set<string>()
      if (assigned.has(team.id)) {
        applicableRules.push({
          ...rule,
          assignment_source: 'direct',
          inherited_from_team_name: null,
          exception_count: exceptionCountByRule.get(rid) ?? 0,
        })
      } else if (rule.include_child_teams === true) {
        for (const anc of ancestors.slice(1)) {
          if (assigned.has(anc.id)) {
            applicableRules.push({
              ...rule,
              assignment_source: 'inherited_parent',
              inherited_from_team_name: anc.name,
              exception_count: exceptionCountByRule.get(rid) ?? 0,
            })
            break
          }
        }
      }
    }

    const mgr = team.manager_user_id ? allUsers.find((u) => u.user_id === team.manager_user_id) ?? null : null
    const shift = team.default_shift_id ? shiftById.get(team.default_shift_id) ?? null : null
    const childTeams = (ctx.childrenByParent.get(team.id) ?? [])
      .filter((c) => authorizedTeamIds === null || authorizedTeamIds.has(c.id))
      .map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        is_active: c.is_active,
        direct_member_count: (ctx.memberUserIdsByTeamId.get(c.id) ?? []).length,
      }))

    const parentEffective = team.parent_team_id
      ? resolveEffectiveTeamTrackingSettings(ctx, team.parent_team_id, orgSettings)
      : resolveEffectiveTeamTrackingSettings(ctx, null, orgSettings)

    return {
      team: {
        ...team,
        parent_team_name: team.parent_team_id ? ancestorMap.get(team.parent_team_id)?.name ?? null : null,
        breadcrumb: ancestors.reverse().map((a) => ({ id: a.id, name: a.name })),
        manager_name: mgr?.name ?? null,
        manager_email: mgr?.email ?? null,
        default_shift_name: shift?.name ?? null,
        direct_member_count: members.length,
      },
      isUnassigned: false,
      members,
      trackingSettings: ctx.trackingByTeamId.get(team.id) ?? null,
      parentEffectiveTrackingSettings: parentEffective,
      effectiveTrackingSettings: resolveEffectiveTeamTrackingSettings(ctx, team.id, orgSettings),
      alertRules: applicableRules,
      childTeams,
    }
  }

  if (action === 'save_team') {
    const teamId = body.teamId ? String(body.teamId).trim() : null
    if (teamId && !isValidUuid(teamId)) fail(400, 'Invalid team ID')

    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 120) fail(400, 'Team name is required (1–120 characters)')

    const code = cleanOptionalText(body.code, 40)
    const description = cleanOptionalText(body.description, 500)
    const parentTeamId = body.parentTeamId === undefined || body.parentTeamId === null || body.parentTeamId === ''
      ? null
      : String(body.parentTeamId).trim()
    if (parentTeamId && !isValidUuid(parentTeamId)) fail(400, 'Invalid parent team ID')

    const managerUserId = body.managerUserId === undefined || body.managerUserId === null || body.managerUserId === ''
      ? null
      : String(body.managerUserId).trim()

    const defaultShiftId = body.defaultShiftId === undefined || body.defaultShiftId === null || body.defaultShiftId === ''
      ? null
      : String(body.defaultShiftId).trim()
    if (defaultShiftId && !isValidUuid(defaultShiftId)) fail(400, 'Invalid default work shift ID')

    const isActive = body.isActive === undefined ? true : Boolean(body.isActive)

    if (parentTeamId) {
      if (!ctx.teamById.has(parentTeamId)) fail(404, 'Parent team not found in this organization')
    }

    // RBAC checks
    if (!isFullAdmin) {
      if (teamId) {
        assertTeamAccess(teamId)
        const existing = ctx.teamById.get(teamId)!
        // Managers cannot move a team outside their managed subtree or promote to root if they don't manage the new parent
        if (parentTeamId !== existing.parent_team_id) {
          if (!parentTeamId || !authorizedTeamIds!.has(parentTeamId)) {
            fail(403, 'Team managers can only move teams within their authorized hierarchy')
          }
        }
      } else {
        // Creating a child team: managers can only create child teams under an authorized parent team
        if (!parentTeamId || !authorizedTeamIds!.has(parentTeamId)) {
          fail(403, 'Team managers can only create child teams under teams they manage')
        }
      }
    }

    if (teamId) {
      assertTeamAccess(teamId)
      if (wouldCreateTeamCycle(ctx, teamId, parentTeamId)) {
        fail(400, 'Circular parent-child team hierarchy is not allowed')
      }
    }

    if (managerUserId) {
      const mgr = checked(
        await db.from('approved_users')
          .select('user_id,organization_id,status,role')
          .eq('user_id', managerUserId)
          .eq('organization_id', orgId)
          .maybeSingle(),
      )
      if (!mgr || mgr.role === 'super_admin') fail(404, 'Selected team manager not found in this organization')
      if (mgr.status !== 'active') fail(400, 'Selected team manager must be an active account')
    }

    if (defaultShiftId) {
      const shift = checked(
        await db.from('work_shifts')
          .select('id,organization_id,is_active')
          .eq('id', defaultShiftId)
          .eq('organization_id', orgId)
          .maybeSingle(),
      )
      if (!shift || !shift.is_active) fail(404, 'Selected work shift not found in this organization')
    }

    const nowIso = new Date().toISOString()

    if (teamId) {
      const existing = ctx.teamById.get(teamId)!
      const res = await db.from('teams')
        .update({
          name,
          code,
          description,
          parent_team_id: parentTeamId,
          manager_user_id: managerUserId,
          default_shift_id: defaultShiftId,
          is_active: isActive,
          updated_at: nowIso,
        })
        .eq('id', teamId)
        .eq('organization_id', orgId)
        .select('*')
        .single()
      if (res.error?.code === '23505') fail(409, 'A team with this name or code already exists at this level')
      const updated = checked(res)
      await adminAudit({
        actor_user_id: actor.user_id,
        actor_email: actor.email,
        actor_role: actor.role,
        organization_id: orgId,
        action: 'team_updated',
        target_id: teamId,
        details: `Updated team "${name}"`,
        metadata: {
          previous: { name: existing.name, parent_team_id: existing.parent_team_id, is_active: existing.is_active },
          updated: { name, parent_team_id: parentTeamId, is_active: isActive },
        },
      })
      return { ok: true, team: updated }
    }

    const insertRes = await db.from('teams')
      .insert({
        organization_id: orgId,
        name,
        code,
        description,
        parent_team_id: parentTeamId,
        manager_user_id: managerUserId,
        default_shift_id: defaultShiftId,
        is_active: isActive,
        created_by: actor.user_id,
        updated_at: nowIso,
      })
      .select('*')
      .single()
    if (insertRes.error?.code === '23505') fail(409, 'A team with this name or code already exists at this level')
    const created = checked(insertRes)

    await db.from('team_tracking_settings').upsert({
      team_id: created.id,
      organization_id: orgId,
      inherit_from_parent: true,
      updated_by: actor.user_id,
      updated_at: nowIso,
    }, { onConflict: 'team_id' })

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'team_created',
      target_id: created.id,
      details: `Created team "${name}"`,
      metadata: { parent_team_id: parentTeamId, manager_user_id: managerUserId, default_shift_id: defaultShiftId },
    })

    return { ok: true, team: created }
  }

  if (action === 'delete_team') {
    const teamId = String(body.teamId ?? '').trim()
    if (!isValidUuid(teamId)) fail(400, 'Invalid team ID')
    assertTeamAccess(teamId)
    const team = ctx.teamById.get(teamId)!

    // Managers cannot delete a root team they don't own above it
    if (!isFullAdmin && (!team.parent_team_id || !authorizedTeamIds!.has(team.parent_team_id))) {
      fail(403, 'Only organization administrators can delete top-level managed teams')
    }

    const reassignEmployeesTo =
      body.reassignEmployeesToTeamId === undefined || body.reassignEmployeesToTeamId === null || body.reassignEmployeesToTeamId === ''
        ? null
        : String(body.reassignEmployeesToTeamId).trim()
    const reassignChildrenTo =
      body.reassignChildrenToParentId === undefined || body.reassignChildrenToParentId === null || body.reassignChildrenToParentId === ''
        ? null
        : String(body.reassignChildrenToParentId).trim()

    if (reassignEmployeesTo) {
      if (!isValidUuid(reassignEmployeesTo) || reassignEmployeesTo === teamId) {
        fail(400, 'Invalid reassignment target team for employees')
      }
      assertTeamAccess(reassignEmployeesTo)
    }

    const directChildren = ctx.childrenByParent.get(teamId) ?? []
    if (reassignChildrenTo) {
      if (!isValidUuid(reassignChildrenTo) || reassignChildrenTo === teamId) {
        fail(400, 'Invalid reassignment target parent team for child teams')
      }
      assertTeamAccess(reassignChildrenTo)
      const subtree = getDescendantIds(ctx, teamId, true)
      if (subtree.has(reassignChildrenTo)) {
        fail(400, 'Cannot reassign child teams under a descendant of the deleted team')
      }
    }

    const nowIso = new Date().toISOString()
    const existingMemberIds = ctx.memberUserIdsByTeamId.get(teamId) ?? []

    // Managers cannot unassign employees or promote child teams to root (outside their hierarchy)
    if (!isFullAdmin) {
      if (existingMemberIds.length > 0 && !reassignEmployeesTo) {
        fail(403, 'Team managers must reassign existing team members to an authorized team before deleting this team')
      }
      if (directChildren.length > 0 && reassignChildrenTo === null && !team.parent_team_id) {
        fail(403, 'Team managers must reassign sub-teams to an authorized parent team before deleting this team')
      }
    }

    // 1. Reassign or unassign members (never delete employee accounts!)
    if (existingMemberIds.length > 0) {
      if (reassignEmployeesTo) {
        checked(
          await db.from('team_members')
            .update({ team_id: reassignEmployeesTo, assigned_by: actor.user_id, updated_at: nowIso })
            .eq('organization_id', orgId)
            .eq('team_id', teamId),
        )
      } else {
        checked(
          await db.from('team_members')
            .delete()
            .eq('organization_id', orgId)
            .eq('team_id', teamId),
        )
      }
    }

    // 2. Reassign child teams in a single batched update (managers never promote to root)
    if (directChildren.length > 0) {
      const targetParent = reassignChildrenTo !== null
        ? reassignChildrenTo
        : (!isFullAdmin
          ? team.parent_team_id
          : (body.promoteChildrenToParent === true ? team.parent_team_id : null))
      checked(
        await db.from('teams')
          .update({ parent_team_id: targetParent, updated_at: nowIso })
          .eq('organization_id', orgId)
          .eq('parent_team_id', teamId),
      )
    }

    // 3. Delete the team (historical alert_logs retain team_name_snapshot with team_id set to null)
    checked(await db.from('teams').delete().eq('id', teamId).eq('organization_id', orgId))

    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'team_deleted',
      target_id: teamId,
      details: `Deleted team "${team.name}" (${existingMemberIds.length} member(s), ${directChildren.length} child team(s))`,
      metadata: {
        reassigned_employees_to: reassignEmployeesTo,
        reassigned_children_to: reassignChildrenTo,
        member_count: existingMemberIds.length,
        child_count: directChildren.length,
      },
    })

    return {
      ok: true,
      deletedTeamId: teamId,
      reassignedMembers: existingMemberIds.length,
      reassignedChildren: directChildren.length,
    }
  }

  if (action === 'add_team_members' || action === 'move_team_members') {
    const targetTeamId =
      action === 'move_team_members' && (body.targetTeamId === null || body.targetTeamId === '' || body.targetTeamId === 'unassigned')
        ? null
        : String(body.targetTeamId ?? body.teamId ?? '').trim()

    if (targetTeamId) {
      if (!isValidUuid(targetTeamId)) fail(400, 'Invalid target team ID')
      assertTeamAccess(targetTeamId)
    } else if (!isFullAdmin) {
      fail(403, 'Only organization administrators can move employees to Unassigned')
    }

    const rawIds = Array.isArray(body.userIds) ? body.userIds : []
    const userIds = [...new Set(rawIds.map((v) => String(v ?? '').trim()).filter(Boolean))]
    if (!userIds.length || userIds.length > 500) fail(400, 'Select between 1 and 500 employees')

    // Validate all employees belong strictly to this organization
    const orgUsers = (checked(
      await db.from('approved_users')
        .select('user_id,organization_id,role')
        .eq('organization_id', orgId)
        .in('user_id', userIds),
    ) ?? []) as Array<{ user_id: string; organization_id: string; role: string }>

    if (orgUsers.length !== userIds.length || orgUsers.some((u) => u.role === 'super_admin')) {
      fail(404, 'One or more selected employees do not belong to this organization')
    }

    // If manager is adding/moving members, strictly require users to already be inside authorized scope (never unassigned or admins)
    if (!isFullAdmin) {
      if (orgUsers.some((u) => u.role === 'admin')) {
        fail(403, 'Team managers cannot reassign organization administrators')
      }
      for (const uid of userIds) {
        const currentTeamId = ctx.memberTeamByUserId.get(uid)
        if (!currentTeamId || !authorizedTeamIds!.has(currentTeamId)) {
          fail(403, 'Cannot assign or move employees outside your management scope')
        }
      }
    }

    const nowIso = new Date().toISOString()
    if (!targetTeamId) {
      checked(
        await db.from('team_members')
          .delete()
          .eq('organization_id', orgId)
          .in('user_id', userIds),
      )
    } else {
      const rows = userIds.map((uid) => ({
        organization_id: orgId,
        team_id: targetTeamId,
        user_id: uid,
        assigned_by: actor.user_id,
        assigned_at: nowIso,
        updated_at: nowIso,
      }))
      checked(await db.from('team_members').upsert(rows, { onConflict: 'organization_id,user_id' }))
    }

    const targetName = targetTeamId ? ctx.teamById.get(targetTeamId)?.name ?? targetTeamId : 'Unassigned'
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: action === 'add_team_members' ? 'team_members_added' : 'team_members_moved',
      target_id: targetTeamId,
      details: `Assigned ${userIds.length} employee(s) to ${targetName}`,
      metadata: { user_ids: userIds, target_team_id: targetTeamId },
    })

    return { ok: true, count: userIds.length, teamId: targetTeamId }
  }

  if (action === 'remove_team_members') {
    if (!isFullAdmin) {
      fail(403, 'Only organization administrators can unassign employees from teams')
    }
    const teamId = String(body.teamId ?? '').trim()
    if (!isValidUuid(teamId)) fail(400, 'Invalid team ID')
    assertTeamAccess(teamId)

    const rawIds = Array.isArray(body.userIds) ? body.userIds : []
    const userIds = [...new Set(rawIds.map((v) => String(v ?? '').trim()).filter(Boolean))]
    if (!userIds.length || userIds.length > 500) fail(400, 'Select between 1 and 500 employees')

    checked(
      await db.from('team_members')
        .delete()
        .eq('organization_id', orgId)
        .eq('team_id', teamId)
        .in('user_id', userIds),
    )

    const team = ctx.teamById.get(teamId)!
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'team_members_removed',
      target_id: teamId,
      details: `Removed ${userIds.length} employee(s) from team "${team.name}" (accounts preserved as Unassigned)`,
      metadata: { user_ids: userIds },
    })

    return { ok: true, count: userIds.length }
  }

  if (action === 'assign_user_team' || action === 'bulk_update_users_team') {
    const targetTeamId =
      body.teamId === undefined || body.teamId === null || body.teamId === '' || body.teamId === 'unassigned'
        ? null
        : String(body.teamId).trim()

    if (targetTeamId) {
      if (!isValidUuid(targetTeamId)) fail(400, 'Invalid team ID')
      assertTeamAccess(targetTeamId)
    } else if (!isFullAdmin) {
      fail(403, 'Only organization administrators can unassign employees from teams')
    }

    const userIds = action === 'assign_user_team'
      ? [String(body.userId ?? '').trim()].filter(Boolean)
      : [...new Set((Array.isArray(body.userIds) ? body.userIds : []).map((v) => String(v ?? '').trim()).filter(Boolean))]

    if (!userIds.length || userIds.length > 500) fail(400, 'Select at least one employee')

    const orgUsers = (checked(
      await db.from('approved_users')
        .select('user_id,organization_id,role')
        .eq('organization_id', orgId)
        .in('user_id', userIds),
    ) ?? []) as Array<{ user_id: string; organization_id: string; role: string }>

    if (orgUsers.length !== userIds.length || orgUsers.some((u) => u.role === 'super_admin')) {
      fail(404, 'Employee not found in this organization')
    }

    if (!isFullAdmin) {
      for (const uid of userIds) {
        const currentTeamId = ctx.memberTeamByUserId.get(uid)
        if (!currentTeamId || !authorizedTeamIds!.has(currentTeamId)) {
          fail(403, 'You can only reassign employees within your authorized teams')
        }
      }
    }

    const nowIso = new Date().toISOString()
    if (!targetTeamId) {
      checked(await db.from('team_members').delete().eq('organization_id', orgId).in('user_id', userIds))
    } else {
      const rows = userIds.map((uid) => ({
        organization_id: orgId,
        team_id: targetTeamId,
        user_id: uid,
        assigned_by: actor.user_id,
        assigned_at: nowIso,
        updated_at: nowIso,
      }))
      checked(await db.from('team_members').upsert(rows, { onConflict: 'organization_id,user_id' }))
    }

    const targetName = targetTeamId ? ctx.teamById.get(targetTeamId)?.name ?? targetTeamId : 'Unassigned'
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: action === 'assign_user_team' ? 'user_team_assigned' : 'users_team_bulk_updated',
      target_id: targetTeamId,
      details: `Updated team assignment for ${userIds.length} employee(s) to ${targetName}`,
      metadata: { user_ids: userIds, team_id: targetTeamId },
    })

    return { ok: true, count: userIds.length, teamId: targetTeamId, teamName: targetName }
  }

  if (action === 'save_team_tracking_settings') {
    const teamId = String(body.teamId ?? '').trim()
    if (!isValidUuid(teamId)) fail(400, 'Invalid team ID')
    assertTeamAccess(teamId)

    const inheritFromParent = body.inheritFromParent !== false
    const boolOrNull = (val: unknown, label: string): boolean | null => {
      if (val === undefined || val === null) return null
      if (typeof val !== 'boolean') fail(400, `Invalid ${label}`)
      return val
    }

    let screenshotInterval: number | null = null
    if (body.screenshotIntervalSeconds !== undefined && body.screenshotIntervalSeconds !== null && body.screenshotIntervalSeconds !== '') {
      const num = Number(body.screenshotIntervalSeconds)
      if (!Number.isInteger(num) || num < 30 || num > 3600) {
        fail(400, 'Screenshot interval must be between 30 and 3600 seconds')
      }
      screenshotInterval = num
    }

    const nowIso = new Date().toISOString()
    const payload = {
      team_id: teamId,
      organization_id: orgId,
      inherit_from_parent: inheritFromParent,
      screenshot_tracking: inheritFromParent ? null : boolOrNull(body.screenshotTracking, 'screenshot tracking'),
      screenshot_interval_seconds: inheritFromParent ? null : screenshotInterval,
      activity_tracking: inheritFromParent ? null : boolOrNull(body.activityTracking, 'activity tracking'),
      website_tracking: inheritFromParent ? null : boolOrNull(body.websiteTracking, 'website tracking'),
      inactivity_tracking: inheritFromParent ? null : boolOrNull(body.inactivityTracking, 'inactivity tracking'),
      break_tracking: inheritFromParent ? null : boolOrNull(body.breakTracking, 'break tracking'),
      alert_monitoring: inheritFromParent ? null : boolOrNull(body.alertMonitoring, 'alert monitoring'),
      updated_by: actor.user_id,
      updated_at: nowIso,
    }

    checked(await db.from('team_tracking_settings').upsert(payload, { onConflict: 'team_id' }))

    const refreshedCtx = await loadTeamHierarchy(db, checked, orgId)
    const orgSettings = checked(await db.from('workspace_settings').select('*').eq('organization_id', orgId).maybeSingle())
    const effective = resolveEffectiveTeamTrackingSettings(refreshedCtx, teamId, orgSettings)

    const team = ctx.teamById.get(teamId)!
    await adminAudit({
      actor_user_id: actor.user_id,
      actor_email: actor.email,
      actor_role: actor.role,
      organization_id: orgId,
      action: 'team_tracking_settings_updated',
      target_id: teamId,
      details: `Updated tracking settings for team "${team.name}" (${inheritFromParent ? 'Inherited' : 'Custom'})`,
      metadata: payload,
    })

    return { ok: true, trackingSettings: payload, effectiveTrackingSettings: effective }
  }

  return undefined
}
