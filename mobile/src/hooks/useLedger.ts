import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { refreshLedger } from '../lib/ledgerSync';
import { onReconnect, useIsOnline } from '../lib/netStatus';
import { ledgerCache, offlineQueueStorage } from '../lib/storage';
import { flushQueue } from '../lib/transactionService';
import type { InventoryItem, Transaction } from '../types';
import { useBusiness } from './useBusiness';

interface LedgerData {
  transactions: Transaction[];
  inventory: InventoryItem[];
  pendingCount: number;
  lastSyncedAt: string | null;
}

async function fetchLedger(userId: string, businessId: string, isOnline: boolean): Promise<LedgerData> {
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

// businessId is part of the query key, so switching the active business
// (via the drawer) automatically triggers a refetch and keeps each
// business's data cached separately under React Query — exactly the
// refetch-on-context-change problem it's built for.
export function useLedger() {
  const { session } = useAuth();
  const { profile } = useBusiness();
  const userId = session?.user.id;
  const businessId = profile?.businessId;
  const isOnline = useIsOnline();
  const queryClient = useQueryClient();

  const queryKey = ['ledger', userId, businessId] as const;

  const query = useQuery({
    queryKey,
    queryFn: () => fetchLedger(userId as string, businessId as string, isOnline),
    enabled: Boolean(userId && businessId),
    staleTime: 30_000,
  });

  // Tab screens stay mounted underneath modals (e.g. transactions/new), so
  // without this a save wouldn't show up until the tab remounted.
  useFocusEffect(
    useCallback(() => {
      if (userId && businessId) queryClient.invalidateQueries({ queryKey });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId, businessId])
  );

  useEffect(() => {
    if (!userId || !businessId) return;
    return onReconnect(() => queryClient.invalidateQueries({ queryKey }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, businessId]);

  const data = query.data;
  return {
    transactions: data?.transactions ?? [],
    inventory: data?.inventory ?? [],
    loading: query.isPending,
    refreshing: query.isFetching && !query.isPending,
    isOnline,
    pendingCount: data?.pendingCount ?? 0,
    lastSyncedAt: data?.lastSyncedAt ?? null,
    refresh: async () => {
      await queryClient.invalidateQueries({ queryKey });
    },
  };
}
