import AsyncStorage from '@react-native-async-storage/async-storage';
import type { BusinessMeta, ChatMessage, DashboardInsight, InventoryItem, QueuedTransactionAction, Transaction } from '../types';

// All keys are namespaced by Supabase user id so switching accounts on the
// same device never leaks one user's local data into another's. Anything
// that's actually per-business (ledger, chat history, insights) is further
// namespaced by business id -- switching the active business must never show
// another business's cached data, even for a moment.
const userKey = (userId: string, name: string) => `owo:${userId}:${name}`;
const bizKey = (userId: string, businessId: string, name: string) => `owo:${userId}:${businessId}:${name}`;

async function getJSON<T>(k: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(k);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function setJSON<T>(k: string, value: T): Promise<void> {
  await AsyncStorage.setItem(k, JSON.stringify(value));
}

// Which business the app should reopen into -- per user, not per business.
export const activeBusinessStorage = {
  get: (userId: string) => getJSON<string | null>(userKey(userId, 'active-business-id'), null),
  set: (userId: string, businessId: string) => setJSON(userKey(userId, 'active-business-id'), businessId),
};

// Local-only supplementary fields (currency, opening balance) per business,
// since the backend's `business` table doesn't have those columns yet.
export const businessMetaStorage = {
  get: (userId: string, businessId: string) => getJSON<BusinessMeta | null>(bizKey(userId, businessId, 'meta'), null),
  set: (userId: string, businessId: string, meta: BusinessMeta) => setJSON(bizKey(userId, businessId, 'meta'), meta),
};

export const ledgerCache = {
  getTransactions: (userId: string, businessId: string) => getJSON<Transaction[]>(bizKey(userId, businessId, 'transactions-cache'), []),
  setTransactions: (userId: string, businessId: string, txs: Transaction[]) =>
    setJSON(bizKey(userId, businessId, 'transactions-cache'), txs),
  getInventory: (userId: string, businessId: string) => getJSON<InventoryItem[]>(bizKey(userId, businessId, 'inventory-cache'), []),
  setInventory: (userId: string, businessId: string, items: InventoryItem[]) =>
    setJSON(bizKey(userId, businessId, 'inventory-cache'), items),
  getLastSyncedAt: (userId: string, businessId: string) => getJSON<string | null>(bizKey(userId, businessId, 'last-synced-at'), null),
  setLastSyncedAt: (userId: string, businessId: string, iso: string) => setJSON(bizKey(userId, businessId, 'last-synced-at'), iso),
};

export const chatHistoryStorage = {
  get: (userId: string, businessId: string) => getJSON<ChatMessage[]>(bizKey(userId, businessId, 'chat-history'), []),
  set: (userId: string, businessId: string, messages: ChatMessage[]) => setJSON(bizKey(userId, businessId, 'chat-history'), messages),
  clear: (userId: string, businessId: string) => AsyncStorage.removeItem(bizKey(userId, businessId, 'chat-history')),
};

export const insightStorage = {
  get: (userId: string, businessId: string) => getJSON<DashboardInsight | null>(bizKey(userId, businessId, 'dashboard-insight'), null),
  set: (userId: string, businessId: string, insight: DashboardInsight) => setJSON(bizKey(userId, businessId, 'dashboard-insight'), insight),
};

// Queued offline actions stay one flat list per user (not per business) --
// each queued action already carries its own target business_id, and a
// business switch shouldn't strand a pending write for the business you
// switched away from.
export const offlineQueueStorage = {
  get: (userId: string) => getJSON<QueuedTransactionAction[]>(userKey(userId, 'offline-queue'), []),
  set: (userId: string, queue: QueuedTransactionAction[]) => setJSON(userKey(userId, 'offline-queue'), queue),
};
