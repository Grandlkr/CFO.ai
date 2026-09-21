-- Run this in the Supabase SQL editor.
--
-- report_history never had a per-item/per-service revenue breakdown --
-- only the existing income_breakdown/expenses_breakdown (grouped by
-- transaction category, income vs. expense). This adds the parallel "Top
-- Items"/"Top Services" breakdown (chatlogic.compute_top_items), stored on
-- every saved report the same way income_breakdown/expenses_breakdown are,
-- from both save paths (chat-generated and the manual "Export PDF" button).
alter table public.report_history
  add column if not exists top_items_breakdown jsonb not null default '[]'::jsonb;
