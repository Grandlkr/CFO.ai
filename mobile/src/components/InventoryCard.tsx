import { MaterialIcons } from '@expo/vector-icons';
import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatCurrency } from '../lib/format';
import { isLowStock } from '../lib/inventoryMatch';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { InventoryItem } from '../types';
import { Card } from './Card';

interface Props {
  item: InventoryItem;
  currency: string;
  onPress?: () => void;
}

export function InventoryCard({ item, currency, onPress }: Props) {
  const lowStock = isLowStock(item);
  return (
    <Pressable onPress={onPress} disabled={!onPress}>
      <Card style={[styles.card, lowStock && styles.lowStockCard]}>
        <View style={styles.row}>
          <View style={styles.left}>
            {item.image_url ? (
              <Image source={{ uri: item.image_url }} style={styles.thumb} />
            ) : (
              <View style={styles.thumbPlaceholder}>
                <MaterialIcons name="inventory-2" size={20} color={colors.onSurfaceVariant} />
              </View>
            )}
            <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
            {lowStock ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>Low Stock</Text>
              </View>
            ) : null}
          </View>
          <Text style={styles.qty}>QTY: {String(item.quantity).padStart(2, '0')}</Text>
        </View>
        <View style={styles.footer}>
          <View>
            <Text style={styles.label}>Cost Price (per unit)</Text>
            <Text style={styles.value}>{formatCurrency(item.cost_price, currency)}</Text>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.label}>Sell Price (per unit)</Text>
            <Text style={styles.value}>{formatCurrency(item.sell_price, currency)}</Text>
          </View>
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.sm, gap: spacing.sm },
  lowStockCard: { borderColor: colors.errorContainer },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  left: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1, minWidth: 0 },
  thumb: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.surfaceContainer },
  thumbPlaceholder: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { ...typography.title, color: colors.primary, flexShrink: 1 },
  qty: { ...typography.mono, color: colors.primary },
  badge: { backgroundColor: colors.errorContainer, borderRadius: radius.full, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  badgeText: { ...typography.label, color: colors.error },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: colors.outlineVariant,
    paddingTop: spacing.sm,
  },
  label: { ...typography.label, color: colors.onSurfaceVariant },
  value: { ...typography.body, color: colors.primary },
});
