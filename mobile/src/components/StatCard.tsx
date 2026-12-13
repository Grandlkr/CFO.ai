import { MaterialIcons } from './icons/MaterialIcons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';
import { Card } from './Card';
import { Sparkline } from './Sparkline';

interface Props {
  label: string;
  value: string;
  icon: keyof typeof MaterialIcons.glyphMap;
  tone?: 'default' | 'positive' | 'negative';
  // Real month-over-month change, already formatted (e.g. "+12.5% vs last
  // month") -- omitted (not fabricated as "+0.0%") when there's no prior
  // month to compare against.
  delta?: string;
  // Real recent daily totals for this category, chronological -- omitted
  // entirely (no chart) rather than shown empty/fake when there's nothing
  // to plot yet.
  trend?: number[];
}

export function StatCard({ label, value, icon, tone = 'default', delta, trend }: Props) {
  const accent = tone === 'positive' ? colors.forest : tone === 'negative' ? colors.terracotta : colors.outline;
  const iconBg = tone === 'positive' ? colors.tertiaryContainer : tone === 'negative' ? colors.errorContainer : colors.surfaceContainer;
  const iconColor = tone === 'positive' ? colors.onTertiaryContainer : tone === 'negative' ? colors.error : colors.onSurfaceVariant;
  const valueColor = tone === 'negative' ? colors.error : colors.primary;
  const deltaColor = tone === 'negative' ? colors.error : colors.forest;

  return (
    <Card style={[styles.card, { borderLeftWidth: 3, borderLeftColor: accent }]}>
      <View style={styles.header}>
        <View style={[styles.iconWrap, { backgroundColor: iconBg }]}>
          <MaterialIcons name={icon} size={16} color={iconColor} />
        </View>
        <Text style={styles.label}>{label}</Text>
      </View>
      <Text style={[styles.value, { color: valueColor }]}>{value}</Text>
      {delta ? (
        <View style={styles.deltaRow}>
          <MaterialIcons name={tone === 'negative' ? 'trending-down' : 'trending-up'} size={14} color={deltaColor} />
          <Text style={[styles.delta, { color: deltaColor }]}>{delta}</Text>
        </View>
      ) : null}
      {trend && trend.length > 1 ? <Sparkline data={trend} color={accent} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, gap: spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  iconWrap: { width: 28, height: 28, borderRadius: radius.full, alignItems: 'center', justifyContent: 'center' },
  label: { ...typography.label, color: colors.onSurfaceVariant, textTransform: 'uppercase', flexShrink: 1 },
  value: { ...typography.headlineSm },
  deltaRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  delta: { ...typography.bodySm },
});
