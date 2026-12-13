import { MaterialIcons } from './icons/MaterialIcons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatCurrency, shortTransactionId } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Transaction } from '../types';
import { decodeNote } from '../lib/txNote';
import { Card } from './Card';

interface Props {
  transaction: Transaction;
  currency: string;
  onPress?: () => void;
}

// Fixed-height row (CARD_HEIGHT below) regardless of content -- qty and note
// used to be separate lines that made cards with more detail taller than
// plain ones, breaking the list's rhythm. They're combined into one
// truncated sub-line instead, and that line's slot is always reserved
// (rendered even when empty) so every card lines up the same.
const CARD_HEIGHT = 72;

export function TransactionCard({ transaction, currency, onPress }: Props) {
  const isSale = transaction.type === 'sale';
  const { quantity, userNote } = decodeNote(transaction.note);
  // logged_by joins the same reserved sub-line as qty/note (never its own
  // line) -- it's only ever present on a co-owned business, and adding a
  // whole extra line just for that would break every card's fixed height
  // the moment a second member shows up.
  const subText = [
    quantity != null ? `Qty: ${quantity}` : null,
    userNote,
    transaction.logged_by ? `by ${transaction.logged_by}` : null,
    transaction.edited_by_name ? `edited by ${transaction.edited_by_name}` : null,
    shortTransactionId(transaction.id),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable onPress={onPress} disabled={!onPress}>
      <Card style={styles.card}>
        <View style={styles.row}>
          <View style={styles.left}>
            <View style={[styles.iconWrap, { backgroundColor: isSale ? colors.tertiaryContainer : colors.errorContainer }]}>
              <MaterialIcons
                name={isSale ? 'arrow-downward' : 'arrow-upward'}
                size={18}
                color={isSale ? colors.onTertiaryContainer : colors.error}
              />
            </View>
            <View style={styles.info}>
              <Text style={styles.name} numberOfLines={1}>{transaction.category}</Text>
              <Text style={[styles.sub, !subText && styles.subEmpty]} numberOfLines={1}>{subText || ' '}</Text>
            </View>
          </View>
          <View style={styles.right}>
            <Text style={[styles.amount, { color: isSale ? colors.onTertiaryContainer : colors.error }]} numberOfLines={1}>
              {isSale ? '+' : '-'}
              {formatCurrency(transaction.amount, currency)}
            </Text>
            <Text style={styles.date}>{transaction.date}</Text>
          </View>
        </View>
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.sm, height: CARD_HEIGHT, justifyContent: 'center' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  left: { flexDirection: 'row', gap: spacing.sm, flex: 1, alignItems: 'center', minWidth: 0 },
  iconWrap: { width: 36, height: 36, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  info: { flex: 1, gap: 2, minWidth: 0 },
  name: { ...typography.title, color: colors.primary },
  sub: { ...typography.bodySm, color: colors.onSurfaceVariant },
  subEmpty: { opacity: 0 },
  right: { alignItems: 'flex-end', flexShrink: 0, marginLeft: spacing.sm },
  amount: { ...typography.headlineSm },
  date: { ...typography.label, color: colors.onSurfaceVariant },
});
