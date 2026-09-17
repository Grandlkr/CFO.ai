import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import type { Business, InventoryCreate, InventoryItem, ReportHistoryEntry, Transaction, TransactionCreate, TransactionType } from '../types';

// Mobile can't reach "localhost" of the machine running FastAPI — this must
// be the dev machine's LAN IP (e.g. http://192.168.1.20:8000) or a deployed
// URL. Set EXPO_PUBLIC_API_BASE_URL in mobile/.env.
const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8000';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function authHeaders(): Promise<Record<string, string>> {
  // Sent on every call so the backend can start enforcing get_current_user
  // (auth.py) whenever that gets wired up — it currently doesn't check this.
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request<T>(path: string, options: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(await authHeaders()),
    ...(options.headers ?? {}),
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers, signal: controller.signal });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new ApiError(0, `Request timed out after ${Math.round(timeoutMs / 1000)}s — the server may be unreachable or slow.`);
    }
    throw e;
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ApiError(res.status, text || `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// Separate from request() because a multipart body must NOT get the
// 'Content-Type': 'application/json' default -- fetch sets the correct
// multipart boundary itself only when Content-Type is left unset.
async function requestForm<T>(path: string, form: FormData, timeoutMs = 30000): Promise<T> {
  const headers = await authHeaders();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { method: 'POST', headers, body: form, signal: controller.signal });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new ApiError(0, `Request timed out after ${Math.round(timeoutMs / 1000)}s — the server may be unreachable or slow.`);
    }
    throw e;
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ApiError(res.status, text || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

// react-native-web ships no FormData shim -- on web this resolves to the
// browser's own native FormData, whose append() takes a Blob/File, not RN's
// {uri,name,type} object (a real browser just stringifies that object to
// "[object Object]", so nothing ever actually uploads -- no error, no
// bytes). Native's own FormData (react-native/Libraries/Network/FormData.js)
// explicitly supports the {uri,name,type} shape, so only web needs the
// extra fetch(uri)->blob() step to get a real Blob to append.
async function appendFilePart(form: FormData, fieldName: string, uri: string, mimeType: string, fileName: string): Promise<void> {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    form.append(fieldName, blob, fileName);
  } else {
    // @ts-expect-error -- React Native's FormData accepts {uri,name,type}, not a real Blob; the DOM lib types don't know this shape.
    form.append(fieldName, { uri, name: fileName, type: mimeType });
  }
}

// The app's UI/data layer uses 'sale' (the SME-facing term the whole app is
// built around) as the transaction type; the live `transactions` table's
// check constraint only accepts 'income' | 'expense' (verified directly).
// Rather than rename "Sale" to "Income" throughout the UI, that mapping is
// isolated to this one boundary -- everything else in the app still just
// sees TransactionType = 'sale' | 'expense'.
function toApiType(t: TransactionType): string {
  return t === 'sale' ? 'income' : t;
}
function fromApiType(t: string): TransactionType {
  return t === 'income' ? 'sale' : 'expense';
}
function txToApi<T extends { type: TransactionType }>(payload: T): Omit<T, 'type'> & { type: string } {
  return { ...payload, type: toApiType(payload.type) };
}
function txFromApi(row: Transaction): Transaction {
  return { ...row, type: fromApiType(row.type) };
}

export const transactionsApi = {
  list: (businessId: string) => request<Transaction[]>(`/transactions/${businessId}`).then((rows) => rows.map(txFromApi)),
  create: (payload: TransactionCreate) =>
    request<Transaction[]>('/transactions', { method: 'POST', body: JSON.stringify(txToApi(payload)) }).then((rows) =>
      rows.map(txFromApi)
    ),
  update: (businessId: string, id: string, payload: Partial<TransactionCreate>) =>
    request<Transaction[]>(`/transactions/${businessId}/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload.type ? txToApi(payload as { type: TransactionType }) : payload),
    }).then((rows) => rows.map(txFromApi)),
  remove: (businessId: string, id: string) =>
    request<Transaction[]>(`/transactions/${businessId}/${id}`, { method: 'DELETE' }).then((rows) => rows.map(txFromApi)),
};

export const reportsApi = {
  history: (businessId: string) => request<ReportHistoryEntry[]>(`/reports/history/${businessId}`),
  log: (payload: {
    business_id: string;
    period: string;
    total_income: number;
    total_expenses: number;
    net: number;
    income_breakdown: { category: string; amount: number }[];
    expenses_breakdown: { category: string; amount: number }[];
    // ISO date strings -- required for 'custom' (no "current custom range"
    // to derive), optional otherwise (the backend derives the current
    // weekly/monthly/quarterly period's bounds itself if omitted).
    period_start?: string;
    period_end?: string;
  }) => request<ReportHistoryEntry>('/reports/log', { method: 'POST', body: JSON.stringify(payload) }),
};

export const inventoryApi = {
  list: (businessId: string) => request<InventoryItem[]>(`/inventory/${businessId}`),
  create: (payload: InventoryCreate) =>
    request<InventoryItem[]>('/inventory', { method: 'POST', body: JSON.stringify(payload) }),
  update: (businessId: string, id: string, payload: Partial<InventoryCreate>) =>
    request<InventoryItem[]>(`/inventory/${businessId}/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  remove: (businessId: string, id: string) =>
    request<InventoryItem[]>(`/inventory/${businessId}/${id}`, { method: 'DELETE' }),
  // Atomically adds `delta` to the item's quantity (server-computed, DB-
  // level UPDATE ... SET quantity = quantity + delta, floored at 0) -- use
  // this instead of update() with a client-computed quantity whenever the
  // new value is "current +/- N" (a sale/restock) rather than a value the
  // user actually typed. Avoids the read-then-write race two concurrent
  // sales of the same item could otherwise hit. Returns the single updated
  // row (not a list, unlike update/create -- see inventory.py's /adjust).
  adjust: (businessId: string, id: string, delta: number) =>
    request<InventoryItem>(`/inventory/${businessId}/${id}/adjust`, {
      method: 'POST',
      body: JSON.stringify({ delta }),
    }),
  // See appendFilePart's note -- {uri,name,type} only uploads real bytes on
  // native; web needs the uri turned into an actual Blob first.
  uploadImage: async (businessId: string, itemId: string, uri: string, mimeType: string, fileName: string) => {
    const form = new FormData();
    await appendFilePart(form, 'file', uri, mimeType, fileName);
    return requestForm<InventoryItem>(`/inventory/${businessId}/${itemId}/image`, form);
  },
};

export const businessApi = {
  list: (userId: string) => request<Business[]>(`/businesses/${userId}`),
  create: (userId: string, name: string, currency?: string, openingBalance?: number) =>
    request<Business[]>('/businesses', {
      method: 'POST',
      body: JSON.stringify({ user_id: userId, name, currency: currency ?? 'NGN', opening_balance: openingBalance ?? 0 }),
    }),
  update: (businessId: string, name: string) =>
    request<Business>(`/businesses/${businessId}`, { method: 'PATCH', body: JSON.stringify({ name }) }),
  remove: (businessId: string) => request<{ ok: boolean }>(`/businesses/${businessId}`, { method: 'DELETE' }),
  // `uri` is a local file:// (or content://) URI from expo-image-picker on
  // native, or a blob:/data: URI on web -- see appendFilePart's note for why
  // both need different handling (native's FormData takes {uri,name,type}
  // directly; web's real browser FormData needs an actual Blob).
  uploadLogo: async (businessId: string, uri: string, mimeType: string, fileName: string) => {
    const form = new FormData();
    await appendFilePart(form, 'file', uri, mimeType, fileName);
    return requestForm<Business>(`/businesses/${businessId}/logo`, form);
  },
};

export const accountApi = {
  // Deletes every business the caller owns (transactions, inventory, chat
  // history, logos included) plus the Supabase Auth user itself -- see
  // businesses.py's /account route. Irreversible; the caller is responsible
  // for confirming with the user first (see BusinessSwitcherDrawer).
  deleteAccount: () => request<{ ok: boolean }>('/account', { method: 'DELETE' }, 30000),
};

interface ChatStreamHandlers {
  onToken?: (text: string) => void;
  onProposal?: (data: {
    proposal_id: string;
    action: 'batch';
    summary: string;
    items: { action: string; summary: string; details: Record<string, unknown>; warnings: string[] }[];
    warnings: string[];
  }) => void;
  onReport?: (data: { report_id: string | null; period_label: string }) => void;
  onInvoice?: (data: {
    business_name: string;
    currency: string;
    recipient: string;
    due_date: string | null;
    note: string | null;
    lines: { description: string; quantity: number; unit_price: number; amount: number }[];
    total: number;
  }) => void;
  onError?: (message: string) => void;
  onDone?: () => void;
}

// Shared by chatApi.stream (a normal typed message) and chatApi.streamInsight
// (the Dashboard's fixed insight question, insight: true) -- same SSE
// parsing either way. Mirrors static/owo-app.js's streamChatRequest, since
// EventSource isn't available in React Native and doesn't support POST +
// custom headers anyway. expo/fetch (SDK 56+, the global fetch on
// Android/iOS) is what makes response.body.getReader() actually work here --
// RN's older fetch didn't support streaming response bodies.
async function runChatStream(body: { business_id: string; message?: string; insight?: boolean }, handlers: ChatStreamHandlers): Promise<void> {
  const headers = { 'Content-Type': 'application/json', ...(await authHeaders()) };
  let res: Response;
  try {
    res = await expoFetch(`${API_BASE_URL}/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
  } catch (e) {
    handlers.onError?.(e instanceof Error ? e.message : 'Network error');
    return;
  }
  if (!res.ok || !res.body) {
    const text = await res.text().catch(() => '');
    handlers.onError?.(text || `Request failed (${res.status})`);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIndex: number;
    while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
      const rawEvent = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      let eventName = 'message';
      let dataStr = '';
      for (const line of rawEvent.split('\n')) {
        if (line.startsWith('event: ')) eventName = line.slice(7).trim();
        else if (line.startsWith('data: ')) dataStr += line.slice(6);
      }
      if (!dataStr) continue;
      let data: any;
      try {
        data = JSON.parse(dataStr);
      } catch {
        continue;
      }
      if (eventName === 'token') handlers.onToken?.(data.text);
      else if (eventName === 'proposal') handlers.onProposal?.(data);
      else if (eventName === 'report') handlers.onReport?.(data);
      else if (eventName === 'invoice') handlers.onInvoice?.(data);
      else if (eventName === 'error') handlers.onError?.(data.message);
      else if (eventName === 'done') handlers.onDone?.();
    }
  }
}

export const chatApi = {
  history: (businessId: string) => request<{ id: string; role: string; content: string; created_at: string }[]>(`/chat/history/${businessId}`),

  confirmProposal: (proposalId: string) =>
    request<{ kind: string; record: unknown }>(`/chat/actions/${proposalId}/confirm`, { method: 'POST' }),

  discardProposal: (proposalId: string) => request<{ ok: boolean }>(`/chat/actions/${proposalId}/discard`, { method: 'POST' }),

  // The LangGraph agent: authenticated, business-scoped, streamed over SSE.
  stream(businessId: string, message: string, handlers: ChatStreamHandlers): Promise<void> {
    return runChatStream({ business_id: businessId, message }, handlers);
  },

  // Same agent/tools/model as stream() above, but with a fixed
  // server-defined question (chatlogic.INSIGHT_PROMPT) instead of a typed
  // message, and not persisted to chat_messages -- powers the Dashboard
  // Insight card. Only onToken/onError/onDone are meaningful here; an
  // insight ask never produces a proposal/report/invoice.
  streamInsight(businessId: string, handlers: Pick<ChatStreamHandlers, 'onToken' | 'onError' | 'onDone'>): Promise<void> {
    return runChatStream({ business_id: businessId, insight: true }, handlers);
  },
};
