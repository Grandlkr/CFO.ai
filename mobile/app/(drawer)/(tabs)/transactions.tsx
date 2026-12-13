import { MaterialIcons } from '../../../src/components/icons/MaterialIcons';
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { DebtCard } from '../../../src/components/DebtCard';
import { DebtDetailModal } from '../../../src/components/DebtDetailModal';
import { EmptyState } from '../../../src/components/EmptyState';
import { LogDebtModal } from '../../../src/components/LogDebtModal';
import { LogRecurringScheduleModal } from '../../../src/components/LogRecurringScheduleModal';
import { OfflineBanner } from '../../../src/components/OfflineBanner';
import { RecurringScheduleCard } from '../../../src/components/RecurringScheduleCard';
import { RecurringScheduleDetailModal } from '../../../src/components/RecurringScheduleDetailModal';
import { TransactionCard } from '../../../src/components/TransactionCard';
import { useBusiness } from '../../../src/hooks/useBusiness';
import { useDebts } from '../../../src/hooks/useDebts';
import { useLedger } from '../../../src/hooks/useLedger';
import { counterpartiesApi } from '../../../src/lib/api';
import { formatDateGroup } from '../../../src/lib/format';
import { fuzzyIncludes } from '../../../src/lib/inventoryMatch';
import { colors, radius, spacing, typography } from '../../../src/lib/theme';
import type { Counterparty, RecurringSchedule, Transaction, TransactionType } from '../../../src/types';
import { useQuery } from '@tanstack/react-query';

type Row = { kind: 'header'; label: string } | { kind: 'tx'; tx: Transaction };
type TypeFilter = 'all' | TransactionType;
type ScreenMode = 'transactions' | 'creditBook';
type DirectionFilter = 'all' | 'receivable' | 'payable-trade' | 'loan' | 'recurring';

export default function TransactionsScreen() {
  const { profile } = useBusiness();
  const { transactions, refreshing, isOnline, lastSyncedAt, refresh } = useLedger();
  const { debts, schedules, invalidate: invalidateDebts } = useDebts();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  // The header ("My Book" / "Activity" tab label) never changes with this --
  // only the content below the mode switch swaps.
  const [mode, setMode] = useState<ScreenMode>('transactions');
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>('all');
  const [loggingDebt, setLoggingDebt] = useState(false);
  const [loggingSchedule, setLoggingSchedule] = useState(false);
  // An id, not the object itself -- so the detail modals always show the
  // live row from `debts`/`schedules` (updated after invalidation) rather
  // than a snapshot frozen at the moment the row was tapped.
  const [selectedDebtId, setSelectedDebtId] = useState<string | null>(null);
  const selectedDebt = useMemo(() => debts.find((d) => d.id === selectedDebtId) ?? null, [debts, selectedDebtId]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string | null>(null);
  const selectedSchedule = useMemo(() => schedules.find((s) => s.id === selectedScheduleId) ?? null, [schedules, selectedScheduleId]);

  const currency = profile?.currency ?? 'NGN';

  const counterpartiesQuery = useQuery({
    queryKey: ['counterparties', profile?.businessId],
    queryFn: () => counterpartiesApi.list(profile!.businessId),
    enabled: Boolean(profile?.businessId),
  });
  const counterparties: Counterparty[] = counterpartiesQuery.data ?? [];

  const creditBookRows = useMemo(() => {
    if (directionFilter === 'recurring') return [];
    const filtered = debts.filter((d) => {
      if (directionFilter === 'all') return true;
      if (directionFilter === 'loan') return d.origin === 'loan';
      if (directionFilter === 'payable-trade') return d.direction === 'payable' && d.origin !== 'loan';
      return d.direction === directionFilter;
    });
    return filtered.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [debts, directionFilter]);

  const scheduleRows = useMemo(
    () => schedules.slice().sort((a, b) => a.next_due_date.localeCompare(b.next_due_date)),
    [schedules]
  );
  // Only an open (not-yet-settled) loan has a meaningful repayment schedule
  // to set up -- see debts.py: a trade debt's settlement is a one-off
  // payment, not an installment plan.
  const openLoans = useMemo(() => debts.filter((d) => d.origin === 'loan' && d.status !== 'settled'), [debts]);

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

  const isCreditBook = mode === 'creditBook';

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Text style={styles.title}>My Book</Text>
        <View style={styles.headerRight}>
          <Pressable style={styles.iconButton} onPress={() => router.push('/invoices/new')}>
            <MaterialIcons name="request-quote" size={20} color={colors.primary} />
          </Pressable>
          <Pressable
            style={styles.addButton}
            onPress={() => {
              if (!isCreditBook) return router.push('/transactions/new');
              if (directionFilter === 'recurring') setLoggingSchedule(true);
              else setLoggingDebt(true);
            }}
          >
            <MaterialIcons name="add" size={22} color={colors.onPrimary} />
          </Pressable>
        </View>
      </View>

      {/* Mode switch: Transactions | Credit Book -- everything below swaps,
          the header above ("My Book" / the "Activity" tab label) never does. */}
      <View style={styles.modeRow}>
        <Pressable
          style={[styles.modeChip, !isCreditBook && styles.modeChipActive]}
          onPress={() => setMode('transactions')}
        >
          <Text style={[styles.modeChipText, !isCreditBook && styles.modeChipTextActive]}>Transactions</Text>
        </Pressable>
        <Pressable style={[styles.modeChip, isCreditBook && styles.modeChipActive]} onPress={() => setMode('creditBook')}>
          <Text style={[styles.modeChipText, isCreditBook && styles.modeChipTextActive]}>Credit Book</Text>
        </Pressable>
      </View>

      <View style={styles.filters}>
        {!isCreditBook ? (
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
        ) : null}
        <View style={styles.filterChipsRow}>
          {isCreditBook
            ? (['all', 'receivable', 'payable-trade', 'loan', 'recurring'] as DirectionFilter[]).map((f) => (
                <Pressable
                  key={f}
                  onPress={() => setDirectionFilter(f)}
                  style={[styles.filterChip, directionFilter === f && styles.filterChipActive]}
                >
                  <Text style={[styles.filterChipText, directionFilter === f && styles.filterChipTextActive]}>
                    {f === 'all'
                      ? 'All'
                      : f === 'receivable'
                        ? 'Receivables'
                        : f === 'payable-trade'
                          ? 'Payables'
                          : f === 'loan'
                            ? 'Loans'
                            : 'Recurring'}
                  </Text>
                </Pressable>
              ))
            : (['all', 'sale', 'expense'] as TypeFilter[]).map((f) => (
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
      ) : isCreditBook && directionFilter === 'recurring' ? (
        scheduleRows.length === 0 ? (
          <EmptyState
            icon="event-repeat"
            title="No recurring expenses logged"
            message="Log rent, subscriptions, or a loan repayment schedule to get reminders here and on your Dashboard."
            actionLabel="Log Recurring Expense"
            onAction={() => setLoggingSchedule(true)}
          />
        ) : (
          <FlatList
            data={scheduleRows}
            keyExtractor={(s) => s.id}
            contentContainerStyle={styles.list}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => refresh()} />}
            renderItem={({ item }) => (
              <RecurringScheduleCard schedule={item} currency={currency} onPress={() => setSelectedScheduleId(item.id)} />
            )}
          />
        )
      ) : isCreditBook ? (
        creditBookRows.length === 0 ? (
          <EmptyState
            icon="handshake"
            title="No credit or loans logged"
            message="Log a credit sale, a credit purchase, or a loan to start tracking what's owed."
            actionLabel="Log a Debt"
            onAction={() => setLoggingDebt(true)}
          />
        ) : (
          <FlatList
            data={creditBookRows}
            keyExtractor={(d) => d.id}
            contentContainerStyle={styles.list}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => refresh()} />}
            renderItem={({ item }) => <DebtCard debt={item} currency={currency} onPress={() => setSelectedDebtId(item.id)} />}
          />
        )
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

      {profile ? (
        <LogDebtModal
          visible={loggingDebt}
          businessId={profile.businessId}
          currency={currency}
          counterparties={counterparties}
          onClose={() => setLoggingDebt(false)}
          onCreated={() => {
            invalidateDebts();
            counterpartiesQuery.refetch();
          }}
        />
      ) : null}
      <DebtDetailModal
        visible={selectedDebtId !== null}
        debt={selectedDebt}
        currency={currency}
        onClose={() => setSelectedDebtId(null)}
        onPaymentRecorded={() => invalidateDebts()}
      />

      {profile ? (
        <LogRecurringScheduleModal
          visible={loggingSchedule}
          businessId={profile.businessId}
          currency={currency}
          openLoans={openLoans}
          onClose={() => setLoggingSchedule(false)}
          onCreated={() => invalidateDebts()}
        />
      ) : null}
      <RecurringScheduleDetailModal
        visible={selectedScheduleId !== null}
        schedule={selectedSchedule}
        currency={currency}
        onClose={() => setSelectedScheduleId(null)}
        onChanged={() => invalidateDebts()}
      />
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
  modeRow: {
    flexDirection: 'row',
    gap: spacing.xs,
    marginHorizontal: spacing.md,
    marginTop: spacing.sm,
    padding: 3,
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  modeChip: { flex: 1, paddingVertical: spacing.sm - 2, borderRadius: radius.full, alignItems: 'center' },
  modeChipActive: { backgroundColor: colors.surfaceContainerLowest },
  modeChipText: { ...typography.title, color: colors.onSurfaceVariant },
  modeChipTextActive: { color: colors.primary },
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
