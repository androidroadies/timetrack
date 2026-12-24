import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FolderTree, Users } from 'lucide-react';
import type { TeamSummary } from '../api';
import { Badge } from './Badge';
import { SearchInput } from './SearchInput';

interface TeamTreeSelectorProps {
  teams: TeamSummary[];
  scopeType: 'all_teams' | 'selected_teams';
  onScopeTypeChange: (next: 'all_teams' | 'selected_teams') => void;
  selectedTeamIds: string[];
  onSelectedTeamIdsChange: (next: string[]) => void;
  includeChildTeams: boolean;
  onIncludeChildTeamsChange: (next: boolean) => void;
  canSelectAllTeams?: boolean;
  disabled?: boolean;
}

interface TreeNode {
  team: TeamSummary;
  children: TreeNode[];
}

function buildTeamTree(teams: TeamSummary[]): TreeNode[] {
  const byId = new Map(teams.map((t) => [t.id, t]));
  const nodeMap = new Map<string, TreeNode>(teams.map((t) => [t.id, { team: t, children: [] }]));
  const roots: TreeNode[] = [];
  for (const t of teams) {
    const node = nodeMap.get(t.id)!;
    if (t.parent_team_id && byId.has(t.parent_team_id)) {
      nodeMap.get(t.parent_team_id)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortNodes = (list: TreeNode[]) => {
    list.sort((a, b) => a.team.name.localeCompare(b.team.name));
    list.forEach((n) => sortNodes(n.children));
  };
  sortNodes(roots);
  return roots;
}

function collectDescendantIds(node: TreeNode, out: Set<string>) {
  for (const child of node.children) {
    out.add(child.team.id);
    collectDescendantIds(child, out);
  }
}

/**
 * Searchable multi-select hierarchical team tree selector for Alert Rules.
 */
export function TeamTreeSelector({
  teams,
  scopeType,
  onScopeTypeChange,
  selectedTeamIds,
  onSelectedTeamIdsChange,
  includeChildTeams,
  onIncludeChildTeamsChange,
  canSelectAllTeams = true,
  disabled = false,
}: TeamTreeSelectorProps) {
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const selectedSet = useMemo(() => new Set(selectedTeamIds), [selectedTeamIds]);
  const tree = useMemo(() => buildTeamTree(teams), [teams]);

  const inheritedByParent = useMemo(() => {
    const covered = new Set<string>();
    if (!includeChildTeams) return covered;
    const walk = (nodes: TreeNode[], parentSelected: boolean) => {
      for (const n of nodes) {
        if (parentSelected && !selectedSet.has(n.team.id)) {
          covered.add(n.team.id);
        }
        walk(n.children, parentSelected || selectedSet.has(n.team.id));
      }
    };
    walk(tree, false);
    return covered;
  }, [tree, selectedSet, includeChildTeams]);

  const visibleIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const matching = new Set<string>();
    const visit = (node: TreeNode): boolean => {
      const selfMatch =
        node.team.name.toLowerCase().includes(q) ||
        (node.team.code ?? '').toLowerCase().includes(q);
      let childMatch = false;
      for (const c of node.children) {
        if (visit(c)) childMatch = true;
      }
      if (selfMatch || childMatch) {
        matching.add(node.team.id);
        return true;
      }
      return false;
    };
    tree.forEach(visit);
    return matching;
  }, [tree, search]);

  const toggleTeam = (teamId: string) => {
    const next = new Set(selectedTeamIds);
    if (next.has(teamId)) next.delete(teamId);
    else next.add(teamId);
    onSelectedTeamIdsChange([...next]);
  };

  const selectAll = () => {
    onSelectedTeamIdsChange(teams.map((t) => t.id));
  };

  const deselectAll = () => {
    onSelectedTeamIdsChange([]);
  };

  const renderNode = (node: TreeNode, depth: number) => {
    if (visibleIds && !visibleIds.has(node.team.id)) return null;
    const hasChildren = node.children.length > 0;
    const isExpanded = search.trim() ? true : !collapsed[node.team.id];
    const isSelected = selectedSet.has(node.team.id);
    const isInherited = inheritedByParent.has(node.team.id);

    return (
      <div key={node.team.id}>
        <div
          className="flex items-center justify-between gap-[8px] rounded-[6px] px-[8px] py-[5px]"
          style={{
            paddingLeft: `${8 + depth * 18}px`,
            background: isSelected ? 'var(--accent-soft)' : 'transparent',
          }}
        >
          <div className="flex min-w-0 items-center gap-[6px]">
            {hasChildren ? (
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                style={{ width: 20, height: 20, padding: 0 }}
                aria-label={isExpanded ? `Collapse ${node.team.name}` : `Expand ${node.team.name}`}
                onClick={() => setCollapsed((prev) => ({ ...prev, [node.team.id]: !prev[node.team.id] }))}
              >
                {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              </button>
            ) : (
              <span style={{ width: 20, display: 'inline-block' }} />
            )}
            <label className="flex min-w-0 cursor-pointer items-center gap-[8px]">
              <input
                type="checkbox"
                checked={isSelected}
                disabled={disabled}
                onChange={() => toggleTeam(node.team.id)}
              />
              <span className="truncate text-[13px] font-medium">{node.team.name}</span>
              {!node.team.is_active && <Badge tone="neutral">Inactive</Badge>}
              {isInherited && <Badge tone="accent">Covered via parent</Badge>}
            </label>
          </div>
          <span className="muted shrink-0 text-[11px] tabular">
            <Users size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />
            {node.team.direct_member_count}
          </span>
        </div>
        {hasChildren && isExpanded && node.children.map((c) => renderNode(c, depth + 1))}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-[10px]">
      <div className="flex flex-wrap items-center justify-between gap-[8px]">
        <div className="flex flex-wrap items-center gap-[12px]">
          {canSelectAllTeams && (
            <label className="inline-flex cursor-pointer items-center gap-[6px] text-[13px]">
              <input
                type="radio"
                name="teamScopeType"
                checked={scopeType === 'all_teams'}
                disabled={disabled}
                onChange={() => onScopeTypeChange('all_teams')}
              />
              <span>All Teams (Organization-wide)</span>
            </label>
          )}
          <label className="inline-flex cursor-pointer items-center gap-[6px] text-[13px]">
            <input
              type="radio"
              name="teamScopeType"
              checked={scopeType === 'selected_teams'}
              disabled={disabled}
              onChange={() => onScopeTypeChange('selected_teams')}
            />
            <span>Selected Teams</span>
          </label>
        </div>

        {scopeType === 'selected_teams' && (
          <Badge tone={selectedTeamIds.length > 0 ? 'accent' : 'neutral'}>
            {selectedTeamIds.length} selected
            {includeChildTeams && inheritedByParent.size > 0 ? ` (+${inheritedByParent.size} child)` : ''}
          </Badge>
        )}
      </div>

      {scopeType === 'all_teams' ? (
        <p className="field-hint">
          Applies automatically to all existing teams, newly created teams, and unassigned employees in this organization.
        </p>
      ) : (
        <div
          className="flex flex-col gap-[8px] rounded-[8px] p-[10px]"
          style={{ background: 'var(--bg-input)', border: '1px solid var(--border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-[8px]">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search teams…"
              iconSize={13}
              className="min-w-[180px] flex-1"
            />
            <div className="flex items-center gap-[6px]">
              <button type="button" className="btn btn-secondary btn-sm" disabled={disabled || teams.length === 0} onClick={selectAll}>
                Select All
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={disabled || selectedTeamIds.length === 0} onClick={deselectAll}>
                Deselect All
              </button>
            </div>
          </div>

          <label className="checkbox-row text-[13px]">
            <input
              type="checkbox"
              checked={includeChildTeams}
              disabled={disabled}
              onChange={(e) => onIncludeChildTeamsChange(e.target.checked)}
            />
            <span>Include Child Teams (automatically apply to sub-teams under selected parent teams)</span>
          </label>

          <div
            className="flex flex-col gap-[2px] overflow-y-auto pr-[4px]"
            style={{ maxHeight: 220 }}
          >
            {teams.length === 0 ? (
              <div className="muted flex items-center gap-[8px] py-[12px] text-[13px]">
                <FolderTree size={15} />
                <span>No teams created yet. Create teams under Workforce Management → Teams first.</span>
              </div>
            ) : (
              tree.map((node) => renderNode(node, 0))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
