import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { profileApi } from '../lib/api';

// Account-level, not business-level -- the same name applies no matter
// which business is active, so this never keys off businessId the way
// useLedger does. staleTime: Infinity is deliberate: there's no rename-
// profile UI yet, so nothing in this app can make the cached name stale
// within a session.
export function useProfile() {
  const { session } = useAuth();
  const userId = session?.user.id;

  const query = useQuery({
    queryKey: ['profile', userId],
    queryFn: () => profileApi.get(),
    enabled: Boolean(userId),
    staleTime: Infinity,
  });

  const firstName = query.data?.full_name?.trim().split(/\s+/)[0] || null;

  return { profile: query.data ?? null, firstName, loading: query.isLoading };
}
