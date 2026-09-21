-- Run this in the Supabase SQL editor.
--
-- Item businesses (sell physical goods) vs. service businesses (a salon, a
-- repair shop, a consultancy) get forced through the same inventory/stock
-- model today, whether it applies or not. This column lets the backend and
-- both frontends branch on it -- set once at business creation, never
-- changed after (same treatment as `currency`), so nothing downstream ever
-- has to reconcile a business switching type mid-life.
--
-- Default 'item' so every existing business keeps exactly its current
-- behavior with zero migration-time backfill needed.
alter table public.businesses
  add column if not exists business_type text not null default 'item'
  check (business_type in ('item', 'service'));
