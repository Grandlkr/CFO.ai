-- Run this in the Supabase SQL editor -- AFTER supabase_business_members.sql
-- and supabase_user_profiles.sql.
--
-- The actual point of the profiles table, per the real ask: on a co-owned
-- business, every transaction/inventory entry should carry WHO logged it,
-- not just which business it belongs to -- both so a log can literally show
-- a name, and so the chat agent can reason over per-member activity when
-- asked things like "who logged this", "has [co-owner] been adding a lot of
-- expenses lately", or "does anything about [employee]'s entries look off"
-- -- an actual advisory conversation about team behavior, not just numbers.
--
-- Nullable, not NOT NULL: the backend doesn't pass this yet (that's the
-- code change that follows this migration) -- a NOT NULL constraint here
-- would break every existing insert path the moment this runs, before
-- there's any code populating it. It becomes NOT NULL later, once every
-- write path actually sets it.
alter table public.transactions add column created_by uuid references auth.users(id);
alter table public.inventory_items add column created_by uuid references auth.users(id);

-- chat_messages already has `role` ('user'/'assistant') -- this adds WHICH
-- team member, for the 'user' rows specifically. Assistant replies stay
-- NULL; a reply isn't "from" a person.
alter table public.chat_messages add column user_id uuid references auth.users(id);

create index transactions_created_by_idx on public.transactions(created_by);
create index inventory_items_created_by_idx on public.inventory_items(created_by);
create index chat_messages_user_id_idx on public.chat_messages(user_id);

-- Backfill existing rows to the business's original creator -- we don't
-- actually know who logged historical entries (this column didn't exist
-- yet), and the creator is the closest true answer for any business that
-- doesn't have a second member yet, which is every business as of this
-- migration running (business_members backfilled the same way).
update public.transactions t
set created_by = b.user_id
from public.businesses b
where t.business_id = b.id and t.created_by is null;

update public.inventory_items i
set created_by = b.user_id
from public.businesses b
where i.business_id = b.id and i.created_by is null;

update public.chat_messages c
set user_id = b.user_id
from public.businesses b
where c.business_id = b.id and c.user_id is null and c.role = 'user';
