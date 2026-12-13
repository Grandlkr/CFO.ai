-- Run this in the Supabase SQL editor.
--
-- Fixes DELETE /account (businesses.py delete_account) failing with a 500
-- AFTER it has already purged the user's solely-owned businesses. The last
-- step, auth.admin.delete_user, was blocked by every attribution column
-- below: they reference auth.users with no ON DELETE rule (= NO ACTION), so
-- any user who ever logged, edited or chatted anything on a business that
-- survives them (as staff, or a co-owner who handed ownership on) could
-- not be deleted.
--
-- Rules:
--   * created_by / edited_by / vetoed_by / requested_by -> SET NULL. The
--     record is the business's, not the person's; it stays, it just shows
--     no "logged by" once that account is gone.
--   * chat_messages.user_id -> CASCADE. Chat is private per member, so a
--     departed member's conversation has no remaining reader.
--
-- Each FK is looked up by (table, column) rather than by name, so this
-- works whatever Postgres named the inline `references` constraints.

alter table public.business_deletion_requests alter column requested_by drop not null;

do $$
declare
  spec record;
  con_name text;
begin
  for spec in
    select * from (values
      ('transactions',               'created_by',   'set null'),
      ('transactions',               'edited_by',    'set null'),
      ('inventory_items',            'created_by',   'set null'),
      ('inventory_items',            'edited_by',    'set null'),
      ('counterparties',             'created_by',   'set null'),
      ('debts',                      'created_by',   'set null'),
      ('debts',                      'edited_by',    'set null'),
      ('debt_payments',              'created_by',   'set null'),
      ('recurring_schedules',        'created_by',   'set null'),
      ('recurring_schedules',        'edited_by',    'set null'),
      ('services',                   'created_by',   'set null'),
      ('services',                   'edited_by',    'set null'),
      ('business_deletion_requests', 'requested_by', 'set null'),
      ('business_deletion_requests', 'vetoed_by',    'set null'),
      ('chat_messages',              'user_id',      'cascade')
    ) as t(tbl, col, rule)
  loop
    select c.conname into con_name
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'f'
      and c.conrelid = format('public.%I', spec.tbl)::regclass
      and c.confrelid = 'auth.users'::regclass
      and a.attname = spec.col;

    if con_name is not null then
      execute format('alter table public.%I drop constraint %I', spec.tbl, con_name);
    end if;

    execute format(
      'alter table public.%I add constraint %I foreign key (%I) references auth.users(id) on delete %s',
      spec.tbl, spec.tbl || '_' || spec.col || '_fkey', spec.col, spec.rule
    );
  end loop;
end $$;

-- Sanity check: every FK into auth.users and its ON DELETE action
-- (a = no action, c = cascade, n = set null). Nothing below should be 'a'.
select c.conrelid::regclass as table_name, a.attname as column_name, c.confdeltype as on_delete
from pg_constraint c
join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
order by 1, 2;
