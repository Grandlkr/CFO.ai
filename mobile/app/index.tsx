import { Redirect } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../src/context/AuthContext';
import { useBusiness } from '../src/hooks/useBusiness';
import { LoadingScreen } from '../src/components/LoadingScreen';

// Keeps LoadingScreen on screen for at least this long even when the real
// bootstrap (session + business load) resolves faster -- a sub-200ms flash
// reads as a glitch, not a splash.
const MIN_LOADING_SCREEN_MS = 800;

export default function Index() {
  const { session, loading: authLoading } = useAuth();
  const { profile, loading: businessLoading } = useBusiness();
  const [minTimeElapsed, setMinTimeElapsed] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setMinTimeElapsed(true), MIN_LOADING_SCREEN_MS);
    return () => clearTimeout(timer);
  }, []);

  const bootstrapDone = !authLoading && !(session && businessLoading);

  // This is the one moment "the app is just opened" -- every screen after
  // this is reached by client-side routing with no reload, so LoadingScreen
  // never remounts again for the rest of the session.
  if (!bootstrapDone || !minTimeElapsed) {
    return <LoadingScreen />;
  }

  if (!session) return <Redirect href="/login" />;
  if (!profile) return <Redirect href="/onboarding" />;
  return <Redirect href="/(drawer)/(tabs)/dashboard" />;
}
