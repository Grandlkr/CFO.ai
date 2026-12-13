import { MaterialIcons } from './icons/MaterialIcons';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { chatApi } from '../lib/api';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { ChatProposal, ChatProposalItem } from '../types';

function itemKindLabel(item: ChatProposalItem): string {
  if (item.action === 'create_transaction') return (item.details as { type?: string }).type === 'sale' ? 'Sale' : 'Expense';
  if (item.action === 'adjust_inventory') return 'Inventory Update';
  if (item.action === 'adjust_service') return 'Service Update';
  return 'New Inventory Item';
}

// A proposal is always a list of one or more items -- everything the model
// prepared while handling one user message (even several edits requested
// together) renders as ONE card with ONE Confirm/Cancel, mirroring the same
// propose-then-separate-confirm pattern built for wa (static/owo-app.js's
// renderProposalCard). Nothing is written until the user taps Confirm here.
export function ProposalCard({ proposal, onResolved }: { proposal: ChatProposal; onResolved: (updated: ChatProposal) => void }) {
  const [busy, setBusy] = useState(false);

  async function handle(confirm: boolean) {
    if (busy || proposal.resolved) return;
    setBusy(true);
    try {
      if (confirm) {
        await chatApi.confirmProposal(proposal.proposalId);
        onResolved({ ...proposal, resolved: 'confirmed' });
      } else {
        await chatApi.discardProposal(proposal.proposalId);
        onResolved({ ...proposal, resolved: 'cancelled' });
      }
    } catch (e) {
      onResolved({ ...proposal, resolved: 'error', resolveError: e instanceof Error ? e.message : 'try again' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.wrapper}>
      <View style={styles.card}>
        {proposal.items.map((item, idx) => (
          <View key={idx} style={idx > 0 ? styles.itemDivider : undefined}>
            <Text style={styles.kind}>{itemKindLabel(item).toUpperCase()}</Text>
            <Text style={styles.summary}>{item.summary}</Text>
            {item.warnings.map((w, i) => (
              <Text key={i} style={styles.warning}>
                ⚠ {w}
              </Text>
            ))}
          </View>
        ))}

        {proposal.resolved === 'confirmed' ? (
          <View style={styles.resolvedRow}>
            <MaterialIcons name="check-circle" size={16} color={colors.onTertiaryContainer} />
            <Text style={styles.confirmedText}>Confirmed and saved</Text>
          </View>
        ) : proposal.resolved === 'cancelled' ? (
          <Text style={styles.cancelledText}>Cancelled</Text>
        ) : proposal.resolved === 'error' ? (
          <Text style={styles.errorText}>Couldn't save this — {proposal.resolveError || 'try again'}</Text>
        ) : (
          <View style={styles.actions}>
            <Pressable style={[styles.button, styles.cancelButton]} onPress={() => handle(false)} disabled={busy}>
              <Text style={styles.cancelButtonText}>Cancel</Text>
            </Pressable>
            <Pressable style={[styles.button, styles.confirmButton]} onPress={() => handle(true)} disabled={busy}>
              {busy ? (
                <ActivityIndicator color={colors.onPrimary} size="small" />
              ) : (
                <Text style={styles.confirmButtonText}>{proposal.items.length > 1 ? `Confirm all ${proposal.items.length}` : 'Confirm'}</Text>
              )}
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { alignItems: 'flex-start', marginBottom: spacing.md },
  card: {
    maxWidth: '90%',
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.lg,
    borderTopLeftRadius: 2,
    padding: spacing.md,
  },
  itemDivider: { marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.outlineVariant },
  kind: { ...typography.label, color: colors.onTertiaryContainer, marginBottom: spacing.xs },
  summary: { ...typography.body, color: colors.primary },
  warning: { ...typography.label, color: colors.error, marginTop: spacing.xs },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  button: { flex: 1, paddingVertical: spacing.sm, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  cancelButton: { backgroundColor: colors.surfaceContainerLow },
  cancelButtonText: { ...typography.title, color: colors.primary },
  confirmButton: { backgroundColor: colors.primary, flex: 2 },
  confirmButtonText: { ...typography.title, color: colors.onPrimary },
  resolvedRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.md },
  confirmedText: { ...typography.label, color: colors.onTertiaryContainer },
  cancelledText: { ...typography.label, color: colors.onSurfaceVariant, marginTop: spacing.md },
  errorText: { ...typography.label, color: colors.error, marginTop: spacing.md },
});
