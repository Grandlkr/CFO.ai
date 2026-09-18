import { useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { profileApi } from '../lib/api';
import { colors, radius, spacing, typography } from '../lib/theme';
import { useProfile } from '../hooks/useProfile';
import { Button } from './Button';
import { TextField } from './TextField';

interface Props {
  visible: boolean;
  onClose: () => void;
}

// Account-level, not business-level (unlike ManageBusinessModal) -- reached
// from the same account-actions area as Sign Out/Delete Account in
// BusinessSwitcherDrawer, same mirroring as wa's _sidebar.html/_biz_drawer.html.
export function EditProfileModal({ visible, onClose }: Props) {
  const { session } = useAuth();
  const { profile } = useProfile();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (visible) {
      setName(profile?.full_name ?? '');
      setError(null);
    }
  }, [visible, profile?.full_name]);

  async function handleSave() {
    if (savingRef.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Name cannot be empty.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await profileApi.update(trimmed);
      // useProfile's query key is ['profile', userId] -- invalidating here
      // (not just relying on a refetch elsewhere) makes the Dashboard's
      // "Welcome back, {name}" pick up the change the moment this modal
      // closes, not just on the next cold start.
      await queryClient.invalidateQueries({ queryKey: ['profile', session?.user.id] });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your name.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <Text style={styles.title}>Edit Profile</Text>
          <TextField label="Your Name" value={name} onChangeText={setName} placeholder="e.g. Ada Obi" />
          <Text style={styles.hint}>Shown on your dashboard greeting, and to co-owners/staff on any business you share.</Text>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <View style={styles.row}>
            <View style={styles.flexField}>
              <Button title="Cancel" variant="secondary" onPress={onClose} disabled={saving} />
            </View>
            <View style={styles.flexField}>
              <Button title="Save" onPress={handleSave} loading={saving} />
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
  hint: { ...typography.bodySm, color: colors.onSurfaceVariant },
  error: { ...typography.bodySm, color: colors.error },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexField: { flex: 1 },
});
