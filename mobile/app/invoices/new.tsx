import { MaterialIcons } from '@expo/vector-icons';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import React, { useMemo, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../../src/components/Button';
import { DateField } from '../../src/components/DateField';
import { TextField } from '../../src/components/TextField';
import { useBusiness } from '../../src/hooks/useBusiness';
import { useLedger } from '../../src/hooks/useLedger';
import { formatCurrency } from '../../src/lib/format';
import { goBackOrReplace } from '../../src/lib/navigation';
import { colors, radius, spacing, typography } from '../../src/lib/theme';

interface LineItem {
  id: string;
  itemId: string;
  description: string;
  quantity: string;
  unitPrice: string;
}

function newLine(): LineItem {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, itemId: '', description: '', quantity: '1', unitPrice: '' };
}

// Frontend-only invoice flow: no backend endpoint persists or renders
// invoices (flagged in the plan) — this builds a PDF entirely on-device via
// expo-print and hands it off through the share sheet. Nothing is saved.
export default function NewInvoiceScreen() {
  const { profile } = useBusiness();
  const { inventory } = useLedger();
  const [recipient, setRecipient] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineItem[]>([newLine()]);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  // Which line's item picker is open, if any -- one shared modal for every
  // line rather than one per row.
  const [pickerForLineId, setPickerForLineId] = useState<string | null>(null);

  const currency = profile?.currency ?? 'NGN';

  const total = useMemo(
    () => lines.reduce((sum, l) => sum + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0),
    [lines]
  );

  function updateLine(id: string, patch: Partial<LineItem>) {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  function removeLine(id: string) {
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.id !== id) : prev));
  }

  async function handleGenerate() {
    setError(null);
    if (!recipient.trim()) {
      setError('Please enter a recipient.');
      return;
    }
    if (lines.every((l) => !l.description.trim())) {
      setError('Add at least one line item.');
      return;
    }
    setGenerating(true);
    try {
      const html = buildInvoiceHtml({
        businessName: profile?.name ?? 'Your Business',
        recipient: recipient.trim(),
        dueDate: dueDate.trim(),
        note: note.trim(),
        currency,
        lines: lines.filter((l) => l.description.trim()),
        total,
      });
      if (Platform.OS === 'web') {
        // expo-print's web implementation opens the browser's print dialog
        // directly and returns no file uri, unlike native -- nothing to share.
        await Print.printToFileAsync({ html });
      } else {
        const { uri } = await Print.printToFileAsync({ html });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `Invoice for ${recipient.trim()}` });
        }
      }
      goBackOrReplace('/transactions');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate the invoice PDF.');
    } finally {
      setGenerating(false);
    }
  }

  return (
    <>
    <KeyboardAwareScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" bottomOffset={spacing.lg}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>New Invoice</Text>
        <Pressable onPress={() => goBackOrReplace('/transactions')}>
          <MaterialIcons name="close" size={24} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>

      <TextField label="Recipient" value={recipient} onChangeText={setRecipient} placeholder="Customer or company name" />
      <DateField label="Due Date" value={dueDate} onChange={setDueDate} minimumDate={new Date()} />

      <View style={styles.linesHeader}>
        <Text style={styles.sectionTitle}>Line Items</Text>
        <Pressable onPress={() => setLines((prev) => [...prev, newLine()])} style={styles.addLineButton}>
          <MaterialIcons name="add" size={16} color={colors.primary} />
          <Text style={styles.addLineText}>Add line</Text>
        </Pressable>
      </View>

      {lines.map((line) => (
        <View key={line.id} style={styles.lineCard}>
          {/* A picker, not free text -- constrains an invoice to stock the
              business actually has, instead of letting someone type in
              anything (including an item that doesn't exist, or no longer
              does). Mirrors the currency picker pattern already used
              elsewhere (onboarding.tsx, AddBusinessModal.tsx). */}
          <View style={styles.field}>
            <Text style={styles.fieldLabel}>ITEM</Text>
            <Pressable style={styles.picker} onPress={() => setPickerForLineId(line.id)}>
              <Text style={[styles.pickerText, !line.description && styles.pickerPlaceholder]} numberOfLines={1}>
                {line.description || 'Select an item…'}
              </Text>
              <MaterialIcons name="expand-more" size={20} color={colors.onSurfaceVariant} />
            </Pressable>
          </View>
          <View style={styles.row}>
            <View style={styles.flexField}>
              <TextField label="Qty" value={line.quantity} onChangeText={(v) => updateLine(line.id, { quantity: v })} keyboardType="numeric" />
            </View>
            <View style={styles.flexField}>
              <TextField label="Unit Price" value={line.unitPrice} onChangeText={(v) => updateLine(line.id, { unitPrice: v })} keyboardType="decimal-pad" prefix={currency} />
            </View>
            <Pressable onPress={() => removeLine(line.id)} style={styles.removeButton}>
              <MaterialIcons name="delete-outline" size={20} color={colors.error} />
            </Pressable>
          </View>
        </View>
      ))}

      <TextField label="Note (Optional)" value={note} onChangeText={setNote} placeholder="Payment instructions, thank you note..." multiline />

      <View style={styles.totalRow}>
        <Text style={styles.totalLabel}>Total</Text>
        <Text style={styles.totalValue}>{formatCurrency(total, currency)}</Text>
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button title="Generate & Share PDF" onPress={handleGenerate} loading={generating} />
    </KeyboardAwareScrollView>

      <Modal visible={pickerForLineId !== null} transparent animationType="fade" onRequestClose={() => setPickerForLineId(null)}>
        <Pressable style={styles.pickerOverlay} onPress={() => setPickerForLineId(null)}>
          <View style={styles.pickerCard}>
            <Text style={styles.pickerCardTitle}>Select an item</Text>
            <ScrollView>
              {inventory.length === 0 ? (
                <Text style={styles.pickerEmpty}>No stock items yet — add some in Stock first.</Text>
              ) : (
                inventory.map((item) => (
                  <Pressable
                    key={item.id}
                    style={styles.pickerOption}
                    onPress={() => {
                      if (pickerForLineId) {
                        updateLine(pickerForLineId, {
                          itemId: item.id,
                          description: item.name,
                          // Prefill from the item's sell price -- same
                          // "logged price, still editable" behavior as the
                          // Sale form's own autocomplete.
                          unitPrice: item.sell_price != null ? String(item.sell_price) : lines.find((l) => l.id === pickerForLineId)?.unitPrice ?? '',
                        });
                      }
                      setPickerForLineId(null);
                    }}
                  >
                    <Text style={styles.pickerOptionText}>{item.name}</Text>
                    <Text style={styles.pickerOptionSub}>{item.quantity} in stock</Text>
                  </Pressable>
                ))
              )}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </>
  );
}

function buildInvoiceHtml(input: {
  businessName: string;
  recipient: string;
  dueDate: string;
  note: string;
  currency: string;
  lines: LineItem[];
  total: number;
}): string {
  const rows = input.lines
    .map((l) => {
      const qty = Number(l.quantity) || 0;
      const price = Number(l.unitPrice) || 0;
      return `<tr>
        <td>${escapeHtml(l.description)}</td>
        <td style="text-align:center">${qty}</td>
        <td style="text-align:right">${formatCurrency(price, input.currency)}</td>
        <td style="text-align:right">${formatCurrency(qty * price, input.currency)}</td>
      </tr>`;
    })
    .join('');

  return `
    <html>
      <head><meta charset="utf-8" /><style>
        body { font-family: -apple-system, Helvetica, Arial, sans-serif; color: #1b1b1d; padding: 32px; }
        h1 { color: #091426; font-size: 22px; margin-bottom: 4px; }
        .meta { color: #45474c; font-size: 13px; margin-bottom: 24px; }
        table { width: 100%; border-collapse: collapse; margin-top: 16px; }
        th { text-align: left; font-size: 12px; text-transform: uppercase; color: #75777d; border-bottom: 2px solid #091426; padding-bottom: 6px; }
        td { padding: 8px 0; border-bottom: 1px solid #eee; font-size: 13px; }
        .total { text-align: right; margin-top: 16px; font-size: 18px; color: #091426; font-weight: 600; }
        .note { margin-top: 24px; font-size: 12px; color: #45474c; }
      </style></head>
      <body>
        <h1>Invoice</h1>
        <div class="meta">
          From: ${escapeHtml(input.businessName)}<br/>
          To: ${escapeHtml(input.recipient)}<br/>
          ${input.dueDate ? `Due: ${escapeHtml(input.dueDate)}<br/>` : ''}
        </div>
        <table>
          <thead><tr><th>Description</th><th>Qty</th><th>Unit Price</th><th>Amount</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="total">Total: ${formatCurrency(input.total, input.currency)}</div>
        ${input.note ? `<div class="note">${escapeHtml(input.note)}</div>` : ''}
      </body>
    </html>
  `;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md, backgroundColor: colors.background, flexGrow: 1 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { ...typography.headline, color: colors.primary },
  linesHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm },
  sectionTitle: { ...typography.title, color: colors.primary },
  addLineButton: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  addLineText: { ...typography.label, color: colors.primary },
  lineCard: { gap: spacing.sm, backgroundColor: colors.surfaceContainerLow, borderRadius: radius.md, padding: spacing.md },
  field: { gap: spacing.xs },
  fieldLabel: { ...typography.label, color: colors.onSurfaceVariant, textTransform: 'uppercase' },
  picker: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainerLowest,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 4,
  },
  pickerText: { ...typography.body, color: colors.onSurface, flex: 1, minWidth: 0 },
  pickerPlaceholder: { color: colors.onSurfaceVariant },
  pickerOverlay: { flex: 1, backgroundColor: 'rgba(43, 33, 24, 0.4)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  pickerCard: { width: '100%', maxWidth: 340, maxHeight: '70%', backgroundColor: colors.surfaceContainerLowest, borderRadius: radius.lg, padding: spacing.md },
  pickerCardTitle: { ...typography.title, color: colors.primary, marginBottom: spacing.sm },
  pickerEmpty: { ...typography.bodySm, color: colors.onSurfaceVariant, padding: spacing.md, textAlign: 'center' },
  pickerOption: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: spacing.sm + 4, paddingHorizontal: spacing.sm, borderRadius: radius.md },
  pickerOptionText: { ...typography.body, color: colors.onSurface, flex: 1, minWidth: 0 },
  pickerOptionSub: { ...typography.bodySm, color: colors.onSurfaceVariant },
  row: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' },
  flexField: { flex: 1, minWidth: 0 },
  removeButton: { padding: spacing.sm },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: colors.surfaceContainerLow, borderRadius: radius.md, padding: spacing.md },
  totalLabel: { ...typography.title, color: colors.primary },
  totalValue: { ...typography.headlineSm, color: colors.primary },
  error: { ...typography.bodySm, color: colors.error },
});
