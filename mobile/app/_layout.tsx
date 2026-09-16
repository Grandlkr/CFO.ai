import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from '../src/context/AuthContext';
import { LoadingScreen } from '../src/components/LoadingScreen';
import { Toast } from '../src/components/Toast';
import { useBusinessStore } from '../src/store/businessStore';
import { colors } from '../src/lib/theme';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1 } },
});

// Rendered on top of the whole navigator (not per-screen) so a business
// switch triggered from anywhere -- the drawer, Chat's own header, etc. --
// gets the same full-screen branded transition as app/index.tsx's cold-open
// LoadingScreen, regardless of which screen initiated it.
function BusinessSwitchOverlay() {
  const switching = useBusinessStore((s) => s.switching);
  if (!switching) return null;
  return (
    <View style={StyleSheet.absoluteFill}>
      <LoadingScreen />
    </View>
  );
}

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Root-level per react-native-keyboard-controller's own requirement --
          every KeyboardAwareScrollView (see the form screens: onboarding,
          transactions/new, inventory/new, invoices/new, login, signup,
          AddBusinessModal, ...) needs this provider somewhere above it to
          track keyboard height/animation. */}
      <KeyboardProvider>
        <SafeAreaProvider>
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <StatusBar style="dark" />
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
                <Stack.Screen name="index" />
                <Stack.Screen name="login" />
                <Stack.Screen name="signup" />
                <Stack.Screen name="onboarding" />
                <Stack.Screen name="(drawer)" />
                <Stack.Screen name="transactions/new" options={{ presentation: 'modal' }} />
                <Stack.Screen name="inventory/new" options={{ presentation: 'modal' }} />
                <Stack.Screen name="invoices/new" options={{ presentation: 'modal' }} />
              </Stack>
              <BusinessSwitchOverlay />
              <Toast />
            </AuthProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
