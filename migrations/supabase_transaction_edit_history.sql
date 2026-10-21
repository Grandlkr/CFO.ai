-- Run this in the Supabase SQL editor.
--
-- One row per PATCH to a transaction (see db.py's update_transaction) -- the
-- transactions table itself only ever keeps the LAST editor/timestamp
-- (edited_by/updated_at, from migrations/supabase_edit_attribution.sql),
-- which can't answer "who edited this, and when, across every edit" once a
-- row has been corrected more than once. This table is append-only and
-- never updated, only inserted into and (via the FK cascade) deleted
-- alongside its transaction.
create table if not exists public.transaction_edit_history (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  edited_by uuid not null,
  edited_at timestamptz not null default now()
);

create index if not exists transaction_edit_history_transaction_id_idx
  on public.transaction_edit_history(transaction_id, edited_at desc);
