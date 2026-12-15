import { useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ExternalLink,
  FolderPlus,
  KeyRound,
  LogIn,
  ShieldCheck,
} from 'lucide-react';
import type { AuthStateDTO } from '@shared/types';
import { getDesktopApi } from '../../services/desktopApi';

interface LoginPageProps {
  auth: AuthStateDTO;
  onAuthUpdated: (next: AuthStateDTO) => void;
}

export function LoginPage({ auth, onAuthUpdated }: LoginPageProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showOAuthForm, setShowOAuthForm] = useState(auth.needsOAuthConfig);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [rootFolderId, setRootFolderId] = useState(auth.rootFolderId);

  const handleSignIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await getDesktopApi().auth.signIn();
      onAuthUpdated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOAuth = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await getDesktopApi().auth.saveOAuthConfig({
        clientId,
        clientSecret: clientSecret || undefined,
        rootFolderId,
      });
      onAuthUpdated(next);
      setShowOAuthForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid OAuth configuration.');
    } finally {
      setBusy(false);
    }
  };

  const handleBootstrap = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await getDesktopApi().auth.bootstrapWorkspace();
      onAuthUpdated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to initialize Drive workspace.');
    } finally {
      setBusy(false);
    }
  };

  const combinedError = error || auth.authError;

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-100 via-sky-50 to-slate-200 p-6 dark:from-slate-950 dark:via-slate-900 dark:to-slate-950">
      <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-8 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-600 text-white shadow-md">
            <ShieldCheck className="h-7 w-7" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">
              Employee Monitor
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Authorized screenshot monitoring &amp; Google Drive sync
            </p>
          </div>
        </div>

        <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs dark:border-slate-800 dark:bg-slate-950/60">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-slate-600 dark:text-slate-400">
              Drive Root Folder
            </span>
            <button
              type="button"
              onClick={() =>
                void getDesktopApi().system.openExternalUrl(
                  `https://drive.google.com/drive/folders/${auth.rootFolderId}`,
                )
              }
              className="inline-flex items-center gap-1 font-semibold text-sky-600 hover:underline dark:text-sky-400"
            >
              Open in Drive
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
          <div className="mt-1 break-all font-mono text-[11px] text-slate-700 dark:text-slate-300">
            {auth.rootFolderId}
          </div>
          <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              OAuth Config:{' '}
              <strong className="text-slate-700 dark:text-slate-200">
                {auth.oauthConfigSource === 'none'
                  ? 'Not Configured'
                  : auth.oauthConfigSource === 'env'
                    ? 'Environment Build'
                    : 'Local Encrypted Store'}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => setShowOAuthForm((v) => !v)}
              className="inline-flex items-center gap-1 font-medium text-sky-600 hover:underline dark:text-sky-400"
            >
              <KeyRound className="h-3 w-3" />
              {showOAuthForm ? 'Hide OAuth Setup' : 'Configure OAuth'}
            </button>
          </div>
        </div>

        {combinedError && (
          <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-rose-300 bg-rose-50 p-3.5 text-xs text-rose-900 dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{combinedError}</span>
          </div>
        )}

        {showOAuthForm && (
          <form
            onSubmit={(e) => void handleSaveOAuth(e)}
            className="mt-4 space-y-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
          >
            <div className="text-xs font-semibold text-slate-900 dark:text-white">
              Google OAuth 2.0 Desktop App Configuration
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                OAuth Client ID
              </label>
              <input
                type="text"
                required
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="1234567890-abcdefg.apps.googleusercontent.com"
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                OAuth Client Secret (from Google Desktop App JSON, stored via OS Keychain/DPAPI)
              </label>
              <input
                type="password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder="Optional if PKCE-only, required for Google Desktop client"
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Root Folder ID
              </label>
              <input
                type="text"
                required
                value={rootFolderId}
                onChange={(e) => setRootFolderId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600"
            >
              Save OAuth Configuration Securely
            </button>
          </form>
        )}

        {auth.needsWorkspaceBootstrap && (
          <div className="mt-5 rounded-2xl border border-sky-300 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950/40">
            <div className="flex items-center gap-2 text-sm font-bold text-sky-900 dark:text-sky-200">
              <FolderPlus className="h-4 w-4" />
              Initialize Google Drive Workspace
            </div>
            <p className="mt-1 text-xs text-sky-800 dark:text-sky-300">
              Signed in as <strong>{auth.user?.email}</strong>. The target Drive folder does not
              have <code>Config/approved_users.json</code> yet. Initialize the folder structure
              and register your account as the initial Administrator?
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBootstrap()}
              className="mt-3 w-full rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {busy ? 'Initializing Workspace...' : 'Initialize Workspace as Admin'}
            </button>
          </div>
        )}

        <div className="mt-6 space-y-3">
          <button
            type="button"
            disabled={busy || auth.needsOAuthConfig}
            onClick={() => void handleSignIn()}
            className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-sky-600 px-5 py-3 text-sm font-semibold text-white shadow-md transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <LogIn className="h-4 w-4" />
            {busy ? 'Waiting for Google Sign-In...' : 'Sign in with Google'}
          </button>

          {auth.user && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void getDesktopApi().auth.signOut().then(onAuthUpdated)
              }
              className="w-full rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Switch Google Account
            </button>
          )}
        </div>

        <p className="mt-5 text-center text-[11px] text-slate-500 dark:text-slate-400">
          OAuth tokens are encrypted locally via OS credential storage (DPAPI / macOS Keychain).
          No passwords are stored in plain text.
        </p>
      </div>
    </div>
  );
}
