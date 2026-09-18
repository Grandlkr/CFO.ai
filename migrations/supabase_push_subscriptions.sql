-- Run this in the Supabase SQL editor.
--
-- One row per device/browser a user has registered for push notifications --
-- a user can be signed in on several devices/browsers at once, each gets its
-- own row, and each is notified independently (see push.py:send_push_to_user).
--
-- platform='expo' covers wp (mobile) -- expo_token is the string from
-- Notifications.getExpoPushTokenAsync(). platform='web' covers wa, which is
-- already an installable PWA with a root-scoped service worker
-- (static/owo-sw.js) -- web_endpoint/web_p256dh/web_auth are exactly the
-- three fields a browser's PushSubscription object carries (endpoint plus
-- its two encryption keys), needed to encrypt/address a Web Push message via
-- VAPID (see push.py).
--
-- No DB-level uniqueness constraint on (user_id, expo_token) /
-- (user_id, web_endpoint) -- upsert-by-lookup is done in app code instead
-- (push.py), since a clean partial-unique-index arbiter for PostgREST's
-- on_conflict= upsert would need the same WHERE predicate repeated on every
-- upsert call, which is more fragile than just doing the lookup in Python.
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('web', 'expo')),
  expo_token text,
  web_endpoint text,
  web_p256dh text,
  web_auth text,
  created_at timestamptz not null default now()
);

create index push_subscriptions_user_id_idx on public.push_subscriptions(user_id);

-- RLS is defense-in-depth here, not the real enforcement -- every read/write
-- in this app goes through FastAPI using the service-role key (which
-- bypasses RLS entirely), never direct client-to-Supabase table access.
-- Unlike profiles, there's no "viewable by co-members" case -- a push
-- subscription is purely private to the device it was registered from.
alter table public.push_subscriptions enable row level security;

create policy "push_subscriptions are managed by yourself"
  on public.push_subscriptions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
