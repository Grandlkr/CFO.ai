import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { debtsApi } from '../lib/api';
import { formatCurrency, currencySymbol } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Debt } from '../types';
import { Button } from './Button';
import { TextField } from './TextField';

interface Props {
  visible: boolean;
  debt: Debt | null;
  currency: string;
  onClose: () => void;
  // Called after a payment is recorded -- the caller owns invalidating the
  // debts list query (same pattern as MembersSection's queryClient usage).
  onPaymentRecorded: () => void;
}

export function DebtDetailModal({ visible, debt, currency, onClose, onPaymentRecorded }: Props) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  const paymentsQuery = useQuery({
    queryKey: ['debtPayments', debt?.business_id, debt?.id],
    queryFn: () => debtsApi.listPayments(debt!.business_id, debt!.id),
    enabled: visible && Boolean(debt),
  });

  useEffect(() => {
    if (visible) {
      setAmount('');
      setError(null);
    }
  }, [visible, debt?.id]);

  async function handleRecordPayment() {
    if (savingRef.current || !debt) return;
    const amountNum = Number(amount) || 0;
    if (!amountNum || amountNum <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await debtsApi.addPayment(debt.business_id, debt.id, amountNum);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['debtPayments', debt.business_id, debt.id] }),
        queryClient.invalidateQueries({ queryKey: ['debts', debt.business_id] }),
      ]);
      setAmount('');
      onPaymentRecorded();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record payment.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  if (!debt) return null;

  const isLoan = debt.origin === 'loan';
  const summaryRows: [string, string][] = [
    ['Type', isLoan ? 'Loan' : debt.direction === 'receivable' ? 'Credit Sale' : 'Credit Purchase'],
    [isLoan ? 'Amount Received' : 'Amount', formatCurrency(debt.principal_amount, currency)],
  ];
  if (isLoan) summaryRows.push(['Total to Repay', formatCurrency(debt.total_repayable_amount, currency)]);
  summaryRows.push(['Paid So Far', formatCurrency(debt.amount_paid, currency)]);
  summaryRows.push(['Outstanding', formatCurrency(debt.outstanding, currency)]);
  if (debt.due_date) summaryRows.push(['Due', debt.due_date]);
  if (debt.description) summaryRows.push(['Note', debt.description]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.cardContent} keyboardShouldPersistTaps="handled">
            <Text style={styles.title}>{debt.counterparty_name || 'Debt'}</Text>

            <View style={styles.summary}>
              {summaryRows.map(([label, value]) => (
                <View key={label} style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>{label}</Text>
                  <Text style={styles.summaryValue}>{value}</Text>
                </View>
              ))}
            </View>

            <View>
              <Text style={styles.sectionTitle}>Payment History</Text>
              {paymentsQuery.isLoading ? (
                <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.sm }} />
              ) : !paymentsQuery.data || paymentsQuery.data.length === 0 ? (
                <Text style={styles.emptyText}>No payments recorded yet.</Text>
              ) : (
                paymentsQuery.data
                  .slice()
                  .reverse()
                  .map((p) => (
                    <View key={p.id} style={styles.paymentRow}>
                      <Text style={styles.paymentDate}>
                        {p.date}
                        {p.logged_by ? ` · ${p.logged_by}` : ''}
                      </Text>
                      <Text style={styles.paymentAmount}>{formatCurrency(p.amount, currency)}</Text>
                    </View>
                  ))
              )}
            </View>

            {debt.status !== 'settled' ? (
              <View>
                <TextField label="Record a Payment" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" prefix={currencySymbol(currency)} placeholder="0.00" />
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <View style={styles.row}>
                  <Button title="Add Payment" onPress={handleRecordPayment} loading={saving} />
                </View>
              </View>
            ) : null}

            <Button title="Close" variant="secondary" onPress={onClose} disabled={saving} />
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
  summaryValue: { ...typography.title, color: colors.primary, textAlign: 'right', flexShrink: 1 },
  sectionTitle: { ...typography.title, color: colors.primary, marginBottom: spacing.xs },
  emptyText: { ...typography.bodySm, color: colors.onSurfaceVariant },
  paymentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.outlineVariant,
  },
  paymentDate: { ...typography.bodySm, color: colors.onSurfaceVariant },
  paymentAmount: { ...typography.title, color: colors.primary },
  error: { ...typography.bodySm, color: colors.error },
  row: { marginTop: spacing.xs },
});
