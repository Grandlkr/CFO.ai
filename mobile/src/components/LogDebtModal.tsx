import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { counterpartiesApi, debtsApi, transactionsApi } from '../lib/api';
import { currencySymbol } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Counterparty, DebtOrigin, DebtDirection, TransactionType } from '../types';
import { Button } from './Button';
import { TextField } from './TextField';
import { DateField } from './DateField';

interface Props {
  visible: boolean;
  businessId: string;
  currency: string;
  counterparties: Counterparty[];
  onClose: () => void;
  onCreated: () => void;
}

type DebtType = 'credit_sale' | 'credit_purchase' | 'loan';

const DEBT_TYPE_CONFIG: Record<DebtType, { label: string; placeholder: string; kind: Counterparty['kind']; amountLabel: string; title: string }> = {
  credit_sale: { label: 'Customer', placeholder: 'e.g. Musa', kind: 'customer', amountLabel: 'Amount', title: 'Credit Sale' },
  credit_purchase: { label: 'Supplier', placeholder: 'e.g. Bagega Rice Distributors', kind: 'supplier', amountLabel: 'Amount', title: 'Credit Purchase' },
  loan: { label: 'Lender', placeholder: 'e.g. First Bank', kind: 'lender', amountLabel: 'Amount Received', title: 'Loan' },
};

// See debts.py's own header comment for the design this mirrors: credit
// sale/purchase creates a transaction immediately (so Reports see it right
// away) and a linked debt that defers cash; a loan creates only the debt
// (disbursement isn't revenue/expense), no transaction until repaid.
export function LogDebtModal({ visible, businessId, currency, counterparties, onClose, onCreated }: Props) {
  const [debtType, setDebtType] = useState<DebtType>('credit_sale');
  const [counterpartyName, setCounterpartyName] = useState('');
  const [selectedCounterpartyId, setSelectedCounterpartyId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [totalRepayable, setTotalRepayable] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (visible) {
      setDebtType('credit_sale');
      setCounterpartyName('');
      setSelectedCounterpartyId(null);
      setAmount('');
      setTotalRepayable('');
      setDueDate('');
      setDescription('');
      setError(null);
    }
  }, [visible]);

  const cfg = DEBT_TYPE_CONFIG[debtType];

  const suggestions = useMemo(() => {
    if (!counterpartyName.trim()) return [];
    const lower = counterpartyName.toLowerCase();
    return counterparties.filter((c) => c.name.toLowerCase().includes(lower)).slice(0, 6);
  }, [counterpartyName, counterparties]);

  async function handleSubmit() {
    if (savingRef.current) return;
    const name = counterpartyName.trim();
    const amountNum = Number(amount) || 0;
    const totalNum = debtType === 'loan' ? Number(totalRepayable) || 0 : amountNum;
    if (!name) {
      setError('Enter who this is with.');
      return;
    }
    if (!amountNum || amountNum <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    if (debtType === 'loan' && (!totalNum || totalNum <= 0)) {
      setError('Enter the total you agreed to repay.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      let counterpartyId = selectedCounterpartyId;
      if (!counterpartyId) {
        const exact = counterparties.find((c) => c.name.toLowerCase() === name.toLowerCase());
        if (exact) {
          counterpartyId = exact.id;
        } else {
          const created = await counterpartiesApi.create(businessId, name, cfg.kind);
          counterpartyId = created[0].id;
        }
      }

      let linkedTransactionId: string | undefined;
      if (debtType !== 'loan') {
        const txType: TransactionType = debtType === 'credit_sale' ? 'sale' : 'expense';
        const txRows = await transactionsApi.create({
          business_id: businessId,
          type: txType,
          amount: amountNum,
          category: description.trim() || name,
          date: new Date().toISOString().slice(0, 10),
        });
        linkedTransactionId = txRows[0].id;
      }

      const direction: DebtDirection = debtType === 'credit_sale' ? 'receivable' : 'payable';
      const origin: DebtOrigin = debtType === 'loan' ? 'loan' : 'trade';
      await debtsApi.create({
        business_id: businessId,
        counterparty_id: counterpartyId as string,
        direction,
        origin,
        principal_amount: amountNum,
        total_repayable_amount: totalNum,
        linked_transaction_id: linkedTransactionId,
        due_date: dueDate || undefined,
        description: description.trim() || undefined,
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
            <Text style={styles.title}>Log a Debt</Text>

            <View style={styles.typeRow}>
              {(Object.keys(DEBT_TYPE_CONFIG) as DebtType[]).map((t) => (
                <Pressable key={t} onPress={() => setDebtType(t)} style={[styles.typeChip, debtType === t && styles.typeChipActive]}>
                  <Text style={[styles.typeChipText, debtType === t && styles.typeChipTextActive]} numberOfLines={1}>
                    {DEBT_TYPE_CONFIG[t].title}
                  </Text>
                </Pressable>
              ))}
            </View>

            <View>
              <TextField
                label={cfg.label}
                value={counterpartyName}
                onChangeText={(v) => {
                  setCounterpartyName(v);
                  setSelectedCounterpartyId(null);
                }}
                placeholder={cfg.placeholder}
              />
              {suggestions.length > 0 ? (
                <View style={styles.suggestions}>
                  {suggestions.map((c) => (
                    <Pressable
                      key={c.id}
                      style={styles.suggestionRow}
                      onPress={() => {
                        setCounterpartyName(c.name);
                        setSelectedCounterpartyId(c.id);
                      }}
                    >
                      <Text style={styles.suggestionText}>{c.name}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>

            <TextField label={cfg.amountLabel} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" prefix={currencySymbol(currency)} placeholder="0.00" />

            {debtType === 'loan' ? (
              <View style={styles.loanFields}>
                <TextField
                  label="Total You Agreed to Repay"
                  value={totalRepayable}
                  onChangeText={setTotalRepayable}
                  keyboardType="decimal-pad"
                  prefix={currencySymbol(currency)}
                  placeholder="0.00"
                />
                {/* Required, per the explicit agreement: never let this read
                    like the app computed interest -- say plainly it didn't. */}
                <Text style={styles.hint}>We don't calculate interest — enter the total you agreed to pay back, including any interest.</Text>
              </View>
            ) : null}

            <DateField label="Due Date (Optional)" value={dueDate} onChange={setDueDate} />
            <TextField label="Description (Optional)" value={description} onChangeText={setDescription} placeholder="What's this for?" />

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
  typeRow: { flexDirection: 'row', gap: spacing.xs },
  typeChip: { flex: 1, paddingVertical: spacing.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.outlineVariant, alignItems: 'center' },
  typeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  typeChipText: { ...typography.label, color: colors.primary },
  typeChipTextActive: { color: colors.onPrimary },
  suggestions: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: radius.md, marginTop: spacing.xs, overflow: 'hidden' },
  suggestionRow: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 2, borderBottomWidth: 1, borderBottomColor: colors.outlineVariant },
  suggestionText: { ...typography.body, color: colors.primary },
  loanFields: { gap: spacing.xs },
  hint: { ...typography.bodySm, color: colors.onSurfaceVariant },
  error: { ...typography.bodySm, color: colors.error },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexField: { flex: 1 },
});
