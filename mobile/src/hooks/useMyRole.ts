import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { membersApi } from '../lib/api';
import type { BusinessRole, MemberPermissions } from '../types';

const NO_PERMISSIONS: MemberPermissions = { can_edit_records: false, can_manage_members: false, can_manage_business: false };

// The caller's own role AND effective permissions on ONE specific business
// -- not necessarily the active one (ManageBusinessModal can be opened for
// any business row in the switcher, not just the active business).
// staleTime is short, not Infinity like useProfile: unlike a name, a role
// or permission grant can change under someone while their session is open
// (an owner demotes/removes them, or edits their grants), and getting that
// wrong would show permission-gated controls to someone who just lost them.
// Fails safe: permissions defaults to all-false, never undefined/optional,
// so a call site can always do `permissions.can_edit_records` without a
// null-check leaking a false "yes" while the query is still loading.
export function useMyRole(businessId: string | null | undefined): { role: BusinessRole | null; permissions: MemberPermissions; loading: boolean } {
  const { session } = useAuth();
  const userId = session?.user.id;

  const query = useQuery({
    queryKey: ['myRole', businessId, userId],
    queryFn: () => membersApi.getMine(businessId as string),
    enabled: Boolean(businessId && userId),
    staleTime: 60_000,
  });

  return {
    role: query.data?.role ?? null,
    permissions: query.data?.permissions ?? NO_PERMISSIONS,
    loading: query.isLoading,
  };
}
