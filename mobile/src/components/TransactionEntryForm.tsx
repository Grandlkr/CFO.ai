import { MaterialIcons } from './icons/MaterialIcons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { currencySymbol, formatCurrency } from '../lib/format';
import { findExactMatch, normalizeName } from '../lib/inventoryMatch';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { InventoryItem, Service, TransactionType } from '../types';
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
  // The services catalog -- only read when isService, mirrors inventory's
  // role for an item business (name/price suggestions, see `suggestions`
  // below). Defaults to [] so any other, older call site is unaffected.
  services?: Service[];
  currency: string;
  // A service business has no inventory concept at all -- no matching, no
  // restock toggle, no "create this as an inventory item?" prompt upstream
  // in transactions/new.tsx. Defaults to false so any other, older call
  // site keeps today's item-business behavior.
  isService?: boolean;
  onChange: (patch: Partial<TransactionEntryValue>) => void;
  onRemove?: () => void;
}

export function TransactionEntryForm({ value, index, inventory, services = [], currency, isService, onChange, onRemove }: Props) {
  const exactMatch = useMemo(() => (isService ? null : findExactMatch(inventory, value.itemName)), [inventory, value.itemName, isService]);

  // Sliding indicator behind the Sale/Expense labels, same idea as wa's:
  // one element whose position IS the entire "which one is active" signal,
  // animated rather than an instant background swap. Measured in real
  // pixels (not a percentage transform) since that's the reliable way to
  // animate translateX with the RN Animated API across platforms.
  const [trackWidth, setTrackWidth] = useState(0);
  const indicatorX = useRef(new Animated.Value(0)).current;
  // trackWidth (from onLayout) is the row's OUTER width, including its own
  // 4px padding on each side -- the indicator's actual slot width is that
  // minus the padding, halved.
  const slotWidth = Math.max(0, trackWidth - 8) / 2;
  useEffect(() => {
    if (!slotWidth) return;
    Animated.timing(indicatorX, {
      toValue: value.type === 'sale' ? 0 : slotWidth,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [value.type, slotWidth, indicatorX]);

  // Same catalog-suggestion mechanism either way, just a different source
  // list -- inventory for an item business, services for a service one.
  const suggestions = useMemo(() => {
    const q = normalizeName(value.itemName);
    if (!q) return [];
    const source = isService ? services : inventory;
    return source.filter((i) => normalizeName(i.name).includes(q) && normalizeName(i.name) !== q).slice(0, 5);
  }, [inventory, services, value.itemName, isService]);

  // Expense's "restock" toggle defaults to on only when the typed name
  // already matches an inventory item — typing "Rent" stays a plain expense.
  useEffect(() => {
    if (isService) return;
    if (value.type === 'expense') onChange({ restock: Boolean(exactMatch) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exactMatch, value.type, isService]);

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

      <View style={styles.toggleRow} onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}>
        {slotWidth > 0 ? (
          <Animated.View
            style={[styles.toggleIndicator, { width: slotWidth, transform: [{ translateX: indicatorX }] }]}
          />
        ) : null}
        {(['sale', 'expense'] as TransactionType[]).map((t) => (
          <Pressable key={t} onPress={() => onChange({ type: t })} style={styles.toggleButton}>
            <Text style={[styles.toggleText, value.type === t && styles.toggleTextActive]}>{t === 'sale' ? 'Sale' : 'Expense'}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.field}>
        <TextField
          label={isService ? 'Service Name' : 'Item / Commodity Name'}
          value={value.itemName}
          onChangeText={(v) => onChange({ itemName: v })}
          placeholder={isService ? 'e.g. Haircut' : 'e.g. Rice (50kg bag)'}
        />
        {suggestions.length > 0 ? (
          <View style={styles.suggestions}>
            {suggestions.map((s) => (
              <Pressable
                key={s.id}
                onPress={() => {
                  // Prefill from the catalog's own logged price -- staying a
                  // plain, still-editable value so a one-off different price
                  // is just a normal edit, not fighting an auto-fill.
                  if (isService) {
                    const price = (s as Service).price;
                    onChange({ itemName: s.name, ...(price != null ? { unitPrice: String(price) } : {}) });
                    return;
                  }
                  // A Sale suggests the item's sell price, an Expense
                  // (restocking that item) suggests its cost price.
                  const item = s as InventoryItem;
                  const suggestedPrice = value.type === 'sale' ? item.sell_price : item.cost_price;
                  onChange({ itemName: item.name, ...(suggestedPrice != null ? { unitPrice: String(suggestedPrice) } : {}) });
                }}
                style={styles.suggestionRow}
              >
                <Text style={styles.suggestionText}>{s.name}</Text>
                <Text style={styles.suggestionSub}>{isService ? formatCurrency((s as Service).price, currency) : `${(s as InventoryItem).quantity} in stock`}</Text>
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
            prefix={currencySymbol(currency)}
            placeholder="0.00"
          />
        </View>
      </View>

      <View style={styles.totalRow}>
        <Text style={styles.totalLabel}>Total</Text>
        <Text style={styles.totalValue}>{formatCurrency(total, currency)}</Text>
      </View>

      {!isService && value.type === 'expense' ? (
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
  // No gap between the two buttons on purpose -- the indicator's width is
  // exactly half the track, so it lines up perfectly under whichever button
  // is active with no extra math for a gap to account for.
  toggleRow: { position: 'relative', flexDirection: 'row', backgroundColor: colors.surfaceContainerLowest, borderRadius: radius.full, padding: 4 },
  toggleIndicator: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainer,
  },
  toggleButton: { flex: 1, paddingVertical: spacing.sm + 2, borderRadius: radius.full, alignItems: 'center' },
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
