import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useBusiness } from './useBusiness';
import { servicesApi } from '../lib/api';

// Lightweight react-query hook, not folded into useLedger's heavier
// offline-queue/AsyncStorage machinery -- a services catalog isn't part of
// the offline transaction write queue any more than debts/schedules are,
// same reasoning as useDebts.
export function useServices() {
  const { profile } = useBusiness();
  const businessId = profile?.businessId;
  const queryClient = useQueryClient();

  const servicesQuery = useQuery({
    queryKey: ['services', businessId],
    queryFn: () => servicesApi.list(businessId as string),
    enabled: Boolean(businessId),
  });

  function invalidate() {
    if (!businessId) return Promise.resolve();
    return queryClient.invalidateQueries({ queryKey: ['services', businessId] });
  }

  return {
    services: servicesQuery.data ?? [],
    loading: servicesQuery.isLoading,
    refreshing: servicesQuery.isFetching && !servicesQuery.isLoading,
    refresh: invalidate,
  };
}
