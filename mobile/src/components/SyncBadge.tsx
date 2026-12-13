import { MaterialIcons } from './icons/MaterialIcons';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';

interface Props {
  isOnline: boolean;
  pendingCount: number;
}

export function SyncBadge({ isOnline, pendingCount }: Props) {
  if (isOnline && pendingCount === 0) return null;

  const label = !isOnline
    ? pendingCount > 0
      ? `Offline · ${pendingCount} pending`
      : 'Offline'
    : `Syncing ${pendingCount}…`;

  return (
    <View style={[styles.badge, !isOnline && styles.offline]}>
      {isOnline ? (
        <ActivityIndicator size="small" color={colors.onSecondaryContainer} />
      ) : (
        <MaterialIcons name="cloud-off" size={14} color={colors.onSurfaceVariant} />
      )}
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radius.full,
    backgroundColor: colors.secondaryContainer,
  },
  offline: { backgroundColor: colors.surfaceContainerLow },
  text: { ...typography.label, color: colors.onSurfaceVariant },
});
