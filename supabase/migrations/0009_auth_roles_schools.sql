-- =====================================================================
-- Multi-user auth: roles, active flag, a shared schools list, and a full
-- RLS rewrite.
--
-- Model from here on:
--   - Each authenticated user is an independent supervisor. Their own
--     records (applications, incoming_cases, notices, events,
--     visit_schedules, event_visits) are PRIVATE — only they (and no one
--     else, including the admin) can read or write them.
--   - employees, managements and schools are SHARED reference lists: every
--     active user can read and select from them, but only the admin can
--     add, edit or delete entries.
--   - Sana Alderazi (profiles.id = ...0001) is the only admin; her existing
--     private rows are untouched.
--
-- The browser no longer reads anything as `anon` — every client query runs
-- as the signed-in user via a cookie-session client, so all `anon` select
-- grants/policies from earlier migrations are removed here.
-- =====================================================================

-- ---------------------------------------------------------------------
-- profiles: role + active flag
-- ---------------------------------------------------------------------
alter table public.profiles
  add column if not exists role text not null default 'user',
  add column if not exists is_active boolean not null default true;

alter table public.profiles
  drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('admin', 'user'));

update public.profiles
  set role = 'admin'
  where id = '00000000-0000-0000-0000-000000000001';

-- Helper used throughout the policies below.
create or replace function public.is_active_user(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p where p.id = uid and p.is_active
  );
$$;

create or replace function public.is_admin_user(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and p.is_active and p.role = 'admin'
  );
$$;

-- ---------------------------------------------------------------------
-- schools — shared list. Seeded from every distinct school name already
-- typed anywhere in the data (visit_schedules / notices / applications /
-- incoming_cases), so nothing existing is lost. `school_name` snapshot
-- columns on those tables are left exactly as-is.
-- ---------------------------------------------------------------------
create table if not exists public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  constraint schools_name_unique unique (name)
);

insert into public.schools (name)
select distinct trim(school_name) as name
from (
  select school_name from public.visit_schedules
  union all
  select school_name from public.notices
  union all
  select school_name from public.applications
  union all
  select school_name from public.incoming_cases
) sources
where trim(coalesce(school_name, '')) <> ''
on conflict (name) do nothing;

alter table public.schools enable row level security;

drop policy if exists "schools_select_active" on public.schools;
create policy "schools_select_active" on public.schools
  for select to authenticated
  using (public.is_active_user(auth.uid()));

drop policy if exists "schools_admin_write" on public.schools;
create policy "schools_admin_write" on public.schools
  for all to authenticated
  using (public.is_admin_user(auth.uid()))
  with check (public.is_admin_user(auth.uid()));

do $$
begin
  alter publication supabase_realtime add table public.schools;
exception when duplicate_object then null;
end $$;

grant select on public.schools to authenticated;
grant insert, update, delete on public.schools to authenticated;
grant select, insert, update, delete on public.schools to service_role;

-- ---------------------------------------------------------------------
-- employees / managements become SHARED (admin-managed) reference lists.
-- Drop the old per-owner policies and the managements per-supervisor
-- uniqueness (replaced by a single global unique name).
-- ---------------------------------------------------------------------
drop policy if exists "employees_all_own" on public.employees;
drop policy if exists "employees_anon_read" on public.employees;
drop policy if exists "managements_all_own" on public.managements;
drop policy if exists "managements_anon_read" on public.managements;

create policy "employees_select_active" on public.employees
  for select to authenticated
  using (public.is_active_user(auth.uid()));
create policy "employees_admin_write" on public.employees
  for all to authenticated
  using (public.is_admin_user(auth.uid()))
  with check (public.is_admin_user(auth.uid()));

alter table public.managements
  drop constraint if exists managements_supervisor_id_name_key;
alter table public.managements
  drop constraint if exists managements_name_unique;
alter table public.managements
  add constraint managements_name_unique unique (name);

create policy "managements_select_active" on public.managements
  for select to authenticated
  using (public.is_active_user(auth.uid()));
create policy "managements_admin_write" on public.managements
  for all to authenticated
  using (public.is_admin_user(auth.uid()))
  with check (public.is_admin_user(auth.uid()));

-- ---------------------------------------------------------------------
-- Private tables: owner-only (supervisor_id = auth.uid()), and the owner
-- must still be active. Replace every "_all_own" / "_anon_read" policy.
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'applications', 'incoming_cases', 'notices',
    'events', 'visit_schedules', 'event_visits'
  ]
  loop
    execute format('drop policy if exists "%s_all_own" on public.%I;', t, t);
    execute format('drop policy if exists "%s_anon_read" on public.%I;', t, t);
    execute format(
      'create policy "%s_owner_only" on public.%I
         for all to authenticated
         using (supervisor_id = auth.uid() and public.is_active_user(auth.uid()))
         with check (supervisor_id = auth.uid() and public.is_active_user(auth.uid()));',
      t, t
    );
  end loop;
end $$;

-- profiles: keep self-select; restrict self-update to full_name only via
-- column privileges (below) so a user cannot elevate their own role or
-- flip is_active even though the row-level policy allows touching their
-- own row. The admin changes other users' role/is_active server-side with
-- the service-role client, which bypasses RLS entirely.
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin_user(auth.uid()));

drop policy if exists "profiles_insert_own" on public.profiles;

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

revoke update on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;

-- ---------------------------------------------------------------------
-- Private rows can't reference another user's event or schedule.
-- event_visits.event_id and .source_schedule_id must belong to the SAME
-- supervisor_id as the event_visits row itself.
-- ---------------------------------------------------------------------
create or replace function public.check_event_visit_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.events e
    where e.id = new.event_id and e.supervisor_id = new.supervisor_id
  ) then
    raise exception 'event_visits.event_id must belong to the same supervisor';
  end if;

  if new.source_schedule_id is not null and not exists (
    select 1 from public.visit_schedules v
    where v.id = new.source_schedule_id and v.supervisor_id = new.supervisor_id
  ) then
    raise exception 'event_visits.source_schedule_id must belong to the same supervisor';
  end if;

  return new;
end;
$$;

drop trigger if exists event_visits_check_ownership on public.event_visits;
create trigger event_visits_check_ownership
  before insert or update on public.event_visits
  for each row execute function public.check_event_visit_ownership();

-- ---------------------------------------------------------------------
-- Deleting a shared item (employee / management / school) must never
-- delete or alter any user's private records. Block the delete outright
-- with a message that doesn't reveal whose records use it.
-- ---------------------------------------------------------------------
create or replace function public.block_delete_if_in_use()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  in_use boolean;
begin
  if tg_table_name = 'employees' then
    select exists (
      select 1 from public.applications where employee_id = old.id
      union all select 1 from public.incoming_cases where employee_id = old.id
      union all select 1 from public.notices where employee_id = old.id
      union all select 1 from public.events where employee_id = old.id
      union all select 1 from public.visit_schedules where employee_id = old.id
      union all select 1 from public.event_visits where employee_id = old.id
    ) into in_use;
  elsif tg_table_name = 'managements' then
    select exists (
      select 1 from public.applications where management_id = old.id
      union all select 1 from public.incoming_cases where management_id = old.id
    ) into in_use;
  elsif tg_table_name = 'schools' then
    select exists (
      select 1 from public.applications where lower(trim(school_name)) = lower(trim(old.name))
      union all select 1 from public.incoming_cases where lower(trim(school_name)) = lower(trim(old.name))
      union all select 1 from public.notices where lower(trim(school_name)) = lower(trim(old.name))
      union all select 1 from public.visit_schedules where lower(trim(school_name)) = lower(trim(old.name))
      union all select 1 from public.event_visits where lower(trim(school_name)) = lower(trim(old.name))
    ) into in_use;
  else
    in_use := false;
  end if;

  if in_use then
    raise exception 'This item is still in use and cannot be deleted.'
      using errcode = 'P0001';
  end if;

  return old;
end;
$$;

drop trigger if exists employees_block_delete_in_use on public.employees;
create trigger employees_block_delete_in_use
  before delete on public.employees
  for each row execute function public.block_delete_if_in_use();

drop trigger if exists managements_block_delete_in_use on public.managements;
create trigger managements_block_delete_in_use
  before delete on public.managements
  for each row execute function public.block_delete_if_in_use();

drop trigger if exists schools_block_delete_in_use on public.schools;
create trigger schools_block_delete_in_use
  before delete on public.schools
  for each row execute function public.block_delete_if_in_use();

-- ---------------------------------------------------------------------
-- Remove every remaining anon grant from earlier migrations — the browser
-- now always queries as the signed-in user, never as anon.
-- ---------------------------------------------------------------------
revoke select on public.applications, public.employees, public.managements,
  public.events, public.visit_schedules, public.event_visits,
  public.notices, public.incoming_cases
  from anon;

revoke all on public.profiles, public.applications, public.employees,
  public.managements, public.events, public.visit_schedules,
  public.event_visits, public.notices, public.incoming_cases, public.schools
  from anon;

revoke usage on schema public from anon;
