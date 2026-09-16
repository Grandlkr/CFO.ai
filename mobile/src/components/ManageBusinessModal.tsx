import { MaterialIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Business } from '../types';
import { Button } from './Button';
import { ConfirmModal } from './ConfirmModal';
import { GeometricBadge } from './GeometricBadge';
import { TextField } from './TextField';

interface Props {
  visible: boolean;
  business: Business | null;
  onClose: () => void;
  onRename: (businessId: string, name: string) => Promise<Business>;
  onUpdateLogo: (businessId: string, uri: string, mimeType: string, fileName: string) => Promise<Business>;
  onDelete: (businessId: string) => Promise<void>;
}

// Reached by swiping a business row left in BusinessSwitcherDrawer to reveal
// its pencil icon (mirrors wa's three-dot menu -> same two operations:
// rename, delete). Delete goes through ConfirmModal, same as every other
// destructive/ambiguous decision in this app -- never a silent action.
export function ManageBusinessModal({ visible, business, onClose, onRename, onUpdateLogo, onDelete }: Props) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [logoUri, setLogoUri] = useState<string | null>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    if (visible && business) {
      setName(business.name);
      setLogoUri(business.logo_url);
      setError(null);
    }
  }, [visible, business]);

  async function handlePickLogo() {
    if (!business || uploadingLogo) return;
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Photo library access is needed to set a logo.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setUploadingLogo(true);
    setError(null);
    try {
      const fileName = asset.fileName ?? `logo-${Date.now()}.jpg`;
      const mimeType = asset.mimeType ?? 'image/jpeg';
      const updated = await onUpdateLogo(business.id, asset.uri, mimeType, fileName);
      setLogoUri(updated.logo_url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not upload logo.');
    } finally {
      setUploadingLogo(false);
    }
  }

  async function handleSave() {
    if (savingRef.current || !business) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Business name is required.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await onRename(business.id, trimmed);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save changes.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  async function handleConfirmDelete() {
    if (!business) return;
    setConfirmingDelete(false);
    setDeleting(true);
    setError(null);
    try {
      await onDelete(business.id);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete business.');
      setDeleting(false);
    }
  }

  if (!business) return null;

  return (
    <>
      <Modal visible={visible && !confirmingDelete} transparent animationType="fade" onRequestClose={onClose}>
        <View style={styles.overlay}>
          <View style={styles.card}>
            <Text style={styles.title}>Manage Business</Text>
            <Pressable style={styles.logoPicker} onPress={handlePickLogo} disabled={uploadingLogo}>
              {logoUri ? (
                <Image source={{ uri: logoUri }} style={styles.logoImage} />
              ) : (
                <GeometricBadge icon="storefront" size={64} />
              )}
              <View style={styles.logoEditBadge}>
                <MaterialIcons name="edit" size={14} color={colors.onPrimary} />
              </View>
            </Pressable>
            <Text style={styles.logoHint}>{uploadingLogo ? 'Uploading…' : 'Tap to change logo'}</Text>
            <TextField label="Business Name" value={name} onChangeText={setName} placeholder="e.g. Ada's Provisions Store" />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <View style={styles.row}>
              <View style={styles.flexField}>
                <Button title="Cancel" variant="secondary" onPress={onClose} disabled={saving || deleting} />
              </View>
              <View style={styles.flexField}>
                <Button title="Save" onPress={handleSave} loading={saving} disabled={deleting} />
              </View>
            </View>
            <View style={styles.divider} />
            <Text style={styles.deleteHint}>
              Deleting a business permanently removes its transactions, inventory, and chat history. This can't be undone.
            </Text>
            <Button
              title="Delete Business"
              variant="danger"
              onPress={() => setConfirmingDelete(true)}
              loading={deleting}
              disabled={saving}
            />
          </View>
        </View>
      </Modal>

      <ConfirmModal
        visible={confirmingDelete}
        title="Delete business?"
        message={`Delete "${business.name}"? This permanently removes its transactions, inventory, and chat history and can't be undone.`}
        confirmLabel="Delete"
        danger
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmingDelete(false)}
      />
    </>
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
  logoPicker: { alignSelf: 'center', marginTop: spacing.xs },
  logoImage: { width: 64, height: 64, borderRadius: radius.full },
  logoEditBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 22,
    height: 22,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.background,
  },
  logoHint: { ...typography.bodySm, color: colors.onSurfaceVariant, textAlign: 'center' },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  flexField: { flex: 1 },
  error: { ...typography.bodySm, color: colors.error },
  divider: { height: 1, backgroundColor: colors.outlineVariant, marginTop: spacing.sm },
  deleteHint: { ...typography.bodySm, color: colors.onSurfaceVariant },
});
