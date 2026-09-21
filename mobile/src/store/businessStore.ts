import { create } from 'zustand';
import { businessApi } from '../lib/api';
import { prefetchLedger } from '../lib/ledgerQuery';
import { queryClient } from '../lib/queryClient';
import { activeBusinessStorage, businessMetaStorage } from '../lib/storage';
import type { Business, BusinessDeletionResult, BusinessMeta, BusinessType } from '../types';

interface BusinessStoreState {
  businesses: Business[];
  activeBusinessId: string | null;
  metaById: Record<string, BusinessMeta>;
  loading: boolean;
  loadedForUserId: string | null;
  // Set only when loadForUser's businessApi.list() call itself failed (after
  // retries) -- distinct from `businesses: []`, which is what a genuinely
  // new account with zero businesses also looks like. Conflating the two
  // used to send a returning user straight to onboarding (and risk them
  // creating a real duplicate business) whenever the very first API call on
  // a new device/session hit a transient network blip, since the failure
  // was swallowed into an empty array indistinguishable from "confirmed no
  // businesses". loadedForUserId is deliberately NOT set on failure, so a
  // subsequent retry (or just remounting) tries loadForUser again instead of
  // being treated as already-resolved.
  loadError: string | null;
  // True for the window a business switch is in flight -- drives the same
  // full-screen LoadingScreen the cold-start bootstrap uses (see
  // app/_layout.tsx), so switching businesses gets the same branded
  // transition as opening the app, not a silent/jarring content swap. Stays
  // true until the new business's ledger is actually cached AND at least
  // MIN_SWITCH_SCREEN_MS has passed, whichever is longer -- see
  // switchActive below.
  switching: boolean;
  loadForUser: (userId: string) => Promise<void>;
  switchActive: (userId: string, businessId: string) => Promise<void>;
  createBusiness: (userId: string, name: string, currency: string, openingBalance: number, businessType: BusinessType) => Promise<Business>;
  renameBusiness: (businessId: string, name: string) => Promise<Business>;
  updateBusinessLogo: (businessId: string, uri: string, mimeType: string, fileName: string) => Promise<Business>;
  // No longer removes the business from the list -- it stays fully usable
  // (status flips to 'pending_deletion') until the veto window actually
  // passes. See proposeBusinessDeletion/vetoBusinessDeletion/restoreBusiness.
  proposeBusinessDeletion: (businessId: string) => Promise<BusinessDeletionResult>;
  vetoBusinessDeletion: (businessId: string) => Promise<void>;
  restoreBusiness: (businessId: string) => Promise<void>;
  reset: () => void;
}

const DEFAULT_META: BusinessMeta = { currency: 'NGN', openingBalance: 0 };
const MIN_SWITCH_SCREEN_MS = 800; // matches app/index.tsx's MIN_LOADING_SCREEN_MS

// Dedupes concurrent loadForUser calls for the same user (e.g. several
// screens mounting at once) so they share one in-flight fetch.
let inFlight: { userId: string; promise: Promise<void> } | null = null;

// businessApi.list() is the one call that decides "does this account have
// any businesses" -- worth a couple of quick retries before giving up,
// since a transient blip here (the very first request on a fresh device,
// a cold serverless function, a flaky connection) used to be indistinguishable
// from "confirmed zero businesses" and silently routed into onboarding.
async function listBusinessesWithRetry(userId: string, attempts = 3): Promise<Business[]> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await businessApi.list(userId);
    } catch (e) {
      lastError = e;
      if (i < attempts - 1) await new Promise((resolve) => setTimeout(resolve, 500 * (i + 1)));
    }
  }
  throw lastError;
}

export const useBusinessStore = create<BusinessStoreState>((set, get) => ({
  businesses: [],
  activeBusinessId: null,
  metaById: {},
  loading: true,
  loadedForUserId: null,
  loadError: null,
  switching: false,

  async loadForUser(userId) {
    if (inFlight && inFlight.userId === userId) return inFlight.promise;
    const promise = (async () => {
    set({ loading: true, loadError: null });
    let businesses: Business[];
    let storedActiveId: string | null;
    try {
      [businesses, storedActiveId] = await Promise.all([
        listBusinessesWithRetry(userId),
        activeBusinessStorage.get(userId),
      ]);
    } catch (e) {
      // Deliberately NOT clearing `businesses`/setting `loadedForUserId` here
      // -- a real fetch failure must never present as "this account has zero
      // businesses" (see the loadError field's own comment above).
      set({ loading: false, loadError: e instanceof Error ? e.message : 'Could not load your businesses.' });
      return;
    }

    // Prefer the real backend row's currency/opening_balance -- falls back
    // to a locally-stored meta only for a business created before the
    // backend accepted those fields, then DEFAULT_META as a last resort.
    // Without this, a business created on another device/surface (e.g. wa)
    // would always show NGN/0 here regardless of what was actually set.
    const metaEntries = await Promise.all(
      businesses.map(async (b) => {
        const stored = await businessMetaStorage.get(userId, b.id);
        const meta: BusinessMeta = stored ?? {
          currency: b.currency || DEFAULT_META.currency,
          openingBalance: b.opening_balance ?? DEFAULT_META.openingBalance,
        };
        return [b.id, meta] as const;
      })
    );
    const metaById = Object.fromEntries(metaEntries);

    // Restore the last-active business if it still exists; otherwise fall
    // back to the first one so the app never silently shows nothing.
    const activeBusinessId = businesses.some((b) => b.id === storedActiveId)
      ? storedActiveId
      : (businesses[0]?.id ?? null);
    if (activeBusinessId && activeBusinessId !== storedActiveId) {
      await activeBusinessStorage.set(userId, activeBusinessId);
    }

    set({ businesses, metaById, activeBusinessId, loading: false, loadedForUserId: userId });
    })();
    inFlight = { userId, promise };
    try {
      await promise;
    } finally {
      if (inFlight?.userId === userId) inFlight = null;
    }
  },

  async switchActive(userId, businessId) {
    set({ switching: true });
    const start = Date.now();
    try {
      await activeBusinessStorage.set(userId, businessId);
      set({ activeBusinessId: businessId });
      // Waits for the real data, not just a timer -- populates the exact
      // React Query cache entry Dashboard/Transactions/Inventory's own
      // useLedger() reads, so by the time this resolves and `switching`
      // clears, those screens mount straight into real data instead of
      // showing their own brief loading state right after the overlay
      // disappears. Never throws (prefetchLedger swallows its own errors),
      // so a failed fetch still lets the switch complete -- the screen just
      // does its normal fetch-on-mount instead, same as before this existed.
      await prefetchLedger(queryClient, userId, businessId);
    } finally {
      // Still enforced even though the prefetch above already took real
      // time -- a warm cache (nothing actually changed since last visit)
      // can resolve in a few ms, and a sub-200ms flash of the overlay reads
      // as a glitch, not a splash. Whichever of "real data ready" or
      // "800ms elapsed" takes longer is what `switching` actually waits out.
      const elapsed = Date.now() - start;
      if (elapsed < MIN_SWITCH_SCREEN_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_SWITCH_SCREEN_MS - elapsed));
      }
      set({ switching: false });
    }
  },

  async createBusiness(userId, name, currency, openingBalance, businessType) {
    const [created] = await businessApi.create(userId, name, currency, openingBalance, businessType);
    const meta: BusinessMeta = { currency: created.currency ?? currency, openingBalance: created.opening_balance ?? openingBalance };
    await businessMetaStorage.set(userId, created.id, meta);
    await activeBusinessStorage.set(userId, created.id);
    set((state) => ({
      businesses: [...state.businesses, created],
      metaById: { ...state.metaById, [created.id]: meta },
      activeBusinessId: created.id,
    }));
    return created;
  },

  async renameBusiness(businessId, name) {
    const updated = await businessApi.update(businessId, name);
    set((state) => ({
      businesses: state.businesses.map((b) => (b.id === updated.id ? updated : b)),
    }));
    return updated;
  },

  async updateBusinessLogo(businessId, uri, mimeType, fileName) {
    const updated = await businessApi.uploadLogo(businessId, uri, mimeType, fileName);
    set((state) => ({
      businesses: state.businesses.map((b) => (b.id === updated.id ? updated : b)),
    }));
    return updated;
  },

  // Patches one business in place by id -- shared by all three lifecycle
  // actions below, none of which ever remove a business from the list
  // (that only actually happens once a lazy _finalize_if_due purge runs
  // server-side and the next loadForUser simply doesn't return it anymore).
  async proposeBusinessDeletion(businessId) {
    const result = await businessApi.proposeDelete(businessId);
    set((state) => ({
      businesses: state.businesses.map((b) =>
        b.id === businessId ? { ...b, status: 'pending_deletion', deletion_veto_deadline: result.veto_deadline } : b
      ),
    }));
    return result;
  },

  async vetoBusinessDeletion(businessId) {
    await businessApi.vetoDelete(businessId);
    set((state) => ({
      businesses: state.businesses.map((b) =>
        b.id === businessId ? { ...b, status: 'active', deletion_veto_deadline: null } : b
      ),
    }));
  },

  async restoreBusiness(businessId) {
    await businessApi.restore(businessId);
    set((state) => ({
      businesses: state.businesses.map((b) =>
        b.id === businessId ? { ...b, status: 'active', deletion_veto_deadline: null, deletion_purge_at: null } : b
      ),
    }));
  },

  reset() {
    set({ businesses: [], activeBusinessId: null, metaById: {}, loading: true, loadedForUserId: null, loadError: null, switching: false });
  },
}));
