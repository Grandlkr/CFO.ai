-- Run this in the Supabase SQL editor.
--
-- recurring_schedules.frequency originally only allowed 'weekly', 'monthly',
-- 'custom_days' -- but rent (and similar recurring costs) is commonly paid
-- annually, not monthly, in the markets Òwò targets, and other recurring
-- costs (insurance, licenses) are often quarterly. Widening the picker to
-- weekly/monthly/quarterly/yearly (custom_days stays available for anything
-- else, just not exposed as a picker option) needs this constraint widened
-- to match.
alter table public.recurring_schedules
  drop constraint if exists recurring_schedules_frequency_check;

alter table public.recurring_schedules
  add constraint recurring_schedules_frequency_check
  check (frequency in ('weekly', 'monthly', 'quarterly', 'yearly', 'custom_days'));
