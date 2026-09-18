import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBusiness } from './useBusiness';
import { debtsApi, recurringSchedulesApi } from '../lib/api';

// Lightweight react-query hook, not folded into useLedger's heavier
// offline-queue/AsyncStorage machinery -- debts/schedules don't have an
// offline write queue in this pass, same reasoning useProfile/useMyRole
// already established for simpler, less-frequently-written data. Shared by
// the Dashboard (stats + Due Soon) and the Credit Book screen.
export function useDebts() {
  const { profile } = useBusiness();
  const businessId = profile?.businessId;
  const queryClient = useQueryClient();

  const debtsQuery = useQuery({
    queryKey: ['debts', businessId],
    queryFn: () => debtsApi.list(businessId as string),
    enabled: Boolean(businessId),
  });
  const schedulesQuery = useQuery({
    queryKey: ['recurringSchedules', businessId],
    queryFn: () => recurringSchedulesApi.list(businessId as string),
    enabled: Boolean(businessId),
  });

  function invalidate() {
    if (!businessId) return Promise.resolve();
    return Promise.all([
      queryClient.invalidateQueries({ queryKey: ['debts', businessId] }),
      queryClient.invalidateQueries({ queryKey: ['recurringSchedules', businessId] }),
    ]);
  }

  return {
    debts: debtsQuery.data ?? [],
    schedules: schedulesQuery.data ?? [],
    loading: debtsQuery.isLoading || schedulesQuery.isLoading,
    invalidate,
  };
}
