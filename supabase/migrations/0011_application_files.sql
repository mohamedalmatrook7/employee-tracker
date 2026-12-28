-- =====================================================================
-- PDF attachments for applications, stored in ONE central Google Drive
-- account shared by the whole system (not per-user storage).
--
-- application_files: owner-only, same ownership model as applications
-- (0009) — a row can't belong to another user's application, enforced by
-- a trigger since RLS can't compare against the referenced applications
-- row directly. Normal users can insert (create the pending row) and
-- read their own rows, but can never set drive_file_id or flip status
-- to "ready" themselves — only the server does that, after it has
-- independently confirmed the upload with Google Drive. See CLAUDE.md
-- for the service-role exception that makes that confirm step possible.
--
-- Deleting is also server-only (service_role), not a direct `authenticated`
-- grant: the only thing that may ever remove a row is the app's own DELETE
-- route / deleteApplication(), both of which trash the matching Drive file
-- first. If `authenticated` could DELETE application_files directly (e.g.
-- via the REST API, bypassing the app entirely), the DB row would vanish
-- but the PDF would stay in Drive forever with nothing pointing at it. The
-- `applications_block_delete_with_files` trigger below closes the same
-- hole for the parent row: deleting an application directly (which would
-- otherwise cascade-delete its application_files rows without ever
-- trashing them in Drive) is blocked until its files are gone.
--
-- google_drive_connection: a single row holding the encrypted refresh
-- token for the one central Drive account, the connected account email,
-- and connection status. No grants to anon or authenticated at all —
-- server-only (service-role), same pattern as src/lib/actions/users.ts.
--
-- drive_folders: reserves a Drive folder id under a stable logical key
-- ("root", "user:<username>", "app:<application_id>") *before* the
-- folder is actually created in Drive. Concurrent requests for the same
-- key race on this table's unique primary key instead of racing Drive's
-- own (eventually-consistent) search — exactly one wins the insert, and
-- everyone else reuses its id instead of also creating a folder. See
-- src/lib/google-drive/client.ts's getOrCreateReservedFolder(). Server-only
-- (service-role) — never exposed to `authenticated` or `anon`.
--
-- All tables here are new and additive — safe to apply while the current
-- live version is still running.
-- =====================================================================

create table if not exists public.application_files (
  id uuid primary key default gen_random_uuid(),
  supervisor_id uuid not null references public.profiles(id) on delete cascade,
  application_id uuid not null references public.applications(id) on delete cascade,
  file_name text not null,
  size_bytes bigint not null default 0,
  drive_file_id text,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  constraint application_files_status_check check (status in ('pending', 'ready'))
);

create index if not exists application_files_application_id_idx
  on public.application_files (application_id);

alter table public.application_files enable row level security;

drop policy if exists "application_files_owner_only" on public.application_files;
create policy "application_files_owner_only" on public.application_files
  for all to authenticated
  using (supervisor_id = auth.uid() and public.is_active_user(auth.uid()))
  with check (supervisor_id = auth.uid() and public.is_active_user(auth.uid()));

create or replace function public.check_application_file_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.applications a
    where a.id = new.application_id and a.supervisor_id = new.supervisor_id
  ) then
    raise exception 'application_files.application_id must belong to the same supervisor';
  end if;
  return new;
end;
$$;

drop trigger if exists application_files_check_ownership on public.application_files;
create trigger application_files_check_ownership
  before insert or update on public.application_files
  for each row execute function public.check_application_file_ownership();

-- Tight column grants: authenticated can create the pending metadata row
-- and read their own files, but can never specify drive_file_id or status
-- (both rely on their column defaults — null / 'pending' — at insert, and
-- can't be changed afterwards except by service_role) and can never DELETE
-- directly (see the comment at the top of this file).
revoke all on public.application_files from authenticated;
grant select on public.application_files to authenticated;
grant insert (supervisor_id, application_id, file_name, size_bytes)
  on public.application_files to authenticated;
grant select, insert, update, delete on public.application_files to service_role;

-- Blocks deleting an application while it still has any application_files
-- rows (pending or ready) — forces every deletion through server code that
-- removes the files (and trashes them in Drive) first. Without this, a
-- direct REST delete of the applications row would silently cascade-delete
-- the application_files rows and leave their Drive files orphaned.
create or replace function public.block_application_delete_with_files()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.application_files where application_id = old.id
  ) then
    raise exception 'Delete this application''s attachments first.'
      using errcode = 'P0001';
  end if;
  return old;
end;
$$;

drop trigger if exists applications_block_delete_with_files on public.applications;
create trigger applications_block_delete_with_files
  before delete on public.applications
  for each row execute function public.block_application_delete_with_files();

do $$
begin
  alter publication supabase_realtime add table public.application_files;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- google_drive_connection
-- ---------------------------------------------------------------------
create table if not exists public.google_drive_connection (
  id text primary key default 'singleton',
  account_email text,
  refresh_token_encrypted text,
  status text not null default 'disconnected',
  last_error text,
  connected_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint google_drive_connection_singleton check (id = 'singleton'),
  constraint google_drive_connection_status_check
    check (status in ('disconnected', 'connected', 'error'))
);

alter table public.google_drive_connection enable row level security;
-- No policies at all: RLS enabled with zero policies blocks every row for
-- both anon and authenticated. Only service_role (which bypasses RLS
-- entirely) can read or write this table.

revoke all on public.google_drive_connection from authenticated, anon;
grant select, insert, update, delete on public.google_drive_connection to service_role;

-- ---------------------------------------------------------------------
-- drive_folders — see the header comment above.
-- ---------------------------------------------------------------------
create table if not exists public.drive_folders (
  key text primary key,
  drive_folder_id text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.drive_folders enable row level security;
-- No policies at all — server-only (service-role), same as
-- google_drive_connection above.

revoke all on public.drive_folders from authenticated, anon;
grant select, insert, update, delete on public.drive_folders to service_role;
