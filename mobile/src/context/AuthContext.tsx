import type { Session } from '@supabase/supabase-js';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { registerForPushNotifications } from '../lib/push';
import { supabase } from '../lib/supabase';

interface AuthContextValue {
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, fullName: string) => Promise<{ error: string | null; needsEmailConfirmation: boolean }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
}

// Mobile can't reach "localhost" any more than the FastAPI calls in api.ts
// can -- same EXPO_PUBLIC_API_BASE_URL, since wa (which owns the actual
// /reset-password confirmation page) is served by that same FastAPI app.
// There's no native deep-linking set up for this yet, so the reset link
// opens the web page in the phone's browser; the user sets a new password
// there and comes back to the app to log in -- same underlying Supabase
// reset mechanism as wa, just without a custom URL scheme to catch the link
// natively.
const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'http://localhost:8000';

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Best-effort, idempotent (upserts on the same token server-side) -- fires
  // on every session change rather than once, so a token acquired after a
  // fresh install/reinstall (where permission wasn't grantable yet on first
  // launch) still gets registered on the next sign-in.
  useEffect(() => {
    if (session) registerForPushNotifications();
  }, [session]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      loading,
      async signIn(email, password) {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        return { error: error ? friendlyAuthError(error.message) : null };
      },
      async signUp(email, password, fullName) {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { data: { full_name: fullName } },
        });
        if (error) return { error: friendlyAuthError(error.message), needsEmailConfirmation: false };
        const needsEmailConfirmation = !data.session;
        return { error: null, needsEmailConfirmation };
      },
      async signOut() {
        await supabase.auth.signOut();
      },
      async resetPassword(email) {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${API_BASE_URL}/reset-password`,
        });
        // Same deliberately-vague message either way if it errors -- not
        // confirming/denying an account exists from this form, mirroring wa.
        return { error: error ? friendlyAuthError(error.message) : null };
      },
    }),
    [session, loading]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

function friendlyAuthError(message: string): string {
  const msg = message.toLowerCase();
  if (msg.includes('invalid login credentials')) return 'Incorrect email or password. Please try again.';
  if (msg.includes('email not confirmed')) return 'Please confirm your email address before logging in.';
  if (msg.includes('already registered')) return 'An account with this email already exists.';
  if (msg.includes('password should be at least')) return 'Your password must be at least 6 characters long.';
  if (msg.includes('failed to fetch') || msg.includes('network')) return 'Network error — please check your connection.';
  return message;
}
