-- Run this in the Supabase SQL editor -- BEFORE supabase_user_profiles.sql
-- (that file's RLS policy references this table).
--
-- The real access-control table for co-owned business ledgers. businesses
-- .user_id stays exactly as it is (the creator), but it stops being the
-- sole source of "who can access this business" -- that's this table now.
-- A business with no rows here beyond its own creator behaves identically
-- to today; this is purely additive.
create table public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);

create index business_members_business_id_idx on public.business_members(business_id);
create index business_members_user_id_idx on public.business_members(user_id);

-- Backfill: every existing business's current creator becomes its 'owner'
-- member, so nobody loses access to a business they already had.
insert into public.business_members (business_id, user_id, role)
select id, user_id, 'owner' from public.businesses
on conflict (business_id, user_id) do nothing;

-- Same defense-in-depth caveat as profiles: the backend (chatlogic.py's
-- ownership checks, running with the service-role key) is the real
-- enforcement, not this. A member can see who else is on the same business.
alter table public.business_members enable row level security;

create policy "business_members are viewable by co-members"
  on public.business_members for select
  using (
    exists (
      select 1 from public.business_members mine
      where mine.business_id = business_members.business_id and mine.user_id = auth.uid()
    )
  );
