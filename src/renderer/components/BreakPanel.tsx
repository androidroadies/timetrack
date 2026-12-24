import { useEffect, useRef, useState } from 'react';
import { Coffee } from 'lucide-react';
import { ACTIVITY_REASON_MAX_LENGTH, type BreakTypeOption, type SupabaseDesktopState } from '@shared/supabaseDesktop';
import { formatDurationHms } from '@shared/time';

/** Break types are limited to 80 characters, so this always leaves room for the name in front of the note. */
const NOTE_MAX_LENGTH = ACTIVITY_REASON_MAX_LENGTH - 100;

interface BreakPickerProps {
  types: BreakTypeOption[];
  busy: boolean;
  onStart: (type: BreakTypeOption, note: string) => void;
  onCancel: () => void;
}

export function BreakPicker({ types, busy, onStart, onCancel }: BreakPickerProps) {
  const [note, setNote] = useState('');
  const panel = useRef<HTMLElement>(null);
  useEffect(() => panel.current?.focus(), []);

  return (
    <section ref={panel} tabIndex={-1} aria-labelledby="break-picker-title" className="dt-card space-y-2.5 p-3.5 outline-none">
      <div>
        <h2 id="break-picker-title" className="text-xs font-semibold text-[var(--dt-text)]">Take a break</h2>
        <p className="text-[11px] text-[var(--dt-text-muted)]">Choose a type to start your break.</p>
      </div>
      <input
        className="dt-input w-full px-3 py-2 text-xs"
        aria-label="Note (optional)"
        placeholder="Add a note first (optional)"
        maxLength={NOTE_MAX_LENGTH}
        disabled={busy}
        value={note}
        onChange={event => setNote(event.target.value)}
      />
      <div className="grid gap-1.5">
        {types.map(type => (
          <button
            key={type.id ?? type.name}
            type="button"
            disabled={busy}
            onClick={() => onStart(type, note.trim())}
            className="dt-btn-secondary flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold disabled:opacity-50"
          >
            <span className="min-w-0 break-words">{type.name}</span>
            {type.allowedMinutes !== null && (
              <span className="shrink-0 text-[11px] font-medium text-[var(--dt-text-secondary)]">
                {type.allowedMinutes} min · {type.isPaid ? 'Paid' : 'Unpaid'}
              </span>
            )}
          </button>
        ))}
      </div>
      <button
        type="button"
        className="dt-btn-secondary w-full rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-50"
        disabled={busy}
        onClick={onCancel}
      >
        Cancel
      </button>
    </section>
  );
}

export function BreakStatus({ current }: { current: NonNullable<SupabaseDesktopState['currentBreak']> }) {
  const allowedSeconds = current.allowedMinutes === null ? null : current.allowedMinutes * 60;
  const overSeconds = allowedSeconds === null ? 0 : current.elapsedSeconds - allowedSeconds;
  const over = overSeconds > 0;
  const allowance = allowedSeconds === null
    ? null
    : over
      ? `${Math.ceil(overSeconds / 60)} min over your ${current.allowedMinutes} min`
      : `${Math.ceil(-overSeconds / 60)} of ${current.allowedMinutes} min left`;

  return (
    <section
      aria-label="Current break"
      className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3"
      style={{
        background: over ? 'var(--dt-danger-bg)' : 'var(--dt-warning-bg)',
        borderColor: over ? 'var(--dt-danger-border)' : 'var(--dt-warning-border)',
        color: over ? 'var(--dt-danger-text)' : 'var(--dt-warning-text)',
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Coffee className="h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="break-words text-xs font-semibold">{current.name}</p>
          {allowance && <p className="text-[11px]">{allowance}</p>}
        </div>
      </div>
      <span className="shrink-0 text-base font-bold tabular-nums" aria-label="Time on break">
        {formatDurationHms(current.elapsedSeconds)}
      </span>
    </section>
  );
}
