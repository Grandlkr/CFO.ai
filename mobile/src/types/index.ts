// Mirrors db.py / inventory.py backend models exactly (business_id, type,
// amount, category, date, note — the backend has no quantity/unit_price/item
// columns, see the "note encoding" workaround in src/lib/txNote.ts).
export type TransactionType = 'sale' | 'expense';

export interface Transaction {
  id: string;
  business_id: string;
  type: TransactionType;
  amount: number;
  category: string; // used as the item/commodity name
  date: string; // ISO yyyy-mm-dd
  note: string | null;
  // Who recorded this -- only ever present when the business has more than
  // one member (see chatlogic.attach_logged_by on the backend); absent
  // entirely on a solo business, never a bare uuid.
  logged_by?: string | null;
  // Who last PATCHed this row, if anyone -- same conditional presence as
  // logged_by, null/absent when never edited since edited_by shipped.
  edited_by_name?: string | null;
  // Set by the DB on insert/every update respectively -- updated_at only
  // ever differs from created_at once a real edit has happened. Optional
  // since an optimistic client-built row (before the server round trip)
  // never has these.
  created_at?: string;
  updated_at?: string;
}

export interface TransactionCreate {
  business_id: string;
  type: TransactionType;
  amount: number;
  category: string;
  date: string;
  note?: string | null;
}

export interface InventoryItem {
  id: string;
  business_id: string;
  name: string;
  quantity: number;
  cost_price: number;
  sell_price: number;
  note: string | null;
  image_url?: string | null;
  // Same conditional-attribution field as Transaction.logged_by above.
  logged_by?: string | null;
  edited_by_name?: string | null;
}

export interface InventoryCreate {
  business_id: string;
  name: string;
  quantity: number;
  cost_price: number;
  sell_price: number;
  note?: string | null;
  image_url?: string | null;
}

// The service-business counterpart to InventoryItem -- no quantity, no
// cost/sell split, just what's offered and its one price.
export interface Service {
  id: string;
  business_id: string;
  name: string;
  price: number;
  image_url?: string | null;
  logged_by?: string | null;
  edited_by_name?: string | null;
}

export interface ServiceCreate {
  business_id: string;
  name: string;
  price: number;
  image_url?: string | null;
}

// A real row from the backend's `businesses` table (see businesses.py).
// currency/opening_balance/logo_url are real columns, and businesses.py's
// create endpoint now accepts them (see businessApi.create) -- BusinessMeta
// below is still what most screens read from day-to-day, but it's seeded
// from this real row now rather than being the only source of truth.
export type BusinessType = 'item' | 'service';

// 'pending_deletion' behaves exactly like 'active' for access purposes
// (staff keep full read/write) -- access is only ever revoked once
// 'archived' actually finalizes, and only for non-owners. See
// migrations/supabase_business_deletion_lifecycle.sql and chatlogic.
// user_is_business_member's own docstring.
export type BusinessStatus = 'active' | 'pending_deletion' | 'archived';

export interface Business {
  id: string;
  user_id: string;
  name: string;
  currency: string;
  opening_balance: number;
  // Set once at creation, never changed after -- same treatment as
  // currency. 'service' hides Inventory/Stock and the Low Stock card, and
  // the chat agent gets no inventory tools at all for it.
  business_type: BusinessType;
  status: BusinessStatus;
  deletion_veto_deadline: string | null;
  deletion_purge_at: string | null;
  logo_url: string | null;
  created_at: string;
  updated_at: string;
}

// Returned by businessApi.proposeDelete -- deletion is never instant, see
// BusinessStatus above.
export interface BusinessDeletionResult {
  ok: boolean;
  status: 'pending_deletion';
  veto_deadline: string;
  export_url: string | null;
  request_id: string | null;
}

// Local-only until businesses.py's create endpoint accepts currency/opening
// balance -- the backend column exists but always saves the DB default today.
export interface BusinessMeta {
  currency: string; // ISO 4217 code, e.g. "NGN"
  openingBalance: number;
}

// Derived shape (active Business + its local BusinessMeta) that most screens
// consume — kept from before the multi-business rework so those screens
// didn't need to change.
export interface BusinessProfile {
  businessId: string;
  name: string;
  currency: string;
  openingBalance: number;
}

// The caller's own profiles row (see profile.py) -- account-level, not tied
// to any one business.
export interface Profile {
  id: string;
  full_name: string | null;
  created_at?: string;
  updated_at?: string;
}

// A business_members row (see businesses.py) -- full_name is resolved
// server-side from profiles, not a separate join the client has to do.
export type BusinessRole = 'owner' | 'staff';

// The fixed, owner-editable set of extra grants a staff member can hold --
// must match chatlogic.MEMBER_PERMISSIONS exactly. can_manage_business
// deliberately never covers deleting the business -- that stays strictly
// owner-only, non-delegable, in the backend.
export interface MemberPermissions {
  can_edit_records: boolean;
  can_manage_members: boolean;
  can_manage_business: boolean;
}

export interface BusinessMember {
  id: string;
  business_id: string;
  user_id: string;
  role: BusinessRole;
  created_at: string;
  full_name: string | null;
  // Always the fully-resolved effective set from the backend (owner ->
  // everything true) -- never the raw stored column. See
  // businesses.py's _attach_effective_permissions.
  permissions: MemberPermissions;
}

// Credit sales/purchases and loans -- see debts.py's own header comment for
// the full design. Trade credit records a transaction immediately and
// defers cash; a loan defers nothing at disbursement but each repayment
// creates a real expense transaction. No interest amortization --
// total_repayable_amount on a loan is a flat number the user provides.
export type DebtDirection = 'receivable' | 'payable';
export type DebtOrigin = 'trade' | 'loan' | 'other';
export type DebtStatus = 'open' | 'partially_paid' | 'settled';

export interface Counterparty {
  id: string;
  business_id: string;
  name: string;
  kind: 'customer' | 'supplier' | 'lender' | 'other';
  created_at: string;
}

export interface Debt {
  id: string;
  business_id: string;
  counterparty_id: string;
  counterparty_name: string | null;
  direction: DebtDirection;
  origin: DebtOrigin;
  principal_amount: number;
  total_repayable_amount: number;
  // Always computed server-side from debt_payments, never stored.
  amount_paid: number;
  outstanding: number;
  status: DebtStatus;
  linked_transaction_id: string | null;
  due_date: string | null; // ISO yyyy-mm-dd
  description: string | null;
  created_at: string;
  logged_by?: string | null;
  edited_by_name?: string | null;
}

export interface DebtPayment {
  id: string;
  debt_id: string;
  amount: number;
  date: string;
  note: string | null;
  linked_transaction_id: string | null;
  created_at: string;
  logged_by?: string | null;
}

export type RecurringFrequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly' | 'custom_days';

export interface RecurringSchedule {
  id: string;
  business_id: string;
  // Set when this schedule repays a loan (see Debt.origin === 'loan');
  // null for a plain recurring expense/income with no associated debt.
  debt_id: string | null;
  kind: 'expense' | 'income';
  category: string;
  amount_per_period: number;
  frequency: RecurringFrequency;
  custom_interval_days: number | null;
  next_due_date: string; // ISO yyyy-mm-dd
  end_date: string | null;
  active: boolean;
  created_at: string;
  logged_by?: string | null;
  edited_by_name?: string | null;
}

export interface DashboardInsight {
  text: string;
  generatedAt: string; // ISO timestamp
  // Cheap proxy for "the data this was generated from" (see useInsight.ts's
  // computeFingerprint) -- lets a cached insight be recognized as stale once
  // new transactions/inventory changes actually exist, instead of only ever
  // regenerating once per business for its whole lifetime. Optional so an
  // insight cached before this field existed doesn't crash reading it back.
  fingerprint?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'ai';
  text: string;
  createdAt: string; // ISO timestamp
}

// A write action the chat agent prepared (create/adjust a transaction or
// inventory item) -- never auto-applied. Rendered as a Confirm/Cancel card;
// resolved only once the user taps one, via /chat/actions/{id}/confirm|discard.
// A proposal is always a list of one or more items -- everything the model
// prepared while handling one user message (even several edits at once)
// shows as ONE card with ONE Confirm/Cancel, mirroring chatlogic.py's
// build_tools/store_proposal on the backend.
export interface ChatProposalItem {
  action: 'create_transaction' | 'create_inventory_item' | 'adjust_inventory' | 'adjust_service';
  summary: string;
  details: Record<string, unknown>;
  warnings: string[];
}

export interface ChatProposal {
  proposalId: string;
  items: ChatProposalItem[];
  resolved: 'confirmed' | 'cancelled' | 'error' | null;
  resolveError?: string;
}

// The agent generated a P&L report (saved server-side to report_history) --
// rendered as a small nav card pointing at the Reports tab.
export interface ChatReportReady {
  reportId: string | null;
  periodLabel: string;
}

// The agent generated an invoice (generate_invoice) -- nothing is persisted
// server-side (matches invoices/new.tsx's own frontend-only invoice flow),
// so the full document comes back in the SSE payload itself and is
// rendered as a card with a download/share button (see InvoiceCard,
// src/lib/invoicePdf.ts).
export interface ChatInvoiceLine {
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export interface ChatInvoiceReady {
  businessName: string;
  currency: string;
  recipient: string;
  dueDate: string | null;
  note: string | null;
  lines: ChatInvoiceLine[];
  total: number;
}

// A transaction entry plus its optional paired inventory side-effect,
// queued together so both apply atomically-on-the-client when synced.
export interface QueuedTransactionAction {
  id: string; // local id, also used as optimistic transaction id
  createdAt: string;
  transaction: TransactionCreate;
  inventoryEffect: null | {
    itemName: string;
    delta: number; // positive = restock, negative = sale deduction
    createIfMissing: boolean;
    costPrice?: number;
    sellPrice?: number;
  };
  status: 'pending' | 'syncing' | 'failed';
  error?: string;
}

export interface Invoice {
  id: string;
  recipient: string;
  lineItems: { description: string; quantity: number; unitPrice: number }[];
  dueDate: string;
  createdAt: string;
  note?: string;
}

// One row from GET /reports/history/{businessId} -- written by both the
// chat agent's generate_report tool and the Reports screen's manual export,
// so this list reflects reports generated either way.
export interface ReportHistoryEntry {
  id: string;
  business_id: string;
  report_type: string;
  period_start: string;
  period_end: string;
  period_label: string;
  total_income: number;
  total_expenses: number;
  net_profit: number;
  income_breakdown: { category: string; amount: number }[];
  expenses_breakdown: { category: string; amount: number }[];
  top_items_breakdown: TopItemEntry[];
  generated_by: 'manual' | 'chat';
  generated_at: string;
}

// Mirrors chatlogic.compute_top_items's shape exactly -- cost/margin are
// only ever populated for an item-based business with that item's cost
// price on file, null otherwise (never faked, see business_type on Business).
export interface TopItemEntry {
  name: string;
  count: number;
  revenue: number;
  cost: number | null;
  margin: number | null;
}
