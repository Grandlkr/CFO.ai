import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLedger } from '../hooks/useLedger';
import { colors, spacing } from '../lib/theme';
import { BusinessSwitcherButton } from './BusinessSwitcherButton';
import { SyncBadge } from './SyncBadge';

interface Props {
  // Chat and Dashboard are the only screens that show the switcher avatar in
  // the header -- everywhere else it'd just be one more repeated element.
  // The drawer's left-edge swipe-to-open still works on every screen either
  // way; this only controls the visible button.
  showSwitcher?: boolean;
  // Dashboard passes 'large' -- its hero-screen business identity gets a
  // bigger avatar+name than every other screen's compact header.
  switcherSize?: 'default' | 'large';
}

// Shared native header for every tab screen: the business avatar+name
// (tap to switch business) plus sync status, both moved out of each
// screen's own scrolling content into one persistent bar. Renders via Tabs
// screenOptions.header in (tabs)/_layout.tsx, not per-screen.
export function AppHeader({ showSwitcher = true, switcherSize = 'default' }: Props) {
  const insets = useSafeAreaInsets();
  const { isOnline, pendingCount } = useLedger();

  return (
    <View style={[styles.header, { paddingTop: insets.top + spacing.xs }]}>
      {showSwitcher ? <BusinessSwitcherButton size={switcherSize} /> : <View />}
      <View style={styles.right}>
        <SyncBadge isOnline={isOnline} pendingCount={pendingCount} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    backgroundColor: colors.background,
  },
  right: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
