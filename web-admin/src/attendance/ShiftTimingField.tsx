import { useEffect, useState } from 'react';
import { formatMinutes } from '../formatters';
import { NEW_TIMING, shiftMinutes, shiftOptionLabel } from './shiftTiming';

interface ShiftOption {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
}

interface Props {
  call: <T>(action: string, payload?: Record<string, unknown>) => Promise<T>;
  organizationId?: string | null;
  disabled: boolean;
}

/** Fields `shiftId`, `shiftStart` and `shiftEnd` of the Add user form. */
export function ShiftTimingField({ call, organizationId, disabled }: Props) {
  const [shifts, setShifts] = useState<ShiftOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');

  useEffect(() => {
    let active = true;
    setFailed(false);
    call<{ shifts: ShiftOption[] }>('list_shifts', { organization_id: organizationId })
      .then(result => { if (active) setShifts(result.shifts); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [call, organizationId, attempt]);

  return (
    <>
      <label className="field">
        <span className="field-label">Shift timing <span className="required-mark" aria-hidden="true">*</span></span>
        <select
          className="select"
          name="shiftId"
          required
          disabled={disabled}
          value={choice}
          onChange={event => setChoice(event.target.value)}
        >
          <option value="" disabled>{shifts || failed ? 'Select shift timing' : 'Loading shifts…'}</option>
          {shifts?.map(shift => <option key={shift.id} value={shift.id}>{shiftOptionLabel(shift)}</option>)}
          <option value={NEW_TIMING}>New timing…</option>
        </select>
        {choice !== NEW_TIMING && <span className="field-hint">Applies from today. Change it later in Work Schedule, under Assignments.</span>}
      </label>

      {failed && (
        <p role="alert" className="field-hint flex items-center gap-[8px]">
          Your shifts could not be loaded.
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt(value => value + 1)}>Try again</button>
        </p>
      )}

      {choice === NEW_TIMING && (
        <div className="field">
          <div className="fields-grid">
            <label className="field">
              <span className="field-label">Start time <span className="required-mark" aria-hidden="true">*</span></span>
              <input className="input" type="time" name="shiftStart" required disabled={disabled} value={start} onChange={event => setStart(event.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">End time <span className="required-mark" aria-hidden="true">*</span></span>
              <input className="input" type="time" name="shiftEnd" required disabled={disabled} value={end} onChange={event => setEnd(event.target.value)} />
            </label>
          </div>
          <span className="field-hint" aria-live="polite">
            {start && end && `${formatMinutes(shiftMinutes(start, end))}${end < start ? ', ending the next day' : ''}. `}
            Monday to Saturday with a 1-hour unpaid break. Saved as a shift you can reuse and edit in Work Schedule.
          </span>
        </div>
      )}
    </>
  );
}
