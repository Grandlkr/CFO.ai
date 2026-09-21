-- Run this in the Supabase SQL editor.
--
-- The service-business counterpart to inventory_items -- a service business
-- has nothing to hold as stock (no quantity, no cost/sell split, no
-- restock/oversell concept), but does need a catalog of what it offers so
-- it can be named/priced consistently across transactions, the chat agent,
-- and reporting. This is a deliberately separate table from inventory_items
-- rather than reusing it with a meaningless quantity column -- exactly the
-- anti-pattern business_type (migrations/supabase_business_type.sql) exists
-- to avoid.
create table public.services (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  price numeric not null check (price >= 0),
  image_url text,
  created_by uuid references auth.users(id),
  edited_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index services_business_id_idx on public.services(business_id);

-- RLS is defense-in-depth here, not the real enforcement -- every read/write
-- in this app goes through FastAPI using the service-role key (which
-- bypasses RLS entirely), same caveat as every other table in this app.
alter table public.services enable row level security;

create policy "services are viewable by co-members"
  on public.services for select
  using (
    exists (
      select 1 from public.business_members m
      where m.business_id = services.business_id and m.user_id = auth.uid()
    )
  );

-- Note: also create a PUBLIC Storage bucket named `service-images` from the
-- Supabase dashboard (Storage -> New bucket, "Public" ON), 2MB file size
-- limit, image/png+image/jpeg+image/webp allowed types -- mirrors
-- inventory-images exactly (a service photo is meant to be shown anywhere,
-- same reasoning as an inventory item's photo).
