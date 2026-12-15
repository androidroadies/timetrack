# Google OAuth 2.0 & Google Drive Isolation Setup Guide

This guide explains how to configure Google Cloud OAuth 2.0 Desktop credentials and secure Google Drive folder isolation for **Employee Monitor** without embedding hardcoded secrets or service account private keys.

## 1. Create a Google Cloud OAuth 2.0 Desktop Client

1. Sign in to [Google Cloud Console](https://console.cloud.google.com/).
2. Create or select a project for your organization.
3. Navigate to **APIs & Services -> Library**, search for **Google Drive API**, and click **Enable**.
4. Navigate to **APIs & Services -> OAuth consent screen**:
   - Choose **Internal** (recommended for Google Workspace organizations) or **External** (add test/approved user emails if in Testing mode, or publish for production).
   - App name: `Employee Monitor`
   - Scopes to add:
     - `openid`
     - `.../auth/userinfo.email`
     - `.../auth/userinfo.profile`
     - `https://www.googleapis.com/auth/drive` (required so administrators and employees can collaborate on shared root/config folders and private employee folders without a custom backend server).
5. Navigate to **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**:
   - Application type: **Desktop app**
   - Name: `Employee Monitor Desktop`
6. Copy the generated **Client ID** and **Client Secret**.

> **Security Note:** Installed desktop applications use Authorization Code Flow with PKCE (`S256`) and loopback redirect `http://127.0.0.1:<ephemeral_port>/oauth2/callback`. Never embed Service Account JSON private keys, admin passwords, or refresh tokens in the application source or installer.

## 2. Configure Credentials in the Application

Choose either method:

### Option A: Build-Time Environment Variables (`.env`)
Copy `.env.example` to `.env` (kept out of git via `.gitignore`):

```env
GOOGLE_OAUTH_CLIENT_ID=your-desktop-client-id.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=your-desktop-client-secret
GOOGLE_DRIVE_ROOT_FOLDER_ID=18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM
```

Then run `npm run build` or `npm run dist:win` / `npm run dist:mac`.

### Option B: First-Launch Encrypted Configuration UI
1. Launch Employee Monitor.
2. On the Sign-In screen, click **Configure OAuth**.
3. Enter your **OAuth Client ID**, **OAuth Client Secret**, and **Root Folder ID** (`18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM`).
4. Click **Save OAuth Configuration Securely** (encrypted using Windows DPAPI / macOS Keychain via Electron `safeStorage`).

## 3. Initialize the Google Drive Root Folder

Target Root Folder:
`https://drive.google.com/drive/folders/18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM`

1. The Administrator who owns or manages `18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM` signs in first with their Google account.
2. If `Config/approved_users.json` does not exist yet, click **Initialize Workspace as Admin**.
3. The app automatically creates:
   - `Config/approved_users.json` (registers the initial Admin)
   - `Config/settings.json` (default 5-minute capture interval, `Asia/Kolkata` timezone, sensitive app exclusions)
   - `Employees/`
   - `AdminLogs/`

## 4. Enforcing Employee Folder Isolation on Google Drive

Google Drive inherits permissions downward from parent folders to child folders. If `Employee Monitoring/` or `Employees/` is shared broadly with all employees or `anyoneWithLink`, Employee A could read Employee B's folder.

To guarantee strict per-employee isolation:

1. **Keep Root (`18avgCtTcYQrMDGzOtf-iNQGdkAeI6RQM`) and `Employees/` restricted strictly to Administrators** (remove non-admin employees and public link sharing in Google Drive).
2. In the app, open **Users & Security**:
   - Add each employee (`EMP001`, name, email, role `employee`, status `active`).
   - Click **Provision Folder** next to each employee.
3. **Provision Folder** automatically:
   - Creates `Employees/EMP001_<Name>/`
   - Grants `writer` (Editor) permission **only** to that employee's email on their own folder
   - Grants `reader` (Viewer) permission on `Config/` so the employee can read `approved_users.json` and `settings.json` without modifying them
   - Stores `private_folder_id` in `Config/approved_users.json`
   - Runs a live Drive ACL audit flagging any broad permissions on Root, `Employees/`, or `Config/`.
4. When the employee signs in, the app automatically locates their shared `Config/` folder and verifies their isolated private folder before permitting screenshot capture.
