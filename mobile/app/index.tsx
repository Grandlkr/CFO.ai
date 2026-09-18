import { Redirect } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../src/context/AuthContext';
import { useBusiness } from '../src/hooks/useBusiness';
import { LoadingScreen } from '../src/components/LoadingScreen';
import { prefetchLedger } from '../src/lib/ledgerQuery';
import { queryClient } from '../src/lib/queryClient';

// Keeps LoadingScreen on screen for at least this long even when the real
// bootstrap (session + business load) resolves faster -- a sub-200ms flash
// reads as a glitch, not a splash.
const MIN_LOADING_SCREEN_MS = 800;

export default function Index() {
  const { session, loading: authLoading } = useAuth();
  const { profile, loading: businessLoading } = useBusiness();
  const [minTimeElapsed, setMinTimeElapsed] = useState(false);
  const [ledgerReady, setLedgerReady] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setMinTimeElapsed(true), MIN_LOADING_SCREEN_MS);
    return () => clearTimeout(timer);
  }, []);

  const userId = session?.user.id;
  const businessId = profile?.businessId;

  // Prefetches the exact React Query cache entry Dashboard's own useLedger()
  // reads, so the redirect below lands on a screen that already has real
  // data instead of showing its own brief loading state right after this
  // screen's overlay disappears -- same reasoning as businessStore
  // .switchActive's own prefetch, see that file's comment. Only fires once
  // there's an actual business to fetch for (userId/businessId only become
  // defined once auth+business have both resolved to a real profile).
  useEffect(() => {
    if (!userId || !businessId) return;
    let cancelled = false;
    prefetchLedger(queryClient, userId, businessId).finally(() => {
      if (!cancelled) setLedgerReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [userId, businessId]);

  const bootstrapDone = !authLoading && !(session && businessLoading);
  // Only wait on the ledger once we actually know there's a business to
  // fetch for -- no session (-> /login) or no profile (-> /onboarding)
  // means there's no dashboard data to prefetch at all, so those paths
  // must never block on ledgerReady, which would never become true.
  const needsLedger = bootstrapDone && Boolean(session) && Boolean(profile);
  const dataReady = !needsLedger || ledgerReady;

  // This is the one moment "the app is just opened" -- every screen after
  // this is reached by client-side routing with no reload, so LoadingScreen
  // never remounts again for the rest of the session. Comes off only once
  // BOTH the real data is ready and at least MIN_LOADING_SCREEN_MS has
  // passed, whichever takes longer -- not a flat timer.
  if (!bootstrapDone || !minTimeElapsed || !dataReady) {
    return <LoadingScreen />;
  }

  if (!session) return <Redirect href="/login" />;
  if (!profile) return <Redirect href="/onboarding" />;
  return <Redirect href="/(drawer)/(tabs)/dashboard" />;
}
