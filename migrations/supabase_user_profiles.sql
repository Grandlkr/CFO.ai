-- Run this in the Supabase SQL editor.
--
-- A real `profiles` table, not just reading Supabase Auth's own
-- user_metadata blob -- wp's signup screen already collects a full name
-- and stores it in auth.users.raw_user_meta_data (supabase.auth.signUp's
-- options.data.full_name), but nothing has ever read it back anywhere, and
-- there's nowhere to put more profile fields later (avatar, phone,
-- preferences) without polluting that auth-owned JSON blob. This is the
-- start of "Òwò knows your name" -- the dashboard's greeting, and later
-- showing real names instead of raw emails on a shared/co-owned business's
-- member list.
--
-- id is the SAME id as auth.users -- a strict 1:1, not a separate identity.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Populated automatically on signup via a trigger, not by the backend --
-- signup itself happens client-side (supabase.auth.signUp(), both wa and
-- wp), never through FastAPI, so a DB trigger is the only place that's
-- guaranteed to fire no matter which frontend a user signs up from.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data->>'full_name')
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill every account that already exists (the trigger above only
-- covers signups from this point forward). Falls back to the part of the
-- email before '@' for any account with no full_name in its metadata (e.g.
-- signed up through a flow that never collected one) -- something is
-- always better than a blank "Welcome back, " on the dashboard.
insert into public.profiles (id, full_name)
select
  u.id,
  coalesce(u.raw_user_meta_data->>'full_name', split_part(u.email, '@', 1))
from auth.users u
on conflict (id) do nothing;

-- RLS is defense-in-depth here, not the real enforcement -- every read/write
-- in this app goes through FastAPI using the service-role key (which
-- bypasses RLS entirely), never direct client-to-Supabase table access. A
-- user can read their own profile, and (once business_members exists, see
-- supabase_business_members.sql) anyone sharing a business with them --
-- needed so a co-owner's real name can show up on a shared business's
-- member list instead of a raw user id.
alter table public.profiles enable row level security;

create policy "profiles are viewable by yourself"
  on public.profiles for select
  using (auth.uid() = id);

create policy "profiles are viewable by business co-members"
  on public.profiles for select
  using (
    exists (
      select 1
      from public.business_members mine
      join public.business_members theirs on theirs.business_id = mine.business_id
      where mine.user_id = auth.uid() and theirs.user_id = profiles.id
    )
  );
