# Monthly Operations Dashboard

The client is a Vite/React dashboard. Shared records are stored in Supabase.
Anyone can view the dashboard; signed-in users have `viewer`, `editor`, or
`admin` access according to their shared Supabase role.

## Configure Supabase

1. Create a Supabase project and open **SQL Editor**.
2. Run [`supabase/schema.sql`](./supabase/schema.sql). It safely extends the
   existing role table, preserves current admin/editor assignments, gives
   existing and new Auth users the `viewer` role by default, and configures
   role-management functions, RLS policies, reporting views, and realtime.
3. In **Project Settings → API**, copy the project URL and the publishable key
   (or legacy `anon` key). Do not use or expose the `service_role` key.
4. Copy [`client/.env.example`](./client/.env.example) to `client/.env.local`
   and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. These Vite
   variables are public browser configuration; database security comes from
   Supabase Row Level Security, not from hiding this key.
5. Disable public sign-ups in **Authentication → Providers / Settings** if
   users should only be created by an administrator. Create the first admin
   account in **Authentication → Users**. In SQL Editor, promote that account
   (replace the email):

   ```sql
   insert into public.dashboard_editors (user_id, role)
   select id, 'admin' from auth.users where email = 'admin@example.com'
   on conflict (user_id) do update set role = excluded.role;
   ```

   The role is stored in `public.dashboard_editors`, keyed by the Auth user UUID.
   The initial admin can then manage registered users in the dashboard's
   **User Management** section, assigning `admin`, `editor`, or `viewer`.
   Editors and admins can insert, update, and delete targets and daily records;
   only admins can manage roles. Viewers and anonymous visitors can read
   dashboard data only.
6. For local development, run `cd client && npm install && npm run dev`.

The browser app uses only the Supabase publishable/anon key. RLS permits public
reads, restricts record inserts and updates to admins/editors, restricts record
deletes to admins/editors, restricts user management to admins, and keeps
direct role-table writes disabled. The dashboard report views are derived from
shared targets and daily entries, so calculations remain current without
storing duplicate snapshots.
Target durations remain `HH:MM:SS` (including hours over 24); Trace AI triage
values remain whole session-ID counts.

## Preserve and migrate existing browser data

The application no longer writes dashboard data to localStorage. Existing
browser data is left untouched and can be merged into Supabase by an authorized
editor. The merge inserts only missing records; it never replaces existing
shared values.

- If opening the new app in the same browser origin that held the old data,
  sign in as an editor and choose **Merge browser backup to shared data**.
- To move data from a different/old origin, open the old dashboard there and
  run this in the browser developer console:

  ```js
  copy(localStorage.getItem('monthly-operations-dashboard-v1'))
  ```

  Save the copied JSON as a `.json` file. In the shared dashboard, sign in as
  an editor and choose **Import a browser backup file**. Unsupported legacy
  values remain in the original browser storage and in the downloaded backup;
  only valid configured process values are imported into operational tables.

## Deploy to GitHub Pages

The GitHub Actions workflow builds the app from `client` and deploys
`client/dist` whenever changes are pushed to `main` (or when run manually).
The Vite build uses the repository subpath, so the site URL is
`https://yashasvi-stack.github.io/monthly-operations-dashboard/`.

1. In the repository **Settings → Secrets and variables → Actions**, create
   repository secrets named `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
   with the Supabase project URL and publishable/anon key. The workflow injects
   these values into the production build; do not put them in committed files
   or use the Supabase `service_role` key. Vite embeds these browser settings in
   the static bundle, so the anon/publishable key is public; database access
   must remain protected by the configured RLS policies.
2. In **Settings → Pages → Build and deployment**, set **Source** to
   **GitHub Actions**. The workflow uses the official Pages artifact upload and
   deploy actions and the repository's `pages` and `id-token` permissions.
3. Push to `main` or run **Deploy to GitHub Pages** from the repository's
   **Actions** tab. The Pages URL is available from the completed deployment.
4. In Supabase **Authentication → URL Configuration**, add the Pages site URL
   to the allowed redirect URLs if using any sign-in flow that redirects back
   to the app.

## Deploy to Vercel

1. Push this repository to GitHub and import it into Vercel.
2. Set the Vercel project **Root Directory** to `client`, with the Vite preset,
   build command `npm run build`, and output directory `dist`.
3. In Vercel **Settings → Environment Variables**, add
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for Production (and Preview
   if desired). Use the same public Supabase URL and publishable/anon key as
   above. Never add a service-role key.
4. Set the Supabase **Authentication → URL Configuration → Site URL** to the
   Vercel production URL.
5. Deploy. Connect the Vercel project to the GitHub repository so pushes to the
   production branch deploy updates to the same permanent `*.vercel.app` URL.

The application is not live or shared until the Supabase schema and access
roles are configured and the Vercel deployment is completed. Without Supabase
environment variables, the dashboard clearly reports that cloud setup is
missing and disables editing.
