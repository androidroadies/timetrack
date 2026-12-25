# Deploy Sky Track on Plesk (`skytrack.vmsaccounts.com`)

This guide gets your live project running on Plesk **Node.js + MariaDB (`admin_skytrack`)** first—data migration from Supabase and AWS S3 storage come right after.

## 1. Import the MariaDB Schema

1. Open **Plesk → Databases → `admin_skytrack` → Import dump** (or **phpMyAdmin → Import**).
2. Upload `database/mariadb/001_schema.sql` and run it.
3. Verify `admin_skytrack` shows **54 tables**.
4. *(Optional)* Open **phpMyAdmin → SQL** and run `database/mariadb/002_triggers.sql`.

## 2. Build the Deployment Files (Local)

From the repo root:

```powershell
npm run build:server
$env:VITE_API_URL = 'https://skytrack.vmsaccounts.com'
npm run build:admin
```

This creates:
- `server/dist/index.cjs` (HTTP server + full API + static web-admin host)
- `server/dist/bootstrap.cjs` (seeds `org_001`, settings, shifts, breaks, leave types, cron secret, and first admin)
- `server/package.json` (only depends on `mysql2`)
- `web-admin-dist/` (admin dashboard built for `https://skytrack.vmsaccounts.com`)

## 3. Upload to Plesk

Inside your domain's Node.js application root on Plesk (e.g., `/var/www/vhosts/vmsaccounts.com/skytrack.vmsaccounts.com/` or a dedicated app folder), upload:

```text
package.json          <- copy from server/package.json
dist/index.cjs        <- copy from server/dist/index.cjs
dist/bootstrap.cjs    <- copy from server/dist/bootstrap.cjs
web-admin-dist/       <- copy entire web-admin-dist/ folder
.env                  <- copy from server/.env.example and fill in secrets
```

## 4. Configure Plesk Node.js

Open **Plesk → Domains → `skytrack.vmsaccounts.com` → Node.js**:
- **Node.js version:** `22.x` (or `20.x+`)
- **Application Startup File:** `dist/index.cjs`
- **Document Root:** leave default or point to app root (the Node app serves `web-admin-dist/` itself!)
- Click **NPM install** (installs `mysql2` only).

## 5. Set Environment Variables (`.env` or Plesk Custom Env Vars)

```env
PORT=3000
PUBLIC_BASE_URL=https://skytrack.vmsaccounts.com
ADMIN_WEB_ORIGIN=https://skytrack.vmsaccounts.com

DB_HOST=localhost
DB_PORT=3306
DB_NAME=admin_skytrack
DB_USER=skytrack
DB_PASSWORD=YOUR_PLESK_DB_PASSWORD
DB_SSL=false

STORAGE_ROOT=./storage
STORAGE_SIGNING_SECRET=GENERATE_AT_LEAST_32_RANDOM_CHARS
ADMIN_STATIC_DIR=./web-admin-dist
```

Generate `STORAGE_SIGNING_SECRET` locally with:
```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 6. Bootstrap Default Organization & First Admin

Via Plesk SSH/Terminal (inside the app root):

```bash
ADMIN_EMAIL="admin@skytrack.vmsaccounts.com" \
ADMIN_PASSWORD="YourStrongPassword12+" \
ADMIN_NAME="Workspace Admin" \
ADMIN_ROLE="super_admin" \
node dist/bootstrap.cjs
```

## 7. Start & Verify

1. In Plesk → Node.js, click **Restart App**.
2. Open `https://skytrack.vmsaccounts.com/health` — should return:
   ```json
   { "ok": true, "db": "mariadb" }
   ```
3. Open `https://skytrack.vmsaccounts.com/` and sign in with your bootstrapped admin account.

## 8. Hourly Retention Cron (Plesk Scheduled Tasks)

In **Plesk → Scheduled Tasks → Add Task**, schedule hourly (`17 * * * *`):
- Fetch URL / run curl sending `POST https://skytrack.vmsaccounts.com/functions/v1/retention-cleanup` with header `X-Cron-Secret: <value from internal_cron_config.secret_value>`.
