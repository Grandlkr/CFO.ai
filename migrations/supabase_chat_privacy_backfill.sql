-- Run this AFTER supabase_activity_attribution.sql.
--
-- That migration deliberately left assistant rows' user_id NULL ("a reply
-- isn't 'from' a person"). Chat has since been scoped as a genuinely
-- PRIVATE conversation per (business, user) pair, not a shared-per-business
-- thread -- so an assistant reply now needs to carry which member's
-- conversation it belongs to as well, or two co-owners chatting about the
-- same business would see each other's replies bleed together (the backend
-- now filters chat_messages by user_id alone to reconstruct one person's
-- thread, assistant replies included).
--
-- Every business as of this migration still has exactly one member (the
-- same backfill supabase_business_members.sql ran), so attributing every
-- existing assistant reply to that business's owner is unambiguous and
-- correct for all current data. Safe to run whether or not the original
-- attribution migration's own backfill already ran -- this only touches
-- rows THAT one didn't (role = 'assistant'), and only ones still NULL.
update public.chat_messages c
set user_id = b.user_id
from public.businesses b
where c.business_id = b.id and c.user_id is null and c.role = 'assistant';
