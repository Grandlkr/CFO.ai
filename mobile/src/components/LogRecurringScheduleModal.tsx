import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { recurringSchedulesApi } from '../lib/api';
import { currencySymbol } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Debt, RecurringFrequency } from '../types';
import { Button } from './Button';
import { DateField } from './DateField';
import { TextField } from './TextField';

interface Props {
  visible: boolean;
  businessId: string;
  currency: string;
  // Only open loan-origin, not-yet-settled debts -- the only kind a
  // recurring schedule can meaningfully link to (see debts.py: only a
  // payable/loan debt has an installment-style repayment plan).
  openLoans: Debt[];
  onClose: () => void;
  onCreated: () => void;
}

const FREQUENCIES: RecurringFrequency[] = ['weekly', 'monthly', 'quarterly', 'yearly'];
const FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  yearly: 'Yearly',
  custom_days: 'Recurring',
};

export function LogRecurringScheduleModal({ visible, businessId, currency, openLoans, onClose, onCreated }: Props) {
  const [debtId, setDebtId] = useState<string | null>(null);
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [nextDueDate, setNextDueDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (visible) {
      setDebtId(null);
      setCategory('');
      setAmount('');
      setFrequency('monthly');
      setNextDueDate('');
      setError(null);
    }
  }, [visible]);

  const linkedDebt = useMemo(() => openLoans.find((d) => d.id === debtId) ?? null, [openLoans, debtId]);

  function selectLoan(id: string | null) {
    setDebtId(id);
    const debt = openLoans.find((d) => d.id === id);
    if (debt) setCategory(`Loan Repayment - ${debt.counterparty_name || ''}`);
  }

  async function handleSubmit() {
    if (savingRef.current) return;
    const trimmedCategory = category.trim();
    const amountNum = Number(amount) || 0;
    if (!trimmedCategory) {
      setError('Enter a category.');
      return;
    }
    if (!amountNum || amountNum <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    if (!nextDueDate) {
      setError('Enter the first due date.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await recurringSchedulesApi.create({
        business_id: businessId,
        debt_id: debtId ?? undefined,
        category: trimmedCategory,
        amount_per_period: amountNum,
        frequency,
        next_due_date: nextDueDate,
      });
      onCreated();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.cardContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>Log Recurring Expense</Text>

            {openLoans.length > 0 ? (
              <View style={styles.loanRow}>
                <Text style={styles.loanLabel}>Repaying a Loan? (Optional)</Text>
                <Pressable style={[styles.loanChip, !debtId && styles.loanChipActive]} onPress={() => selectLoan(null)}>
                  <Text style={[styles.loanChipText, !debtId && styles.loanChipTextActive]}>Not linked to a loan</Text>
                </Pressable>
                {openLoans.map((d) => (
                  <Pressable key={d.id} style={[styles.loanChip, debtId === d.id && styles.loanChipActive]} onPress={() => selectLoan(d.id)}>
                    <Text style={[styles.loanChipText, debtId === d.id && styles.loanChipTextActive]} numberOfLines={1}>
                      {d.counterparty_name || 'Loan'}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            <TextField label="Category" value={category} onChangeText={setCategory} placeholder="e.g. Rent" />
            <TextField
              label="Amount per Period"
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              prefix={currencySymbol(currency)}
              placeholder="0.00"
            />

            <View style={styles.frequencyRow}>
              {FREQUENCIES.map((f) => (
                <Pressable key={f} onPress={() => setFrequency(f)} style={[styles.frequencyChip, frequency === f && styles.frequencyChipActive]}>
                  <Text style={[styles.frequencyChipText, frequency === f && styles.frequencyChipTextActive]}>{FREQUENCY_LABELS[f]}</Text>
                </Pressable>
              ))}
            </View>

            <DateField label="First Due Date" value={nextDueDate} onChange={setNextDueDate} />

            {error ? <Text style={styles.error}>{error}</Text> : null}
            <View style={styles.row}>
              <View style={styles.flexField}>
                <Button title="Cancel" variant="secondary" onPress={onClose} disabled={saving} />
              </View>
              <View style={styles.flexField}>
                <Button title="Save" onPress={handleSubmit} loading={saving} />
              </View>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(9, 20, 38, 0.4)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  card: { width: '100%', maxWidth: 420, maxHeight: '85%', backgroundColor: colors.background, borderRadius: radius.xl, padding: spacing.lg },
  cardContent: { gap: spacing.sm },
  title: { ...typography.headlineSm, color: colors.primary },
  loanRow: { gap: spacing.xs },
  loanLabel: { ...typography.label, color: colors.onSurfaceVariant },
  loanChip: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm - 2, borderRadius: radius.full, borderWidth: 1, borderColor: colors.outlineVariant, alignSelf: 'flex-start' },
  loanChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  loanChipText: { ...typography.bodySm, color: colors.primary },
  loanChipTextActive: { color: colors.onPrimary },
  frequencyRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  frequencyChip: { flexBasis: '47%', flexGrow: 1, paddingVertical: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.outlineVariant, alignItems: 'center' },
  frequencyChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  frequencyChipText: { ...typography.label, color: colors.primary },
  frequencyChipTextActive: { color: colors.onPrimary },
  error: { ...typography.bodySm, color: colors.error },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexField: { flex: 1 },
});
