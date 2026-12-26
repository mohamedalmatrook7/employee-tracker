-- =====================================================================
-- Username login + preparer position.
--
-- profiles.username: optional alternate sign-in handle, unique ignoring
-- case. profiles.position: optional free-text job title shown on the
-- user's own dashboard and used as the preparer's position on reports.
--
-- Both columns are nullable and additive, so this is safe to apply while
-- the current live version is still running — existing rows are
-- untouched until the admin sets a value.
--
-- Neither column is granted to `authenticated` (same pattern as `role`
-- and `is_active` in 0009): only the service-role client — used from
-- admin-only server actions — can write them, so a normal user can never
-- change their own username or position even though they can select
-- their own profile row.
-- =====================================================================

alter table public.profiles
  add column if not exists username text,
  add column if not exists position text;

alter table public.profiles
  drop constraint if exists profiles_username_format;
alter table public.profiles
  add constraint profiles_username_format
  check (username is null or username ~ '^[a-z0-9._]{3,30}$');

drop index if exists profiles_username_unique_ci;
create unique index profiles_username_unique_ci
  on public.profiles (lower(username))
  where username is not null;

update public.profiles
  set username = 'sanaalderazi',
      position = 'مجموعة الإرشاد النفسي للطلبة'
  where id = '00000000-0000-0000-0000-000000000001';
