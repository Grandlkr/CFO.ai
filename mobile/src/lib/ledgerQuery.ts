import type { QueryClient } from '@tanstack/react-query';
import { getIsOnline } from './netStatus';
import { ledgerCache, offlineQueueStorage } from './storage';
import { flushQueue } from './transactionService';
import { refreshLedger } from './ledgerSync';
import type { InventoryItem, Transaction } from '../types';

export interface LedgerData {
  transactions: Transaction[];
  inventory: InventoryItem[];
  pendingCount: number;
  lastSyncedAt: string | null;
}

// Shared with useLedger.ts's own useQuery call -- both MUST build the key
// the same way, or a prefetch here would populate a cache entry the hook's
// own query never looks at.
export function ledgerQueryKey(userId: string | undefined, businessId: string | undefined) {
  return ['ledger', userId, businessId] as const;
}

export async function fetchLedger(userId: string, businessId: string, isOnline: boolean): Promise<LedgerData> {
  if (isOnline) {
    await flushQueue(userId);
    try {
      await refreshLedger(userId, businessId);
    } catch {
      // Network hiccup mid-refresh — fall through and serve whatever's cached.
    }
  }
  const [transactions, inventory, queue, lastSyncedAt] = await Promise.all([
    ledgerCache.getTransactions(userId, businessId),
    ledgerCache.getInventory(userId, businessId),
    offlineQueueStorage.get(userId),
    ledgerCache.getLastSyncedAt(userId, businessId),
  ]);
  const pendingCount = queue.filter((a) => a.transaction.business_id === businessId).length;
  return { transactions, inventory, pendingCount, lastSyncedAt };
}

// Populates the React Query cache for this business's ledger ahead of time,
// via the SAME queryKey/queryFn useLedger's own useQuery uses -- so once the
// loading screen (app/index.tsx cold start, businessStore.switchActive)
// finally drops, Dashboard/Transactions/Inventory mount straight into real
// cached data instead of showing their own brief loading state right after
// the branded overlay disappears. That's the whole point of calling this
// from those two spots: it's what turns "wait 800ms" into "wait until the
// real data is ready, at least 800ms" -- see both call sites' own comments.
//
// Swallows its own errors -- a failed prefetch here just means the screen
// does its normal fetch-on-mount instead (which has its own retry/offline
// handling already), same effective outcome as if this had never run.
export async function prefetchLedger(client: QueryClient, userId: string, businessId: string): Promise<void> {
  try {
    const isOnline = await getIsOnline();
    await client.fetchQuery({
      queryKey: ledgerQueryKey(userId, businessId),
      queryFn: () => fetchLedger(userId, businessId, isOnline),
      staleTime: 30_000,
    });
  } catch {
    // see comment above
  }
}
