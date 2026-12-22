# Admin website and Supabase setup

GitHub Pages can also publish from `main / (root)`. The committed
`index.html`, `admin-site/assets` and `.nojekyll` support that publishing
source. After changing the web app, set `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` to the public project values and run
`npm run build:pages-branch`. Commit the generated files with the source
changes. Only a publishable or legacy anon key belongs in this build.

The admin website is a static React build hosted by GitHub Pages. Supabase
hosts the database, private screenshot bucket and authenticated API. The
Electron app can use this API for employee monitoring. Google Drive remains
available when Supabase desktop configuration is absent.

## Deploy the backend from GitHub Actions

The **Deploy Supabase backend** workflow applies migrations and deploys the
Edge Function from `main` when backend files change or when started manually.

In **GitHub repository → Settings → Secrets and variables → Actions →
Secrets**, add these repository secrets.

| Secret | Value |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | A Supabase personal access token scoped to the project with database write and Edge Functions write permissions |
| `TIMETRACK_ADMIN_PASSWORD` | The TimeTrack admin password, at least 12 characters, needed only when bootstrapping an admin |

Create a personal access token in your Supabase account's access token
settings. The CLI uses a temporary login role for migrations, so this workflow
does not require a database password. The token may also need project and
database pooling configuration read permissions. Keep credentials in GitHub
**Secrets**.
The token is also used for a database query through the Supabase Management
API when creating the admin. The existing project should have
`ADMIN_WEB_ORIGIN` set to `https://androidroadies.github.io` in Supabase
Edge Function secrets.

Open **Actions → Deploy Supabase backend → Run workflow**, select `main`,
and enable **Create or reset the configured admin account** for initial setup.
Enter the desired admin email. The workflow applies migrations, deploys
`admin-api`, and creates the admin using the password secret. Selecting the
option again resets that account's password and revokes its existing sessions.

The workflow targets project `kiwiwaulrwquokzukdsn`. Review pending
migrations before running it against an existing project. The website build
continues to use the separate `SUPABASE_URL` and
`SUPABASE_PUBLISHABLE_KEY` repository variables described below.

## 1. Prepare Supabase

Create or select a Supabase project. Copy its **Project URL** and
**publishable key** from the project settings. A legacy anon key also works.
Never put a service-role key or secret key in the website, desktop build or
GitHub variables.

From the repository root, install the Supabase CLI or use it through npx.
Sign in and link the intended project before applying migrations.

```powershell
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
npx supabase functions deploy admin-api --no-verify-jwt
```

The function uses Supabase's server-provided service-role key. JWT
verification is disabled at the gateway because this application uses its
own opaque, hashed sessions. The function validates the session and current
user role on every protected request. Tables have RLS enabled and direct
client access is revoked. Screenshot URLs are signed for two minutes after
an admin authorization check.

For a production deployment, restrict browser origins to the GitHub Pages
origin. This is an additional browser control and does not replace session
authorization. Use the origin without the repository path.

```powershell
npx supabase secrets set ADMIN_WEB_ORIGIN=https://androidroadies.github.io
```

## 2. Create the first admin

Run the following in an interactive terminal. Enter a password of at least
12 characters when prompted. The script prints an SQL insert containing a
salt and PBKDF2-SHA256 hash. Copy that statement into the Supabase SQL
Editor and run it in the intended project.

```powershell
node scripts/create-admin-sql.mjs admin@example.com "Workspace Admin"
```

The password is entered locally and is not included in the SQL. After
signing in to the website, use **Employees → Add user** to create employee
accounts. Share credentials through your organization's approved channel.
The website uses application-managed accounts and sessions stored in
`approved_users` and `user_sessions`.

## 3. Publish GitHub Pages

In the GitHub repository, open **Settings → Secrets and variables → Actions
→ Variables** and create these repository variables.

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | Project URL, such as `https://PROJECT_REF.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable or legacy anon key |

Then open **Settings → Pages → Build and deployment** and select **GitHub
Actions**. Commit and push the changes to `main`, or run **Publish admin
website** from the Actions tab after the workflow exists on the default
branch. The deploy job displays the published URL. For the current repository
remote, the expected project URL is
[https://androidroadies.github.io/timetrack/](https://androidroadies.github.io/timetrack/).
GitHub Pages availability depends on the repository's plan and settings.

The static site is public. Data access requires an active admin session.
The browser stores its session in session storage until sign-out or expiry.
Avoid placing sensitive data or privileged keys in the repository.

## Live screen viewing

Apply the live screen migration, deploy the updated `admin-api` function, and
publish the updated admin website and Electron app. In the employee detail
panel, choose a device under **Live screen** and select **Open live view**.
On macOS, the employee can choose **Approve once** or, while checked in, **Approve
for this shift**, then select a display. Shift approval lets the same admin reopen
the selected display without another prompt. Sky Track holds the selected
capture open and disables its video track between viewers. The employee can
revoke approval from the dashboard or the tray. Approval also ends on pause,
checkout, sign-out, lock, sleep, app exit, or loss of contact with the server.
Requests expire after two minutes and individual views last up to 15 minutes.

On Windows, **Approve for lifetime** saves approval for the same admin and
selected display on that device. Approval carries across shifts and app
restarts. Viewing can reopen while the employee is checked in and the device
is unlocked. The employee can open **Screen sharing settings** in Sky Track
and choose **Revoke lifetime approval** to end access. If the selected display
is unavailable, the employee can revoke the approval and choose a display again.

WebRTC sends video between the two clients, directly or through a TURN relay.
The app carries no audio and saves no recording. Everything visible on the
selected display can be shared, including windows excluded from periodic
screenshots.

The default ICE configuration uses Cloudflare STUN. If users cannot connect
from separate networks, set the `LIVE_SCREEN_ICE_SERVERS` Edge Function secret
to a JSON array of WebRTC ICE server objects. For TURN, provide a
`urls` field with one or more TURN URLs and the relay's `username` and
`credential`. The API sends this configuration to the authenticated
participants, so use credentials scoped to the relay's client access.

## 4. Configure employee desktops

For development, add these values to the local, ignored `.env` file.

```dotenv
SUPABASE_URL=https://PROJECT_REF.supabase.co
SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

Run `npm run dev`. The desktop opens the Supabase employee sign-in screen
when both values are set. Sign in with an employee account created in the
admin website, acknowledge the monitoring notice and start monitoring.
The dashboard receives device status, daily totals, time segments and
screenshots. Offline screenshots are encrypted locally and retried while
the employee session remains available. After deploying the migration and
admin-api, sign in once in the updated desktop app. New employee sessions
have no time limit. The app stores the token using OS encryption and verifies
it online at startup. Monitoring still requires a manual start. Sign out on
shared computers. Password resets, suspension and role changes revoke access.
Web admin sessions retain their 12-hour limit.

For a packaged desktop build, set the same variables in the build environment
or local `.env` before running `npm run dist:win` or `npm run dist:mac`.
The project URL and publishable key are embedded at build time. Keep the
service-role key out of the desktop build. Existing Google Drive data is
not automatically imported into Supabase.

## 5. Verify

1. Sign in to the published admin website.
2. Create an employee and sign in to the configured desktop app.
3. Acknowledge the notice and start monitoring.
4. Refresh **Overview** after the sync interval. Open **Gallery**, select
   the employee and date, and load the gallery.
5. Check **Audit log** for admin actions and **Settings** for workspace
   monitoring configuration.

To run the website locally, set `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` in `web-admin/.env.local`, then run
`npm run dev:admin`. Build with `npm run build:admin`.

## Retention

The Supabase cleanup job runs hourly at minute 17. The default retention is
seven days for screenshots and employee history. It deletes screenshot objects
and their metadata, daily activity, time segments, completed attendance and
employee audit logs. Live device status and user accounts are retained.
Daily aggregates are kept until the entire local day has expired. Each run
handles up to 1,000 screenshots; remaining expired images are picked up
on subsequent runs. Results are recorded in retention_cleanup_logs.
Deletion is permanent. The workspace retention setting controls both types
of history. Local offline queue retention is configured separately.

The deployment workflow applies the migration, deploys retention-cleanup
and configures the project URL in Vault. For a manual deployment, also deploy
the function and create the Vault secret in the target project's SQL Editor,
substituting its project reference:

~~~powershell
npx supabase functions deploy retention-cleanup --no-verify-jwt
~~~

~~~sql
select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'timetrack_project_url');
~~~

If the secret already exists, update it in Vault. Check Supabase Cron for
timetrack-retention-cleanup and inspect retention_cleanup_logs after the
next run. If an earlier migration created purge-expired-screenshots-daily,
review and disable that old job to avoid duplicate cleanup.

This scheduled cleanup applies to Supabase. Google Drive mode uses separate
storage and is not covered by this job.
