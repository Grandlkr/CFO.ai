import React, { useEffect, useRef, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { recurringSchedulesApi } from '../lib/api';
import { formatCurrency, currencySymbol } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { RecurringSchedule } from '../types';
import { Button } from './Button';
import { TextField } from './TextField';

interface Props {
  visible: boolean;
  schedule: RecurringSchedule | null;
  currency: string;
  onClose: () => void;
  onChanged: () => void;
}

const FREQUENCY_LABELS: Record<RecurringSchedule['frequency'], string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  custom_days: 'Recurring',
};

export function RecurringScheduleDetailModal({ visible, schedule, currency, onClose, onChanged }: Props) {
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fulfilling, setFulfilling] = useState(false);
  const [togglingActive, setTogglingActive] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (visible && schedule) {
      setAmount(String(schedule.amount_per_period));
      setError(null);
    }
  }, [visible, schedule?.id]);

  if (!schedule) return null;

  async function handleFulfill() {
    if (busyRef.current || !schedule) return;
    const amountNum = Number(amount) || 0;
    if (!amountNum || amountNum <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    busyRef.current = true;
    setFulfilling(true);
    setError(null);
    try {
      await recurringSchedulesApi.fulfill(schedule.business_id, schedule.id, amountNum);
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not mark as paid.');
    } finally {
      setFulfilling(false);
      busyRef.current = false;
    }
  }

  async function handleToggleActive() {
    if (busyRef.current || !schedule) return;
    busyRef.current = true;
    setTogglingActive(true);
    setError(null);
    try {
      await recurringSchedulesApi.update(schedule.business_id, schedule.id, { active: !schedule.active });
      onChanged();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update this schedule.');
    } finally {
      setTogglingActive(false);
      busyRef.current = false;
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.cardContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>{schedule.category}</Text>

            <View style={styles.summary}>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Amount per Period</Text>
                <Text style={styles.summaryValue}>{formatCurrency(schedule.amount_per_period, currency)}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Frequency</Text>
                <Text style={styles.summaryValue}>{FREQUENCY_LABELS[schedule.frequency]}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Next Due</Text>
                <Text style={styles.summaryValue}>{schedule.next_due_date}</Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Status</Text>
                <Text style={styles.summaryValue}>{schedule.active ? 'Active' : 'Paused'}</Text>
              </View>
            </View>

            {schedule.active ? (
              <TextField label="Amount This Time" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" prefix={currencySymbol(currency)} placeholder="0.00" />
            ) : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}

            {schedule.active ? <Button title="Mark as Paid" onPress={handleFulfill} loading={fulfilling} disabled={togglingActive} /> : null}
            <Button
              title={schedule.active ? 'Pause' : 'Resume'}
              variant="secondary"
              onPress={handleToggleActive}
              loading={togglingActive}
              disabled={fulfilling}
            />
            <Button title="Close" variant="secondary" onPress={onClose} disabled={fulfilling || togglingActive} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(9, 20, 38, 0.4)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  card: { width: '100%', maxWidth: 420, maxHeight: '85%', backgroundColor: colors.background, borderRadius: radius.xl, padding: spacing.lg },
  cardContent: { gap: spacing.md },
  title: { ...typography.headlineSm, color: colors.primary },
  summary: { backgroundColor: colors.surfaceContainerLow, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  summaryLabel: { ...typography.body, color: colors.onSurfaceVariant },
  summaryValue: { ...typography.title, color: colors.primary, textAlign: 'right' },
  error: { ...typography.bodySm, color: colors.error },
});
