-- Run this in the Supabase SQL editor.
--
-- Replaces instant, single-owner-unilateral business deletion with a real
-- lifecycle: propose -> 3-day veto window (any co-owner can cancel) ->
-- archive -> 21-day retention (still fully recoverable) -> permanent purge.
-- This is deliberately a real DB-backed state machine, not the existing
-- in-memory chat-proposal store (chatlogic._PENDING_PROPOSALS) -- that has
-- a 30-minute TTL and doesn't survive a restart, wrong by two orders of
-- magnitude for a multi-day window that has to be queryable at any time.
--
-- Lifecycle columns live directly on `businesses` (not only on the request
-- table below) so every read that needs to check "is this business still
-- usable right now" -- which is most of them -- doesn't need a join; see
-- chatlogic.user_is_business_member's archived-business check and
-- businesses.py's lazy _finalize_if_due, hooked into GET /businesses/{id}
-- (every session's most common read, since there's no scheduler/cron in
-- this codebase at all -- Render's free tier idles down between requests
-- anyway, so a real timer wouldn't reliably fire even if built).
alter table public.businesses
  add column if not exists status text not null default 'active'
    check (status in ('active', 'pending_deletion', 'archived')),
  add column if not exists deletion_veto_deadline timestamptz,
  add column if not exists deletion_purge_at timestamptz;

-- One row per propose/veto/restore cycle -- a business can be proposed for
-- deletion, vetoed, and later proposed again, so this is an audit trail,
-- not just a mirror of the columns above. export_path is the Storage path
-- of the full data export generated the moment deletion is proposed (see
-- businesses.py's _build_business_export) -- every co-owner gets it
-- regardless of whether the deletion proceeds or is vetoed.
--
-- business_id is ON DELETE CASCADE: once a business is actually,
-- permanently purged (_finalize_if_due's final step), every request row
-- for it disappears along with it -- confirmed by direct testing, not just
-- inferred. The 'purged' status value below is therefore never actually
-- observed in practice (the row is gone before anything could read it);
-- kept in the check constraint anyway as documentation of the theoretical
-- state, since a business could in principle be purged by some future path
-- that doesn't cascade the same way.
create table public.business_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  veto_deadline timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'vetoed', 'archived', 'restored', 'purged')),
  vetoed_by uuid references auth.users(id),
  vetoed_at timestamptz,
  archived_at timestamptz,
  export_path text
);

create index business_deletion_requests_business_id_idx on public.business_deletion_requests(business_id);

-- RLS is defense-in-depth here, not the real enforcement -- every read/write
-- in this app goes through FastAPI using the service-role key (which
-- bypasses RLS entirely), same caveat as every other table in this app.
alter table public.business_deletion_requests enable row level security;

create policy "business_deletion_requests are viewable by co-members"
  on public.business_deletion_requests for select
  using (
    exists (
      select 1 from public.business_members m
      where m.business_id = business_deletion_requests.business_id and m.user_id = auth.uid()
    )
  );

-- Note: also create a PRIVATE Storage bucket named `business-exports` from
-- the Supabase dashboard (Storage -> New bucket, "Public" left OFF) --
-- bucket creation isn't itself expressible as SQL. Unlike business-logos
-- (public, since a logo is meant to be shown anywhere), an export contains
-- full financial data, so businesses.py signs a time-limited URL per
-- download rather than exposing a public one.
