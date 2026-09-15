import { MaterialIcons } from '@expo/vector-icons';
import React, { useEffect, useMemo } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { formatCurrency } from '../lib/format';
import { findExactMatch, normalizeName } from '../lib/inventoryMatch';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { InventoryItem, TransactionType } from '../types';
import { TextField } from './TextField';

export interface TransactionEntryValue {
  id: string;
  type: TransactionType;
  itemName: string;
  quantity: string;
  unitPrice: string;
  note: string;
  restock: boolean;
}

export function emptyTransactionEntry(): TransactionEntryValue {
  return {
    id: `entry-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type: 'sale',
    itemName: '',
    quantity: '',
    unitPrice: '',
    note: '',
    restock: false,
  };
}

interface Props {
  value: TransactionEntryValue;
  index: number;
  inventory: InventoryItem[];
  currency: string;
  onChange: (patch: Partial<TransactionEntryValue>) => void;
  onRemove?: () => void;
}

export function TransactionEntryForm({ value, index, inventory, currency, onChange, onRemove }: Props) {
  const exactMatch = useMemo(() => findExactMatch(inventory, value.itemName), [inventory, value.itemName]);

  const suggestions = useMemo(() => {
    const q = normalizeName(value.itemName);
    if (!q) return [];
    return inventory.filter((i) => normalizeName(i.name).includes(q) && normalizeName(i.name) !== q).slice(0, 5);
  }, [inventory, value.itemName]);

  // Expense's "restock" toggle defaults to on only when the typed name
  // already matches an inventory item — typing "Rent" stays a plain expense.
  useEffect(() => {
    if (value.type === 'expense') onChange({ restock: Boolean(exactMatch) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exactMatch, value.type]);

  const qtyNum = Number(value.quantity);
  const priceNum = Number(value.unitPrice);
  const total = Number.isFinite(qtyNum) && Number.isFinite(priceNum) ? qtyNum * priceNum : 0;

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.entryLabel}>Entry {index + 1}</Text>
        {onRemove ? (
          <Pressable onPress={onRemove} hitSlop={8}>
            <MaterialIcons name="delete-outline" size={20} color={colors.error} />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.toggleRow}>
        {(['sale', 'expense'] as TransactionType[]).map((t) => (
          <Pressable key={t} onPress={() => onChange({ type: t })} style={[styles.toggleButton, value.type === t && styles.toggleButtonActive]}>
            <Text style={[styles.toggleText, value.type === t && styles.toggleTextActive]}>{t === 'sale' ? 'Sale' : 'Expense'}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.field}>
        <TextField
          label="Item / Commodity Name"
          value={value.itemName}
          onChangeText={(v) => onChange({ itemName: v })}
          placeholder="e.g. Rice (50kg bag)"
        />
        {suggestions.length > 0 ? (
          <View style={styles.suggestions}>
            {suggestions.map((s) => (
              <Pressable key={s.id} onPress={() => onChange({ itemName: s.name })} style={styles.suggestionRow}>
                <Text style={styles.suggestionText}>{s.name}</Text>
                <Text style={styles.suggestionSub}>{s.quantity} in stock</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      <View style={styles.row}>
        <View style={styles.flexField}>
          <TextField label="Quantity" value={value.quantity} onChangeText={(v) => onChange({ quantity: v })} keyboardType="numeric" placeholder="0" />
        </View>
        <View style={styles.flexField}>
          <TextField
            label="Unit Price"
            value={value.unitPrice}
            onChangeText={(v) => onChange({ unitPrice: v })}
            keyboardType="decimal-pad"
            prefix={currency}
            placeholder="0.00"
          />
        </View>
      </View>

      <View style={styles.totalRow}>
        <Text style={styles.totalLabel}>Total</Text>
        <Text style={styles.totalValue}>{formatCurrency(total, currency)}</Text>
      </View>

      {value.type === 'expense' ? (
        <View style={styles.restockRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.restockLabel}>Restock inventory</Text>
            <Text style={styles.restockHint}>
              {exactMatch
                ? `On — this will add ${value.quantity || '0'} to "${exactMatch.name}"'s stock.`
                : "Off — this is a plain expense with no stock effect. Turn on if it's a purchase of goods."}
            </Text>
          </View>
          <Switch value={value.restock} onValueChange={(v) => onChange({ restock: v })} trackColor={{ true: colors.primary }} />
        </View>
      ) : null}

      <TextField label="Note (Optional)" value={value.note} onChangeText={(v) => onChange({ note: v })} placeholder="What was this for?" multiline />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.md,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  entryLabel: { ...typography.label, color: colors.onSurfaceVariant, textTransform: 'uppercase' },
  toggleRow: { flexDirection: 'row', gap: spacing.xs, backgroundColor: colors.surfaceContainerLowest, borderRadius: radius.full, padding: 4 },
  toggleButton: { flex: 1, paddingVertical: spacing.sm + 2, borderRadius: radius.full, alignItems: 'center' },
  toggleButtonActive: { backgroundColor: colors.surfaceContainer },
  toggleText: { ...typography.title, color: colors.onSurfaceVariant },
  toggleTextActive: { color: colors.primary },
  field: { gap: spacing.xs },
  suggestions: { borderWidth: 1, borderColor: colors.outlineVariant, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.surfaceContainerLowest },
  suggestionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.outlineVariant,
  },
  suggestionText: { ...typography.body, color: colors.primary },
  suggestionSub: { ...typography.bodySm, color: colors.onSurfaceVariant },
  row: { flexDirection: 'row', gap: spacing.md },
  flexField: { flex: 1, minWidth: 0 },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  totalLabel: { ...typography.title, color: colors.primary },
  totalValue: { ...typography.headlineSm, color: colors.primary },
  restockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surfaceContainerLowest,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  restockLabel: { ...typography.title, color: colors.primary },
  restockHint: { ...typography.bodySm, color: colors.onSurfaceVariant, marginTop: 2 },
});
