import { MaterialIcons } from './icons/MaterialIcons';
import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { DashboardInsight } from '../types';
import { LeafAccent } from './LeafAccent';

interface Props {
  insight: DashboardInsight | null;
  loading: boolean;
  error: string | null;
  hasData: boolean;
  onRefresh: () => void;
}

export function InsightCard({ insight, loading, error, hasData, onRefresh }: Props) {
  return (
    <View style={styles.card}>
      <LeafAccent size={48} style={styles.leaf} />
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <MaterialIcons name="auto-awesome" size={18} color={colors.secondary} />
          <Text style={styles.headerTitle}>Insights from Òwò</Text>
        </View>
        {hasData ? (
          <Pressable onPress={onRefresh} disabled={loading} hitSlop={8}>
            {loading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <MaterialIcons name="refresh" size={18} color={colors.onSurfaceVariant} />
            )}
          </Pressable>
        ) : null}
      </View>

      {!hasData ? (
        <Text style={styles.body}>
          Once you've logged a sale or expense, Òwò will start surfacing proactive advice here — things worth your
          attention, not just numbers.
        </Text>
      ) : loading && !insight ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={colors.onSurfaceVariant} />
          <Text style={styles.loadingText}>Looking at your numbers…</Text>
        </View>
      ) : error && !insight ? (
        <Text style={styles.errorText}>{error} Tap refresh to try again.</Text>
      ) : insight ? (
        <>
          <Text style={styles.body}>{insight.text}</Text>
          <View style={styles.timestampRow}>
            <MaterialIcons name="schedule" size={12} color={colors.onSurfaceVariant} />
            <Text style={styles.timestamp}>Updated {formatRelative(insight.generatedAt)}</Text>
          </View>
        </>
      ) : null}
    </View>
  );
}

function formatRelative(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(iso).toLocaleDateString();
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.lg,
    borderLeftWidth: 3,
    borderLeftColor: colors.gold,
    padding: spacing.md,
    paddingBottom: spacing.xl + spacing.sm,
    gap: spacing.sm,
    overflow: 'hidden',
  },
  leaf: { position: 'absolute', bottom: -10, right: -6, opacity: 0.9 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  headerTitle: { ...typography.label, color: colors.secondary, textTransform: 'uppercase', letterSpacing: 0.6 },
  body: { ...typography.body, color: colors.onSurface },
  timestampRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  timestamp: { ...typography.label, color: colors.onSurfaceVariant },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  loadingText: { ...typography.bodySm, color: colors.onSurfaceVariant },
  errorText: { ...typography.bodySm, color: colors.error },
});
