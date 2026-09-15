import { inventoryApi, transactionsApi } from './api';
import { encodeNote } from './txNote';
import { ledgerCache, offlineQueueStorage } from './storage';
import type { InventoryItem, QueuedTransactionAction, Transaction, TransactionType } from '../types';

export interface SubmitTransactionInput {
  type: TransactionType;
  itemName: string;
  quantity: number;
  unitPrice: number;
  date: string; // ISO yyyy-mm-dd
  userNote?: string;
  // Whether this entry should adjust inventory stock at all. Sale: always
  // true. Expense: the "Restock inventory" toggle value chosen by the user.
  applyInventoryEffect: boolean;
  // Resolved by the entry-form confirmation modals before this is called.
  createItemIfMissing: boolean;
  newItemCostPrice?: number;
  newItemSellPrice?: number;
}

const flushingUsers = new Set<string>();

function tempId(): string {
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Builds the queued action + the optimistic local rows, so the UI updates
// instantly whether the device is online or offline, then kicks off a sync
// attempt (a no-op if offline — the queue just waits for reconnect).
export async function submitTransaction(
  userId: string,
  businessId: string,
  input: SubmitTransactionInput
): Promise<void> {
  const amount = round2(input.quantity * input.unitPrice);
  const delta = input.type === 'sale' ? -input.quantity : input.quantity;

  const action: QueuedTransactionAction = {
    id: tempId(),
    createdAt: new Date().toISOString(),
    transaction: {
      business_id: businessId,
      type: input.type,
      amount,
      category: input.itemName,
      date: input.date,
      note: encodeNote(input.quantity, input.unitPrice, input.userNote),
    },
    inventoryEffect: input.applyInventoryEffect
      ? {
          itemName: input.itemName,
          delta,
          createIfMissing: input.createItemIfMissing,
          costPrice: input.newItemCostPrice,
          sellPrice: input.newItemSellPrice,
        }
      : null,
    status: 'pending',
  };

  // Optimistic local ledger update so Dashboard/Transactions/Inventory
  // reflect the entry immediately, before the network call resolves.
  const transactions = await ledgerCache.getTransactions(userId, businessId);
  const optimisticTx: Transaction = {
    id: action.id,
    business_id: businessId,
    type: action.transaction.type,
    amount: action.transaction.amount,
    category: action.transaction.category,
    date: action.transaction.date,
    note: action.transaction.note ?? null,
  };
  await ledgerCache.setTransactions(userId, businessId, [optimisticTx, ...transactions]);

  if (action.inventoryEffect) {
    const items = await ledgerCache.getInventory(userId, businessId);
    const existing = items.find((i) => i.name.trim().toLowerCase() === input.itemName.trim().toLowerCase());
    if (existing) {
      const updated = items.map((i) =>
        i.id === existing.id ? { ...i, quantity: Math.max(0, i.quantity + delta) } : i
      );
      await ledgerCache.setInventory(userId, businessId, updated);
    } else if (input.createItemIfMissing) {
      const optimisticItem: InventoryItem = {
        id: tempId(),
        business_id: businessId,
        name: input.itemName,
        quantity: Math.max(0, delta),
        cost_price: input.newItemCostPrice ?? 0,
        sell_price: input.newItemSellPrice ?? 0,
        note: null,
      };
      await ledgerCache.setInventory(userId, businessId, [optimisticItem, ...items]);
    }
  }

  const queue = await offlineQueueStorage.get(userId);
  await offlineQueueStorage.set(userId, [...queue, action]);

  // Best-effort immediate sync; if offline this just fails silently and the
  // action stays queued for the next reconnect/foreground flush.
  void flushQueue(userId);
}

// Flushes every queued action for this user, across all of their businesses
// -- each action already carries its own target business_id, so a switch
// away from the business a write targeted doesn't strand it.
export async function flushQueue(userId: string): Promise<void> {
  if (flushingUsers.has(userId)) return;
  flushingUsers.add(userId);
  try {
    let queue = await offlineQueueStorage.get(userId);
    for (const action of queue) {
      if (action.status === 'syncing') continue;
      const actionBusinessId = action.transaction.business_id;
      try {
        await applyAction(action);
        queue = (await offlineQueueStorage.get(userId)).filter((a) => a.id !== action.id);
        await offlineQueueStorage.set(userId, queue);
        await ledgerCache.setLastSyncedAt(userId, actionBusinessId, new Date().toISOString());
      } catch (err) {
        const failed: QueuedTransactionAction = {
          ...action,
          status: 'failed',
          error: err instanceof Error ? err.message : 'Sync failed',
        };
        const current = await offlineQueueStorage.get(userId);
        await offlineQueueStorage.set(
          userId,
          current.map((a) => (a.id === action.id ? failed : a))
        );
        // Stop processing further queued actions so ordering/consistency
        // between paired transaction+inventory writes is preserved — retry
        // will pick back up here on the next reconnect.
        break;
      }
    }
  } finally {
    flushingUsers.delete(userId);
  }
}

async function applyAction(action: QueuedTransactionAction): Promise<void> {
  const businessId = action.transaction.business_id;
  await transactionsApi.create(action.transaction);

  if (!action.inventoryEffect) return;
  const { itemName, delta, createIfMissing, costPrice, sellPrice } = action.inventoryEffect;
  const items = await inventoryApi.list(businessId);
  const existing = items.find((i) => i.name.trim().toLowerCase() === itemName.trim().toLowerCase());

  if (existing) {
    // Atomic server-side increment (inventoryApi.adjust) instead of writing
    // back a quantity computed from `existing` -- that snapshot was read
    // moments ago (or, if this action sat queued offline, much longer ago)
    // and can already be stale by the time this actually reaches the server.
    await inventoryApi.adjust(businessId, existing.id, delta);
  } else if (createIfMissing) {
    await inventoryApi.create({
      business_id: businessId,
      name: itemName,
      quantity: Math.max(0, delta),
      cost_price: costPrice ?? 0,
      sell_price: sellPrice ?? 0,
    });
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
