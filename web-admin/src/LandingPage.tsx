import { useState, type FormEvent } from 'react';
import {
  Activity as ActivityIcon,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  LockKeyhole,
  Moon,
  ShieldCheck,
  Sun,
  UserPlus,
  Users,
} from 'lucide-react';
import { AlertBanner, SegmentedControl } from './components';
import {
  LATEST_RELEASE_PAGE,
  MacDownloadLinks,
  type AppDownloadInfo,
} from './components/MacDownloadLinks';
import { loginErrorMessage } from '../../src/shared/loginError';
import skyTrackLogo from './logo.svg';

function slugifyOrgName(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

function LandingPreview() {
  return (
    <div className="workspace-preview" aria-label="Illustrative workspace preview">
      <div className="preview-topbar">
        <span className="preview-dots" aria-hidden="true"><i /><i /><i /></span>
        <span>Workspace overview</span>
        <span className="preview-label">Preview</span>
      </div>
      <div className="preview-body">
        <div className="preview-heading">
          <div><span className="preview-kicker">TEAM DASHBOARD</span><strong>Activity overview</strong></div>
          <span className="preview-period"><Clock size={13} /> Today</span>
        </div>
        <div className="preview-metrics">
          <div><span><Users size={14} /> Online</span><strong>12</strong></div>
          <div><span><ActivityIcon size={14} /> Active time</span><strong>86h 24m</strong></div>
          <div><span><Camera size={14} /> Captures</span><strong>148</strong></div>
        </div>
        <div className="preview-chart">
          <div><strong>Team activity</strong><span><i /> Active</span></div>
          <svg viewBox="0 0 500 90" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="preview-fill" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#7773ff" stopOpacity=".38" /><stop offset="1" stopColor="#7773ff" stopOpacity="0" /></linearGradient></defs>
            <path className="preview-gridline" d="M0 18H500 M0 48H500 M0 78H500" />
            <path fill="url(#preview-fill)" d="M0 74 C20 74 28 56 48 60 S78 67 100 48 S130 31 150 42 S180 58 200 43 S232 24 250 34 S277 43 300 31 S330 19 350 27 S381 43 400 25 S427 14 450 19 S480 11 500 5 L500 90 L0 90Z" />
            <path fill="none" stroke="#8783ff" strokeWidth="2.5" vectorEffect="non-scaling-stroke" d="M0 74 C20 74 28 56 48 60 S78 67 100 48 S130 31 150 42 S180 58 200 43 S232 24 250 34 S277 43 300 31 S330 19 350 27 S381 43 400 25 S427 14 450 19 S480 11 500 5" />
          </svg>
          <div className="preview-axis"><span>9 AM</span><span>11 AM</span><span>1 PM</span><span>3 PM</span><span>5 PM</span></div>
        </div>
      </div>
    </div>
  );
}

interface LandingPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  appDownload: AppDownloadInfo;
  configured: boolean;
  busy: boolean;
  error: string;
  onClearError: () => void;
  onLogin: (email: FormDataEntryValue | null, password: FormDataEntryValue | null) => Promise<void>;
  onSignup: (payload: {
    name: string;
    slug: string;
    adminName: string;
    adminEmail: string;
    adminPassword: string;
    timezone: string;
  }) => Promise<void>;
}

export function LandingPage({
  theme,
  onToggleTheme,
  appDownload,
  configured,
  busy,
  error,
  onClearError,
  onLogin,
  onSignup,
}: LandingPageProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [signupOrgName, setSignupOrgName] = useState('');
  const [signupOrgSlug, setSignupOrgSlug] = useState('');
  const [signupSlugEdited, setSignupSlugEdited] = useState(false);

  function switchAuthMode(mode: 'login' | 'signup') {
    setAuthMode(mode);
    onClearError();
    setShowPassword(false);
  }

  async function handleLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    await onLogin(form.get('email'), form.get('password'));
  }

  async function handleSignup(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    await onSignup({
      name: signupOrgName.trim(),
      slug: signupOrgSlug.trim().toLowerCase(),
      adminName: String(form.get('adminName') ?? '').trim(),
      adminEmail: String(form.get('adminEmail') ?? '').trim(),
      adminPassword: String(form.get('adminPassword') ?? ''),
      timezone,
    });
  }

  return (
    <div className="landing-page">
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <a className="landing-brand" href="#top">
            <img src={skyTrackLogo} alt="Sky Track" className="brand-logo" />
            <div className="landing-brand-text">
              <strong>Sky Track</strong>
              <small>Workforce Time &amp; Activity Monitor</small>
            </div>
          </a>

          <nav className="landing-links" aria-label="Landing navigation">
            <a href="#features">Features</a>
            <a href="#how-it-works">How it works</a>
            <a href="#download">Download</a>
            <a href="#admin-login" onClick={() => switchAuthMode('login')}>Admin Login</a>
            <a href="#admin-login" onClick={() => switchAuthMode('signup')}>Create Organization</a>
          </nav>

          <div className="landing-nav-actions">
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={onToggleTheme}
              aria-label="Toggle color theme"
              title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <a className="btn btn-primary" href="#download">
              <Download size={14} />
              <span>Get desktop app</span>
            </a>
          </div>
        </div>
      </header>

      <main id="top" className="landing-container">
        <section className="landing-hero">
          <div className="hero-copy">
            <span className="hero-pill">
              <span className="hero-pill-dot" aria-hidden="true" />
              <span>Windows and macOS Desktop App · {appDownload.version ?? 'Latest Release'}</span>
            </span>

            <h1 className="hero-title">
              A clearer view of <span>your team’s work.</span>
            </h1>

            <p className="hero-desc">
              Bring check-ins, active and idle time, and scheduled screenshots together in one
              workspace. Built for teams working across locations.
            </p>

            <div className="hero-actions" id="download">
              <a
                className="btn btn-primary btn-lg"
                href={appDownload.url}
                target="_blank"
                rel="noreferrer"
              >
                <Download size={16} />
                <span>Download for Windows</span>
              </a>
              <MacDownloadLinks armUrl={appDownload.armUrl} intelUrl={appDownload.intelUrl} />
              <a
                className="release-link"
                href={LATEST_RELEASE_PAGE}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={15} />
                <span>Release notes</span>
              </a>
            </div>

            <div className="hero-meta"><CheckCircle2 size={14} /> Windows &amp; macOS · Automatic updates</div>
            <LandingPreview />
          </div>

          <div className="login-card" id="admin-login">
            <SegmentedControl
              ariaLabel="Workspace access mode"
              className="mb-4"
              options={[
                { value: 'login', label: 'Sign in' },
                { value: 'signup', label: 'Create organization' },
              ]}
              value={authMode}
              onChange={switchAuthMode}
            />
            <div className="login-brand">
              <span className="login-icon">{authMode === 'signup' ? <UserPlus size={23} /> : <ShieldCheck size={23} />}</span>
              <div>
                <p className="eyebrow">{authMode === 'signup' ? 'NEW WORKSPACE' : 'WORKSPACE ACCESS'}</p>
                <h2>{authMode === 'signup' ? 'Create Organization' : 'Admin Console'}</h2>
              </div>
            </div>
            <p className="login-sub">
              {authMode === 'signup'
                ? 'Set up a dedicated workspace for your team and sign in as the organization administrator.'
                : 'Sign in with your administrator credentials to manage your workspace.'}
            </p>
            {!configured && (
              <AlertBanner tone="error" className="mb-[16px]">
                Supabase configuration is missing. Set the web build environment variables.
              </AlertBanner>
            )}
            {error && (
              <AlertBanner tone="error" className="mb-[16px]">
                {loginErrorMessage(error)}
              </AlertBanner>
            )}
            {authMode === 'login' ? (
              <form key="login" className="login-form" onSubmit={handleLogin}>
                <label className="field">
                  <span className="field-label">Email</span>
                  <input className="input" name="email" type="email" autoComplete="username" placeholder="admin@company.com" required />
                </label>
                <label className="field">
                  <span className="field-label">Password</span>
                  <span className="password-field">
                    <input className="input" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required maxLength={128} />
                    <button type="button" className="btn btn-ghost btn-icon btn-sm password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                  </span>
                </label>
                <button type="submit" className="btn btn-primary btn-full" disabled={busy || !configured}>
                  {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={16} />
                </button>
              </form>
            ) : (
              <form key="signup" className="login-form" onSubmit={handleSignup}>
                <label className="field">
                  <span className="field-label">Organization name</span>
                  <input
                    className="input"
                    name="name"
                    value={signupOrgName}
                    onChange={e => {
                      const nextName = e.target.value;
                      setSignupOrgName(nextName);
                      if (!signupSlugEdited) setSignupOrgSlug(slugifyOrgName(nextName));
                    }}
                    placeholder="Acme Corp"
                    maxLength={120}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Organization code</span>
                  <input
                    className="input"
                    name="slug"
                    value={signupOrgSlug}
                    onChange={e => {
                      setSignupSlugEdited(true);
                      setSignupOrgSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''));
                    }}
                    placeholder="acme-corp"
                    pattern="[a-z0-9][a-z0-9_\-]{1,62}"
                    title="2–63 lowercase letters, numbers, hyphens, or underscores"
                    minLength={2}
                    maxLength={63}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Your name</span>
                  <input className="input" name="adminName" autoComplete="name" placeholder="Alex Morgan" maxLength={100} required />
                </label>
                <label className="field">
                  <span className="field-label">Work email</span>
                  <input className="input" name="adminEmail" type="email" autoComplete="email" placeholder="alex@company.com" maxLength={254} required />
                </label>
                <label className="field">
                  <span className="field-label">Password</span>
                  <span className="password-field">
                    <input
                      className="input"
                      name="adminPassword"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="At least 12 characters"
                      minLength={12}
                      maxLength={128}
                      required
                    />
                    <button type="button" className="btn btn-ghost btn-icon btn-sm password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                  </span>
                </label>
                <button type="submit" className="btn btn-primary btn-full" disabled={busy || !configured}>
                  {busy ? 'Creating organization…' : 'Create organization'} <ArrowRight size={16} />
                </button>
              </form>
            )}
            <div className="login-download">
              <LockKeyhole size={16} />
              <span>Employee access is available in the <a href="#download" className="whitespace-nowrap">desktop app</a>.</span>
            </div>
          </div>
        </section>

        <section id="features" className="landing-section">
          <div className="landing-section-head">
            <p className="eyebrow">FEATURES</p>
            <h2>Everything your team needs in one place</h2>
            <p>Built for transparent attendance, accurate active-vs-idle separation, and simple workspace administration.</p>
          </div>

          <div className="features-grid">
            <article className="feature-card">
              <span className="feature-icon"><Clock size={18} /></span>
              <h3>Simple Check-In &amp; Out</h3>
              <p>Employees sign in once on the desktop app and check in or out with a single click, with work-schedule support.</p>
            </article>

            <article className="feature-card">
              <span className="feature-icon"><ActivityIcon size={18} /></span>
              <h3>1-Min Mouse &amp; Keyboard Audit</h3>
              <p>Verifies mouse and keyboard activity every minute without logging keystrokes, automatically separating idle periods.</p>
            </article>

            <article className="feature-card">
              <span className="feature-icon"><Camera size={18} /></span>
              <h3>Smart Screenshot Capture</h3>
              <p>Multi-monitor captures at configurable intervals and quality, automatically skipping excluded sensitive apps.</p>
            </article>

            <article className="feature-card">
              <span className="feature-icon"><ShieldCheck size={18} /></span>
              <h3>Live Admin Workspace</h3>
              <p>View live online devices, daily active totals, screenshot timelines, user accounts, and employee audit history.</p>
            </article>
          </div>
        </section>

        <section id="how-it-works" className="landing-section">
          <div className="landing-section-head">
            <p className="eyebrow">GET STARTED</p>
            <h2>Up and running in three steps</h2>
          </div>

          <div className="steps-grid">
            <article className="step-card">
              <span className="step-num">01</span>
              <h3>Download &amp; Install</h3>
              <p>Download the Windows installer (.exe) or the macOS installer (.dmg) for your Mac.</p>
            </article>

            <article className="step-card">
              <span className="step-num">02</span>
              <h3>Sign In</h3>
              <p>Launch Sky Track and sign in with the email and password provisioned by your workspace administrator.</p>
            </article>

            <article className="step-card">
              <span className="step-num">03</span>
              <h3>Check In &amp; Monitor</h3>
              <p>Click Check in to begin tracking active work, idle breaks, and scheduled screenshots automatically.</p>
            </article>
          </div>
        </section>

        <section className="download-banner">
          <div>
            <h2>Ready to install Sky Track?</h2>
            <p>Get the latest desktop installer{appDownload.version ? ` (${appDownload.version})` : ''} or manage your team in the Admin Console above.</p>
          </div>
          <div className="hero-actions" style={{ marginTop: 0 }}>
            <a
              className="btn btn-primary btn-lg"
              href={appDownload.url}
              target="_blank"
              rel="noreferrer"
            >
              <Download size={16} />
              <span>Download Windows Installer</span>
            </a>
            <MacDownloadLinks armUrl={appDownload.armUrl} intelUrl={appDownload.intelUrl} />
            <a className="btn btn-secondary btn-lg" href="#admin-login" onClick={() => switchAuthMode('login')}>
              <span>Admin Sign In</span>
            </a>
            <a className="btn btn-secondary btn-lg" href="#admin-login" onClick={() => switchAuthMode('signup')}>
              <span>Create Organization</span>
            </a>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <span>Sky Track · Workforce Time &amp; Activity Monitor</span>
          <span>{appDownload.version ? `Latest desktop build: ${appDownload.version}` : 'Windows and macOS Desktop Client & Web Admin'}</span>
        </div>
      </footer>
    </div>
  );
}
