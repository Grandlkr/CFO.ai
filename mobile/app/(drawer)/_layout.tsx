import { Drawer } from 'expo-router/drawer';
import { Redirect } from 'expo-router';
import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { BusinessSwitcherDrawer } from '../../src/components/BusinessSwitcherDrawer';
import { useAuth } from '../../src/context/AuthContext';
import { useBusiness } from '../../src/hooks/useBusiness';
import { colors } from '../../src/lib/theme';

// Wraps (tabs) in a Drawer so the business switcher is reachable from
// anywhere: a half-swipe from the left edge (react-navigation's drawer
// supports this out of the box) or a tap on the header's profile button
// (see BusinessSwitcherButton, which calls navigation.openDrawer()).
export default function DrawerLayout() {
  const { session, loading: authLoading } = useAuth();
  const { loading: businessLoading } = useBusiness();

  if (authLoading || (session && businessLoading)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  if (!session) return <Redirect href="/login" />;

  return (
    <Drawer
      drawerContent={(props) => <BusinessSwitcherDrawer {...props} />}
      screenOptions={{
        headerShown: false,
        drawerStyle: { width: '82%' },
      }}
    >
      <Drawer.Screen name="(tabs)" />
    </Drawer>
  );
}
