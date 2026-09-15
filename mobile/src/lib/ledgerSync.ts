import { inventoryApi, transactionsApi } from './api';
import { ledgerCache, offlineQueueStorage } from './storage';
import type { InventoryItem, Transaction } from '../types';

// Pulls the authoritative server ledger and merges in any still-queued
// local-only rows (id starts with "local-") so optimistic entries don't
// briefly disappear from the UI while they're waiting to sync.
export async function refreshLedger(userId: string, businessId: string): Promise<void> {
  const [serverTx, serverInventory, queue] = await Promise.all([
    transactionsApi.list(businessId),
    inventoryApi.list(businessId),
    offlineQueueStorage.get(userId),
  ]);

  // The queue is per-user (mixed businesses); only this business's pending
  // actions are relevant to its cache.
  const pendingIds = new Set(queue.filter((a) => a.transaction.business_id === businessId).map((a) => a.id));
  const localTx = (await ledgerCache.getTransactions(userId, businessId)).filter(
    (t) => t.id.startsWith('local-') && pendingIds.has(t.id)
  );
  const localInventory = (await ledgerCache.getInventory(userId, businessId)).filter(
    (i) => i.id.startsWith('local-') && !serverInventory.some((s) => sameName(s, i))
  );

  await ledgerCache.setTransactions(userId, businessId, [...localTx, ...serverTx]);
  await ledgerCache.setInventory(userId, businessId, [...localInventory, ...serverInventory]);
  await ledgerCache.setLastSyncedAt(userId, businessId, new Date().toISOString());
}

function sameName(a: InventoryItem, b: InventoryItem): boolean {
  return a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
}

export type { Transaction };
