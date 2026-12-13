import { MaterialIcons } from './icons/MaterialIcons';
import { Image } from 'expo-image';
import { useNavigation } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useBusiness } from '../hooks/useBusiness';
import { colors, radius, spacing, typography } from '../lib/theme';

interface Props {
  // Dashboard is the app's hero screen -- its business identity gets a
  // noticeably bigger avatar+name than the compact version every other
  // header (and Chat's own header row) uses.
  size?: 'default' | 'large';
}

// Sits in each tab screen's header. Tapping opens the same Drawer that a
// half-swipe from the left edge opens (react-navigation's drawer is one
// instance up the tree -- getParent() reaches it from inside the tabs).
export function BusinessSwitcherButton({ size = 'default' }: Props) {
  const navigation = useNavigation();
  const { profile, businesses, activeBusinessId } = useBusiness();
  // `profile` (BusinessProfile) doesn't carry logo_url -- pull the raw row
  // for that, same way useBusiness() itself derives `profile` internally.
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) ?? null;
  const large = size === 'large';

  function openSwitcher() {
    const parent = navigation.getParent();
    (parent as unknown as { openDrawer?: () => void })?.openDrawer?.();
  }

  return (
    <Pressable style={[styles.button, large && styles.buttonLarge]} onPress={openSwitcher} hitSlop={8}>
      <View style={[styles.avatar, large && styles.avatarLarge]}>
        {activeBusiness?.logo_url ? (
          <Image source={{ uri: activeBusiness.logo_url }} style={styles.avatarImage} />
        ) : (
          <MaterialIcons name="storefront" size={large ? 24 : 16} color={colors.onPrimary} />
        )}
      </View>
      <Text style={[styles.name, large && styles.nameLarge]} numberOfLines={1}>
        {profile?.name ?? 'Select Business'}
      </Text>
      {businesses.length > 1 ? <MaterialIcons name="unfold-more" size={large ? 22 : 16} color={colors.onSurfaceVariant} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    maxWidth: 220,
    paddingVertical: 4,
    paddingRight: spacing.sm,
    paddingLeft: 4,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerLow,
  },
  buttonLarge: { maxWidth: 280, gap: spacing.sm, paddingVertical: spacing.xs, paddingRight: spacing.md, paddingLeft: spacing.xs },
  avatar: { width: 22, height: 22, borderRadius: radius.full, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  avatarLarge: { width: 40, height: 40 },
  avatarImage: { width: '100%', height: '100%' },
  name: { ...typography.label, color: colors.onSurface, flexShrink: 1 },
  nameLarge: { ...typography.headlineSm, color: colors.primary, fontWeight: '700' },
});
