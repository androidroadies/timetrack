import { useState } from 'react';
import { ShieldCheck, Eye, Lock } from 'lucide-react';

interface ConsentModalProps {
  open: boolean;
  intervalSeconds: number;
  busy: boolean;
  onAccept: () => Promise<void>;
}

export function ConsentModal({
  open,
  intervalSeconds,
  busy,
  onAccept,
}: ConsentModalProps) {
  const [checked, setChecked] = useState(false);

  if (!open) return null;

  const intervalMinutes = Math.round(intervalSeconds / 60);
  const intervalText =
    intervalSeconds >= 60 ? `${intervalMinutes} minute(s)` : `${intervalSeconds} seconds`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-sky-500/15 p-3 text-sky-600 dark:text-sky-400">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Transparent Monitoring Notice & Consent
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Please review how authorized monitoring works before starting a session.
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-3 text-sm text-slate-700 dark:text-slate-300">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
              <Eye className="h-4 w-4 text-sky-500" />
              What is recorded during active monitoring
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-600 dark:text-slate-400">
              <li>
                Periodic screenshots across connected monitors every {intervalText} when you
                explicitly start or resume a monitoring session.
              </li>
              <li>
                Session start, pause, resume, stop timestamps, device name, and operating system.
              </li>
              <li>
                Uploads go directly to your isolated private employee folder on Google Drive.
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-900/50 dark:bg-emerald-950/20">
            <div className="flex items-center gap-2 font-semibold text-emerald-900 dark:text-emerald-300">
              <Lock className="h-4 w-4" />
              Privacy guarantees & controls
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-emerald-800 dark:text-emerald-300/90">
              <li>
                Keystrokes, passwords, clipboard contents, webcam video, and microphone audio are
                never captured.
              </li>
              <li>
                Monitoring automatically pauses when your computer sleeps or locks, and skips
                capture when configured sensitive applications are active.
              </li>
              <li>
                You can manually pause, resume, stop monitoring, or log out at any time.
              </li>
            </ul>
          </div>
        </div>

        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 text-xs text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800/50">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-sky-600"
          />
          <span>
            I acknowledge this transparent monitoring notice and consent to screenshot capture
            during sessions I manually start on this device.
          </span>
        </label>

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            disabled={!checked || busy}
            onClick={() => void onAccept()}
            className="rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Saving Consent...' : 'I Understand & Consent'}
          </button>
        </div>
      </div>
    </div>
  );
}
