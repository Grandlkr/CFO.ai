import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { fetchLedger, ledgerQueryKey } from '../lib/ledgerQuery';
import { onReconnect, useIsOnline } from '../lib/netStatus';
import { useBusiness } from './useBusiness';

// businessId is part of the query key, so switching the active business
// (via the drawer) automatically triggers a refetch and keeps each
// business's data cached separately under React Query -- exactly the
// refetch-on-context-change problem it's built for. fetchLedger/
// ledgerQueryKey live in src/lib/ledgerQuery.ts, not here, so
// businessStore.switchActive and app/index.tsx's cold-start bootstrap can
// prefetch the exact same cache entry this hook reads (see that file's own
// comments) without importing this hook itself, which would pull in
// useBusiness -> useBusinessStore and create a cycle back into the store.
export function useLedger() {
  const { session } = useAuth();
  const { profile } = useBusiness();
  const userId = session?.user.id;
  const businessId = profile?.businessId;
  const isOnline = useIsOnline();
  const queryClient = useQueryClient();

  const queryKey = ledgerQueryKey(userId, businessId);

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
