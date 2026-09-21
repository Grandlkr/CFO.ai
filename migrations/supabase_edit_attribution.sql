-- Run this in the Supabase SQL editor -- AFTER supabase_activity_attribution.sql.
--
-- created_by (supabase_activity_attribution.sql) only ever records who
-- LOGGED a row -- on a co-owned business, a PATCH from a different member
-- (correcting an amount, category, due date, ...) left no trace at all: the
-- record still read "by {original creator}" even though someone else just
-- changed it. This adds a second, separate column for that -- nullable,
-- since most rows are never edited after creation and NULL correctly means
-- exactly that (never overwritten to mean "edited by the creator" or
-- anything else). No backfill needed, unlike created_by's: there's no way
-- to know who edited a row before this column existed, and NULL is already
-- the right answer for "not edited since this feature shipped."
alter table public.transactions add column edited_by uuid references auth.users(id);
alter table public.inventory_items add column edited_by uuid references auth.users(id);
alter table public.debts add column edited_by uuid references auth.users(id);
alter table public.recurring_schedules add column edited_by uuid references auth.users(id);

create index transactions_edited_by_idx on public.transactions(edited_by);
create index inventory_items_edited_by_idx on public.inventory_items(edited_by);
create index debts_edited_by_idx on public.debts(edited_by);
create index recurring_schedules_edited_by_idx on public.recurring_schedules(edited_by);
