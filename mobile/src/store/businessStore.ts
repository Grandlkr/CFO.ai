import { create } from 'zustand';
import { businessApi } from '../lib/api';
import { activeBusinessStorage, businessMetaStorage } from '../lib/storage';
import type { Business, BusinessMeta } from '../types';

interface BusinessStoreState {
  businesses: Business[];
  activeBusinessId: string | null;
  metaById: Record<string, BusinessMeta>;
  loading: boolean;
  loadedForUserId: string | null;
  // True for the brief window a business switch is in flight -- drives the
  // same full-screen LoadingScreen the cold-start bootstrap uses (see
  // app/_layout.tsx), so switching businesses gets the same branded
  // transition as opening the app, not a silent/jarring content swap.
  switching: boolean;
  loadForUser: (userId: string) => Promise<void>;
  switchActive: (userId: string, businessId: string) => Promise<void>;
  createBusiness: (userId: string, name: string, currency: string, openingBalance: number) => Promise<Business>;
  renameBusiness: (businessId: string, name: string) => Promise<Business>;
  updateBusinessLogo: (businessId: string, uri: string, mimeType: string, fileName: string) => Promise<Business>;
  deleteBusiness: (userId: string, businessId: string) => Promise<void>;
  reset: () => void;
}

const DEFAULT_META: BusinessMeta = { currency: 'NGN', openingBalance: 0 };
const MIN_SWITCH_SCREEN_MS = 800; // matches app/index.tsx's MIN_LOADING_SCREEN_MS

// Dedupes concurrent loadForUser calls for the same user (e.g. several
// screens mounting at once) so they share one in-flight fetch.
let inFlight: { userId: string; promise: Promise<void> } | null = null;

export const useBusinessStore = create<BusinessStoreState>((set, get) => ({
  businesses: [],
  activeBusinessId: null,
  metaById: {},
  loading: true,
  loadedForUserId: null,
  switching: false,

  async loadForUser(userId) {
    if (inFlight && inFlight.userId === userId) return inFlight.promise;
    const promise = (async () => {
    set({ loading: true });
    const [businesses, storedActiveId] = await Promise.all([
      businessApi.list(userId).catch(() => [] as Business[]),
      activeBusinessStorage.get(userId),
    ]);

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
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < MIN_SWITCH_SCREEN_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_SWITCH_SCREEN_MS - elapsed));
      }
      set({ switching: false });
    }
  },

  async createBusiness(userId, name, currency, openingBalance) {
    const [created] = await businessApi.create(userId, name, currency, openingBalance);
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

  async deleteBusiness(userId, businessId) {
    await businessApi.remove(businessId);
    const remaining = get().businesses.filter((b) => b.id !== businessId);
    let nextActiveId = get().activeBusinessId;
    if (nextActiveId === businessId) {
      nextActiveId = remaining[0]?.id ?? null;
      if (nextActiveId) await activeBusinessStorage.set(userId, nextActiveId);
    }
    const metaById = { ...get().metaById };
    delete metaById[businessId];
    set({ businesses: remaining, activeBusinessId: nextActiveId, metaById });
  },

  reset() {
    set({ businesses: [], activeBusinessId: null, metaById: {}, loading: true, loadedForUserId: null, switching: false });
  },
}));
