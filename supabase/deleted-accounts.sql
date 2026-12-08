-- A deleted account keeps its training data, without anything that identifies the person (product owner,
-- 8.12.2026, ADR-21). Run once in the Supabase SQL Editor, after schema.sql and policies.sql. Safe to run again.
--
-- What happens when an account is deleted (from the app, the dashboard or a script):
--   * the user in Supabase Auth is deleted, with the email, as before;
--   * the profile is kept, marked status = 'deleted' with the date, and its name and exact birth date are
--     removed (only the birth year stays, for the age groups);
--   * the daily logs and the cycles stay, linked to the anonymous profile.
-- Signing in again with the same Google account starts a new trainee (a new user id).

-- 1. The status field, the deletion date, the sign-up time (the Auth user is gone) and the birth year.
alter table public.profiles
  add column if not exists status text not null default 'active',
  add column if not exists deleted_at timestamptz,
  add column if not exists signed_up_at timestamptz,
  add column if not exists birth_year int;

alter table public.profiles drop constraint if exists profiles_status_check;
alter table public.profiles add constraint profiles_status_check
  check ((status = 'active' and deleted_at is null) or (status = 'deleted' and deleted_at is not null));

-- 2. Name and birth date may be empty, but only on a deleted profile.
alter table public.profiles alter column name drop not null;
alter table public.profiles alter column birth_date drop not null;
alter table public.profiles drop constraint if exists profiles_identity_check;
alter table public.profiles add constraint profiles_identity_check
  check (status = 'deleted' or (name is not null and birth_date is not null));

-- 3. Deleting the Auth user no longer deletes the profile (and through it the logs and cycles).
alter table public.profiles drop constraint if exists profiles_id_fkey;

-- 4. Before an Auth user is deleted, its profile is made anonymous and marked deleted, in the same transaction.
create or replace function public.keep_deleted_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
     set status = 'deleted',
         deleted_at = now(),
         signed_up_at = old.created_at,
         birth_year = extract(year from birth_date)::int,
         birth_date = null,
         name = null,
         role = 'user'
   where id = old.id;
  return old;
end;
$$;

revoke all on function public.keep_deleted_profile() from public, anon, authenticated;

drop trigger if exists on_auth_user_deleted on auth.users;
create trigger on_auth_user_deleted
  before delete on auth.users
  for each row execute function public.keep_deleted_profile();

-- 5. The server may delete rows, so the M7 check can clean up the temporary users it creates.
--    The app itself never deletes a row.
grant delete on public.profiles, public.daily_logs, public.weekly_cycles to service_role;
