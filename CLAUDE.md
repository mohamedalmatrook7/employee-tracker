# CLAUDE.md

Conventions and access rules for this repo. Read this before touching auth,
data access, or the shared reference lists.

## How the app works

Every signed-in user is an independent supervisor who enters their own
records and follows their own statistics. Users never see each other's
records. They only share the reference lists that fill the dropdowns.

- **Private** (owner-only, `supervisor_id = auth.uid()`): `applications`
  (incl. feedback), `incoming_cases`, `notices`, `events`, `visit_schedules`,
  `event_visits`. Not even the admin can read another user's rows here.
- **Shared** (readable by every active user, writable by the admin only):
  `employees`, `managements`, `schools`.
- **Roles**: `admin` and `user` on `profiles.role`. Sana Alderazi
  (`profiles.id = '00000000-0000-0000-0000-000000000001'`) is the only
  admin; her existing data stays hers like anyone else's.
- `profiles.is_active = false` means fully locked out — both by
  `requireUser()`/`requireAdmin()` and by RLS (`is_active_user()`).

## Auth

- `src/lib/supabase/server.ts` — cookie-session client. Use this (via
  `requireUser()`/`requireAdmin()`) for **everything**: pages, server
  actions, API routes, PDF/Excel/print routes. It runs as the signed-in
  user, so RLS is the real enforcement layer.
- `src/lib/supabase/service-role.ts` — service-role client. **Only** for
  user administration (`src/lib/actions/users.ts`): creating auth users,
  `generateLink`, disabling/enabling, listing `auth.users` metadata. Never
  use it for normal app data.
  - Exception: `src/lib/auth/resolve-login-email.ts` (server-only module
    used by `signInWithIdentifier` in `src/lib/actions/auth.ts`) also uses
    it, to look up the email behind a username/no-email account before
    `signInWithPassword`. This is read-only (profile lookup +
    `auth.admin.getUserById`) and never returns anything to the browser;
    it exists because that lookup has no RLS-safe path for an
    unauthenticated request.
  - Exception: `src/lib/google-drive/client.ts` reads/writes
    `google_drive_connection` and `drive_folders` (zero RLS policies on
    either — see migration 0011, only `service_role` can touch them at
    all) and
    `src/app/api/application-files/[id]/confirm/route.ts` writes
    `application_files.drive_file_id`/`status` (columns intentionally not
    granted to `authenticated`, same migration). The confirm route always
    re-checks ownership with the cookie-session client first — it never
    trusts a drive_file_id the browser supplies without independently
    verifying the Drive metadata (PDF mime type, expected folder) first.
  - Exception: `application_files` DELETEs are service-role-only too
    (migration 0011 doesn't grant `authenticated` DELETE on that table at
    all) — both `src/app/api/application-files/[id]/route.ts` and
    `deleteApplication()` in `src/lib/actions/applications.ts` verify
    ownership with the cookie-session client first, trash the Drive
    file(s), and only then delete the row(s) with service-role. Without
    this, a direct Supabase REST `DELETE` on `application_files` (or on
    `applications`, which would otherwise cascade) would remove the record
    but leave the PDF orphaned in Drive forever — the
    `applications_block_delete_with_files` trigger also blocks deleting an
    application directly while it still has any files.
- `profiles.username` / `profiles.position` — optional, admin-set-only
  (no column grant to `authenticated`, same pattern as `role`/`is_active`).
  Username is unique ignoring case, lowercase, 3-30 chars of
  `[a-z0-9._]`. A user with no real email gets a generated internal
  `auth.users.email` so Supabase Auth still has an address to key off of;
  `profiles.email` stays `null` for them so the UI/reports never show it.
- `src/lib/auth.ts` — `requireUser()` verifies the session + active status
  and loads the profile; `requireAdmin()` additionally requires
  `role === "admin"`. Call one of these at the top of every page, server
  action, and route handler that touches data — middleware only protects
  page navigation, not actions/routes.
- `src/middleware.ts` + `src/lib/supabase/middleware.ts` — refreshes the
  session cookie and redirects unauthenticated visitors to `/login`. Public
  paths: `/login`, `/forgot-password`, `/set-password`, `/privacy`, plus
  static assets (manifest, icons, `logo_moe.png`).
- Invite/reset links use Supabase's `token_hash`, verified **only on
  submit** in `/set-password` (never on page load — a chat-app link preview
  fetching the page on GET must not consume the single-use token).

## Shared lists (employees / managements / schools)

- Server actions in `src/lib/actions/{employees,managements,schools}.ts`
  call `requireAdmin()` — non-admins get redirected, and RLS blocks the
  write even if they somehow reach the action.
- Client UI must hide add/edit/delete (and "create new" in comboboxes) for
  non-admins. Use `useCurrentUser().isAdmin` from `src/lib/current-user.tsx`
  (populated in `(app)/layout.tsx`). `ManagementCombobox` and
  `CreatableSelect` take an `allowCreate` prop — pass `isAdmin`.
- Deleting a shared item while any user's records reference it is blocked
  by a `BEFORE DELETE` trigger (`block_delete_if_in_use`), not by the app —
  the action just surfaces the `"IN_USE"` error code as a translated
  message. Don't try to "fix" this with `ON DELETE CASCADE`.

## Application PDF attachments (Google Drive)

- One central Google Drive account for the whole system (not per-user
  storage) — `google_drive_connection` holds the single encrypted refresh
  token. Only the admin can connect/disconnect, from the "Google Drive"
  section on `/users`. `src/lib/actions/google-drive.ts` +
  `src/app/api/google-drive/callback/route.ts` run the OAuth flow
  (`drive.file` scope only); `src/lib/google-drive/client.ts` is the only
  place that calls the Drive API or reads/writes that table.
- `application_files` rows are owner-only, same model as `applications`
  (see migration 0011) — a row can't reference another user's
  application (enforced by `check_application_file_ownership()`, same
  pattern as `check_event_visit_ownership()`). Normal users can insert
  (create the pending row) and read their own files, but can never set
  `drive_file_id`/`status`, or delete a row directly — see the service-role
  exceptions above.
- Uploads never pass through a Next.js route body: the browser gets a
  Google resumable-upload session URL from
  `POST /api/application-files/upload-session` and PUTs the file straight
  to Drive. That route forwards the request's own `Origin` header into
  `createResumableUploadSession` — Google only allows cross-origin PUTs to
  the session URI from the Origin that was present when the session was
  *created*, and since creation happens server-side, the browser's Origin
  has to be forwarded explicitly or every direct-to-Drive upload fails
  CORS in production. `POST /api/application-files/[id]/confirm` then
  independently re-verifies the result with Drive (PDF mime type, expected
  folder) before marking the row ready.
- View/download (`/api/application-files/[id]/view` and `.../download`)
  stream bytes straight from Drive through the RLS-checked route handler,
  forwarding `Range` — never a public Drive share link, never a Drive
  token in the browser. Both set `export const maxDuration = 300` since
  streaming a large PDF can take a while — the *effective* cap is still
  whatever the Vercel plan allows (Hobby: 60s max regardless; Pro: up to
  300s; Enterprise: up to 900s). A file large enough to exceed that on a
  slow connection can only be reproduced with the real account/deployment.
- Uploads are single-shot, not split into fixed-size chunks: the browser
  PUTs the whole remaining file in one request
  (`src/components/attachments-section.tsx`'s `putRange`). Resuming after a
  dropped connection still works correctly — on Retry, `queryUploadOffset`
  asks Drive how many bytes it actually has (`Content-Range: bytes */total`)
  and the next PUT starts from that offset — but there's no automatic
  reconnect-and-resume without the user clicking Retry, and no interim
  checkpoints during an otherwise-successful transfer.
- Deleting an application or a file trashes the matching Drive file(s)
  first; if Drive can't be reached, nothing is deleted (see
  `deleteApplication` in `src/lib/actions/applications.ts` and
  `src/app/api/application-files/[id]/route.ts`). Both also cover a row
  that's still `"pending"` (never confirmed) — `findOrphanDriveFileId()` in
  `src/lib/application-files/server.ts` looks the file up by name in the
  application's folder, since the PUT can succeed in Drive even when
  confirm never does. The row delete only actually happens after Drive
  confirms the trash (or confirms there's nothing to trash); a Drive
  failure leaves the row untouched instead of discarding the only pointer
  to a file we couldn't verify.
- `drive_folders` (migration 0011) reserves a Drive folder id under a
  stable key (`"root"`, `"user:<username>"`, `"app:<applicationId>"`)
  *before* the folder exists in Drive — see
  `getOrCreateReservedFolder()` in `client.ts`. Concurrent uploads (several
  files at once, two users at once, two server instances at once) used to
  each run their own "does this folder exist?" search-then-create, and
  Drive's search is only eventually consistent, so simultaneous requests
  could all see "no" and each create their own folder — this is what
  produced duplicate "Sahl" folders. Now they race on `drive_folders`'
  primary key instead (a real DB constraint, visible from every server
  instance): exactly one insert wins and actually creates the folder (with
  an id reserved up front via Drive's `generateIds`), everyone else reuses
  it. If a folder is trashed/deleted directly in Drive, the next request
  recreates it once (a compare-and-swap update on the row, so a second
  concurrent recreate doesn't also fire). Never query this table from a
  normal Supabase client — like `google_drive_connection`, it has no RLS
  policies at all and only `service_role` can touch it.
- Abandoned uploads (closed tab, failed confirm nobody retried) are swept
  up opportunistically by `sweepStalePendingFiles()`, run whenever the
  application's own page loads: any `"pending"` row older than 15 minutes
  is looked up in Drive and trashed if it's actually there, then removed.
  There's no cron/background-job infra in this app, so this is the
  mechanism — it costs nothing when there's nothing stale (one indexed
  query, no Drive calls).
- The "start uploading staged files" effect in `attachments-section.tsx`
  guards itself with a ref (`startedUploadsForAppId`) set synchronously
  before any `await`. React Strict Mode (on by default, active under
  `next dev`) deliberately double-invokes effect bodies on mount to catch
  non-idempotent side effects — without the guard, every staged file was
  silently uploaded to Drive twice. If you add another "do this once when
  X becomes true" effect anywhere in this feature, give it the same kind
  of guard.
- If `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_DRIVE_ACCOUNT_EMAIL`/
  `DRIVE_TOKEN_ENCRYPTION_KEY` are missing, `getDriveStatus()` just reports
  "not configured" — the rest of the app keeps working.

## Database / migrations

- Never edit an existing migration under `supabase/migrations/` — add a new
  one. Migrations are applied in filename order (`000N_*.sql`).
- `supabase/migrations/0009_auth_roles_schools.sql` is the authoritative
  reference for the current RLS model — re-read it before changing access
  rules.
- `src/lib/database.types.ts` is hand-maintained (not yet generated from a
  linked project). Keep it in sync with migrations by hand.

## i18n

- Arabic is the default locale and renders RTL; English is LTR. All
  user-facing strings live in `src/lib/i18n/dictionaries.ts` (flat
  dot-namespaced keys, both `en` and `ar` blocks). Add new keys to both.
- The install-instructions dialog (`install-app-button.tsx`) is the one
  exception: it has its own English/Arabic toggle independent of the site
  locale, with its own tiny string table — don't route it through
  `useI18n()`.

## Don't

- Don't call `createServiceRoleClient()` outside `src/lib/actions/users.ts`
  (or a script under `scripts/`) — it bypasses every RLS policy.
- Don't query Supabase tables directly from a new client component without
  going through the existing `use-*` hooks' pattern (session-aware browser
  client + Realtime channel cleanup).
- Don't reintroduce `anon`-role grants/policies — the browser always reads
  as the signed-in user now.
