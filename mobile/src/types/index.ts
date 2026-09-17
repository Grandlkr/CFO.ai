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

// A real row from the backend's `businesses` table (see businesses.py).
// currency/opening_balance/logo_url are real columns, and businesses.py's
// create endpoint now accepts them (see businessApi.create) -- BusinessMeta
// below is still what most screens read from day-to-day, but it's seeded
// from this real row now rather than being the only source of truth.
export interface Business {
  id: string;
  user_id: string;
  name: string;
  currency: string;
  opening_balance: number;
  logo_url: string | null;
  created_at: string;
  updated_at: string;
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
  action: 'create_transaction' | 'create_inventory_item' | 'adjust_inventory';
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
  generated_by: 'manual' | 'chat';
  generated_at: string;
}
