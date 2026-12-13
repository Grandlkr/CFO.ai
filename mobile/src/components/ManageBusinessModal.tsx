import { MaterialIcons } from './icons/MaterialIcons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useMyRole } from '../hooks/useMyRole';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Business, BusinessDeletionResult } from '../types';
import { Button } from './Button';
import { ConfirmModal } from './ConfirmModal';
import { GeometricBadge } from './GeometricBadge';
import { MembersSection } from './MembersSection';
import { TextField } from './TextField';

interface Props {
  visible: boolean;
  business: Business | null;
  onClose: () => void;
  onRename: (businessId: string, name: string) => Promise<Business>;
  onUpdateLogo: (businessId: string, uri: string, mimeType: string, fileName: string) => Promise<Business>;
  // Deletion is never instant -- see BusinessStatus. onProposeDeletion
  // leaves the modal open afterward, showing the new pending_deletion
  // state (the `business` prop is looked up live from the store by the
  // parent, so it reflects the change on the very next render).
  onProposeDeletion: (businessId: string) => Promise<BusinessDeletionResult>;
  onVetoDeletion: (businessId: string) => Promise<void>;
  onRestore: (businessId: string) => Promise<void>;
}

function formatDeadline(iso: string | null): string {
  if (!iso) return 'soon';
  try {
    return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return 'soon';
  }
}

// Reached by swiping a business row left in BusinessSwitcherDrawer to reveal
// its pencil icon (mirrors wa's three-dot menu -> same two operations:
// rename, delete). Delete goes through ConfirmModal, same as every other
// destructive/ambiguous decision in this app -- never a silent action.
export function ManageBusinessModal({ visible, business, onClose, onRename, onUpdateLogo, onProposeDeletion, onVetoDeletion, onRestore }: Props) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dangerBusy, setDangerBusy] = useState(false);
  const [dangerError, setDangerError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [logoUri, setLogoUri] = useState<string | null>(null);
  const savingRef = useRef(false);
  const { role, permissions } = useMyRole(business?.id);
  // Fails safe: useMyRole defaults permissions to all-false while loading,
  // so a staff viewer briefly sees the same restricted state as after it
  // resolves -- never the reverse. isOwner is only for the ONE thing that's
  // never delegable (deleting the business) -- everything else below is
  // gated on the specific permission grant instead.
  const isOwner = role === 'owner';
  const canManageBusiness = permissions.can_manage_business;
  const canManageMembers = permissions.can_manage_members;

  useEffect(() => {
    if (visible && business) {
      setName(business.name);
      setLogoUri(business.logo_url);
      setError(null);
      setDangerError(null);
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

  async function handleConfirmProposeDeletion() {
    if (!business) return;
    setConfirmingDelete(false);
    setDangerBusy(true);
    setDangerError(null);
    try {
      await onProposeDeletion(business.id);
      // Stays open -- `business` re-derives live from the store on the
      // next render and now shows the pending_deletion state below.
    } catch (e) {
      setDangerError(e instanceof Error ? e.message : 'Could not request deletion.');
    } finally {
      setDangerBusy(false);
    }
  }

  async function handleVetoDeletion() {
    if (!business) return;
    setDangerBusy(true);
    setDangerError(null);
    try {
      await onVetoDeletion(business.id);
    } catch (e) {
      setDangerError(e instanceof Error ? e.message : 'Could not cancel the deletion.');
    } finally {
      setDangerBusy(false);
    }
  }

  async function handleRestore() {
    if (!business) return;
    setDangerBusy(true);
    setDangerError(null);
    try {
      await onRestore(business.id);
    } catch (e) {
      setDangerError(e instanceof Error ? e.message : 'Could not restore this business.');
    } finally {
      setDangerBusy(false);
    }
  }

  if (!business) return null;

  return (
    <>
      <Modal visible={visible && !confirmingDelete} transparent animationType="fade" onRequestClose={onClose}>
        <View style={styles.overlay}>
          <View style={styles.card}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.cardContent}>
              <Text style={styles.title}>Manage Business</Text>
              <Pressable style={styles.logoPicker} onPress={handlePickLogo} disabled={uploadingLogo || !canManageBusiness}>
                {logoUri ? (
                  <Image source={{ uri: logoUri }} style={styles.logoImage} />
                ) : (
                  <GeometricBadge icon="storefront" size={64} />
                )}
                {canManageBusiness ? (
                  <View style={styles.logoEditBadge}>
                    <MaterialIcons name="edit" size={14} color={colors.onPrimary} />
                  </View>
                ) : null}
              </Pressable>
              {canManageBusiness ? <Text style={styles.logoHint}>{uploadingLogo ? 'Uploading…' : 'Tap to change logo'}</Text> : null}
              <TextField
                label="Business Name"
                value={name}
                onChangeText={setName}
                placeholder="e.g. Ada's Provisions Store"
                editable={canManageBusiness}
              />
              {!canManageBusiness ? <Text style={styles.readOnlyHint}>You don't have permission to rename this business or change its logo.</Text> : null}
              {error ? <Text style={styles.error}>{error}</Text> : null}
              <View style={styles.row}>
                <View style={styles.flexField}>
                  <Button title="Cancel" variant="secondary" onPress={onClose} disabled={saving || dangerBusy} />
                </View>
                {canManageBusiness ? (
                  <View style={styles.flexField}>
                    <Button title="Save" onPress={handleSave} loading={saving} disabled={dangerBusy} />
                  </View>
                ) : null}
              </View>

              {canManageMembers ? <MembersSection businessId={business.id} /> : null}

              {isOwner ? (
                <>
                  <View style={styles.divider} />
                  {business.status === 'pending_deletion' ? (
                    <>
                      <Text style={styles.deleteHint}>
                        Deletion requested — this business will be archived on {formatDeadline(business.deletion_veto_deadline)} unless
                        it's cancelled. It stays fully usable by everyone until then.
                      </Text>
                      <Button title="Cancel Deletion" onPress={handleVetoDeletion} loading={dangerBusy} disabled={saving} />
                    </>
                  ) : business.status === 'archived' ? (
                    <>
                      <Text style={styles.deleteHint}>
                        This business is archived and restorable until {formatDeadline(business.deletion_purge_at)}. After that, its
                        data is permanently deleted.
                      </Text>
                      <Button title="Restore Business" onPress={handleRestore} loading={dangerBusy} disabled={saving} />
                    </>
                  ) : (
                    <>
                      <Text style={styles.deleteHint}>
                        Deleting a business gives every co-owner a full data export right away, then archives it after a 3-day window
                        any owner can cancel — it's never removed instantly. Archived data stays recoverable for 21 more days before
                        permanent deletion.
                      </Text>
                      <Button
                        title="Delete Business"
                        variant="danger"
                        onPress={() => setConfirmingDelete(true)}
                        loading={dangerBusy}
                        disabled={saving}
                      />
                    </>
                  )}
                  {dangerError ? <Text style={styles.error}>{dangerError}</Text> : null}
                </>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <ConfirmModal
        visible={confirmingDelete}
        title="Request deletion?"
        message={`Request deletion of "${business.name}"? Every co-owner gets a full data export right away. It archives in 3 days unless an owner cancels, and stays recoverable for 21 more days after that.`}
        confirmLabel="Request Deletion"
        danger
        onConfirm={handleConfirmProposeDeletion}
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
    maxHeight: '85%',
    backgroundColor: colors.background,
    borderRadius: radius.xl,
    padding: spacing.lg,
  },
  cardContent: { gap: spacing.sm },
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
  readOnlyHint: { ...typography.bodySm, color: colors.onSurfaceVariant },
  divider: { height: 1, backgroundColor: colors.outlineVariant, marginTop: spacing.sm },
  deleteHint: { ...typography.bodySm, color: colors.onSurfaceVariant },
});
