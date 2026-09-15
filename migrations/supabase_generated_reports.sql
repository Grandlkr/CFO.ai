-- Run this in the Supabase SQL editor. Adds the three columns the chat
-- agent's generate_report tool (and the manual "Export PDF" logger) need on
-- top of your existing report_history table. Everything else about the
-- table (name, id/business_id/report_type/period_start/period_end/
-- total_income/total_expenses/net_profit/generated_at) stays exactly as you
-- already built it -- period label ("September 2026" / "Q3 2026") gets
-- derived from period_start/period_end rather than stored separately.
alter table report_history
  add column if not exists income_breakdown jsonb not null default '[]'::jsonb,
  add column if not exists expenses_breakdown jsonb not null default '[]'::jsonb,
  add column if not exists generated_by text not null default 'manual';
