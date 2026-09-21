import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatCurrency } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Debt } from '../types';

interface Props {
  debt: Debt;
  currency: string;
  onPress: () => void;
}

const STATUS_LABELS: Record<Debt['status'], string> = { open: 'Open', partially_paid: 'Partially Paid', settled: 'Settled' };

export function DebtCard({ debt, currency, onPress }: Props) {
  const isReceivable = debt.direction === 'receivable';
  const typeLabel = debt.origin === 'loan' ? 'Loan' : isReceivable ? 'Credit Sale' : 'Credit Purchase';
  const statusStyle =
    debt.status === 'settled' ? styles.statusSettled : debt.status === 'partially_paid' ? styles.statusPartial : styles.statusOpen;

  return (
    <Pressable onPress={onPress}>
      <View style={styles.card}>
        <View style={styles.left}>
          <Text style={styles.name} numberOfLines={1}>{debt.counterparty_name || 'Unnamed'}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            {typeLabel}
            {debt.due_date ? ` · Due ${debt.due_date}` : ''}
          </Text>
          {debt.logged_by ? <Text style={styles.sub} numberOfLines={1}>by {debt.logged_by}</Text> : null}
          {debt.edited_by_name ? <Text style={styles.sub} numberOfLines={1}>edited by {debt.edited_by_name}</Text> : null}
        </View>
        <View style={styles.right}>
          <Text style={[styles.amount, { color: isReceivable ? colors.onTertiaryContainer : colors.error }]}>
            {formatCurrency(debt.outstanding, currency)}
          </Text>
          <View style={[styles.statusPill, statusStyle]}>
            <Text style={styles.statusText}>{STATUS_LABELS[debt.status]}</Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  left: { flex: 1, minWidth: 0, gap: 2 },
  name: { ...typography.title, color: colors.primary },
  sub: { ...typography.bodySm, color: colors.onSurfaceVariant },
  right: { alignItems: 'flex-end', gap: spacing.xs, flexShrink: 0 },
  amount: { ...typography.headlineSm },
  statusPill: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full },
  statusOpen: { backgroundColor: colors.surfaceContainer },
  statusPartial: { backgroundColor: colors.secondaryContainer },
  statusSettled: { backgroundColor: colors.tertiaryContainer },
  statusText: { ...typography.label, color: colors.onSurfaceVariant },
});
