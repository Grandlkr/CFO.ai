import { MaterialIcons } from '@expo/vector-icons';
import { Redirect, Tabs } from 'expo-router';
import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppHeader } from '../../../src/components/AppHeader';
import { useAuth } from '../../../src/context/AuthContext';
import { useBusiness } from '../../../src/hooks/useBusiness';
import { colors, typography } from '../../../src/lib/theme';

export default function TabsLayout() {
  const { session, loading: authLoading } = useAuth();
  const { profile, loading: businessLoading } = useBusiness();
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
  if (!profile) return <Redirect href="/onboarding" />;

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
          title: 'Stock',
          header: () => <AppHeader showSwitcher={false} />,
          tabBarIcon: ({ color, size }) => <MaterialIcons name="inventory-2" size={size} color={color} />,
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
