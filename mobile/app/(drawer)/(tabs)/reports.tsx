import { MaterialIcons } from '../../../src/components/icons/MaterialIcons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Card } from '../../../src/components/Card';
import { DateField } from '../../../src/components/DateField';
import { EmptyState } from '../../../src/components/EmptyState';
import { OfflineBanner } from '../../../src/components/OfflineBanner';
import { useBusiness } from '../../../src/hooks/useBusiness';
import { useLedger } from '../../../src/hooks/useLedger';
import { reportsApi } from '../../../src/lib/api';
import { formatCurrency } from '../../../src/lib/format';
import { findExactMatch } from '../../../src/lib/inventoryMatch';
import { notifyReportReady } from '../../../src/lib/notify';
import { colors, radius, spacing, typography } from '../../../src/lib/theme';
import { decodeNote } from '../../../src/lib/txNote';
import { useToastStore } from '../../../src/store/toastStore';
import type { InventoryItem, ReportHistoryEntry, TopItemEntry } from '../../../src/types';

type Period = 'weekly' | 'monthly' | 'quarterly' | 'custom';

const PERIOD_OPTIONS: { value: Period; label: string }[] = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'custom', label: 'Custom range…' },
];

function startOfWeek(d: Date): Date {
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = (day === 0 ? -6 : 1) - day; // back up to Monday
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + diff);
}

function isoDate(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function fromIso(v: string): Date {
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

// {start, end} Date objects (day-granularity, inclusive) for whichever
// period is selected -- the single source of truth for filtering, headings,
// and the logged report's period_start/period_end, so they can't disagree.
// null only for 'custom' before both dates have been picked.
function getPeriodBounds(period: Period, customStart: string, customEnd: string): { start: Date; end: Date } | null {
  if (period === 'custom') {
    return customStart && customEnd ? { start: fromIso(customStart), end: fromIso(customEnd) } : null;
  }
  const now = new Date();
  if (period === 'weekly') {
    const start = startOfWeek(now);
    return { start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6) };
  }
  if (period === 'quarterly') {
    const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
    return { start: new Date(now.getFullYear(), qStartMonth, 1), end: new Date(now.getFullYear(), qStartMonth + 3, 0) };
  }
  return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: new Date(now.getFullYear(), now.getMonth() + 1, 0) };
}

function isInPeriod(dateIso: string, bounds: { start: Date; end: Date } | null): boolean {
  if (!bounds) return false;
  const d = new Date(dateIso);
  const dOnly = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return dOnly >= bounds.start && dOnly <= bounds.end;
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function periodHeading(period: Period, bounds: { start: Date; end: Date } | null): string {
  if (period === 'weekly') return 'This Week';
  if (period === 'monthly') return 'This Month';
  if (period === 'quarterly') return 'This Quarter';
  return bounds ? `${fmtDate(bounds.start)} – ${fmtDate(bounds.end)}` : 'Custom Range';
}

// Mirrors chatlogic.compute_top_items exactly -- same grouping-by-category,
// same "only an item business with a resolvable inventory cost_price gets
// cost/margin, never faked otherwise" rule. Plain exact-name match, not the
// full ambiguous-match resolution writes need -- fine for a read-only cost
// lookup: no confident match just means no margin shown.
function computeTopItems(
  transactions: { type: string; date: string; category: string; amount: number; note: string | null }[],
  bounds: { start: Date; end: Date } | null,
  inventory: InventoryItem[],
  isItemBusiness: boolean
): TopItemEntry[] {
  const inPeriod = transactions.filter((t) => t.type === 'sale' && isInPeriod(t.date, bounds));
  const grouped = new Map<string, { count: number; revenue: number; qty: number }>();
  for (const t of inPeriod) {
    const row = grouped.get(t.category) ?? { count: 0, revenue: 0, qty: 0 };
    row.count += 1;
    row.revenue += t.amount;
    if (isItemBusiness) {
      const decoded = decodeNote(t.note);
      if (decoded.quantity != null) row.qty += decoded.quantity;
    }
    grouped.set(t.category, row);
  }
  const results: TopItemEntry[] = Array.from(grouped.entries()).map(([name, row]) => {
    let cost: number | null = null;
    let margin: number | null = null;
    if (isItemBusiness) {
      const match = findExactMatch(inventory, name);
      if (match && match.cost_price) {
        cost = Math.round(match.cost_price * row.qty * 100) / 100;
        margin = Math.round((row.revenue - cost) * 100) / 100;
      }
    }
    return { name, count: row.count, revenue: Math.round(row.revenue * 100) / 100, cost, margin };
  });
  results.sort((a, b) => b.revenue - a.revenue);
  return results.slice(0, 10);
}

export default function ReportsScreen() {
  const { profile, businesses, activeBusinessId } = useBusiness();
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) ?? null;
  const isItemBusiness = activeBusiness?.business_type !== 'service';
  const { transactions, inventory, isOnline, lastSyncedAt } = useLedger();
  const [period, setPeriod] = useState<Period>('monthly');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const currency = profile?.currency ?? 'NGN';
  const queryClient = useQueryClient();

  const historyQuery = useQuery({
    queryKey: ['reportHistory', profile?.businessId],
    queryFn: () => reportsApi.history(profile!.businessId),
    enabled: !!profile?.businessId,
  });

  const bounds = useMemo(() => getPeriodBounds(period, customStart, customEnd), [period, customStart, customEnd]);

  const report = useMemo(() => {
    const inPeriod = transactions.filter((t) => isInPeriod(t.date, bounds));
    const groupBy = (type: 'sale' | 'expense') => {
      const map = new Map<string, number>();
      for (const t of inPeriod.filter((x) => x.type === type)) {
        map.set(t.category, (map.get(t.category) ?? 0) + t.amount);
      }
      return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
    };
    const income = groupBy('sale');
    const expenses = groupBy('expense');
    const totalIncome = income.reduce((s, [, v]) => s + v, 0);
    const totalExpenses = expenses.reduce((s, [, v]) => s + v, 0);
    return { income, expenses, totalIncome, totalExpenses, net: totalIncome - totalExpenses };
  }, [transactions, bounds]);

  const topItems = useMemo(
    () => computeTopItems(transactions, bounds, inventory, isItemBusiness),
    [transactions, bounds, inventory, isItemBusiness]
  );

  const isEmpty = transactions.length === 0;

  async function handleExport() {
    if (!profile) return;
    if (period === 'custom' && !bounds) {
      setExportError('Pick a custom date range first.');
      return;
    }
    setExporting(true);
    setExportError(null);
    try {
      const label = periodHeading(period, bounds);
      const html = buildReportHtml({
        businessName: profile.name,
        currency,
        periodLabel: label,
        report,
        topItems,
        isItemBusiness,
      });
      if (Platform.OS === 'web') {
        // expo-print's web implementation just opens the browser's print
        // dialog directly -- it doesn't return a file uri to share, unlike
        // native, so there's nothing to pass to expo-sharing here.
        await Print.printToFileAsync({ html });
      } else {
        const { uri } = await Print.printToFileAsync({ html });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Share Profit & Loss report' });
        }
      }

      // Logged so this manual export shows up in History alongside anything
      // generated via chat -- best-effort, a failure here shouldn't block
      // the export the user already got.
      try {
        await reportsApi.log({
          business_id: profile.businessId,
          period,
          total_income: report.totalIncome,
          total_expenses: report.totalExpenses,
          net: report.net,
          income_breakdown: report.income.map(([category, amount]) => ({ category, amount })),
          expenses_breakdown: report.expenses.map(([category, amount]) => ({ category, amount })),
          top_items_breakdown: topItems,
          period_start: bounds ? isoDate(bounds.start) : undefined,
          period_end: bounds ? isoDate(bounds.end) : undefined,
        });
        queryClient.invalidateQueries({ queryKey: ['reportHistory', profile.businessId] });
      } catch {
        // History logging is a nice-to-have next to the export that already succeeded.
      }

      useToastStore.getState().show('Report generated and ready to share');
      void notifyReportReady('Report ready', `Your "${label}" Profit & Loss report has been generated.`);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : 'Could not export the report.');
      useToastStore.getState().show('Could not export the report', 'error');
    } finally {
      setExporting(false);
    }
  }

  // A history row already carries everything buildReportHtml needs
  // (income_breakdown/expenses_breakdown/total_income/total_expenses/
  // net_profit) -- no extra fetch, just reshape it into the same
  // {income, expenses, totalIncome, totalExpenses, net} shape the live
  // export's `report` uses.
  async function handleDownloadHistory(entry: ReportHistoryEntry) {
    if (!profile || downloadingId) return;
    setDownloadingId(entry.id);
    try {
      const historyReport = {
        income: entry.income_breakdown.map((b) => [b.category, b.amount] as [string, number]),
        expenses: entry.expenses_breakdown.map((b) => [b.category, b.amount] as [string, number]),
        totalIncome: entry.total_income,
        totalExpenses: entry.total_expenses,
        net: entry.net_profit,
      };
      const html = buildReportHtml({
        businessName: profile.name,
        currency,
        periodLabel: entry.period_label,
        report: historyReport,
        topItems: entry.top_items_breakdown || [],
        isItemBusiness,
      });
      if (Platform.OS === 'web') {
        await Print.printToFileAsync({ html });
      } else {
        const { uri } = await Print.printToFileAsync({ html });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Share Profit & Loss report' });
        }
      }
    } catch (e) {
      useToastStore.getState().show(e instanceof Error ? e.message : 'Could not download the report', 'error');
    } finally {
      setDownloadingId(null);
    }
  }

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.container}>
      <Text style={styles.title}>Profit &amp; Loss</Text>

      {!isOnline ? <OfflineBanner lastSyncedAt={lastSyncedAt} /> : null}

      {!profile ? (
        <EmptyState icon="storefront" title="Add your first business" message="Switch or add a business to see its Profit & Loss report." />
      ) : isEmpty ? (
        <EmptyState icon="assessment" title="No data to report yet" message="Log a sale or expense and your Profit & Loss summary will appear here." />
      ) : (
        <>
          <Pressable style={styles.periodDropdown} onPress={() => setPickerOpen(true)}>
            <Text style={styles.periodDropdownText}>{PERIOD_OPTIONS.find((o) => o.value === period)?.label}</Text>
            <MaterialIcons name="expand-more" size={20} color={colors.primary} />
          </Pressable>

          <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
            <Pressable style={styles.modalOverlay} onPress={() => setPickerOpen(false)}>
              <View style={styles.modalCard}>
                {PERIOD_OPTIONS.map((opt) => (
                  <Pressable
                    key={opt.value}
                    style={[styles.modalOption, period === opt.value && styles.modalOptionActive]}
                    onPress={() => {
                      setPeriod(opt.value);
                      setPickerOpen(false);
                    }}
                  >
                    <Text style={[styles.modalOptionText, period === opt.value && styles.modalOptionTextActive]}>{opt.label}</Text>
                    {period === opt.value ? <MaterialIcons name="check" size={18} color={colors.primary} /> : null}
                  </Pressable>
                ))}
              </View>
            </Pressable>
          </Modal>

          {period === 'custom' ? (
            <View style={styles.customRangeRow}>
              <View style={styles.customRangeField}>
                <DateField label="From" value={customStart} onChange={setCustomStart} maximumDate={customEnd ? fromIso(customEnd) : undefined} />
              </View>
              <View style={styles.customRangeField}>
                <DateField label="To" value={customEnd} onChange={setCustomEnd} minimumDate={customStart ? fromIso(customStart) : undefined} />
              </View>
            </View>
          ) : null}

          <Text style={styles.periodHeading}>{periodHeading(period, bounds)}</Text>

          <Card style={styles.reportCard}>
            <Section title="Sales" tint={colors.onTertiaryContainer} rows={report.income} currency={currency} total={report.totalIncome} totalLabel="Total Sales" />
            <Section title="Expenses" tint={colors.error} rows={report.expenses} currency={currency} total={report.totalExpenses} totalLabel="Total Expenses" />
            <TopItemsSection title={isItemBusiness ? 'Top Items' : 'Top Services'} items={topItems} currency={currency} />
            <View style={styles.netBox}>
              {/* flex: 1 is load-bearing -- RN's default flexShrink is 0
                  (unlike web CSS's 1), so without this a large net-profit
                  figure at `display` size would push straight past the icon
                  and clip off the edge of the card instead of wrapping. */}
              <View style={styles.netTextWrap}>
                <Text style={styles.netLabel}>NET PROFIT</Text>
                <Text style={styles.netValue}>{formatCurrency(report.net, currency)}</Text>
              </View>
              <MaterialIcons name={report.net >= 0 ? 'trending-up' : 'trending-down'} size={28} color={colors.onPrimary} style={styles.netIcon} />
            </View>
          </Card>

          <Pressable style={[styles.exportButton, exporting && styles.exportButtonBusy]} onPress={handleExport} disabled={exporting}>
            {exporting ? (
              <ActivityIndicator color={colors.onPrimary} size="small" />
            ) : (
              <MaterialIcons name="picture-as-pdf" size={20} color={colors.onPrimary} />
            )}
            <Text style={styles.exportText}>{exporting ? 'Generating report…' : 'Export PDF'}</Text>
          </Pressable>
          {exportError ? <Text style={styles.exportError}>{exportError}</Text> : null}

          <View style={styles.historySection}>
            <Text style={styles.historyTitle}>History</Text>
            {historyQuery.isLoading ? (
              <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.sm }} />
            ) : !historyQuery.data || historyQuery.data.length === 0 ? (
              <Text style={styles.emptyRow}>No reports generated yet.</Text>
            ) : (
              historyQuery.data.map((entry) => (
                <Card key={entry.id} style={styles.historyRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.historyPeriod}>{entry.period_label}</Text>
                    <Text style={styles.historyMeta}>
                      {new Date(entry.generated_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                      {' · Net '}{formatCurrency(entry.net_profit, currency)}
                    </Text>
                  </View>
                  {entry.generated_by === 'chat' ? (
                    <View style={styles.viaChatBadge}>
                      <Text style={styles.viaChatText}>via chat</Text>
                    </View>
                  ) : null}
                  <Pressable
                    style={styles.historyDownloadBtn}
                    onPress={() => handleDownloadHistory(entry)}
                    disabled={downloadingId === entry.id}
                  >
                    {downloadingId === entry.id ? (
                      <ActivityIndicator color={colors.onSurfaceVariant} size="small" />
                    ) : (
                      <MaterialIcons name="download" size={20} color={colors.onSurfaceVariant} />
                    )}
                  </Pressable>
                </Card>
              ))
            )}
          </View>
        </>
      )}
    </ScrollView>
  );
}

function Section({
  title,
  tint,
  rows,
  currency,
  total,
  totalLabel,
}: {
  title: string;
  tint: string;
  rows: [string, number][];
  currency: string;
  total: number;
  totalLabel: string;
}) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: tint }]}>{title}</Text>
      {rows.length === 0 ? (
        <Text style={styles.emptyRow}>No {title.toLowerCase()} this period.</Text>
      ) : (
        rows.map(([category, amount]) => (
          <View key={category} style={styles.row}>
            <Text style={styles.rowLabel}>{category}</Text>
            <Text style={styles.rowValue}>{formatCurrency(amount, currency)}</Text>
          </View>
        ))
      )}
      <View style={styles.totalRow}>
        <Text style={styles.totalLabel}>{totalLabel}</Text>
        <Text style={styles.totalValue}>{formatCurrency(total, currency)}</Text>
      </View>
    </View>
  );
}

function TopItemsSection({ title, items, currency }: { title: string; items: TopItemEntry[]; currency: string }) {
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: colors.secondary }]}>{title}</Text>
      {items.length === 0 ? (
        <Text style={styles.emptyRow}>Nothing sold this period.</Text>
      ) : (
        items.map((item, i) => (
          <View key={item.name + i} style={styles.row}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.rowLabel}>{item.name}</Text>
              <Text style={styles.topItemCount}>{item.count} {item.count === 1 ? 'sale' : 'sales'}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.rowValue}>{formatCurrency(item.revenue, currency)}</Text>
              {item.margin != null ? (
                <Text style={[styles.topItemMargin, { color: item.margin >= 0 ? colors.onTertiaryContainer : colors.error }]}>
                  {item.margin >= 0 ? 'Margin ' : 'Loss '}{formatCurrency(Math.abs(item.margin), currency)}
                </Text>
              ) : null}
            </View>
          </View>
        ))
      )}
    </View>
  );
}

function buildReportHtml({
  businessName,
  currency,
  periodLabel,
  report,
  topItems,
  isItemBusiness,
}: {
  businessName: string;
  currency: string;
  periodLabel: string;
  report: { income: [string, number][]; expenses: [string, number][]; totalIncome: number; totalExpenses: number; net: number };
  topItems: TopItemEntry[];
  isItemBusiness: boolean;
}): string {
  const rows = (items: [string, number][]) =>
    items.map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td style="text-align:right">${formatCurrency(v, currency)}</td></tr>`).join('');
  const topItemRows = topItems
    .map((item) => {
      const marginLabel = item.margin != null ? ` (margin ${formatCurrency(item.margin, currency)})` : '';
      return `<tr><td>${escapeHtml(item.name)} (${item.count} ${item.count === 1 ? 'sale' : 'sales'})</td><td style="text-align:right">${formatCurrency(item.revenue, currency)}${escapeHtml(marginLabel)}</td></tr>`;
    })
    .join('');
  return `
    <html>
      <head><meta charset="utf-8" /><style>
        body { font-family: -apple-system, Helvetica, Arial, sans-serif; color: #1b1b1d; padding: 24px; }
        h1 { color: #091426; font-size: 20px; }
        h2 { font-size: 14px; margin-top: 24px; }
        table { width: 100%; border-collapse: collapse; }
        td { padding: 6px 0; border-bottom: 1px solid #eee; font-size: 13px; }
        .net { margin-top: 24px; padding: 16px; background: #091426; color: white; border-radius: 8px; font-size: 18px; }
      </style></head>
      <body>
        <h1>${escapeHtml(businessName)} — Profit &amp; Loss (${escapeHtml(periodLabel)})</h1>
        <h2>Sales</h2>
        <table>${rows(report.income)}</table>
        <p><strong>Total Sales: ${formatCurrency(report.totalIncome, currency)}</strong></p>
        <h2>Expenses</h2>
        <table>${rows(report.expenses)}</table>
        <p><strong>Total Expenses: ${formatCurrency(report.totalExpenses, currency)}</strong></p>
        <h2>${isItemBusiness ? 'Top Items' : 'Top Services'}</h2>
        <table>${topItemRows || '<tr><td>Nothing sold this period.</td><td></td></tr>'}</table>
        <div class="net">Net Profit: ${formatCurrency(report.net, currency)}</div>
      </body>
    </html>
  `;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  container: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  title: { ...typography.headlineSm, color: colors.primary },
  periodDropdown: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    alignSelf: 'flex-start',
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.full,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  periodDropdownText: { ...typography.label, color: colors.primary },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(43, 33, 24, 0.4)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  modalCard: { width: '100%', maxWidth: 320, backgroundColor: colors.surfaceContainerLowest, borderRadius: radius.lg, padding: spacing.xs, gap: 2 },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
    borderRadius: radius.md,
  },
  modalOptionActive: { backgroundColor: colors.surfaceContainerLow },
  modalOptionText: { ...typography.body, color: colors.onSurface },
  modalOptionTextActive: { color: colors.primary, fontWeight: '600' },
  customRangeRow: { flexDirection: 'row', gap: spacing.sm },
  customRangeField: { flex: 1, minWidth: 0 },
  periodHeading: { ...typography.title, color: colors.primary },
  reportCard: { gap: spacing.lg },
  section: { gap: spacing.sm },
  sectionTitle: { ...typography.title },
  emptyRow: { ...typography.bodySm, color: colors.onSurfaceVariant },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingBottom: spacing.xs, borderBottomWidth: 1, borderBottomColor: colors.outlineVariant },
  rowLabel: { ...typography.bodySm, color: colors.onSurfaceVariant },
  rowValue: { ...typography.mono, color: colors.primary },
  topItemCount: { ...typography.label, color: colors.onSurfaceVariant },
  topItemMargin: { ...typography.label },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: spacing.xs },
  totalLabel: { ...typography.title, color: colors.primary },
  totalValue: { ...typography.headlineSm, color: colors.primary },
  netBox: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: radius.lg,
    padding: spacing.lg,
  },
  netTextWrap: { flex: 1, minWidth: 0 },
  netIcon: { flexShrink: 0, marginLeft: spacing.sm },
  netLabel: { ...typography.label, color: colors.onPrimaryContainer, textTransform: 'uppercase' },
  netValue: { ...typography.display, color: colors.onPrimary },
  exportButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  exportButtonBusy: { opacity: 0.85 },
  exportText: { ...typography.title, color: colors.onPrimary },
  exportError: { ...typography.bodySm, color: colors.error, textAlign: 'center', marginTop: spacing.sm },
  historySection: { gap: spacing.sm, marginTop: spacing.sm },
  historyTitle: { ...typography.title, color: colors.primary },
  historyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  historyPeriod: { ...typography.body, color: colors.primary },
  historyMeta: { ...typography.bodySm, color: colors.onSurfaceVariant, marginTop: 2 },
  viaChatBadge: { backgroundColor: colors.secondaryContainer, borderRadius: radius.full, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  viaChatText: { ...typography.label, color: colors.onSecondaryContainer },
  historyDownloadBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
