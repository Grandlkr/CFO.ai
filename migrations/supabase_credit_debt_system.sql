-- Run this AFTER supabase_business_members.sql (RLS policies below join
-- through business_members) and supabase_member_permissions.sql (the
-- backend gates edits/deletes on can_edit_records, which needs that column
-- to exist).
--
-- Credit sales/purchases and loans, designed together since they move cash
-- in opposite order (see debts.py's own header comment for the full
-- reasoning): trade credit records a transaction immediately and defers
-- cash; a loan defers nothing at disbursement (no transaction, cash moves
-- immediately) but each repayment creates a real expense transaction at the
-- moment it's paid. recurring_schedules is the one engine covering both
-- loan-installment reminders and plain recurring expenses (rent, power) --
-- debt_id is null for the latter.

create table public.counterparties (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  kind text not null default 'other' check (kind in ('customer', 'supplier', 'lender', 'other')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index counterparties_business_id_idx on public.counterparties(business_id);

create table public.debts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  counterparty_id uuid not null references public.counterparties(id) on delete restrict,
  direction text not null check (direction in ('receivable', 'payable')),
  origin text not null default 'trade' check (origin in ('trade', 'loan', 'other')),
  -- For trade: the sale/purchase amount (principal == total, no interest
  -- concept applies). For a loan: principal is what was actually disbursed,
  -- total_repayable_amount is what was agreed to be paid back -- entered as
  -- one flat number, not computed. No interest amortization in v1 -- the
  -- frontend must say so explicitly when this ships, not imply the app
  -- calculated it (see memory/owo-credit-debt-system-design.md).
  principal_amount numeric not null check (principal_amount > 0),
  total_repayable_amount numeric not null check (total_repayable_amount > 0),
  -- Set for origin='trade' (points at the sale/purchase transaction created
  -- at the same moment); always null for origin='loan' (a disbursement
  -- never creates a transaction -- see debts.py).
  linked_transaction_id uuid references public.transactions(id) on delete set null,
  due_date date,
  description text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index debts_business_id_idx on public.debts(business_id);
create index debts_counterparty_id_idx on public.debts(counterparty_id);

-- Append-only -- amount_paid and status are always computed from this log
-- in Python (same reasoning as report computation elsewhere in this app),
-- never stored as a column that could drift out of sync.
create table public.debt_payments (
  id uuid primary key default gen_random_uuid(),
  debt_id uuid not null references public.debts(id) on delete cascade,
  amount numeric not null check (amount > 0),
  date date not null default current_date,
  note text,
  -- Set only for a loan-origin debt's payment (see debts.py's
  -- _record_debt_payment) -- that's the one case a payment ALSO creates a
  -- real expense transaction, since a loan repayment is itself the cash
  -- event with nothing deferred. Lets deleting a mistaken payment clean up
  -- the transaction it created instead of leaving a phantom expense behind.
  -- Always null for a trade-origin debt's payment (no transaction created).
  linked_transaction_id uuid references public.transactions(id) on delete set null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index debt_payments_debt_id_idx on public.debt_payments(debt_id);

create table public.recurring_schedules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  -- Set when this schedule repays a loan (see debts.origin='loan');
  -- null for a plain recurring expense with no associated debt (rent, power).
  debt_id uuid references public.debts(id) on delete cascade,
  -- Only meaningful when debt_id is null -- a loan-linked schedule's
  -- direction is implied by the debt itself (always an expense/payable in
  -- v1, since only payable-direction loans have repayment schedules).
  kind text not null default 'expense' check (kind in ('expense', 'income')),
  category text not null,
  amount_per_period numeric not null check (amount_per_period > 0),
  frequency text not null check (frequency in ('weekly', 'monthly', 'custom_days')),
  custom_interval_days int,
  next_due_date date not null,
  end_date date,
  active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index recurring_schedules_business_id_idx on public.recurring_schedules(business_id);

-- RLS is defense-in-depth here, not the real enforcement -- same caveat as
-- every other table in this app (FastAPI's service-role key is the actual
-- boundary). Same "viewable by co-members" shape as business_members.
alter table public.counterparties enable row level security;
alter table public.debts enable row level security;
alter table public.debt_payments enable row level security;
alter table public.recurring_schedules enable row level security;

create policy "counterparties are viewable by business members"
  on public.counterparties for select
  using (
    exists (
      select 1 from public.business_members m
      where m.business_id = counterparties.business_id and m.user_id = auth.uid()
    )
  );

create policy "debts are viewable by business members"
  on public.debts for select
  using (
    exists (
      select 1 from public.business_members m
      where m.business_id = debts.business_id and m.user_id = auth.uid()
    )
  );

create policy "debt_payments are viewable by business members"
  on public.debt_payments for select
  using (
    exists (
      select 1 from public.business_members m
      join public.debts d on d.business_id = m.business_id
      where d.id = debt_payments.debt_id and m.user_id = auth.uid()
    )
  );

create policy "recurring_schedules are viewable by business members"
  on public.recurring_schedules for select
  using (
    exists (
      select 1 from public.business_members m
      where m.business_id = recurring_schedules.business_id and m.user_id = auth.uid()
    )
  );
