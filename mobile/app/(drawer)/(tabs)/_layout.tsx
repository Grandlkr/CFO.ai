import { MaterialIcons } from '../../../src/components/icons/MaterialIcons';
import { Redirect, Tabs } from 'expo-router';
import React from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppHeader } from '../../../src/components/AppHeader';
import { Button } from '../../../src/components/Button';
import { useAuth } from '../../../src/context/AuthContext';
import { useBusiness } from '../../../src/hooks/useBusiness';
import { colors, spacing, typography } from '../../../src/lib/theme';

export default function TabsLayout() {
  const { session, loading: authLoading, signOut } = useAuth();
  const { loading: businessLoading, loadError, retry, businesses, activeBusinessId } = useBusiness();
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) ?? null;
  const isService = activeBusiness?.business_type === 'service';
  const insets = useSafeAreaInsets();

  // A fresh/hard load landing directly on a tabs route (refresh, typed URL,
  // a non-client-side link on web) mounts this before the async
  // supabase.auth.getSession() resolves — session is briefly null even for
  // an already-logged-in user. Wait for that to settle before deciding.
  if (authLoading || (session && businessLoading)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!session) return <Redirect href="/login" />;

  // loadError means the businesses fetch itself failed (network blip, cold
  // start, ...) -- checked BEFORE `!profile` on purpose. Conflating the two
  // used to send a returning user (real businesses already on the server)
  // straight into onboarding whenever this one request had a hiccup, which
  // both hid the real error and risked them creating a genuine duplicate
  // business. A real "zero businesses" result only reaches the check below.
  if (loadError) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, padding: spacing.lg, gap: spacing.md }}>
        <MaterialIcons name="cloud-off" size={40} color={colors.onSurfaceVariant} />
        <Text style={{ ...typography.title, color: colors.primary, textAlign: 'center' }}>Couldn't load your businesses</Text>
        <Text style={{ ...typography.body, color: colors.onSurfaceVariant, textAlign: 'center' }}>{loadError}</Text>
        <Button title="Try Again" onPress={retry} fullWidth={false} />
        <Button title="Sign Out" onPress={() => signOut()} variant="secondary" fullWidth={false} />
      </View>
    );
  }

  // No hard redirect to onboarding here (only app/index.tsx does that, once,
  // on cold start) -- every tab screen already knows how to show its own
  // "Add your first business" empty state (see dashboard.tsx et al.), which
  // is exactly what onboarding's Cancel button relies on: it sends the user
  // straight to the dashboard, and this must not immediately bounce them
  // back to the screen they just canceled out of.

  return (
    <Tabs
      screenOptions={{
        headerShown: true,
        header: () => <AppHeader />,
        // Dark indigo bar with a gold active tint -- matches the reference
        // design's chrome (this replaces the earlier off-white bar).
        tabBarActiveTintColor: colors.gold,
        tabBarInactiveTintColor: 'rgba(255,255,255,0.55)',
        // The bar's actual icon+label content area is (height - paddingTop
        // - paddingBottom), not `height` itself -- the earlier version set
        // height: 62 + insets.bottom with this same padding, which worked
        // out to only 46px of real content room (62 - 8 - (8+insets.bottom)
        // minus insets.bottom itself cancels out) -- *less* than the
        // default bar, not more, which is exactly why the label was still
        // clipped. 60px of content room here (80 total - 10 - 10) is
        // comfortably more than an icon + label need.
        tabBarStyle: {
          backgroundColor: colors.primary,
          borderTopWidth: 0,
          height: 80 + insets.bottom,
          paddingTop: 10,
          paddingBottom: insets.bottom + 10,
        },
        tabBarLabelStyle: { ...typography.label, textTransform: 'none' },
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Dashboard',
          header: () => <AppHeader switcherSize="large" />,
          tabBarIcon: ({ color, size }) => <MaterialIcons name="dashboard" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="transactions"
        options={{
          title: 'Activity',
          header: () => <AppHeader showSwitcher={false} />,
          tabBarIcon: ({ color, size }) => <MaterialIcons name="receipt-long" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="chat"
        // Chat keeps its own self-contained header (Òwò avatar/title left,
        // business switcher far right) instead of the shared AppHeader --
        // showing both would duplicate the business switcher.
        options={{ title: 'Òwò', headerShown: false, tabBarIcon: ({ color, size }) => <MaterialIcons name="smart-toy" size={size} color={color} /> }}
      />
      <Tabs.Screen
        name="inventory"
        options={{
          // Same tab slot and route either way (see inventory.tsx) -- a
          // service business has no stock to track, so this becomes its
          // Services catalog (name/price/photo) instead of being hidden.
          title: isService ? 'Services' : 'Stock',
          header: () => <AppHeader showSwitcher={false} />,
          tabBarIcon: ({ color, size }) => (
            <MaterialIcons name={isService ? 'design-services' : 'inventory-2'} size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: 'Reports',
          header: () => <AppHeader showSwitcher={false} />,
          tabBarIcon: ({ color, size }) => <MaterialIcons name="assessment" size={size} color={color} />,
        }}
      />
    </Tabs>
  );
}
