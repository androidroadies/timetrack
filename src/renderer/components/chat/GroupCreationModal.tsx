import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Search, Users, X } from 'lucide-react';
import type { ChatEmployee } from '@shared/chat';
import { EmployeeAvatar } from './EmployeeAvatar';

export function GroupCreationModal({
  open,
  employees,
  onClose,
  onCreate,
}: {
  open: boolean;
  employees: ChatEmployee[];
  onClose: () => void;
  onCreate: (payload: { name: string; description: string; memberIds: string[] }) => Promise<void> | void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [memberFilter, setMemberFilter] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  const filteredEmployees = useMemo(() => {
    const q = memberFilter.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (e) => e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q),
    );
  }, [employees, memberFilter]);

  if (!open) return null;

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setSubmitError('');
    try {
      await onCreate({ name: name.trim(), description: description.trim(), memberIds: selected });
      setName('');
      setDescription('');
      setMemberFilter('');
      setSelected([]);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not create group');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dt-create-group-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
    >
      <form
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-md rounded-2xl border p-4 shadow-2xl"
        style={{
          borderColor: 'var(--dt-border)',
          background: 'var(--dt-surface)',
          color: 'var(--dt-text)',
        }}
      >
        <div
          className="mb-3 flex items-center justify-between border-b pb-2.5"
          style={{ borderColor: 'var(--dt-border)' }}
        >
          <div className="flex items-center gap-2">
            <div
              className="flex h-7 w-7 items-center justify-center rounded-lg"
              style={{ background: 'var(--dt-accent-soft)', color: 'var(--dt-accent-text)' }}
            >
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <h3 id="dt-create-group-title" className="text-sm font-semibold text-[var(--dt-text)]">
              Create Organisation Group
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create group modal"
            className="dt-icon-btn h-7 w-7"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <label htmlFor="dt-group-name" className="mb-1 block text-[11px] font-semibold text-[var(--dt-text-secondary)]">
              Group name <span className="text-rose-500">*</span>
            </label>
            <input
              id="dt-group-name"
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Engineering Team"
              className="dt-input w-full px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label htmlFor="dt-group-desc" className="mb-1 block text-[11px] font-semibold text-[var(--dt-text-secondary)]">
              Description (optional)
            </label>
            <input
              id="dt-group-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this group for?"
              className="dt-input w-full px-3 py-2 text-xs"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-[11px] font-semibold text-[var(--dt-text-secondary)]">
                Select members
              </p>
              <span
                className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                style={{ background: 'var(--dt-accent-soft)', color: 'var(--dt-accent-text)' }}
              >
                {selected.length} selected
              </span>
            </div>

            {employees.length > 5 && (
              <div className="relative mb-1.5">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--dt-text-muted)]"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value)}
                  placeholder="Filter colleagues…"
                  aria-label="Filter colleagues"
                  className="dt-input w-full py-1.5 pl-8 pr-3 text-xs"
                />
              </div>
            )}

            <div
              className="max-h-44 space-y-1 overflow-y-auto rounded-xl border p-1.5"
              style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}
            >
              {filteredEmployees.length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--dt-text-muted)]">No matching colleagues.</p>
              ) : (
                filteredEmployees.map((emp) => {
                  const checked = selected.includes(emp.id);
                  return (
                    <button
                      key={emp.id}
                      type="button"
                      onClick={() => toggle(emp.id)}
                      aria-pressed={checked}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--dt-surface-hover)]"
                      style={checked ? { background: 'var(--dt-accent-soft)' } : undefined}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <EmployeeAvatar name={emp.name} status={emp.presence} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-[var(--dt-text)]">{emp.name}</span>
                          <span className="block truncate text-[10px] text-[var(--dt-text-muted)]">{emp.email}</span>
                        </span>
                      </span>
                      <span
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                        style={
                          checked
                            ? {
                                background: 'var(--dt-accent)',
                                borderColor: 'var(--dt-accent)',
                                color: '#ffffff',
                              }
                            : {
                                borderColor: 'var(--dt-border-strong)',
                                background: 'var(--dt-input)',
                              }
                        }
                      >
                        {checked && <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {submitError && (
          <div
            role="alert"
            className="mt-3 rounded-lg border px-2.5 py-1.5 text-xs"
            style={{
              background: 'var(--dt-danger-bg)',
              borderColor: 'var(--dt-danger-border)',
              color: 'var(--dt-danger-text)',
            }}
          >
            {submitError}
          </div>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="dt-btn-secondary rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="dt-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            {busy ? 'Creating…' : 'Create Group'}
          </button>
        </div>
      </form>
    </div>
  );
}
