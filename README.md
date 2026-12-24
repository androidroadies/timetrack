# Employee Monitor

## Admin website and Supabase mode

The browser admin dashboard can be published on GitHub Pages and connected to
Supabase. The desktop app supports an optional Supabase mode alongside its
existing Google Drive mode. Follow the [deployment guide](docs/SUPABASE_ADMIN_SETUP.md)
to configure the project, create the first admin, deploy the Edge Function,
and publish the website.

Cross-platform desktop application (Windows 10/11 & macOS) built with **Electron**, **React**, **TypeScript**, and **Tailwind CSS** for authorized employee screenshot monitoring. It supports Google Drive synchronization and an optional Supabase mode with a browser-based admin dashboard.

## Key Capabilities

- **Internal chat (Supabase mode)**: Organisation-only direct messages, groups and file sharing in the desktop app, managed under Communication in the admin site. See [docs/chat-architecture.md](docs/chat-architecture.md).
- **Google Drive mode**: Uses atomic local JSON files and Google Drive JSON files (`profile.json`, `status.json`, `status_<device>.json`, `activity_<device>.json`, `activity.json`, `Config/settings.json`, `Config/approved_users.json`).
- **Google OAuth 2.0 PKCE + Persistent Session**: System-browser loopback login, automatic access token refresh, immediate revocation detection (`invalid_grant`), and OS-level encrypted token storage via Electron `safeStorage` (Windows DPAPI / macOS Keychain).
- **Strict Role & Drive Isolation**: Enforces real Google Drive write capabilities (`capabilities.canEdit` / `canAddChildren`) before granting Admin access and supports administrator-provisioned isolated private employee folders.
- **Multi-Monitor Capture & Privacy**:
  - Configurable capture interval (default 5 minutes) and JPEG quality/resolution optimization.
  - Excludes configured sensitive applications when active/visible (capture skipped, never records keystrokes, passwords, clipboard, webcam, or microphone).
  - Automatic pause during OS sleep or screen lock (`powerMonitor`), plus manual Start / Pause / Resume / Stop controls and transparent employee consent.
  - macOS Screen Recording permission checks and System Settings shortcut.
- **Offline Encrypted Queue**: Encrypts pending screenshots locally with AES-256-GCM (DEK protected by OS `safeStorage`), enforces configurable retention and MB limits, prevents duplicate uploads, and deletes temporary blobs immediately after Drive upload succeeds.
- **Unified Employee & Admin Dashboards**:
  - Employee Dashboard with live timezone clock (`Asia/Kolkata` default), countdown timer, monitored duration (`HHh MMm SSs`), tray/menu bar status, and light/dark theme.
  - Admin Dashboard with live summary metrics, multi-device employee table, lazy-loaded paginated gallery with date/time/device filters, chronological timeline view, full-screen lightbox, Open in Drive, isolation audit, and admin access logs.

## Project Structure

```text
├── src/
│   ├── main/
│   │   ├── auth/           # PKCE OAuth 2.0, encrypted session store, Drive RBAC
│   │   ├── config/         # Build/runtime & safeStorage OAuth config resolution
│   │   ├── google-drive/   # Drive API v3 client, workspace provisioner, admin queries
│   │   ├── ipc/            # Zod-validated IPC handlers with auth/admin guards
│   │   ├── scheduler/      # Monitoring state machine, powerMonitor, capture/sync timers
│   │   ├── screenshot/     # Multi-monitor desktopCapturer & sensitive app exclusion
│   │   ├── security/       # safeStorage DEK, AES-256-GCM, audit logger, URL allowlists
│   │   ├── storage/        # Atomic JSON I/O, device ID, settings, activity, offline queue
│   │   └── tray/           # Windows System Tray & macOS Menu Bar controls
│   ├── preload/            # Sandboxed contextBridge API
│   ├── renderer/           # React + Tailwind UI (Auth, Employee, Settings, Admin)
│   └── shared/             # Shared TypeScript types, Zod schemas, constants, time utils
├── assets/                 # App icons (.ico, .png) & tray status icons
├── build/                  # macOS entitlements.mac.plist
├── docs/                   # Google OAuth & isolation guide
└── tests/                  # Automated Vitest suite
```

## Installation & Development Setup

### Prerequisites

- **Node.js 22+** (tested on Node `v24.22.0`) and **npm 10+**
- Google Cloud Desktop OAuth 2.0 Client ID (see [docs/GOOGLE_OAUTH_SETUP.md](docs/GOOGLE_OAUTH_SETUP.md))

### Setup Steps

```bash
npm install
copy .env.example .env   # On macOS: cp .env.example .env
```

Edit `.env` to supply `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` (or configure them securely on first launch in the app UI).

### Run in Development

```bash
npm run dev
```

### Run Typecheck, Tests & Production Build

```bash
npm run typecheck
npm test
npm run build
```

### Build Desktop Installers

- **Windows EXE (NSIS Installer)**:
  ```bash
  npm run dist:win
  ```
  Outputs installer to `release/`.

The installed Windows app starts automatically when the current user signs in.
The installer offers to launch Sky Track on completion so it can register the
startup setting. Turn it off using **Start Sky Track at login** in Supabase mode
or **Auto-start on system login** in Google Drive mode. Opening the app at login
does not check in or start a monitoring session.

- **macOS DMG Installer** *(must be built on macOS with Xcode Command Line Tools)*:
  ```bash
  npm run dist:mac
  ```
  Outputs `x64` and `arm64` DMGs and update ZIPs to `release/`.

### macOS builds and releases

The **Build macOS installers** GitHub Actions workflow builds both architectures on macOS and uploads the installers as workflow artifacts. Run it manually from Actions or push changes to `main`.

The minimum supported version is macOS 13 Ventura. The workflow publishes DMGs to the versioned GitHub release on `main`. To sign installers and publish automatic updates, configure repository secrets `MAC_CSC_LINK` (a base64 encoded Developer ID Application certificate and private key in a `.p12` file) and `MAC_CSC_KEY_PASSWORD`. For notarization, also configure `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`. Without signing credentials, the workflow uses an ad hoc signature and publishes DMGs without notarization. macOS may require approval in System Settings to open them. Automatic updates require a Developer ID signed app and the ZIP files and `latest-mac.yml` from the same release.

Unsigned Mac builds check GitHub releases and offer the installer for Intel or Apple silicon, including when running under Rosetta. Install it by quitting Sky Track and replacing the app in Applications. Developer ID signed builds use the automatic updater.

On first check in, allow Sky Track under **System Settings → Privacy & Security → Screen Recording**. Use the app's **Enable screen recording** button to request permission or open settings, then reopen Sky Track if macOS requests it.

## Limitations & Platform Notes

- **Sensitive Application Exclusion**: Works by inspecting visible/foreground window titles and process names via `desktopCapturer` (and Win32 foreground window lookup on Windows) and skipping screenshot capture when an excluded rule matches; Electron's cross-platform screen capture API captures the full display framebuffer and cannot selectively mask a single overlapping window within a display without OS-private capture APIs.
- **macOS Installer Packaging**: Building a `.dmg` requires macOS (`hdiutil` and Apple packaging tools) and cannot be compiled natively from a Windows host.
# Windows mouse input audit

During a monitoring session, Windows reports mouse movements marked as injected through a low level mouse hook. Sky Track saves at most one audit entry per UTC minute under **Employee audit → Injected mouse movement**. Entries include the employee, device, timestamp and detection reason. Pending entries are stored locally and sent on the next successful sync.

The Windows helper uses Windows PowerShell and the Windows input API. The packaged app includes the helper as a resource. PowerShell execution policy is set to `Bypass` for that helper process only. Organization policies can still prevent it from running. If the helper cannot start, the desktop process logs a warning and retries after one minute.

Windows can mark input from accessibility tools and other legitimate software as injected. USB devices that present as a mouse and physical jigglers may look like ordinary mouse input. The audit does not establish which program or person generated the movement. Deploy the updated `admin-api` Edge Function and admin web app alongside the Windows desktop release to display these entries.

