import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ImagePlus, Search, Users } from 'lucide-react';
import type { ChatEmployee } from '@shared/chat';
import { ChatDialog } from './ChatDialog';
import { EmployeeAvatar } from './EmployeeAvatar';
import { GroupAvatar } from './GroupAvatar';

/** Name, description and picture: the same fields when creating and when editing a group. */
export function GroupDetailsFields({
  name, description, pictureUrl, onName, onDescription, onPicture, onRemovePicture,
}: {
  name: string;
  description: string;
  pictureUrl: string | null;
  onName: (value: string) => void;
  onDescription: (value: string) => void;
  onPicture: (file: File) => void;
  onRemovePicture: () => void;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  return (
    <>
      <div className="flex items-center gap-3">
        <GroupAvatar url={pictureUrl} size="lg" />
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => fileRef.current?.click()} className="dt-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px]">
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" /> {pictureUrl ? 'Change picture' : 'Add picture'}
          </button>
          {pictureUrl && (
            <button type="button" onClick={onRemovePicture} className="dt-btn-ghost rounded-lg px-2 py-1 text-[11px]">Remove</button>
          )}
          <p className="w-full text-[10px] text-[var(--dt-text-muted)]">JPG, PNG or WEBP, up to 5 MB</p>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".jpg,.jpeg,.png,.webp"
          className="hidden"
          aria-label="Group picture"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) onPicture(file);
          }}
        />
      </div>
      <label className="block">
        <span className="mb-1 block text-[11px] font-semibold text-[var(--dt-text-secondary)]">Group name</span>
        <input type="text" required autoFocus maxLength={100} value={name} onChange={(e) => onName(e.target.value)} placeholder="e.g. Engineering team" className="dt-input w-full px-3 py-2 text-xs" />
      </label>
      <label className="block">
        <span className="mb-1 block text-[11px] font-semibold text-[var(--dt-text-secondary)]">Description (optional)</span>
        <input type="text" maxLength={400} value={description} onChange={(e) => onDescription(e.target.value)} placeholder="What is this group for?" className="dt-input w-full px-3 py-2 text-xs" />
      </label>
    </>
  );
}

/** Preview address for a chosen picture, released when it changes. */
export function usePicturePreview(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setUrl(null); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

export function GroupCreationModal({
  employees,
  onClose,
  onCreate,
}: {
  employees: ChatEmployee[];
  onClose: () => void;
  onCreate: (payload: { name: string; description: string; memberIds: string[]; picture: File | null }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [picture, setPicture] = useState<File | null>(null);
  const [memberFilter, setMemberFilter] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const pictureUrl = usePicturePreview(picture);

  const filteredEmployees = useMemo(() => {
    const q = memberFilter.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) => e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q));
  }, [employees, memberFilter]);

  return (
    <ChatDialog
      title="Create group"
      icon={<Users className="h-3.5 w-3.5" aria-hidden="true" />}
      submitLabel="Create group"
      busyLabel="Creating…"
      submitDisabled={!name.trim()}
      onSubmit={() => onCreate({ name: name.trim(), description: description.trim(), memberIds: selected, picture })}
      onClose={onClose}
    >
      <GroupDetailsFields
        name={name}
        description={description}
        pictureUrl={pictureUrl}
        onName={setName}
        onDescription={setDescription}
        onPicture={setPicture}
        onRemovePicture={() => setPicture(null)}
      />
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <p className="text-[11px] font-semibold text-[var(--dt-text-secondary)]">Members</p>
          <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold" style={{ background: 'var(--dt-accent-soft)', color: 'var(--dt-accent-text)' }}>
            {selected.length} selected
          </span>
        </div>
        {employees.length > 5 && (
          <div className="relative mb-1.5">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--dt-text-muted)]" aria-hidden="true" />
            <input
              type="text"
              value={memberFilter}
              onChange={(e) => setMemberFilter(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
              placeholder="Filter colleagues…"
              aria-label="Filter colleagues"
              className="dt-input w-full py-1.5 pl-8 pr-3 text-xs"
            />
          </div>
        )}
        <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border p-1.5" style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-elevated)' }}>
          {filteredEmployees.length === 0 && <p className="py-4 text-center text-xs text-[var(--dt-text-muted)]">No matching colleagues.</p>}
          {filteredEmployees.map((emp) => {
            const checked = selected.includes(emp.email);
            return (
              <button
                key={emp.email}
                type="button"
                onClick={() => setSelected((prev) => (checked ? prev.filter((x) => x !== emp.email) : [...prev, emp.email]))}
                aria-pressed={checked}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-[var(--dt-surface-hover)]"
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
                  style={checked
                    ? { background: 'var(--dt-accent)', borderColor: 'var(--dt-accent)', color: '#ffffff' }
                    : { borderColor: 'var(--dt-border-strong)', background: 'var(--dt-input)' }}
                >
                  {checked && <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </ChatDialog>
  );
}
