import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRightLeft,
  Bell,
  Building2,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  FolderTree,
  Info,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  AlertRule,
  EffectiveTrackingSettings,
  TeamMemberItem,
  TeamShiftOption,
  TeamSummary,
  TeamTrackingSettings,
  User,
} from '../api';
import { TableFrame, useTablePage } from '../../../src/shared/TableFrame';
import {
  AlertBanner,
  Badge,
  ConfirmDialog,
  EmployeeMultiPicker,
  EmptyState,
  LoadingState,
  Modal,
  PanelHeader,
  SearchInput,
  SegmentedControl,
  StatCard,
} from '../components';
import { formatTimestamp, getInitials } from '../formatters';
import { ALERT_TYPE_META, AlertTypeIcon } from '../alerts/alertTypes';

interface TeamsPageProps {
  users: User[];
  timezone?: string;
  refreshKey?: number;
  call: <T>(action: string, body?: Record<string, unknown>) => Promise<T>;
  onSelectEmployee?: (user: User, date?: string) => void;
  onDataChanged?: () => void;
  onOpenAlertRules?: () => void;
}

interface TeamTreeNode {
  team: TeamSummary;
  children: TeamTreeNode[];
}

interface TeamDetailPayload {
  team: (TeamSummary & { breadcrumb?: Array<{ id: string; name: string }> }) | null;
  isUnassigned: boolean;
  members: TeamMemberItem[];
  trackingSettings: TeamTrackingSettings | null;
  parentEffectiveTrackingSettings?: EffectiveTrackingSettings;
  effectiveTrackingSettings: EffectiveTrackingSettings;
  alertRules: AlertRule[];
  childTeams: Array<{ id: string; name: string; code: string | null; is_active: boolean; direct_member_count: number }>;
}

function buildTree(teams: TeamSummary[]): TeamTreeNode[] {
  const byId = new Map(teams.map((t) => [t.id, t]));
  const nodeMap = new Map<string, TeamTreeNode>(teams.map((t) => [t.id, { team: t, children: [] }]));
  const roots: TeamTreeNode[] = [];
  for (const t of teams) {
    const node = nodeMap.get(t.id)!;
    if (t.parent_team_id && byId.has(t.parent_team_id)) {
      nodeMap.get(t.parent_team_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortRecursive = (list: TeamTreeNode[]) => {
    list.sort((a, b) => a.team.name.localeCompare(b.team.name));
    list.forEach((n) => sortRecursive(n.children));
  };
  sortRecursive(roots);
  return roots;
}

function collectSubtreeIds(teams: TeamSummary[], rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  const childrenMap = new Map<string | null, TeamSummary[]>();
  for (const t of teams) {
    const key = t.parent_team_id ?? null;
    const arr = childrenMap.get(key) ?? [];
    arr.push(t);
    childrenMap.set(key, arr);
  }
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const c of childrenMap.get(cur) ?? []) {
      if (!out.has(c.id)) {
        out.add(c.id);
        queue.push(c.id);
      }
    }
  }
  return out;
}

export function TeamsPage({
  users,
  timezone = 'Asia/Kolkata',
  refreshKey = 0,
  call,
  onSelectEmployee,
  onDataChanged,
  onOpenAlertRules,
}: TeamsPageProps) {
  const userById = useMemo(() => new Map(users.map((u) => [u.user_id, u])), [users]);

  const [teams, setTeams] = useState<TeamSummary[]>([]);
  const [shifts, setShifts] = useState<TeamShiftOption[]>([]);
  const [managers, setManagers] = useState<Array<{ user_id: string; name: string; email: string; role: string }>>([]);
  const [unassignedCount, setUnassignedCount] = useState(0);
  const [canManageAllTeams, setCanManageAllTeams] = useState(true);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [modalError, setModalError] = useState('');
  const [notice, setNotice] = useState('');

  // Left tree panel controls (init empty so managers never fire unauthorized 'unassigned' fetch on mount)
  const [treeSearch, setTreeSearch] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [selectedId, setSelectedId] = useState<string>('');
  const detailReqRef = useRef(0);

  // Right detail panel
  const [activeTab, setActiveTab] = useState<'info' | 'members' | 'tracking' | 'rules'>('info');
  const [detail, setDetail] = useState<TeamDetailPayload | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Members tab controls
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [pickerIds, setPickerIds] = useState<string[]>([]);
  const [moveTargetIds, setMoveTargetIds] = useState<string[] | null>(null);
  const [moveDestinationTeamId, setMoveDestinationTeamId] = useState<string>('unassigned');
  const [removingMember, setRemovingMember] = useState<TeamMemberItem | null>(null);

  // Create / Edit Team modal
  const [teamModalMode, setTeamModalMode] = useState<'create' | 'edit' | null>(null);
  const [teamForm, setTeamForm] = useState({
    teamId: '' as string,
    name: '',
    code: '',
    description: '',
    parentTeamId: '' as string,
    managerUserId: '' as string,
    defaultShiftId: '' as string,
    isActive: true,
  });

  // Delete Team modal
  const [deleteTeamTarget, setDeleteTeamTarget] = useState<TeamSummary | null>(null);
  const [reassignEmpTeamId, setReassignEmpTeamId] = useState<string>('');
  const [reassignChildParentId, setReassignChildParentId] = useState<string>('');

  // Tracking settings form
  const [trackingDraft, setTrackingDraft] = useState({
    inheritFromParent: true,
    screenshotTracking: true,
    screenshotIntervalSeconds: 300,
    activityTracking: true,
    websiteTracking: true,
    inactivityTracking: true,
    breakTracking: true,
    alertMonitoring: true,
  });

  const [saving, setSaving] = useState(false);

  const loadTeams = useCallback(async (preserveSelection = true) => {
    setLoadingList(true);
    setError('');
    try {
      const res = await call<{
        teams: TeamSummary[];
        totalTeams: number;
        unassignedCount: number;
        canManageAllTeams: boolean;
        shifts: TeamShiftOption[];
        managers: Array<{ user_id: string; name: string; email: string; role: string }>;
      }>('list_teams');
      const nextTeams = res.teams ?? [];
      setLoadFailed(false);
      setTeams(nextTeams);
      setUnassignedCount(res.unassignedCount ?? 0);
      setCanManageAllTeams(res.canManageAllTeams !== false);
      setShifts(res.shifts ?? []);
      setManagers(res.managers ?? []);

      setSelectedId((prev) => {
        if (preserveSelection && prev) {
          if (prev === 'unassigned' && res.canManageAllTeams !== false) return prev;
          if (nextTeams.some((t) => t.id === prev)) return prev;
        }
        return nextTeams[0]?.id ?? (res.canManageAllTeams !== false ? 'unassigned' : '');
      });
    } catch (err) {
      setLoadFailed(true);
      setError(err instanceof Error ? err.message : 'Failed to load teams');
    } finally {
      setLoadingList(false);
    }
  }, [call]);

  const loadDetail = useCallback(async (targetId: string) => {
    const reqId = ++detailReqRef.current;
    if (!targetId) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    setError('');
    try {
      const res = await call<TeamDetailPayload>('get_team_details', { teamId: targetId });
      if (reqId !== detailReqRef.current) return;
      setDetail({
        ...res,
        members: Array.isArray(res.members) ? res.members : [],
        childTeams: Array.isArray(res.childTeams) ? res.childTeams : [],
        alertRules: Array.isArray(res.alertRules) ? res.alertRules : [],
      });
      setSelectedMemberIds([]);
      if (!res.isUnassigned && res.effectiveTrackingSettings) {
        const own = res.trackingSettings;
        const eff = res.effectiveTrackingSettings;
        setTrackingDraft({
          inheritFromParent: own ? own.inherit_from_parent : true,
          screenshotTracking: own?.screenshot_tracking ?? eff.screenshot_tracking,
          screenshotIntervalSeconds: own?.screenshot_interval_seconds ?? eff.screenshot_interval_seconds,
          activityTracking: own?.activity_tracking ?? eff.activity_tracking,
          websiteTracking: own?.website_tracking ?? eff.website_tracking,
          inactivityTracking: own?.inactivity_tracking ?? eff.inactivity_tracking,
          breakTracking: own?.break_tracking ?? eff.break_tracking,
          alertMonitoring: own?.alert_monitoring ?? eff.alert_monitoring,
        });
      }
      if (res.isUnassigned) {
        setActiveTab((prev) => (prev === 'tracking' ? 'members' : prev));
      }
    } catch (err) {
      if (reqId !== detailReqRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load team details');
    } finally {
      if (reqId === detailReqRef.current) setLoadingDetail(false);
    }
  }, [call]);

  useEffect(() => {
    void loadTeams(true);
  }, [loadTeams, refreshKey]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, loadDetail, refreshKey]);

  const tree = useMemo(() => buildTree(teams), [teams]);
  const selectedTeam = useMemo(
    () => (selectedId && selectedId !== 'unassigned' ? teams.find((t) => t.id === selectedId) ?? null : null),
    [teams, selectedId],
  );

  const visibleTreeIds = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    if (!q) return null;
    const set = new Set<string>();
    const visit = (node: TeamTreeNode): boolean => {
      const hit =
        node.team.name.toLowerCase().includes(q) ||
        (node.team.code ?? '').toLowerCase().includes(q) ||
        (node.team.manager_name ?? '').toLowerCase().includes(q);
      let childHit = false;
      for (const c of node.children) {
        if (visit(c)) childHit = true;
      }
      if (hit || childHit) {
        set.add(node.team.id);
        return true;
      }
      return false;
    };
    tree.forEach(visit);
    return set;
  }, [tree, treeSearch]);

  const expandAll = () => setCollapsedIds({});
  const collapseAll = () => {
    const next: Record<string, boolean> = {};
    teams.forEach((t) => {
      if (t.child_count > 0) next[t.id] = true;
    });
    setCollapsedIds(next);
  };

  const openCreateTeam = (parentTeamId = '') => {
    setError('');
    setNotice('');
    setTeamForm({
      teamId: '',
      name: '',
      code: '',
      description: '',
      parentTeamId,
      managerUserId: '',
      defaultShiftId: '',
      isActive: true,
    });
    setTeamModalMode('create');
  };

  const openEditTeam = (team: TeamSummary) => {
    setError('');
    setNotice('');
    setTeamForm({
      teamId: team.id,
      name: team.name,
      code: team.code ?? '',
      description: team.description ?? '',
      parentTeamId: team.parent_team_id ?? '',
      managerUserId: team.manager_user_id ?? '',
      defaultShiftId: team.default_shift_id ?? '',
      isActive: team.is_active,
    });
    setTeamModalMode('edit');
  };

  const invalidParentIds = useMemo(() => {
    if (teamModalMode !== 'edit' || !teamForm.teamId) return new Set<string>();
    return collectSubtreeIds(teams, teamForm.teamId);
  }, [teamModalMode, teamForm.teamId, teams]);

  const deleteDisallowedParents = useMemo(() => {
    if (!deleteTeamTarget) return new Set<string>();
    return collectSubtreeIds(teams, deleteTeamTarget.id);
  }, [deleteTeamTarget, teams]);

  async function handleSaveTeam(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const res = await call<{ ok: boolean; team: TeamSummary }>('save_team', {
        teamId: teamModalMode === 'edit' ? teamForm.teamId : undefined,
        name: teamForm.name.trim(),
        code: teamForm.code.trim() || null,
        description: teamForm.description.trim() || null,
        parentTeamId: teamForm.parentTeamId || null,
        managerUserId: teamForm.managerUserId || null,
        defaultShiftId: teamForm.defaultShiftId || null,
        isActive: teamForm.isActive,
      });
      setTeamModalMode(null);
      setModalError('');
      setNotice(teamModalMode === 'edit' ? 'Team updated successfully.' : 'Team created successfully.');
      await loadTeams(true);
      if (res.team?.id) {
        if (res.team.id === selectedId) {
          await loadDetail(res.team.id);
        } else {
          setSelectedId(res.team.id);
        }
      }
      onDataChanged?.();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save team');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteTeam() {
    if (!deleteTeamTarget || saving) return;
    setSaving(true);
    setModalError('');
    setNotice('');
    try {
      await call('delete_team', {
        teamId: deleteTeamTarget.id,
        reassignEmployeesToTeamId: reassignEmpTeamId || null,
        reassignChildrenToParentId: reassignChildParentId || null,
      });
      const deletedName = deleteTeamTarget.name;
      setDeleteTeamTarget(null);
      setNotice(`Deleted team "${deletedName}". All employee accounts were preserved.`);
      await loadTeams(false);
      onDataChanged?.();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to delete team');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMembers() {
    if (!selectedTeam || pickerIds.length === 0 || saving) return;
    setSaving(true);
    setModalError('');
    setNotice('');
    try {
      await call('add_team_members', {
        teamId: selectedTeam.id,
        userIds: pickerIds,
      });
      setAddMembersOpen(false);
      setPickerIds([]);
      setNotice(`Assigned ${pickerIds.length} employee(s) to ${selectedTeam.name}.`);
      await Promise.all([loadTeams(true), loadDetail(selectedTeam.id)]);
      onDataChanged?.();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to add team members');
    } finally {
      setSaving(false);
    }
  }

  async function handleRemoveMember() {
    if (!selectedTeam || !removingMember || saving) return;
    setSaving(true);
    setModalError('');
    setNotice('');
    try {
      await call('remove_team_members', {
        teamId: selectedTeam.id,
        userIds: [removingMember.user_id],
      });
      setRemovingMember(null);
      setNotice(`Removed ${removingMember.name} from ${selectedTeam.name}. Employee account remains active under Unassigned.`);
      await Promise.all([loadTeams(true), loadDetail(selectedTeam.id)]);
      onDataChanged?.();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to remove member');
    } finally {
      setSaving(false);
    }
  }

  async function handleMoveMembers() {
    if (!moveTargetIds || moveTargetIds.length === 0 || saving) return;
    setSaving(true);
    setModalError('');
    setNotice('');
    try {
      await call('move_team_members', {
        targetTeamId: moveDestinationTeamId === 'unassigned' ? null : moveDestinationTeamId,
        userIds: moveTargetIds,
      });
      const count = moveTargetIds.length;
      setMoveTargetIds(null);
      setSelectedMemberIds([]);
      setNotice(`Moved ${count} employee(s) successfully.`);
      await Promise.all([loadTeams(true), loadDetail(selectedId)]);
      onDataChanged?.();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to move members');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveTrackingSettings(e: FormEvent) {
    e.preventDefault();
    if (!selectedTeam || saving) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await call('save_team_tracking_settings', {
        teamId: selectedTeam.id,
        inheritFromParent: trackingDraft.inheritFromParent,
        screenshotTracking: trackingDraft.screenshotTracking,
        screenshotIntervalSeconds: Number(trackingDraft.screenshotIntervalSeconds),
        activityTracking: trackingDraft.activityTracking,
        websiteTracking: trackingDraft.websiteTracking,
        inactivityTracking: trackingDraft.inactivityTracking,
        breakTracking: trackingDraft.breakTracking,
        alertMonitoring: trackingDraft.alertMonitoring,
      });
      setNotice(`Saved tracking settings for ${selectedTeam.name}.`);
      await Promise.all([loadTeams(true), loadDetail(selectedTeam.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save tracking settings');
    } finally {
      setSaving(false);
    }
  }

  const filteredMembers = useMemo(() => {
    const members = detail?.members ?? [];
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) =>
      m.name.toLowerCase().includes(q) ||
      m.email.toLowerCase().includes(q) ||
      (m.employee_code ?? m.user_id).toLowerCase().includes(q) ||
      (m.assigned_shift_name ?? '').toLowerCase().includes(q),
    );
  }, [detail?.members, memberSearch]);

  const membersPagination = useTablePage(filteredMembers, selectedId, memberSearch);
  const rulesPagination = useTablePage(detail?.alertRules ?? [], selectedId);

  const availableEmployeesForPicker = useMemo(() => {
    const existingIds = new Set((detail?.members ?? []).map((m) => m.user_id));
    return users.filter((u) => (u.role === 'employee' || u.role === 'manager') && !existingIds.has(u.user_id));
  }, [users, detail?.members]);

  const renderTreeNode = (node: TeamTreeNode, depth: number) => {
    if (visibleTreeIds && !visibleTreeIds.has(node.team.id)) return null;
    const hasChildren = node.children.length > 0;
    const isExpanded = treeSearch.trim() ? true : !collapsedIds[node.team.id];
    const isSelected = selectedId === node.team.id;

    return (
      <div key={node.team.id}>
        <div
          className="flex items-center gap-[4px] rounded-[8px] pr-[6px]"
          style={{
            paddingLeft: `${6 + depth * 16}px`,
            background: isSelected ? 'var(--accent-soft)' : 'transparent',
            border: isSelected ? '1px solid var(--accent)' : '1px solid transparent',
          }}
        >
          {hasChildren ? (
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              style={{ width: 24, height: 24, minHeight: 24, minWidth: 24, padding: 0 }}
              aria-label={isExpanded ? `Collapse ${node.team.name}` : `Expand ${node.team.name}`}
              onClick={() => setCollapsedIds((prev) => ({ ...prev, [node.team.id]: !prev[node.team.id] }))}
            >
              {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          ) : (
            <span style={{ width: 24, display: 'inline-block' }} />
          )}
          <button
            type="button"
            className="flex min-w-0 flex-1 items-center justify-between gap-[8px] py-[7px] text-left"
            style={{ background: 'transparent', border: 'none', cursor: 'pointer' }}
            onClick={() => {
              setSelectedId(node.team.id);
              setError('');
              setNotice('');
            }}
          >
            <div className="flex min-w-0 items-center gap-[6px]">
              <span
                className="inline-block h-[7px] w-[7px] shrink-0 rounded-full"
                style={{ background: node.team.is_active ? 'var(--positive-text)' : 'var(--text-muted)' }}
                title={node.team.is_active ? 'Active' : 'Inactive'}
              />
              <span className="truncate text-[13px] font-medium" title={node.team.name}>
                {node.team.name}
              </span>
            </div>
            <span className="muted shrink-0 text-[11px] tabular" title={`${node.team.direct_member_count} direct · ${node.team.total_member_count} total`}>
              {node.team.direct_member_count}
              {node.team.total_member_count !== node.team.direct_member_count ? ` (${node.team.total_member_count})` : ''}
            </span>
          </button>
        </div>
        {hasChildren && isExpanded && (
          <div className="mt-[2px] flex flex-col gap-[2px]">
            {node.children.map((c) => renderTreeNode(c, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-[12px]">
      {error && (
        <AlertBanner tone="error" onDismiss={() => setError('')}>
          {error}
        </AlertBanner>
      )}
      {notice && (
        <AlertBanner tone="success" onDismiss={() => setNotice('')}>
          {notice}
        </AlertBanner>
      )}

      <section className="panel">
        <div className="gallery-layout">
          {/* LEFT PANEL: Hierarchical Team Tree */}
          <aside className="gallery-users-sidebar" style={{ minWidth: 280 }} aria-label="Organization teams">
            <div className="gallery-users-header">
              <span className="inline-flex items-center gap-[6px] font-semibold">
                <FolderTree size={15} /> Teams
              </span>
              <div className="flex items-center gap-[6px]">
                <Badge tone="neutral">{teams.length}</Badge>
                {canManageAllTeams && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => openCreateTeam('')}
                  >
                    <Plus size={13} /> Add Team
                  </button>
                )}
              </div>
            </div>

            <div className="gallery-users-search flex flex-col gap-[8px]">
              <SearchInput
                value={treeSearch}
                onChange={setTreeSearch}
                placeholder="Search teams…"
                iconSize={13}
              />
              <div className="flex items-center justify-between gap-[6px]">
                <div className="flex items-center gap-[4px]">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={expandAll} title="Expand all teams">
                    <Maximize2 size={12} /> Expand
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={collapseAll} title="Collapse all teams">
                    <Minimize2 size={12} /> Collapse
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-icon btn-sm"
                  aria-label="Refresh teams"
                  onClick={() => void loadTeams(true)}
                  disabled={loadingList}
                >
                  <RefreshCw size={13} className={loadingList ? 'spin' : ''} />
                </button>
              </div>
            </div>

            <div className="gallery-users-list flex flex-col gap-[3px] p-[8px]" style={{ maxHeight: 560, overflowY: 'auto' }}>
              {loadingList && teams.length === 0 ? (
                <LoadingState message="Loading teams…" />
              ) : loadFailed && teams.length === 0 ? (
                <EmptyState
                  title="Teams could not be loaded"
                  action={<button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadTeams(true)}>Try again</button>}
                />
              ) : teams.length === 0 ? (
                <div className="muted px-[8px] py-[16px] text-center text-[13px]">
                  No teams yet.{canManageAllTeams ? ' Click "Add Team" to create your first team.' : ''}
                </div>
              ) : (
                tree.map((node) => renderTreeNode(node, 0))
              )}

              {canManageAllTeams && (
                <div className="mt-[8px] pt-[8px]" style={{ borderTop: '1px solid var(--border)' }}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-[8px] rounded-[8px] px-[10px] py-[8px] text-left"
                    style={{
                      background: selectedId === 'unassigned' ? 'var(--accent-soft)' : 'transparent',
                      border: selectedId === 'unassigned' ? '1px solid var(--accent)' : '1px solid transparent',
                      cursor: 'pointer',
                    }}
                    onClick={() => {
                      setSelectedId('unassigned');
                      setActiveTab('members');
                      setError('');
                      setNotice('');
                    }}
                  >
                    <span className="inline-flex items-center gap-[6px] text-[13px] font-medium">
                      <Users size={14} className="muted" />
                      <span>Unassigned Employees</span>
                    </span>
                    <Badge tone={unassignedCount > 0 ? 'warning' : 'neutral'}>{unassignedCount}</Badge>
                  </button>
                </div>
              )}
            </div>
          </aside>

          {/* RIGHT PANEL: Selected Team Details */}
          <div className="gallery-main flex min-w-0 flex-1 flex-col gap-[14px]">
            {loadingDetail && !detail ? (
              <LoadingState message="Loading team details…" />
            ) : !detail ? (
              <EmptyState
                icon={<Building2 size={26} />}
                title="Select a team"
                description="Choose a team from the hierarchy on the left to inspect its details, members, tracking settings, and alert rules."
                action={
                  canManageAllTeams ? (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => openCreateTeam('')}>
                      <Plus size={14} /> Create Parent Team
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <>
                {/* Right Panel Header */}
                <div className="flex flex-wrap items-start justify-between gap-[12px] pb-[12px]" style={{ borderBottom: '1px solid var(--border)' }}>
                  <div className="min-w-0">
                    {detail.team?.breadcrumb && detail.team.breadcrumb.length > 1 && (
                      <div className="muted mb-[4px] flex flex-wrap items-center gap-[4px] text-[12px]">
                        {detail.team.breadcrumb.map((b, idx) => (
                          <span key={b.id} className="inline-flex items-center gap-[4px]">
                            {idx > 0 && <ChevronRight size={12} />}
                            <button
                              type="button"
                              className="emp-link-btn text-[12px]"
                              onClick={() => setSelectedId(b.id)}
                            >
                              {b.name}
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-[8px]">
                      <h2 className="text-[18px] font-semibold">
                        {detail.isUnassigned ? 'Unassigned Employees' : detail.team?.name}
                      </h2>
                      {detail.team?.code && <Badge tone="neutral">{detail.team.code}</Badge>}
                      {detail.team && (
                        <Badge tone={detail.team.is_active ? 'positive' : 'neutral'} dot>
                          {detail.team.is_active ? 'Active' : 'Inactive'}
                        </Badge>
                      )}
                    </div>
                    <p className="muted mt-[2px] text-[13px]">
                      {detail.isUnassigned
                        ? 'Employees without an assigned team follow organization-wide alert rules only.'
                        : detail.team?.description || 'Manage team hierarchy, members, tracking configuration, and applicable alert rules.'}
                    </p>
                  </div>

                  {selectedTeam && (
                    <div className="flex flex-wrap items-center gap-[8px]">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openCreateTeam(selectedTeam.id)}
                      >
                        <FolderPlus size={14} /> Add Child Team
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => openEditTeam(selectedTeam)}
                      >
                        <Pencil size={14} /> Edit Team
                      </button>
                      {(canManageAllTeams || Boolean(selectedTeam.parent_team_id)) && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => {
                            setModalError('');
                            setReassignEmpTeamId(canManageAllTeams ? '' : (selectedTeam.parent_team_id ?? ''));
                            setReassignChildParentId(selectedTeam.parent_team_id ?? '');
                            setDeleteTeamTarget(selectedTeam);
                          }}
                        >
                          <Trash2 size={14} /> Delete Team
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Right Panel Tabs */}
                <SegmentedControl
                  ariaLabel="Team sections"
                  value={activeTab}
                  onChange={setActiveTab}
                  options={
                    detail.isUnassigned
                      ? [
                          { value: 'members', label: `Members (${detail.members.length})`, icon: <Users size={14} /> },
                          { value: 'rules', label: `Alert Rules (${detail.alertRules.length})`, icon: <Bell size={14} /> },
                        ]
                      : [
                          { value: 'info', label: 'Team Info', icon: <Info size={14} /> },
                          { value: 'members', label: `Members (${detail.members.length})`, icon: <Users size={14} /> },
                          { value: 'tracking', label: 'Tracking Settings', icon: <Settings size={14} /> },
                          { value: 'rules', label: `Alert Rules (${detail.alertRules.length})`, icon: <Bell size={14} /> },
                        ]
                  }
                />

                {/* TAB 1: TEAM INFO */}
                {activeTab === 'info' && detail.team && (
                  <div className="flex flex-col gap-[14px]">
                    <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-4">
                      <StatCard label="Direct Members" value={detail.members.length} icon={<Users size={14} className="muted" />} />
                      <StatCard label="Child Teams" value={detail.childTeams.length} icon={<FolderTree size={14} className="muted" />} />
                      <StatCard label="Alert Rules" value={detail.alertRules.length} icon={<Bell size={14} className="muted" />} />
                      <StatCard
                        label="Tracking Source"
                        value={
                          detail.effectiveTrackingSettings.inherited_from === 'team'
                            ? 'Custom'
                            : detail.effectiveTrackingSettings.inherited_from === 'parent_team'
                              ? 'Parent Team'
                              : 'Org Default'
                        }
                        icon={<ShieldCheck size={14} className="muted" />}
                      />
                    </div>

                    <div
                      className="grid grid-cols-1 gap-[12px] rounded-[10px] p-[14px] sm:grid-cols-2"
                      style={{ background: 'var(--bg-input)', border: '1px solid var(--border)' }}
                    >
                      <div>
                        <span className="muted block text-[11px] uppercase">Team Name</span>
                        <strong className="text-[14px]">{detail.team.name}</strong>
                      </div>
                      <div>
                        <span className="muted block text-[11px] uppercase">Team Code</span>
                        <strong className="text-[14px]">{detail.team.code || '—'}</strong>
                      </div>
                      <div>
                        <span className="muted block text-[11px] uppercase">Parent Team</span>
                        <strong className="text-[14px]">{detail.team.parent_team_name || 'Top-level (Organization)'}</strong>
                      </div>
                      <div>
                        <span className="muted block text-[11px] uppercase">Team Manager</span>
                        <strong className="text-[14px]">
                          {detail.team.manager_name
                            ? `${detail.team.manager_name} (${detail.team.manager_email})`
                            : 'Not assigned'}
                        </strong>
                      </div>
                      <div>
                        <span className="muted block text-[11px] uppercase">Default Work Shift</span>
                        <strong className="text-[14px]">{detail.team.default_shift_name || 'Inherit organization default'}</strong>
                      </div>
                      <div>
                        <span className="muted block text-[11px] uppercase">Last Updated</span>
                        <strong className="text-[14px] tabular">{formatTimestamp(detail.team.updated_at, timezone)}</strong>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="muted block text-[11px] uppercase">Description</span>
                        <p className="mt-[2px] text-[13px]">{detail.team.description || 'No description provided.'}</p>
                      </div>
                    </div>

                    <div>
                      <div className="mb-[8px] flex items-center justify-between">
                        <h3 className="text-[14px] font-semibold">Direct Child Teams ({detail.childTeams.length})</h3>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => openCreateTeam(detail.team!.id)}>
                          <FolderPlus size={13} /> Add Child Team
                        </button>
                      </div>
                      {detail.childTeams.length === 0 ? (
                        <p className="muted text-[13px]">No child teams under {detail.team.name}.</p>
                      ) : (
                        <div className="grid grid-cols-1 gap-[8px] sm:grid-cols-2">
                          {detail.childTeams.map((child) => (
                            <button
                              key={child.id}
                              type="button"
                              className="flex items-center justify-between rounded-[8px] px-[12px] py-[10px] text-left"
                              style={{
                                background: 'var(--bg-surface)',
                                border: '1px solid var(--border)',
                                cursor: 'pointer',
                              }}
                              onClick={() => setSelectedId(child.id)}
                            >
                              <div className="min-w-0">
                                <div className="truncate font-medium" title={child.name}>{child.name}</div>
                                {child.code && <div className="muted text-[11px]">{child.code}</div>}
                              </div>
                              <div className="flex items-center gap-[6px]">
                                <Badge tone={child.is_active ? 'positive' : 'neutral'}>
                                  {child.direct_member_count} members
                                </Badge>
                                <ChevronRight size={14} className="muted" />
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 2: MEMBERS */}
                {activeTab === 'members' && (
                  <div className="flex flex-col gap-[12px]">
                    <div className="flex flex-wrap items-center justify-between gap-[10px]">
                      <div className="toolbar">
                        <SearchInput
                          value={memberSearch}
                          onChange={setMemberSearch}
                          placeholder="Search members by name, email, ID…"
                          iconSize={14}
                          className="toolbar-grow"
                        />
                        <Badge tone="neutral">{filteredMembers.length} member{filteredMembers.length === 1 ? '' : 's'}</Badge>
                      </div>

                      <div className="toolbar">
                        {selectedMemberIds.length > 0 && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              setMoveDestinationTeamId(teams.find((t) => t.id !== selectedId)?.id ?? 'unassigned');
                              setMoveTargetIds(selectedMemberIds);
                            }}
                          >
                            <ArrowRightLeft size={14} /> Move Selected ({selectedMemberIds.length})
                          </button>
                        )}
                        {selectedTeam && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => {
                              setPickerIds([]);
                              setAddMembersOpen(true);
                            }}
                          >
                            <UserPlus size={14} /> Add Members
                          </button>
                        )}
                      </div>
                    </div>

                    {filteredMembers.length === 0 ? (
                      <EmptyState
                        icon={<Users size={24} />}
                        title={memberSearch ? 'No matching members' : detail.isUnassigned ? 'All employees are assigned to teams' : 'No members in this team'}
                        description={
                          detail.isUnassigned
                            ? 'Employees who are not assigned to any team will appear here.'
                            : 'Use "Add Members" to assign organization employees to this team.'
                        }
                        action={
                          selectedTeam && !memberSearch ? (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => {
                                setPickerIds([]);
                                setAddMembersOpen(true);
                              }}
                            >
                              <UserPlus size={14} /> Add Members
                            </button>
                          ) : undefined
                        }
                      />
                    ) : (
                      <TableFrame label="Team members" pagination={membersPagination}>
                        <table>
                          <thead>
                            <tr>
                              <th style={{ width: 36 }}>
                                <input
                                  type="checkbox"
                                  aria-label="Select all visible members"
                                  checked={
                                    membersPagination.items.length > 0 &&
                                    membersPagination.items.every((m) => selectedMemberIds.includes(m.user_id))
                                  }
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedMemberIds((prev) => [
                                        ...new Set([...prev, ...membersPagination.items.map((m) => m.user_id)]),
                                      ]);
                                    } else {
                                      const visible = new Set(membersPagination.items.map((m) => m.user_id));
                                      setSelectedMemberIds((prev) => prev.filter((id) => !visible.has(id)));
                                    }
                                  }}
                                />
                              </th>
                              <th>Employee</th>
                              <th>Employee ID</th>
                              <th>Assigned Shift</th>
                              <th>Role</th>
                              <th>Status</th>
                              <th className="actions-col">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {membersPagination.items.map((m) => {
                              const fullUser = userById.get(m.user_id);
                              return (
                                <tr key={m.user_id}>
                                  <td>
                                    <input
                                      type="checkbox"
                                      aria-label={`Select ${m.name}`}
                                      checked={selectedMemberIds.includes(m.user_id)}
                                      onChange={(e) => {
                                        if (e.target.checked) setSelectedMemberIds((prev) => [...prev, m.user_id]);
                                        else setSelectedMemberIds((prev) => prev.filter((id) => id !== m.user_id));
                                      }}
                                    />
                                  </td>
                                  <td>
                                    <div className="user-cell">
                                      <span className="avatar">{getInitials(m.name)}</span>
                                      <div className="user-cell-text">
                                        {fullUser && onSelectEmployee ? (
                                          <button
                                            type="button"
                                            className="emp-link-btn user-cell-name"
                                            onClick={() => onSelectEmployee(fullUser)}
                                          >
                                            {m.name}
                                          </button>
                                        ) : (
                                          <span className="user-cell-name">{m.name}</span>
                                        )}
                                        <span className="user-cell-sub">{m.email}</span>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="mono text-[12px]">{m.employee_code || m.user_id.slice(0, 10)}</td>
                                  <td>{m.assigned_shift_name || 'Default Shift'}</td>
                                  <td>
                                    <Badge tone={m.role === 'admin' ? 'accent' : m.role === 'manager' ? 'warning' : 'neutral'}>
                                      {m.role === 'admin' ? 'Admin' : m.role === 'manager' ? 'Team Manager' : 'Employee'}
                                    </Badge>
                                  </td>
                                  <td>
                                    <Badge tone={m.status === 'active' ? 'positive' : 'danger'} dot>
                                      {m.status === 'active' ? 'Active' : 'Suspended'}
                                    </Badge>
                                  </td>
                                  <td className="actions-col">
                                    <div className="inline-flex items-center justify-end gap-[6px]">
                                      <button
                                        type="button"
                                        className="btn btn-secondary btn-sm"
                                        onClick={() => {
                                          setMoveDestinationTeamId(teams.find((t) => t.id !== selectedId)?.id ?? 'unassigned');
                                          setMoveTargetIds([m.user_id]);
                                        }}
                                      >
                                        <ArrowRightLeft size={13} /> {detail.isUnassigned ? 'Assign' : 'Move'}
                                      </button>
                                      {selectedTeam && (
                                        <button
                                          type="button"
                                          className="btn btn-ghost btn-sm"
                                          onClick={() => setRemovingMember(m)}
                                        >
                                          <UserMinus size={13} /> Remove
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </TableFrame>
                    )}
                  </div>
                )}

                {/* TAB 3: TRACKING SETTINGS */}
                {activeTab === 'tracking' && selectedTeam && (
                  <form className="flex flex-col gap-[14px]" onSubmit={handleSaveTrackingSettings}>
                    <AlertBanner tone="info">
                      Monitoring is transparent to employees and restricted to authorized working sessions. Keystrokes, passwords, and sensitive URL query parameters are never collected.
                    </AlertBanner>

                    <div
                      className="flex flex-col gap-[12px] rounded-[10px] p-[14px]"
                      style={{ background: 'var(--bg-input)', border: '1px solid var(--border)' }}
                    >
                      <label className="checkbox-row font-medium">
                        <input
                          type="checkbox"
                          checked={trackingDraft.inheritFromParent}
                          onChange={(e) => {
                            const inherit = e.target.checked;
                            const fallback = detail.parentEffectiveTrackingSettings ?? detail.effectiveTrackingSettings;
                            setTrackingDraft((prev) => ({
                              ...prev,
                              inheritFromParent: inherit,
                              ...(inherit
                                ? {
                                    screenshotTracking: fallback.screenshot_tracking,
                                    screenshotIntervalSeconds: fallback.screenshot_interval_seconds,
                                    activityTracking: fallback.activity_tracking,
                                    websiteTracking: fallback.website_tracking,
                                    inactivityTracking: fallback.inactivity_tracking,
                                    breakTracking: fallback.break_tracking,
                                    alertMonitoring: fallback.alert_monitoring,
                                  }
                                : {}),
                            }));
                          }}
                        />
                        <span>
                          Inherit tracking settings from{' '}
                          {selectedTeam.parent_team_name ? `parent team (${selectedTeam.parent_team_name})` : 'organization defaults'}
                        </span>
                      </label>

                      <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-2">
                        {(
                          [
                            ['screenshotTracking', 'Screenshot Tracking', 'Capture periodic screenshots during active sessions'],
                            ['activityTracking', 'Activity Tracking', 'Track keyboard/mouse activity timestamps (no keystrokes)'],
                            ['websiteTracking', 'Website Tracking', 'Track visited domains for configured website alert rules'],
                            ['inactivityTracking', 'Inactivity Tracking', 'Detect idle periods during authorized working hours'],
                            ['breakTracking', 'Break Tracking', 'Monitor break sessions and overtime break thresholds'],
                            ['alertMonitoring', 'Alert Monitoring', 'Evaluate team alert rules and send configured notifications'],
                          ] as const
                        ).map(([key, label, hint]) => (
                          <label
                            key={key}
                            className="flex items-start justify-between gap-[10px] rounded-[8px] p-[10px]"
                            style={{
                              background: 'var(--bg-surface)',
                              border: '1px solid var(--border)',
                              opacity: trackingDraft.inheritFromParent ? 0.65 : 1,
                            }}
                          >
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium">{label}</div>
                              <div className="muted text-[11px]">{hint}</div>
                            </div>
                            <input
                              type="checkbox"
                              checked={trackingDraft[key]}
                              disabled={trackingDraft.inheritFromParent || saving}
                              onChange={(e) => setTrackingDraft((prev) => ({ ...prev, [key]: e.target.checked }))}
                            />
                          </label>
                        ))}
                      </div>

                      <div className="max-w-[280px]">
                        <label className="field">
                          <span className="field-label">Screenshot Interval (seconds)</span>
                          <input
                            type="number"
                            className="input tabular"
                            min={30}
                            max={3600}
                            disabled={trackingDraft.inheritFromParent || !trackingDraft.screenshotTracking || saving}
                            value={trackingDraft.screenshotIntervalSeconds}
                            onChange={(e) =>
                              setTrackingDraft((prev) => ({
                                ...prev,
                                screenshotIntervalSeconds: Number(e.target.value),
                              }))
                            }
                          />
                          <span className="field-hint">30 – 3600 seconds (default: 300s)</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-[8px]">
                      <button type="submit" className="btn btn-primary" disabled={saving}>
                        {saving ? 'Saving…' : 'Save Tracking Settings'}
                      </button>
                    </div>
                  </form>
                )}

                {/* TAB 4: ALERT RULES */}
                {activeTab === 'rules' && (
                  <div className="flex flex-col gap-[12px]">
                    <PanelHeader
                      title="Applicable Alert Rules"
                      subtitle={
                        detail.isUnassigned
                          ? 'Organization-wide rules applied to unassigned employees.'
                          : `Direct, inherited parent, and organization-wide rules active for ${detail.team?.name}.`
                      }
                      actions={
                        onOpenAlertRules && (
                          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAlertRules}>
                            <Bell size={14} /> Manage Alert Rules
                          </button>
                        )
                      }
                    />

                    {detail.alertRules.length === 0 ? (
                      <EmptyState
                        icon={<Bell size={24} />}
                        title="No alert rules assigned"
                        description="Configure team-specific or organization-wide alert rules in Settings → Alert Rules."
                        action={
                          onOpenAlertRules ? (
                            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAlertRules}>
                              Configure Alert Rules
                            </button>
                          ) : undefined
                        }
                      />
                    ) : (
                      <TableFrame label="Applicable alert rules" pagination={rulesPagination}>
                        <table>
                          <thead>
                            <tr>
                              <th>Rule Name</th>
                              <th>Alert Type</th>
                              <th>Assignment Source</th>
                              <th>Priority</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {rulesPagination.items.map((rule) => (
                              <tr key={rule.id}>
                                <td className="table-wrap-cell">
                                  <strong>{rule.name}</strong>
                                  {rule.description && <div className="muted text-[12px]">{rule.description}</div>}
                                </td>
                                <td>
                                  <Badge tone={ALERT_TYPE_META[rule.rule_type].tone}>
                                    <AlertTypeIcon type={rule.rule_type} />
                                    {ALERT_TYPE_META[rule.rule_type].label}
                                  </Badge>
                                </td>
                                <td>
                                  {rule.assignment_source === 'direct' ? (
                                    <Badge tone="positive">Direct Team Rule</Badge>
                                  ) : rule.assignment_source === 'inherited_parent' ? (
                                    <Badge tone="warning">
                                      Inherited from {rule.inherited_from_team_name || 'Parent Team'}
                                    </Badge>
                                  ) : (
                                    <Badge tone="neutral">Organization-Wide</Badge>
                                  )}
                                </td>
                                <td className="tabular">{rule.priority}</td>
                                <td>
                                  <Badge tone={rule.is_active ? 'positive' : 'neutral'} dot>
                                    {rule.is_active ? 'Active' : 'Inactive'}
                                  </Badge>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </TableFrame>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {/* CREATE / EDIT TEAM MODAL */}
      {teamModalMode && (
        <Modal
          open
          size="md"
          title={teamModalMode === 'edit' ? 'Edit Team' : teamForm.parentTeamId ? 'Add Child Team' : 'Create Team'}
          subtitle="Configure team hierarchy, manager, default work shift, and status."
          onClose={() => { if (!saving) setTeamModalMode(null); }}
        >
          <form className="dialog-form" onSubmit={handleSaveTeam}>
            <div className="fields-grid">
              <label className="field">
                <span className="field-label">
                  Team Name <span className="required-mark" aria-hidden="true">*</span>
                </span>
                <input
                  className="input"
                  required
                  maxLength={120}
                  disabled={saving}
                  value={teamForm.name}
                  onChange={(e) => setTeamForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g. Accounts, Engineering"
                />
              </label>

              <label className="field">
                <span className="field-label">Team Code (optional)</span>
                <input
                  className="input"
                  maxLength={40}
                  disabled={saving}
                  value={teamForm.code}
                  onChange={(e) => setTeamForm((prev) => ({ ...prev, code: e.target.value }))}
                  placeholder="e.g. FIN-01"
                />
              </label>
            </div>

            <label className="field">
              <span className="field-label">Description</span>
              <textarea
                className="input"
                rows={2}
                maxLength={500}
                disabled={saving}
                value={teamForm.description}
                onChange={(e) => setTeamForm((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="Optional team responsibilities or notes"
              />
            </label>

            <div className="fields-grid">
              <label className="field">
                <span className="field-label">Parent Team (optional)</span>
                <select
                  className="select"
                  disabled={saving}
                  value={teamForm.parentTeamId}
                  onChange={(e) => setTeamForm((prev) => ({ ...prev, parentTeamId: e.target.value }))}
                >
                  <option value="">None (Top-level parent team)</option>
                  {teams
                    .filter((t) => !invalidParentIds.has(t.id))
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                      </option>
                    ))}
                </select>
                <span className="field-hint">Circular parent-child relationships are automatically prevented.</span>
              </label>

              <label className="field">
                <span className="field-label">Team Manager</span>
                <select
                  className="select"
                  disabled={saving}
                  value={teamForm.managerUserId}
                  onChange={(e) => setTeamForm((prev) => ({ ...prev, managerUserId: e.target.value }))}
                >
                  <option value="">Not assigned</option>
                  {managers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.name} ({m.email})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="fields-grid">
              <label className="field">
                <span className="field-label">Default Work Shift (optional)</span>
                <select
                  className="select"
                  disabled={saving}
                  value={teamForm.defaultShiftId}
                  onChange={(e) => setTeamForm((prev) => ({ ...prev, defaultShiftId: e.target.value }))}
                >
                  <option value="">Inherit parent / organization default</option>
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.start_time.slice(0, 5)} – {s.end_time.slice(0, 5)})
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span className="field-label">Status</span>
                <select
                  className="select"
                  disabled={saving}
                  value={teamForm.isActive ? 'active' : 'inactive'}
                  onChange={(e) => setTeamForm((prev) => ({ ...prev, isActive: e.target.value === 'active' }))}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
            </div>

            {modalError && <AlertBanner tone="error">{modalError}</AlertBanner>}

            <div className="dialog-actions">
              <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => { setModalError(''); setTeamModalMode(null); }}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || !teamForm.name.trim()}>
                {saving ? 'Saving…' : teamModalMode === 'edit' ? 'Save Changes' : 'Create Team'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* DELETE TEAM WITH REASSIGNMENT MODAL */}
      {deleteTeamTarget && (
        <Modal
          open
          size="sm"
          title={`Delete Team: ${deleteTeamTarget.name}`}
          subtitle="Employee accounts are never deleted. Choose how to reassign existing members and child teams."
          onClose={() => { if (!saving) { setModalError(''); setDeleteTeamTarget(null); } }}
          footer={
            <div className="flex items-center justify-end gap-[8px]">
              <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={() => { setModalError(''); setDeleteTeamTarget(null); }}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger btn-sm" disabled={saving} onClick={() => void handleDeleteTeam()}>
                {saving ? 'Deleting…' : 'Delete Team'}
              </button>
            </div>
          }
        >
          <div className="flex flex-col gap-[12px]">
            {modalError && <AlertBanner tone="error">{modalError}</AlertBanner>}
            <AlertBanner tone="warning">
              This team has <strong>{deleteTeamTarget.direct_member_count}</strong> direct member(s) and{' '}
              <strong>{deleteTeamTarget.child_count}</strong> child team(s). Historical alert logs will retain this team&apos;s name snapshot.
            </AlertBanner>

            <label className="field">
              <span className="field-label">Reassign Direct Members To</span>
              <select
                className="select"
                disabled={saving}
                value={reassignEmpTeamId}
                onChange={(e) => setReassignEmpTeamId(e.target.value)}
              >
                {canManageAllTeams && <option value="">Move to Unassigned</option>}
                {teams
                  .filter((t) => t.id !== deleteTeamTarget.id)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
              </select>
            </label>

            {deleteTeamTarget.child_count > 0 && (
              <label className="field">
                <span className="field-label">Reassign Child Teams To</span>
                <select
                  className="select"
                  disabled={saving}
                  value={reassignChildParentId}
                  onChange={(e) => setReassignChildParentId(e.target.value)}
                >
                  {canManageAllTeams && <option value="">Promote to top-level teams</option>}
                  {teams
                    .filter((t) => !deleteDisallowedParents.has(t.id))
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
        </Modal>
      )}

      {/* ADD MEMBERS MODAL */}
      {addMembersOpen && selectedTeam && (
        <Modal
          open
          size="md"
          title={`Add Members to ${selectedTeam.name}`}
          subtitle="Employees already in another team will be transferred to this team (one primary team per employee)."
          onClose={() => { if (!saving) { setModalError(''); setAddMembersOpen(false); } }}
          footer={
            <div className="flex items-center justify-end gap-[8px]">
              <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={() => { setModalError(''); setAddMembersOpen(false); }}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={saving || pickerIds.length === 0}
                onClick={() => void handleAddMembers()}
              >
                {saving ? 'Assigning…' : `Assign ${pickerIds.length} Employee${pickerIds.length === 1 ? '' : 's'}`}
              </button>
            </div>
          }
        >
          {modalError && <AlertBanner tone="error" className="mb-3">{modalError}</AlertBanner>}
          <EmployeeMultiPicker
            employees={availableEmployeesForPicker}
            selectedIds={pickerIds}
            onChange={setPickerIds}
            emptyMessage="All eligible employees in this organization are already in this team."
          />
        </Modal>
      )}

      {/* MOVE MEMBERS MODAL */}
      {moveTargetIds && (
        <Modal
          open
          size="sm"
          title={`Move ${moveTargetIds.length} Employee${moveTargetIds.length === 1 ? '' : 's'}`}
          subtitle="Applicable team alert rules will update automatically after reassignment."
          onClose={() => { if (!saving) { setModalError(''); setMoveTargetIds(null); } }}
          footer={
            <div className="flex items-center justify-end gap-[8px]">
              <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={() => { setModalError(''); setMoveTargetIds(null); }}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={saving} onClick={() => void handleMoveMembers()}>
                {saving ? 'Moving…' : 'Confirm Move'}
              </button>
            </div>
          }
        >
          {modalError && <AlertBanner tone="error" className="mb-3">{modalError}</AlertBanner>}
          <label className="field">
            <span className="field-label">Destination Team</span>
            <select
              className="select"
              disabled={saving}
              value={moveDestinationTeamId}
              onChange={(e) => setMoveDestinationTeamId(e.target.value)}
            >
              {canManageAllTeams && <option value="unassigned">Unassigned</option>}
              {teams
                .filter((t) => t.id !== selectedId)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.parent_team_name ? `${t.parent_team_name} / ${t.name}` : t.name}
                  </option>
                ))}
            </select>
          </label>
        </Modal>
      )}

      {/* REMOVE MEMBER CONFIRMATION */}
      {removingMember && selectedTeam && (
        <ConfirmDialog
          open
          title="Remove Team Member"
          tone="danger"
          confirmLabel="Remove from Team"
          busy={saving}
          onClose={() => { if (!saving) { setModalError(''); setRemovingMember(null); } }}
          onConfirm={() => void handleRemoveMember()}
          description={
            <>
              {modalError && <AlertBanner tone="error" className="mb-3">{modalError}</AlertBanner>}
              Remove <strong>{removingMember.name}</strong> from <strong>{selectedTeam.name}</strong>?
              Their employee account will remain active and move to <strong>Unassigned</strong>.
            </>
          }
        />
      )}
    </div>
  );
}
