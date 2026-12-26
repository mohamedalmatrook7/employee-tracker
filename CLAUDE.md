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
  paths: `/login`, `/forgot-password`, `/set-password`, plus static assets
  (manifest, icons, `logo_moe.png`).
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
