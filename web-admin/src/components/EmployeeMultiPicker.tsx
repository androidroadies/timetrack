import { useMemo, useState } from 'react';
import type { User } from '../api';
import { getInitials } from '../formatters';
import { Badge } from './Badge';
import { SearchInput } from './SearchInput';

interface EmployeeMultiPickerProps {
  employees: User[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  placeholder?: string;
  emptyMessage?: string;
  maxHeight?: number;
  disabled?: boolean;
}

/**
 * Searchable multi-select employee picker scoped strictly to the current organization.
 */
export function EmployeeMultiPicker({
  employees,
  selectedIds,
  onChange,
  placeholder = 'Search employees by name, email, ID, or team…',
  emptyMessage = 'No matching employees found.',
  maxHeight = 240,
  disabled = false,
}: EmployeeMultiPickerProps) {
  const [search, setSearch] = useState('');
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((u) => {
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.employee_code ?? u.user_id).toLowerCase().includes(q) ||
        (u.team_name ?? 'unassigned').toLowerCase().includes(q)
      );
    });
  }, [employees, search]);

  const toggle = (userId: string) => {
    const next = new Set(selectedIds);
    if (next.has(userId)) next.delete(userId);
    else next.add(userId);
    onChange([...next]);
  };

  return (
    <div
      className="flex flex-col gap-[8px] rounded-[8px] p-[10px]"
      style={{ background: 'var(--bg-input)', border: '1px solid var(--border)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-[8px]">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={placeholder}
          iconSize={13}
          className="min-w-[180px] flex-1"
        />
        <div className="flex items-center gap-[6px]">
          <Badge tone={selectedIds.length > 0 ? 'accent' : 'neutral'}>
            {selectedIds.length} selected
          </Badge>
          {filtered.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={disabled}
              onClick={() => {
                const next = new Set(selectedIds);
                filtered.forEach((u) => next.add(u.user_id));
                onChange([...next]);
              }}
            >
              Select Visible
            </button>
          )}
          {selectedIds.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={disabled}
              onClick={() => onChange([])}
            >
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-[3px] overflow-y-auto pr-[4px]" style={{ maxHeight }}>
        {filtered.length === 0 ? (
          <p className="muted py-[14px] text-center text-[13px]">{emptyMessage}</p>
        ) : (
          filtered.map((u) => {
            const checked = selectedSet.has(u.user_id);
            return (
              <label
                key={u.user_id}
                className="flex cursor-pointer items-center justify-between gap-[8px] rounded-[6px] px-[8px] py-[6px]"
                style={{
                  background: checked ? 'var(--accent-soft)' : 'transparent',
                }}
              >
                <div className="flex min-w-0 items-center gap-[8px]">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggle(u.user_id)}
                  />
                  <span className="avatar" style={{ width: 26, height: 26, fontSize: 11 }}>
                    {getInitials(u.name)}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium" title={u.name}>{u.name}</div>
                    <div className="muted truncate text-[11px]" title={u.email}>
                      {u.email}
                      {u.employee_code ? ` · ${u.employee_code}` : ''}
                    </div>
                  </div>
                </div>
                <Badge tone={u.team_name ? 'neutral' : 'warning'} title={u.team_name || undefined} className="max-w-[45%]">
                  <span className="truncate">{u.team_name || 'Unassigned'}</span>
                </Badge>
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}
