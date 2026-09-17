import React from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';
import { Button } from './Button';

interface Props {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  // A single-button "acknowledge and move on" mode -- for a hard block
  // (e.g. overselling beyond what's in stock) where there's no real choice
  // to offer, unlike the usual confirm/cancel decision this modal backs.
  hideCancel?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

// Backs every "never auto-decided silently" edge case in the transaction
// entry form: new-item creation, low-stock overselling, near-duplicate names.
export function ConfirmModal({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  danger,
  hideCancel,
  onConfirm,
  onCancel,
}: Props) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.message}>{message}</Text>
          <View style={styles.actions}>
            {hideCancel ? null : (
              <View style={styles.actionButton}>
                <Button title={cancelLabel} variant="secondary" onPress={onCancel} />
              </View>
            )}
            <View style={styles.actionButton}>
              <Button title={confirmLabel} variant={danger ? 'danger' : 'primary'} onPress={onConfirm} />
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(9, 20, 38, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.background,
    borderRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  title: { ...typography.headlineSm, color: colors.primary },
  message: { ...typography.body, color: colors.onSurfaceVariant },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  actionButton: { flex: 1 },
});
