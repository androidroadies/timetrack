import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SupabaseEmployeePage } from './SupabaseEmployeePage';
import skyTrackLogo from '../Group.svg';
import type { SupabaseDesktopApi } from '@shared/supabaseDesktop';
import './index.css';

// Hydrate desktop theme preference before initial render to prevent flash
try {
  const savedTheme = localStorage.getItem('skytrack.desktop.theme');
  if (savedTheme === 'light') {
    document.documentElement.dataset.theme = 'light';
  }
} catch {
  // Ignore storage access errors
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

function Root() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    const bridge = (window as unknown as { supabaseDesktop: SupabaseDesktopApi }).supabaseDesktop;
    void bridge.state().then(s => setEnabled(s.enabled)).catch(() => setEnabled(false));
  }, []);
  if (enabled === null) {
    return (
      <div className="dt-shell flex h-screen flex-col items-center justify-center gap-3 p-6 text-xs text-[var(--dt-text-muted)]">
        <img src={skyTrackLogo} alt="Sky Track" className="h-10 w-auto" />
        <span>Loading Sky Track…</span>
      </div>
    );
  }
  return enabled ? <SupabaseEmployeePage /> : <App />;
}

createRoot(rootEl).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
