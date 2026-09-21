import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatCurrency } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { RecurringSchedule } from '../types';

interface Props {
  schedule: RecurringSchedule;
  currency: string;
  onPress: () => void;
}

const FREQUENCY_LABELS: Record<RecurringSchedule['frequency'], string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  custom_days: 'Recurring',
};

export function RecurringScheduleCard({ schedule, currency, onPress }: Props) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [y, m, d] = schedule.next_due_date.split('-').map(Number);
  const dueDate = new Date(y, m - 1, d);
  const overdue = schedule.active && dueDate < today;

  return (
    <Pressable onPress={onPress}>
      <View style={[styles.card, !schedule.active && styles.cardPaused]}>
        <View style={styles.left}>
          <Text style={styles.name} numberOfLines={1}>
            {schedule.category}
            {!schedule.active ? ' (Paused)' : ''}
          </Text>
          <Text style={[styles.sub, overdue && styles.subOverdue]} numberOfLines={1}>
            {FREQUENCY_LABELS[schedule.frequency]}
            {overdue ? ' · Overdue' : ` · Due ${schedule.next_due_date}`}
          </Text>
          {schedule.logged_by ? <Text style={styles.sub} numberOfLines={1}>by {schedule.logged_by}</Text> : null}
          {schedule.edited_by_name ? <Text style={styles.sub} numberOfLines={1}>edited by {schedule.edited_by_name}</Text> : null}
        </View>
        <Text style={styles.amount}>{formatCurrency(schedule.amount_per_period, currency)}</Text>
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
  cardPaused: { opacity: 0.6 },
  left: { flex: 1, minWidth: 0, gap: 2 },
  name: { ...typography.title, color: colors.primary },
  sub: { ...typography.bodySm, color: colors.onSurfaceVariant },
  subOverdue: { color: colors.error },
  amount: { ...typography.headlineSm, color: colors.primary, flexShrink: 0 },
});
