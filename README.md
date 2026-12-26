# Application & Feedback Tracker

A multi-tenant web app for supervisors to track applications assigned to their
employees and record feedback on each one. Every supervisor sees **only** their
own employees, managements, and applications — isolation is enforced by
Postgres Row Level Security.

Built with **Next.js 14 (App Router) · TypeScript · Supabase (Postgres + Auth +
RLS) · Tailwind CSS + shadcn/ui · @react-pdf/renderer**. Deploys to Vercel with
Supabase as the hosted backend.

---

## Features

- **Auth** — there is no public sign-up. The admin creates every account from
  `/users`; new users get a one-time link to set their password. Log in, log
  out (session cookies, refreshed by middleware), and admin-issued password
  resets. See [CLAUDE.md](CLAUDE.md) for the full access-rules writeup.
- **Roles** — `admin` (one person) manages the shared reference lists and the
  Users page; every other `user` is an independent supervisor who only sees
  their own records.
- **Shared reference lists** — `employees`, `managements`, `schools` are
  readable by every active user but only editable by the admin.
- **Private records** — `applications` (with feedback), `incoming_cases`,
  `notices`, `events`, `visit_schedules`, `event_visits` are visible only to
  the user who created them — enforced by RLS, not just the UI.
- **Dashboard** — totals, pending vs. done, recent pending applications, and a
  per-management breakdown chart, scoped to the signed-in user's own records.
- **Reports** — print-friendly on-screen views and downloadable PDFs/Excel
  generated server-side with `@react-pdf/renderer` / `exceljs` (no headless
  browser — works on Vercel serverless).

---

## Prerequisites

- Node.js 18.17+ (tested on Node 24)
- A Supabase project — either **local** (Supabase CLI + Docker) or **hosted**
  (free tier). You don't need both.

---

## 1. Install

```bash
npm install
```

## 2. Set up the database

You have two options. **Option A (hosted)** is the simplest way to test locally.

### Option A — Hosted Supabase (recommended)

1. Create a project at <https://supabase.com/dashboard>.
2. In the dashboard, open **SQL Editor** and run every file in
   `supabase/migrations/` **in order** (`0001_init.sql` through the latest
   `000N_*.sql`). This creates the tables, RLS policies, and the role/active
   flag + shared schools list added in `0009_auth_roles_schools.sql`.
3. In **Project Settings → API**, copy the **Project URL**, the **anon
   public** key, and the **service_role** key (keep the last one secret).
4. In **Authentication → Providers → Email**, you can leave **Confirm email**
   on — accounts are created via `supabase.auth.admin.createUser()` with
   `email_confirm: true`, so new users never need to click a confirmation
   email, only the admin-shared set-password link.
5. Run `node --env-file=.env.local scripts/create-sana-auth-user.mjs <email>`
   **against a local Supabase instance only** to see the flow end to end; see
   the report this change shipped with for the production-safe manual steps.

### Option B — Local Supabase (Docker)

Requires Docker Desktop and the [Supabase CLI](https://supabase.com/docs/guides/cli).

```bash
supabase start           # boots Postgres + Auth + Studio locally
supabase db reset        # applies supabase/migrations/0001_init.sql
```

`supabase start` prints the local **API URL** (`http://127.0.0.1:54321`) and the
**anon key** to use below. Confirmation emails are disabled locally (see
`supabase/config.toml`) and land in Inbucket at <http://127.0.0.1:54324>.

## 3. Configure environment variables

Copy the template and fill in the two values from step 2:

```bash
cp .env.local.example .env.local
```

```dotenv
NEXT_PUBLIC_SUPABASE_URL=your-project-url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
```

## 4. Run

```bash
npm run dev
```

Open <http://localhost:3000>, sign up, and you're in.

---

## Deploying to Vercel

1. Push this repo to GitHub/GitLab/Bitbucket and import it in Vercel.
2. In **Vercel → Project → Settings → Environment Variables**, add
   `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` (from your
   hosted Supabase project).
3. In **Supabase → Authentication → URL Configuration**, set the **Site URL** to
   your Vercel domain and add it to the redirect allow-list (so email links and
   password resets point at production).
4. Deploy. To sync the env vars back to your machine later:

   ```bash
   vercel env pull .env.local
   ```

No `vercel.json` is required — the PDF routes run on the Node.js serverless
runtime (declared via `export const runtime = "nodejs"`).

---

## How status stays correct

`applications.status` is a **generated column**:

```sql
status text generated always as (
  case when feedback_text is null then 'pending' else 'done' end
) stored
```

Writing feedback flips an application to **Done**; clearing it returns it to
**Pending**. The app never sets status directly, so it can't get out of sync.

## Data isolation

Every table has RLS enabled. `applications`, `incoming_cases`, `notices`,
`events`, `visit_schedules` and `event_visits` use `supervisor_id = auth.uid()`
for all operations — private to the row's creator, admin included.
`employees`, `managements` and `schools` are shared: any active user can
`select`, only the admin can write. See [CLAUDE.md](CLAUDE.md) for the full
model and `supabase/migrations/0009_auth_roles_schools.sql` for the policies
themselves.

---

## Project structure

```
src/
  app/
    (auth)/            login, forgot-password, set-password
    (app)/             protected app (dashboard, employees, managements,
                       schools, users, applications, notices, events…)
    (reports)/         nav-free printable report pages
    api/reports/       PDF/Excel generation routes
  components/          shadcn/ui + app components (dialogs, combobox, nav…)
  lib/
    supabase/          browser / cookie-session server / service-role clients
    actions/           server actions (one file per resource)
    auth.ts            requireUser() / requireAdmin()
    current-user.tsx   client context exposing the signed-in profile + isAdmin
    pdf/               PDF report documents
    validation.ts      zod schemas
supabase/
  migrations/          schema + RLS, one file per change — never edit in place
  config.toml          local dev config
scripts/
  create-sana-auth-user.mjs   local-only: creates her auth user with a fixed id
```

## Scripts

```bash
npm run dev      # start dev server
npm run build    # production build
npm run start    # run the production build
npm run lint     # eslint
```
