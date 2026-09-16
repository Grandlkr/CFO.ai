import { MaterialIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { EmptyState } from '../../../src/components/EmptyState';
import { OfflineBanner } from '../../../src/components/OfflineBanner';
import { TransactionCard } from '../../../src/components/TransactionCard';
import { useBusiness } from '../../../src/hooks/useBusiness';
import { useLedger } from '../../../src/hooks/useLedger';
import { formatDateGroup } from '../../../src/lib/format';
import { fuzzyIncludes } from '../../../src/lib/inventoryMatch';
import { colors, radius, spacing, typography } from '../../../src/lib/theme';
import type { Transaction, TransactionType } from '../../../src/types';

type Row = { kind: 'header'; label: string } | { kind: 'tx'; tx: Transaction };
type TypeFilter = 'all' | TransactionType;

export default function TransactionsScreen() {
  const { profile } = useBusiness();
  const { transactions, refreshing, isOnline, lastSyncedAt, refresh } = useLedger();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');

  const currency = profile?.currency ?? 'NGN';

  const rows = useMemo<Row[]>(() => {
    const filtered = transactions
      .filter((t) => (typeFilter === 'all' ? true : t.type === typeFilter))
      .filter((t) => (search.trim() ? fuzzyIncludes(t.category, search) : true))
      .sort((a, b) => b.date.localeCompare(a.date));

    const out: Row[] = [];
    let lastGroup = '';
    for (const tx of filtered) {
      const group = formatDateGroup(tx.date);
      if (group !== lastGroup) {
        out.push({ kind: 'header', label: group });
        lastGroup = group;
      }
      out.push({ kind: 'tx', tx });
    }
    return out;
  }, [transactions, typeFilter, search]);

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Text style={styles.title}>My Book</Text>
        <View style={styles.headerRight}>
          <Pressable style={styles.iconButton} onPress={() => router.push('/invoices/new')}>
            <MaterialIcons name="request-quote" size={20} color={colors.primary} />
          </Pressable>
          <Pressable style={styles.addButton} onPress={() => router.push('/transactions/new')}>
            <MaterialIcons name="add" size={22} color={colors.onPrimary} />
          </Pressable>
        </View>
      </View>

      <View style={styles.filters}>
        <View style={styles.searchBox}>
          <MaterialIcons name="search" size={18} color={colors.onSurfaceVariant} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search item... (typos okay)"
            placeholderTextColor={colors.onSurfaceVariant}
            value={search}
            onChangeText={setSearch}
          />
        </View>
        <View style={styles.filterChipsRow}>
          {(['all', 'sale', 'expense'] as TypeFilter[]).map((f) => (
            <Pressable
              key={f}
              onPress={() => setTypeFilter(f)}
              style={[styles.filterChip, typeFilter === f && styles.filterChipActive]}
            >
              <Text style={[styles.filterChipText, typeFilter === f && styles.filterChipTextActive]}>
                {f === 'all' ? 'All' : f === 'sale' ? 'Sales' : 'Expenses'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {!isOnline ? (
        <View style={styles.bannerWrap}>
          <OfflineBanner lastSyncedAt={lastSyncedAt} />
        </View>
      ) : null}

      {!profile ? (
        <EmptyState icon="storefront" title="Add your first business" message="Switch or add a business to start logging sales and expenses." />
      ) : transactions.length === 0 ? (
        <EmptyState
          icon="receipt-long"
          title="No transactions yet"
          message="Start your business journey by recording your first sale or expense."
          actionLabel="Record First Entry"
          onAction={() => router.push('/transactions/new')}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(row, i) => (row.kind === 'header' ? `h-${row.label}-${i}` : row.tx.id)}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => refresh()} />}
          renderItem={({ item }) =>
            item.kind === 'header' ? (
              <Text style={styles.groupLabel}>{item.label}</Text>
            ) : (
              <TransactionCard transaction={item.tx} currency={currency} />
            )
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.outlineVariant,
  },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { ...typography.headlineSm, color: colors.primary },
  addButton: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filters: { gap: spacing.sm, padding: spacing.md },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    width: '100%',
  },
  searchInput: { ...typography.body, color: colors.onSurface, flex: 1, paddingVertical: spacing.sm },
  filterChipsRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  filterChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  filterChipText: { ...typography.label, color: colors.onSurfaceVariant },
  filterChipTextActive: { color: colors.onPrimary },
  bannerWrap: { paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  list: { padding: spacing.md, paddingBottom: spacing.xl * 2 },
  groupLabel: { ...typography.label, color: colors.onSurfaceVariant, textTransform: 'uppercase', marginVertical: spacing.sm },
});
