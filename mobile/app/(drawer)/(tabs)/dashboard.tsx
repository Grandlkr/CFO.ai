import { MaterialIcons } from '../../../src/components/icons/MaterialIcons';
import { router } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { ImageBackground, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { BackgroundPattern } from '../../../src/components/BackgroundPattern';
import { Card } from '../../../src/components/Card';
import { EmptyState } from '../../../src/components/EmptyState';
import { InsightCard } from '../../../src/components/InsightCard';
import { LeafAccent } from '../../../src/components/LeafAccent';
import { OfflineBanner } from '../../../src/components/OfflineBanner';
import { StatCard } from '../../../src/components/StatCard';
import { useBusiness } from '../../../src/hooks/useBusiness';
import { formatCurrency, formatCurrencyCollapsed } from '../../../src/lib/format';
import { isLowStock } from '../../../src/lib/inventoryMatch';
import { pickOwoSaying } from '../../../src/lib/sayings';
import { colors, radius, spacing, typography } from '../../../src/lib/theme';
import { useLedger } from '../../../src/hooks/useLedger';
import { useInsight } from '../../../src/hooks/useInsight';
import { useProfile } from '../../../src/hooks/useProfile';
import { useDebts } from '../../../src/hooks/useDebts';
import { buildDueSoonItems } from '../../../src/lib/dueSoon';

function isSameMonth(d: Date, ref: Date): boolean {
  return d.getMonth() === ref.getMonth() && d.getFullYear() === ref.getFullYear();
}

// Real month-over-month % change, formatted -- undefined (not "+0.0%") when
// there's no prior-month activity to compare against, so a brand-new
// business never sees a misleading number. Mirrors wa's Dashboard.html
// dashDeltaChip logic exactly (same "only show once last month had real
// activity" guard).
function monthDelta(thisMonth: number, lastMonth: number, hadLastMonthActivity: boolean): { text: string; up: boolean } | undefined {
  if (!hadLastMonthActivity || lastMonth === 0) return undefined;
  const pct = ((thisMonth - lastMonth) / Math.abs(lastMonth)) * 100;
  const up = pct >= 0;
  return { text: `${up ? '+' : ''}${pct.toFixed(1)}% vs last month`, up };
}

export default function DashboardScreen() {
  const { profile, businesses, activeBusinessId } = useBusiness();
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) ?? null;
  const isService = activeBusiness?.business_type === 'service';
  const { firstName } = useProfile();
  const { transactions, inventory, refreshing, isOnline, lastSyncedAt, refresh } = useLedger();
  const { debts, schedules } = useDebts();
  const insight = useInsight(transactions, inventory);
  const { width } = useWindowDimensions();
  // Picked once per mount (not per render/refresh) -- same "one at random
  // per page load" behavior as owo-sayings.js's pickOwoSaying() on web.
  const [saying] = useState(() => pickOwoSaying());
  const [balanceHidden, setBalanceHidden] = useState(false);

  const currency = profile?.currency ?? 'NGN';

  const stats = useMemo(() => {
    const totalSales = transactions.filter((t) => t.type === 'sale').reduce((s, t) => s + t.amount, 0);
    const totalExpenses = transactions.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);

    // Trade credit defers cash until collected/paid; a loan's principal
    // lands in cash immediately at disbursement (no transaction created for
    // it, so it's not in totalSales/totalExpenses above) -- see debts.py's
    // own header comment for the full reasoning this mirrors.
    const outstandingReceivables = debts
      .filter((d) => d.direction === 'receivable' && d.status !== 'settled')
      .reduce((s, d) => s + d.outstanding, 0);
    const outstandingTradePayables = debts
      .filter((d) => d.direction === 'payable' && d.origin !== 'loan' && d.status !== 'settled')
      .reduce((s, d) => s + d.outstanding, 0);
    const outstandingLoanPayables = debts
      .filter((d) => d.origin === 'loan' && d.status !== 'settled')
      .reduce((s, d) => s + d.outstanding, 0);
    const loanPrincipalReceived = debts.filter((d) => d.origin === 'loan').reduce((s, d) => s + d.principal_amount, 0);
    // "You Owe" combines trade payables and loans -- both are money this
    // business owes, regardless of origin; Due Soon and the Credit Book
    // screen are where the origin distinction actually matters.
    const totalOutstandingPayable = outstandingTradePayables + outstandingLoanPayables;

    const balance =
      (profile?.openingBalance ?? 0) +
      totalSales -
      totalExpenses -
      outstandingReceivables +
      outstandingTradePayables +
      loanPrincipalReceived;

    const now = new Date();
    const lastMonthRef = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const monthTx = transactions.filter((t) => isSameMonth(new Date(t.date), now));
    const lastMonthTx = transactions.filter((t) => isSameMonth(new Date(t.date), lastMonthRef));
    const monthIncome = monthTx.filter((t) => t.type === 'sale').reduce((s, t) => s + t.amount, 0);
    const monthExpense = monthTx.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    const lastMonthIncome = lastMonthTx.filter((t) => t.type === 'sale').reduce((s, t) => s + t.amount, 0);
    const lastMonthExpense = lastMonthTx.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    const lastMonthNet = lastMonthTx.reduce((s, t) => s + (t.type === 'sale' ? t.amount : -t.amount), 0);
    const thisMonthNet = monthIncome - monthExpense;

    // Last 7 calendar days' per-day totals, oldest first -- real data for
    // each stat card's sparkline, not a fabricated shape.
    const dayKey = (d: Date) => d.toISOString().slice(0, 10);
    const last7Days: string[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      last7Days.push(dayKey(d));
    }
    const salesTrend = last7Days.map((key) =>
      transactions.filter((t) => t.type === 'sale' && t.date.slice(0, 10) === key).reduce((s, t) => s + t.amount, 0)
    );
    const expenseTrend = last7Days.map((key) =>
      transactions.filter((t) => t.type === 'expense' && t.date.slice(0, 10) === key).reduce((s, t) => s + t.amount, 0)
    );

    const lowStock = isService ? [] : inventory.filter(isLowStock);
    const dueSoon = buildDueSoonItems(debts, schedules);

    return {
      balance,
      monthIncome,
      monthExpense,
      lowStock,
      outstandingReceivables,
      totalOutstandingPayable,
      dueSoon,
      balanceDelta: monthDelta(thisMonthNet, lastMonthNet, lastMonthTx.length > 0),
      salesDelta: monthDelta(monthIncome, lastMonthIncome, lastMonthTx.length > 0),
      expenseDelta: monthDelta(monthExpense, lastMonthExpense, lastMonthTx.length > 0),
      salesTrend,
      expenseTrend,
    };
  }, [transactions, inventory, profile, debts, schedules, isService]);

  // Mirrors wa's Dashboard.html: an opening balance alone (no transactions/
  // inventory yet) still counts as "something to show" -- the balance card
  // renders with that figure -- rather than falling into the empty state. A
  // loan with no repayments yet is the same case for debts -- disbursal
  // alone never creates a transaction (see debts.py).
  const isEmpty = transactions.length === 0 && inventory.length === 0 && debts.length === 0 && !profile?.openingBalance;

  // Side-by-side (balance figure + quote, divided by a rule) once there's
  // genuinely enough width for both without cramping -- stacked below it
  // otherwise, same reasoning as wa's lg-breakpoint treatment of this exact
  // card.
  const balanceRow = width >= 480;

  return (
    <View style={styles.flex}>
      <BackgroundPattern />
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.container}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => refresh()} />}
      >
        <Text style={styles.welcome}>{firstName ? `Welcome back, ${firstName}` : 'Welcome back'}</Text>
        <Text style={styles.subtitle}>Here's how your business is performing this month.</Text>

        {!isOnline ? <OfflineBanner lastSyncedAt={lastSyncedAt} /> : null}

        {!profile ? (
          <EmptyState
            icon="storefront"
            title="Add your first business"
            message="Swipe from the left edge, or tap your name above, to add a business and start tracking it."
          />
        ) : isEmpty ? (
          <EmptyState
            icon="storefront"
            title="Let's log your first entry"
            message="Once you record a Sale or Expense, your balance, activity, and reports will show up here."
            actionLabel="Add a Transaction"
            onAction={() => router.push('/transactions/new')}
          />
        ) : (
          <>
            <View style={styles.balanceCard}>
              <ImageBackground
                source={require('../../../assets/images/pattern.png')}
                resizeMode="repeat"
                style={[StyleSheet.absoluteFill, styles.balanceTile]}
              />
              <LeafAccent size={84} style={styles.balanceLeaf} />
              <View style={[styles.balanceInner, balanceRow && styles.balanceInnerRow]}>
                <View style={balanceRow ? styles.balanceMain : undefined}>
                  <View style={styles.balanceHeader}>
                    <Text style={styles.balanceLabel}>Current Balance</Text>
                    <Pressable onPress={() => setBalanceHidden((v) => !v)} hitSlop={8}>
                      <MaterialIcons name={balanceHidden ? 'visibility-off' : 'visibility'} size={18} color={colors.onPrimary} />
                    </Pressable>
                  </View>
                  <Text style={styles.balanceValue}>
                    {balanceHidden ? '••••••' : formatCurrencyCollapsed(stats.balance, currency)}
                  </Text>
                  {stats.balanceDelta ? (
                    <View style={styles.deltaChip}>
                      <MaterialIcons
                        name={stats.balanceDelta.up ? 'trending-up' : 'trending-down'}
                        size={14}
                        color={stats.balanceDelta.up ? colors.tertiaryContainer : colors.errorContainer}
                      />
                      <Text
                        style={[
                          styles.deltaChipText,
                          { color: stats.balanceDelta.up ? colors.tertiaryContainer : colors.errorContainer },
                        ]}
                      >
                        {stats.balanceDelta.text}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {saying ? (
                  <View style={[styles.sayingWrap, balanceRow && styles.sayingWrapRow]}>
                    <Text style={styles.saying}>{saying}</Text>
                  </View>
                ) : null}
              </View>
            </View>

            <View style={styles.statsRow}>
              <StatCard
                label="Sales (this month)"
                value={formatCurrency(stats.monthIncome, currency)}
                icon="arrow-downward"
                tone="positive"
                delta={stats.salesDelta?.text}
                trend={stats.salesTrend}
              />
              <StatCard
                label="Expenses (this month)"
                value={formatCurrency(stats.monthExpense, currency)}
                icon="arrow-upward"
                tone="negative"
                delta={stats.expenseDelta?.text}
                trend={stats.expenseTrend}
              />
            </View>

            {stats.outstandingReceivables > 0 || stats.totalOutstandingPayable > 0 ? (
              <View style={styles.statsRow}>
                <StatCard
                  label="Owed to You"
                  value={formatCurrency(stats.outstandingReceivables, currency)}
                  icon="call-received"
                  tone="positive"
                />
                <StatCard
                  label="You Owe"
                  value={formatCurrency(stats.totalOutstandingPayable, currency)}
                  icon="call-made"
                  tone="negative"
                />
              </View>
            ) : null}

            <InsightCard
              insight={insight.insight}
              loading={insight.loading}
              error={insight.error}
              hasData={insight.hasData}
              onRefresh={insight.refresh}
            />

            {stats.dueSoon.length > 0 ? (
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="schedule" size={18} color={colors.primary} />
                  <Text style={styles.sectionTitle}>Due Soon</Text>
                </View>
                {stats.dueSoon.slice(0, 4).map((item) => (
                  <Card key={item.key} style={styles.lowStockRow}>
                    <View>
                      <Text style={styles.itemName}>{item.label}</Text>
                      <Text style={[styles.itemSub, !item.isOverdue && styles.itemSubNeutral]}>
                        {item.isOverdue ? 'Overdue — ' : 'Due '}
                        {formatCurrency(item.amount, currency)}
                      </Text>
                    </View>
                  </Card>
                ))}
              </View>
            ) : null}

            {stats.lowStock.length > 0 ? (
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <MaterialIcons name="warning" size={18} color={colors.error} />
                  <Text style={styles.sectionTitle}>Low Stock Alerts</Text>
                </View>
                {stats.lowStock.slice(0, 4).map((item) => (
                  <Card key={item.id} style={styles.lowStockRow}>
                    <View>
                      <Text style={styles.itemName}>{item.name}</Text>
                      <Text style={styles.itemSub}>Only {item.quantity} left</Text>
                    </View>
                  </Card>
                ))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  container: { padding: spacing.md, gap: spacing.lg, paddingBottom: spacing.xl * 2 },
  welcome: { ...typography.headlineSm, color: colors.primary, fontWeight: '700', fontSize: 26 },
  subtitle: { ...typography.body, color: colors.onSurfaceVariant, marginTop: -spacing.sm },
  title: { ...typography.headline, color: colors.primary },
  balanceCard: {
    backgroundColor: colors.primary,
    borderRadius: radius.xl,
    padding: spacing.lg,
    overflow: 'hidden',
  },
  // Anchored to the top-right corner (like the reference), not stretched
  // full-bleed -- the source image is a tall portrait graphic, so covering
  // the whole (wider-than-tall) card would crop most of it away.
  balanceTile: { opacity: 0.15 },
  balanceLeaf: { position: 'absolute', bottom: -16, right: -12, opacity: 0.9 },
  balanceInner: { gap: spacing.md },
  balanceInnerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  balanceMain: { flex: 1, minWidth: 0 },
  balanceHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  balanceLabel: { ...typography.label, color: colors.onPrimaryContainer, textTransform: 'uppercase' },
  balanceValue: { ...typography.display, color: colors.onPrimary },
  deltaChip: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.xs },
  deltaChipText: { ...typography.bodySm },
  sayingWrap: { marginTop: spacing.xs },
  sayingWrapRow: {
    flex: 1,
    minWidth: 0,
    maxWidth: 220,
    marginTop: 0,
    marginLeft: spacing.lg,
    paddingLeft: spacing.lg,
    borderLeftWidth: 1,
    borderLeftColor: 'rgba(255,255,255,0.15)',
  },
  saying: { ...typography.bodySm, color: colors.onPrimary, opacity: 0.5, fontStyle: 'italic' },
  statsRow: { flexDirection: 'row', gap: spacing.md },
  section: { gap: spacing.sm },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  sectionTitle: { ...typography.title, color: colors.primary },
  lowStockRow: { marginBottom: 0 },
  itemName: { ...typography.body, color: colors.primary },
  itemSub: { ...typography.bodySm, color: colors.error },
  itemSubNeutral: { color: colors.onSurfaceVariant },
});
