import { useEffect } from 'react';
import { useAuth } from '../context/AuthContext';
import { useBusinessStore } from '../store/businessStore';
import type { Business, BusinessDeletionResult, BusinessProfile, BusinessType } from '../types';

// Compatibility + convenience hook wrapping the Zustand business store, so
// most existing screens didn't need to change: `profile` keeps the same
// shape as before (the previously single-business-per-user model), now
// derived from whichever business is currently active. New consumers (the
// business switcher) use the extra fields this also returns.
export function useBusiness(): {
  profile: BusinessProfile | null;
  loading: boolean;
  // Set when the last attempt to load this account's businesses failed
  // outright (after retries) -- distinct from a genuine "zero businesses"
  // result. Screens must check this BEFORE treating a null profile as "this
  // account needs onboarding" (see (tabs)/_layout.tsx).
  loadError: string | null;
  retry: () => void;
  businesses: Business[];
  activeBusinessId: string | null;
  switchBusiness: (businessId: string) => Promise<void>;
  addBusiness: (name: string, currency: string, openingBalance: number, businessType: BusinessType) => Promise<Business>;
  renameBusiness: (businessId: string, name: string) => Promise<Business>;
  updateBusinessLogo: (businessId: string, uri: string, mimeType: string, fileName: string) => Promise<Business>;
  proposeBusinessDeletion: (businessId: string) => Promise<BusinessDeletionResult>;
  vetoBusinessDeletion: (businessId: string) => Promise<void>;
  restoreBusiness: (businessId: string) => Promise<void>;
} {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const store = useBusinessStore();

  useEffect(() => {
    if (!userId) {
      if (store.loadedForUserId) store.reset();
      return;
    }
    if (store.loadedForUserId !== userId) {
      store.loadForUser(userId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, store.loadedForUserId]);

  const activeBusiness = store.businesses.find((b) => b.id === store.activeBusinessId) ?? null;
  const meta = activeBusiness ? (store.metaById[activeBusiness.id] ?? { currency: 'NGN', openingBalance: 0 }) : null;
  const profile: BusinessProfile | null =
    activeBusiness && meta
      ? { businessId: activeBusiness.id, name: activeBusiness.name, currency: meta.currency, openingBalance: meta.openingBalance }
      : null;

  return {
    profile,
    loading: store.loading,
    loadError: store.loadError,
    retry: () => { if (userId) store.loadForUser(userId); },
    businesses: store.businesses,
    activeBusinessId: store.activeBusinessId,
    switchBusiness: (businessId) => {
      if (!userId) return Promise.resolve();
      return store.switchActive(userId, businessId);
    },
    addBusiness: (name, currency, openingBalance, businessType) => {
      if (!userId) throw new Error('Not signed in');
      return store.createBusiness(userId, name, currency, openingBalance, businessType);
    },
    renameBusiness: (businessId, name) => store.renameBusiness(businessId, name),
    updateBusinessLogo: (businessId, uri, mimeType, fileName) => store.updateBusinessLogo(businessId, uri, mimeType, fileName),
    proposeBusinessDeletion: (businessId) => store.proposeBusinessDeletion(businessId),
    vetoBusinessDeletion: (businessId) => store.vetoBusinessDeletion(businessId),
    restoreBusiness: (businessId) => store.restoreBusiness(businessId),
  };
}
