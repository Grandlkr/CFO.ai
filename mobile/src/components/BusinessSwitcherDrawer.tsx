import { MaterialIcons } from './icons/MaterialIcons';
import { Image } from 'expo-image';
import type { DrawerContentComponentProps } from 'expo-router/drawer';
import React, { useRef, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { useBusiness } from '../hooks/useBusiness';
import { useMyRole } from '../hooks/useMyRole';
import { accountApi } from '../lib/api';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { BusinessType } from '../types';
import { AddBusinessModal } from './AddBusinessModal';
import { ConfirmModal } from './ConfirmModal';
import { EditProfileModal } from './EditProfileModal';
import { GeometricBadge } from './GeometricBadge';
import { ManageBusinessModal } from './ManageBusinessModal';

// The drawer's content: list of the user's businesses, tap to switch, and
// an inline "add business" form. Opened via the header profile button or a
// half-swipe from the left edge (both are the same Drawer instance --
// react-navigation's drawer already supports edge-swipe-to-open by default).
export function BusinessSwitcherDrawer({ navigation }: DrawerContentComponentProps) {
  const { session, signOut } = useAuth();
  const {
    businesses,
    activeBusinessId,
    switchBusiness,
    addBusiness,
    renameBusiness,
    updateBusinessLogo,
    proposeBusinessDeletion,
    vetoBusinessDeletion,
    restoreBusiness,
  } = useBusiness();
  const insets = useSafeAreaInsets();
  // Only the active business's role is fetched here -- not one per row --
  // to avoid a chatty N-membership-lookup on every drawer open. Any other
  // business's role is looked up on demand inside ManageBusinessModal when
  // it's actually opened for that business.
  const { role: activeRole } = useMyRole(activeBusinessId);

  const [adding, setAdding] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  // Tracked by id, not the whole object -- looked up fresh from the live
  // `businesses` array on every render, so a status change from
  // proposeBusinessDeletion/vetoBusinessDeletion/restoreBusiness (which
  // update the store, not this local snapshot) is reflected immediately
  // instead of the modal showing a stale status until it's reopened.
  const [managingBusinessId, setManagingBusinessId] = useState<string | null>(null);
  const managingBusiness = businesses.find((b) => b.id === managingBusinessId) ?? null;
  const [confirmingDeleteAccount, setConfirmingDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);
  const swipeRefs = useRef<Record<string, Swipeable | null>>({});

  async function handleSwitch(businessId: string) {
    if (businessId !== activeBusinessId) await switchBusiness(businessId);
    navigation.closeDrawer();
  }

  async function handleCreate(name: string, currency: string, openingBalance: number, businessType: BusinessType) {
    const created = await addBusiness(name, currency, openingBalance, businessType);
    navigation.closeDrawer();
    return created;
  }

  async function handleConfirmDeleteAccount() {
    setConfirmingDeleteAccount(false);
    setDeletingAccount(true);
    setDeleteAccountError(null);
    try {
      await accountApi.deleteAccount();
      // The server-side account (and its session) is already gone at this
      // point -- signOut() just clears the local Supabase client so
      // onAuthStateChange fires and DrawerLayout's `!session` redirect to
      // /login kicks in, same as a normal logout.
      await signOut();
    } catch (e) {
      setDeleteAccountError(e instanceof Error ? e.message : 'Could not delete your account. Please try again.');
      setDeletingAccount(false);
    }
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={{ paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }}
    >
      <View style={styles.header}>
        <GeometricBadge icon="storefront" size={44} />
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Your Businesses</Text>
          {session?.user.email ? <Text style={styles.headerSubtitle}>{session.user.email}</Text> : null}
        </View>
      </View>

      <View style={styles.list}>
        {businesses.map((b) => {
          const isActive = b.id === activeBusinessId;
          const renderRightActions = (_progress: Animated.AnimatedInterpolation<number>, drag: Animated.AnimatedInterpolation<number>) => (
            <Animated.View style={{ transform: [{ translateX: drag.interpolate({ inputRange: [-80, 0], outputRange: [0, 80], extrapolate: 'clamp' }) }] }}>
              <Pressable
                style={styles.manageAction}
                onPress={() => {
                  swipeRefs.current[b.id]?.close();
                  setManagingBusinessId(b.id);
                }}
              >
                <MaterialIcons name="edit" size={20} color={colors.onPrimary} />
              </Pressable>
            </Animated.View>
          );
          // The swipe-to-reveal pencil is the primary gesture on native, but
          // react-native-gesture-handler's Swipeable is unreliable on
          // react-native-web (the platform this has mostly been tested on
          // so far) -- so a small pencil button sits on the row itself too,
          // always visible, as a gesture-independent fallback that works
          // everywhere.
          return (
            <Swipeable
              key={b.id}
              ref={(ref) => { swipeRefs.current[b.id] = ref; }}
              renderRightActions={renderRightActions}
              overshootRight={false}
              containerStyle={styles.swipeContainer}
            >
              <View style={[styles.businessRow, isActive && styles.businessRowActive]}>
                <Pressable onPress={() => handleSwitch(b.id)} style={styles.businessRowMain}>
                  <View style={[styles.businessIcon, isActive && styles.businessIconActive]}>
                    {b.logo_url ? (
                      <Image source={{ uri: b.logo_url }} style={styles.businessIconImage} />
                    ) : (
                      <MaterialIcons name="store" size={18} color={isActive ? colors.onPrimary : colors.onSurfaceVariant} />
                    )}
                  </View>
                  <Text style={[styles.businessName, isActive && styles.businessNameActive]} numberOfLines={1}>
                    {b.name}
                  </Text>
                  {b.status === 'pending_deletion' || b.status === 'archived' ? (
                    <View style={styles.statusPill}>
                      <Text style={styles.statusPillText}>{b.status === 'pending_deletion' ? 'Deletion Pending' : 'Archived'}</Text>
                    </View>
                  ) : null}
                  {isActive && activeRole ? (
                    <View style={styles.rolePill}>
                      <Text style={styles.rolePillText}>{activeRole === 'owner' ? 'Owner' : 'Staff'}</Text>
                    </View>
                  ) : null}
                  {isActive ? <MaterialIcons name="check" size={20} color={colors.primary} /> : null}
                </Pressable>
                <Pressable
                  onPress={() => setManagingBusinessId(b.id)}
                  style={styles.editButton}
                  hitSlop={8}
                  accessibilityLabel={`Manage ${b.name}`}
                >
                  <MaterialIcons name="edit" size={18} color={colors.onSurfaceVariant} />
                </Pressable>
              </View>
            </Swipeable>
          );
        })}
        {businesses.length === 0 ? <Text style={styles.emptyText}>No businesses yet — add your first one below.</Text> : null}
      </View>

      <ManageBusinessModal
        visible={managingBusiness !== null}
        business={managingBusiness}
        onClose={() => setManagingBusinessId(null)}
        onRename={renameBusiness}
        onUpdateLogo={updateBusinessLogo}
        onProposeDeletion={proposeBusinessDeletion}
        onVetoDeletion={vetoBusinessDeletion}
        onRestore={restoreBusiness}
      />

      <Pressable style={styles.addButton} onPress={() => setAdding(true)}>
        <MaterialIcons name="add" size={20} color={colors.primary} />
        <Text style={styles.addButtonText}>Add Business</Text>
      </Pressable>

      <AddBusinessModal
        visible={adding}
        onClose={() => setAdding(false)}
        onCreate={handleCreate}
        onUploadLogo={updateBusinessLogo}
      />

      <Pressable style={styles.signOutButton} onPress={() => setEditingProfile(true)}>
        <MaterialIcons name="person" size={18} color={colors.primary} />
        <Text style={styles.editProfileText}>Edit Profile</Text>
      </Pressable>

      <EditProfileModal visible={editingProfile} onClose={() => setEditingProfile(false)} />

      <Pressable style={styles.signOutButton} onPress={() => signOut()}>
        <MaterialIcons name="logout" size={18} color={colors.error} />
        <Text style={styles.signOutText}>Sign Out</Text>
      </Pressable>

      <View style={styles.dangerZoneDivider} />
      {deleteAccountError ? <Text style={styles.deleteAccountError}>{deleteAccountError}</Text> : null}
      <Pressable
        style={styles.deleteAccountButton}
        onPress={() => setConfirmingDeleteAccount(true)}
        disabled={deletingAccount}
      >
        <MaterialIcons name="delete-forever" size={18} color={colors.error} />
        <Text style={styles.signOutText}>{deletingAccount ? 'Deleting account…' : 'Delete Account'}</Text>
      </Pressable>

      <ConfirmModal
        visible={confirmingDeleteAccount}
        title="Delete your account?"
        message="Any business you solely own is permanently deleted, along with all its transactions, inventory, and chat history. A business you co-own is instead handed off to a remaining co-owner and stays intact. Your login itself is deleted either way. This can't be undone."
        confirmLabel="Delete Account"
        danger
        onConfirm={handleConfirmDeleteAccount}
        onCancel={() => setConfirmingDeleteAccount(false)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, paddingHorizontal: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.lg },
  avatar: { width: 44, height: 44, borderRadius: radius.full, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { ...typography.title, color: colors.primary },
  headerSubtitle: { ...typography.bodySm, color: colors.onSurfaceVariant },
  list: { gap: spacing.xs, marginBottom: spacing.md },
  swipeContainer: { borderRadius: radius.md, overflow: 'hidden' },
  manageAction: {
    width: 64,
    height: '100%',
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  businessRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
  },
  businessRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.sm,
    minWidth: 0,
  },
  editButton: { padding: spacing.sm, marginRight: spacing.xs },
  businessRowActive: { backgroundColor: colors.secondaryContainer },
  businessIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceContainerLow,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  businessIconImage: { width: '100%', height: '100%' },
  businessIconActive: { backgroundColor: colors.primary },
  businessName: { ...typography.body, color: colors.onSurface, flex: 1 },
  businessNameActive: { color: colors.primary, fontWeight: '600' },
  rolePill: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full, backgroundColor: colors.surfaceContainerLow },
  rolePillText: { ...typography.label, color: colors.onSurfaceVariant },
  statusPill: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full, backgroundColor: colors.errorContainer },
  statusPillText: { ...typography.label, color: colors.onErrorContainer },
  emptyText: { ...typography.bodySm, color: colors.onSurfaceVariant, paddingVertical: spacing.sm },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderStyle: 'dashed',
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
    marginBottom: spacing.lg,
  },
  addButtonText: { ...typography.title, color: colors.primary },
  signOutButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.sm },
  signOutText: { ...typography.body, color: colors.error },
  editProfileText: { ...typography.body, color: colors.primary },
  dangerZoneDivider: { height: 1, backgroundColor: colors.outlineVariant, marginTop: spacing.xs, marginBottom: spacing.xs },
  deleteAccountButton: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.sm, marginBottom: spacing.sm },
  deleteAccountError: { ...typography.bodySm, color: colors.error, marginBottom: spacing.xs },
});
