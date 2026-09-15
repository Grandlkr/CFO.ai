-- Run this in the Supabase SQL editor.
--
-- Closes a real race condition: every "sale/restock adjusts stock" call site
-- (wa's Transactions.html, wp's transactionService.ts, and the chat agent's
-- proposal-confirm flow in chatlogic.py) used to read the item's current
-- quantity, compute new_qty = current +/- delta in application code, then
-- write new_qty back with a plain UPDATE. Two concurrent sales of the same
-- item (two devices/tabs, or a chat proposal confirmed minutes after it was
-- read) can both read the same starting quantity and the second write
-- silently clobbers the first's decrement -- one sale's worth of stock
-- never gets subtracted.
--
-- This function makes the read-and-write one atomic statement at the
-- database level instead: quantity = quantity + delta computed and written
-- by Postgres itself in a single UPDATE, so two concurrent calls serialize
-- correctly no matter which one the database happens to run first.
-- GREATEST(0, ...) preserves the existing "never go negative" floor that
-- every call site applied client-side.
create or replace function adjust_inventory_quantity(
  p_business_id uuid,
  p_item_id uuid,
  p_delta integer
)
returns setof inventory_items
language sql
as $$
  update inventory_items
  set quantity = greatest(0, quantity + p_delta)
  where business_id = p_business_id and id = p_item_id
  returning *;
$$;
