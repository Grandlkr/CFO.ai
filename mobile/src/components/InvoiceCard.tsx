import { MaterialIcons } from './icons/MaterialIcons';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { formatCurrency } from '../lib/format';
import { shareInvoicePdf } from '../lib/invoicePdf';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { ChatInvoiceReady } from '../types';

// The agent generated an invoice (generate_invoice) -- nothing is persisted
// server-side, so the whole document travels in the SSE payload and this
// card is the only place it can be turned into a PDF, via the same
// expo-print/share flow invoices/new.tsx already uses (src/lib/invoicePdf.ts).
export function InvoiceCard({ invoice }: { invoice: ChatInvoiceReady }) {
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleShare() {
    setError(null);
    setSharing(true);
    try {
      await shareInvoicePdf({
        businessName: invoice.businessName,
        recipient: invoice.recipient,
        dueDate: invoice.dueDate,
        note: invoice.note,
        currency: invoice.currency,
        lines: invoice.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unit_price, amount: l.amount })),
        total: invoice.total,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate the invoice PDF.');
    } finally {
      setSharing(false);
    }
  }

  return (
    <View style={styles.wrapper}>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={styles.icon}>
            <MaterialIcons name="request-quote" size={20} color={colors.secondary} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.text}>Invoice for {invoice.recipient}</Text>
            <Text style={styles.sub}>{formatCurrency(invoice.total, invoice.currency)}</Text>
          </View>
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Pressable style={styles.shareButton} onPress={handleShare} disabled={sharing}>
          {sharing ? (
            <ActivityIndicator color={colors.onPrimary} size="small" />
          ) : (
            <>
              <MaterialIcons name="ios-share" size={16} color={colors.onPrimary} />
              <Text style={styles.shareText}>Download / Share PDF</Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { alignItems: 'flex-start', marginBottom: spacing.md },
  card: {
    maxWidth: '90%',
    gap: spacing.sm,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    borderTopLeftRadius: 2,
    padding: spacing.md,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  icon: { width: 40, height: 40, borderRadius: radius.full, backgroundColor: colors.secondaryContainer, alignItems: 'center', justifyContent: 'center' },
  text: { ...typography.body, color: colors.primary },
  sub: { ...typography.bodySm, color: colors.onSurfaceVariant },
  shareButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
  },
  shareText: { ...typography.label, color: colors.onPrimary },
  error: { ...typography.bodySm, color: colors.error },
});
