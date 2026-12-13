import { MaterialIcons } from '../../src/components/icons/MaterialIcons';
import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../../src/components/Button';
import { emptyTransactionEntry, TransactionEntryForm, type TransactionEntryValue } from '../../src/components/TransactionEntryForm';
import { useAuth } from '../../src/context/AuthContext';
import { useBusiness } from '../../src/hooks/useBusiness';
import { useConfirmModal } from '../../src/hooks/useConfirmModal';
import { useLedger } from '../../src/hooks/useLedger';
import { useServices } from '../../src/hooks/useServices';
import { formatCurrency } from '../../src/lib/format';
import { findExactMatch, findNearDuplicate } from '../../src/lib/inventoryMatch';
import { goBackOrReplace } from '../../src/lib/navigation';
import { colors, radius, spacing, typography } from '../../src/lib/theme';
import { submitTransaction } from '../../src/lib/transactionService';
import type { InventoryItem } from '../../src/types';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

type EntryOutcome = 'saved' | 'skipped' | 'invalid';

export default function NewTransactionScreen() {
  const { session } = useAuth();
  const { profile, businesses, activeBusinessId } = useBusiness();
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) ?? null;
  const isService = activeBusiness?.business_type === 'service';
  const { inventory } = useLedger();
  const { services } = useServices();
  const { confirm, alert, ConfirmComponent } = useConfirmModal();

  const [date] = useState(todayIso());
  const [entries, setEntries] = useState<TransactionEntryValue[]>([emptyTransactionEntry()]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // React state updates aren't synchronous, so `disabled={submitting}` alone
  // doesn't stop a second event firing before the first re-render commits
  // (observed in practice: a single web click could submit the same sale
  // twice). A ref is checked/set synchronously, closing that gap.
  const submittingRef = useRef(false);

  const currency = profile?.currency ?? 'NGN';

  function updateEntry(id: string, patch: Partial<TransactionEntryValue>) {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  function addEntry() {
    setEntries((prev) => [...prev, emptyTransactionEntry()]);
  }

  function removeEntry(id: string) {
    setEntries((prev) => (prev.length > 1 ? prev.filter((e) => e.id !== id) : prev));
  }

  const grandTotal = entries.reduce((sum, e) => {
    const q = Number(e.quantity);
    const p = Number(e.unitPrice);
    return sum + (Number.isFinite(q) && Number.isFinite(p) ? q * p : 0);
  }, 0);

  // Runs the same "never decide silently" resolution flow used for a single
  // entry — new item? near-duplicate? overselling? — then submits it.
  async function resolveAndSubmitOne(
    entry: TransactionEntryValue,
    userId: string,
    businessId: string,
    liveInventory: InventoryItem[]
  ): Promise<EntryOutcome> {
    const trimmedName = entry.itemName.trim();
    const qtyNum = Number(entry.quantity);
    const priceNum = Number(entry.unitPrice);
    if (!trimmedName || !entry.quantity || qtyNum <= 0 || !entry.unitPrice || priceNum < 0) {
      return 'invalid';
    }

    const appliesInventory = !isService && (entry.type === 'sale' || entry.restock);
    let finalItemName = trimmedName;
    let match = findExactMatch(liveInventory, trimmedName);
    let createNew = false;
    let newItemCostPrice: number | undefined;
    let newItemSellPrice: number | undefined;

    if (appliesInventory) {
      if (!match) {
        const nearDup = findNearDuplicate(liveInventory, trimmedName);
        if (nearDup) {
          const useExisting = await confirm({
            title: 'Did you mean an existing item?',
            message: `"${trimmedName}" looks similar to "${nearDup.name}" already in Inventory. Use the existing item instead of creating a new one?`,
            confirmLabel: `Use "${nearDup.name}"`,
            cancelLabel: "No, it's different",
          });
          if (useExisting) {
            finalItemName = nearDup.name;
            match = nearDup;
          }
        }
        if (!match) {
          const priceNote =
            entry.type === 'sale'
              ? `a sell price of ${formatCurrency(priceNum, currency)}`
              : `a cost price of ${formatCurrency(priceNum, currency)}`;
          const proceed = await confirm({
            title: 'Create new inventory item?',
            message: `"${finalItemName}" isn't in Inventory yet. Creating it now with ${priceNote} (you can edit prices later from Inventory). Continue?`,
            confirmLabel: 'Create & Continue',
          });
          if (!proceed) return 'skipped';
          createNew = true;
          if (entry.type === 'sale') newItemSellPrice = priceNum;
          else newItemCostPrice = priceNum;
        }
      }

      // Overselling beyond what's physically in stock is blocked outright,
      // not just a warning -- unlike selling below cost below (a legitimate
      // business call, e.g. clearing stock), there's no real-world way to
      // sell more of an item than exists, so no "continue anyway" is offered.
      if (match && entry.type === 'sale' && qtyNum > match.quantity) {
        await alert({
          title: 'Not enough stock',
          message: `Only ${match.quantity} unit(s) of "${match.name}" are in stock -- reduce the quantity to continue.`,
        });
        return 'skipped';
      }

      // Selling below what the item cost to stock -- almost always a
      // mistake (a mistyped price, or the wrong item picked), so it's worth
      // catching before it's saved rather than silently accepting a
      // loss-making sale.
      if (match && entry.type === 'sale' && match.cost_price > 0 && priceNum < match.cost_price) {
        const proceed = await confirm({
          title: 'Selling below cost',
          message: `"${match.name}" costs ${formatCurrency(match.cost_price, currency)} per unit, but you're selling it for ${formatCurrency(priceNum, currency)} — that's a loss. Continue anyway?`,
          confirmLabel: 'Sell Anyway',
          danger: true,
        });
        if (!proceed) return 'skipped';
      }
    }

    await submitTransaction(userId, businessId, {
      type: entry.type,
      itemName: finalItemName,
      quantity: qtyNum,
      unitPrice: priceNum,
      date,
      userNote: entry.note.trim() || undefined,
      applyInventoryEffect: appliesInventory,
      createItemIfMissing: createNew,
      newItemCostPrice,
      newItemSellPrice,
    });
    return 'saved';
  }

  async function handleSaveAll() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError(null);
    if (!session || !profile) {
      setError('You must be signed in with a business set up.');
      submittingRef.current = false;
      return;
    }

    setSubmitting(true);
    const results: EntryOutcome[] = [];
    // A running snapshot so entry 2 sees stock/creations from entry 1 in the
    // same batch (e.g. selling an item just created by an earlier entry).
    let liveInventory = inventory;
    try {
      for (const entry of entries) {
        const outcome = await resolveAndSubmitOne(entry, session.user.id, profile.businessId, liveInventory);
        results.push(outcome);
        if (outcome === 'saved' && !isService && (entry.type === 'sale' || entry.restock)) {
          const delta = entry.type === 'sale' ? -Number(entry.quantity) : Number(entry.quantity);
          const name = entry.itemName.trim();
          const existing = liveInventory.find((i) => i.name.trim().toLowerCase() === name.toLowerCase());
          liveInventory = existing
            ? liveInventory.map((i) => (i.id === existing.id ? { ...i, quantity: Math.max(0, i.quantity + delta) } : i))
            : [...liveInventory, { id: `pending-${name}`, business_id: profile.businessId, name, quantity: Math.max(0, delta), cost_price: 0, sell_price: 0, note: null }];
        }
      }
    } finally {
      setSubmitting(false);
      submittingRef.current = false;
    }

    const savedCount = results.filter((r) => r === 'saved').length;
    const invalidCount = results.filter((r) => r === 'invalid').length;
    const skippedCount = results.filter((r) => r === 'skipped').length;

    if (invalidCount > 0 || skippedCount > 0) {
      // Keep only what didn't save so the user can fix or retry it.
      setEntries((prev) => prev.filter((_, i) => results[i] !== 'saved'));
      const parts = [`${savedCount} saved.`];
      if (invalidCount) parts.push(`${invalidCount} incomplete — fill in item, quantity, and price.`);
      if (skippedCount) parts.push(`${skippedCount} cancelled.`);
      setError(parts.join(' '));
    } else {
      goBackOrReplace('/transactions');
    }
  }

  return (
    <KeyboardAwareScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" bottomOffset={spacing.lg}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>New Transaction{entries.length > 1 ? `s (${entries.length})` : ''}</Text>
        <Pressable onPress={() => goBackOrReplace('/transactions')}>
          <MaterialIcons name="close" size={24} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>

      {entries.map((entry, index) => (
        <TransactionEntryForm
          key={entry.id}
          value={entry}
          index={index}
          inventory={inventory}
          services={services}
          currency={currency}
          isService={isService}
          onChange={(patch) => updateEntry(entry.id, patch)}
          onRemove={entries.length > 1 ? () => removeEntry(entry.id) : undefined}
        />
      ))}

      <Pressable style={styles.addButton} onPress={addEntry}>
        <MaterialIcons name="add" size={20} color={colors.primary} />
        <Text style={styles.addButtonText}>Add Another Transaction</Text>
      </Pressable>

      {entries.length > 1 ? (
        <View style={styles.grandTotalRow}>
          <Text style={styles.grandTotalLabel}>Total ({entries.length} entries)</Text>
          <Text style={styles.grandTotalValue}>{formatCurrency(grandTotal, currency)}</Text>
        </View>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button title={entries.length > 1 ? 'Save All Transactions' : 'Save Transaction'} onPress={handleSaveAll} loading={submitting} />
      {ConfirmComponent}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md, backgroundColor: colors.background, flexGrow: 1 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { ...typography.headline, color: colors.primary },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderStyle: 'dashed',
    borderRadius: radius.md,
    paddingVertical: spacing.md,
  },
  addButtonText: { ...typography.title, color: colors.primary },
  grandTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  grandTotalLabel: { ...typography.title, color: colors.onPrimary },
  grandTotalValue: { ...typography.headlineSm, color: colors.onPrimary },
  error: { ...typography.bodySm, color: colors.error },
});
