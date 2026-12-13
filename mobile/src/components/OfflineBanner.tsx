import { MaterialIcons } from './icons/MaterialIcons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';

export function OfflineBanner({ lastSyncedAt }: { lastSyncedAt: string | null }) {
  return (
    <View style={styles.banner}>
      <MaterialIcons name="cloud-off" size={16} color={colors.onSurfaceVariant} />
      <Text style={styles.text}>
        You're offline — showing last synced data{lastSyncedAt ? ` from ${new Date(lastSyncedAt).toLocaleString()}` : ''}.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.md,
    padding: spacing.sm + 2,
  },
  text: { ...typography.bodySm, color: colors.onSurfaceVariant, flex: 1 },
});
