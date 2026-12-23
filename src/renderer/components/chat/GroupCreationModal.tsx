import { useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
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
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await onCreate({ name: name.trim(), description: description.trim(), memberIds: selected });
      setName('');
      setDescription('');
      setSelected([]);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <form
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-950 p-4 text-zinc-100 shadow-2xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Create Organisation Group</h3>
          <button type="button" onClick={onClose} className="rounded p-1 text-zinc-400 hover:text-zinc-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Group name"
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Description (optional)"
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
          />

          <div>
            <p className="mb-1.5 text-[11px] font-medium text-zinc-400">
              Select members ({selected.length} selected)
            </p>
            <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-900/60 p-2">
              {employees.map((emp) => {
                const checked = selected.includes(emp.id);
                return (
                  <label
                    key={emp.id}
                    className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-xs hover:bg-zinc-800/70"
                  >
                    <span className="flex items-center gap-2">
                      <EmployeeAvatar name={emp.name} status={emp.presence} size="sm" />
                      <span>{emp.name}</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(emp.id)}
                      className="accent-sky-500"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-900"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="rounded-xl bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-sky-400 disabled:opacity-50"
          >
            {busy ? 'Creating…' : 'Create Group'}
          </button>
        </div>
      </form>
    </div>
  );
}
