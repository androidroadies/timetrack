import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SupabaseEmployeePage } from './SupabaseEmployeePage';
import type { SupabaseDesktopApi } from '@shared/supabaseDesktop';
import './index.css';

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
  if (enabled === null) return <div className="p-8">Loading workspace…</div>;
  return enabled ? <SupabaseEmployeePage /> : <App />;
}

createRoot(rootEl).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
