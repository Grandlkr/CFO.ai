import { MaterialIcons } from './icons/MaterialIcons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { membersApi, MEMBER_PERMISSIONS } from '../lib/api';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { BusinessRole, MemberPermissions } from '../types';
import { Button } from './Button';
import { TextField } from './TextField';

interface Props {
  businessId: string;
}

const PERMISSION_LABELS: Record<keyof MemberPermissions, string> = {
  can_edit_records: 'Edit or delete records',
  can_manage_members: 'Manage members',
  can_manage_business: 'Manage business info',
};

// Gated by can_manage_members in ManageBusinessModal -- rendering here at
// all already means the viewer has that grant (or is the owner, who always
// does). List + invite-by-email + per-row role toggle + a per-staff-row
// permissions editor + remove, all against businesses.py's /members
// endpoints from the co-owned-business backend pass.
export function MembersSection({ businessId }: Props) {
  const { session } = useAuth();
  const myUserId = session?.user.id;
  const queryClient = useQueryClient();
  const membersKey = ['members', businessId];

  const { data: members, isLoading } = useQuery({
    queryKey: membersKey,
    queryFn: () => membersApi.list(businessId),
  });

  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<BusinessRole>('staff');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [draftPermissions, setDraftPermissions] = useState<MemberPermissions | null>(null);

  async function handleInvite() {
    const trimmed = email.trim();
    if (!trimmed) {
      setError('Enter the email of an existing Òwò account.');
      return;
    }
    setInviting(true);
    setError(null);
    try {
      await membersApi.invite(businessId, trimmed, inviteRole);
      setEmail('');
      await queryClient.invalidateQueries({ queryKey: membersKey });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add that member.');
    } finally {
      setInviting(false);
    }
  }

  async function handleToggleRole(memberUserId: string, currentRole: BusinessRole) {
    setBusyUserId(memberUserId);
    setError(null);
    try {
      await membersApi.updateRole(businessId, memberUserId, currentRole === 'owner' ? 'staff' : 'owner');
      await queryClient.invalidateQueries({ queryKey: membersKey });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change that role.');
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleRemove(memberUserId: string) {
    setBusyUserId(memberUserId);
    setError(null);
    try {
      await membersApi.remove(businessId, memberUserId);
      await queryClient.invalidateQueries({ queryKey: membersKey });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove that member.');
    } finally {
      setBusyUserId(null);
    }
  }

  function toggleExpanded(memberUserId: string, currentPermissions: MemberPermissions) {
    if (expandedUserId === memberUserId) {
      setExpandedUserId(null);
      setDraftPermissions(null);
    } else {
      setExpandedUserId(memberUserId);
      setDraftPermissions({ ...currentPermissions });
    }
  }

  async function handleSavePermissions(memberUserId: string) {
    if (!draftPermissions) return;
    setBusyUserId(memberUserId);
    setError(null);
    try {
      await membersApi.updatePermissions(businessId, memberUserId, draftPermissions);
      await queryClient.invalidateQueries({ queryKey: membersKey });
      setExpandedUserId(null);
      setDraftPermissions(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save permissions.');
    } finally {
      setBusyUserId(null);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Members</Text>

      {isLoading ? (
        <ActivityIndicator color={colors.primary} />
      ) : (
        <View style={styles.list}>
          {(members ?? []).map((m) => {
            const isSelf = m.user_id === myUserId;
            const isBusy = busyUserId === m.user_id;
            // Permissions only ever apply to a STAFF row -- an owner already
            // has everything, and self-edits are blocked server-side too
            // (see businesses.py's update_business_member).
            const canEditPermissions = !isSelf && m.role !== 'owner';
            const isExpanded = expandedUserId === m.user_id;
            return (
              <View key={m.id}>
                <View style={styles.row}>
                  <Text style={styles.memberName} numberOfLines={1}>
                    {m.full_name || 'Unnamed'}
                    {isSelf ? ' (you)' : ''}
                  </Text>
                  {canEditPermissions ? (
                    <Pressable
                      onPress={() => toggleExpanded(m.user_id, m.permissions)}
                      hitSlop={8}
                      accessibilityLabel={`Edit permissions for ${m.full_name || 'member'}`}
                    >
                      <MaterialIcons name="tune" size={18} color={colors.onSurfaceVariant} />
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => (!isSelf ? handleToggleRole(m.user_id, m.role) : undefined)}
                    disabled={isSelf || isBusy}
                    style={[styles.rolePill, m.role === 'owner' && styles.rolePillOwner]}
                  >
                    <Text style={[styles.rolePillText, m.role === 'owner' && styles.rolePillTextOwner]}>
                      {m.role === 'owner' ? 'Owner' : 'Staff'}
                    </Text>
                  </Pressable>
                  {!isSelf ? (
                    <Pressable
                      onPress={() => handleRemove(m.user_id)}
                      disabled={isBusy}
                      hitSlop={8}
                      accessibilityLabel={`Remove ${m.full_name || 'member'}`}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color={colors.error} />
                      ) : (
                        <MaterialIcons name="close" size={18} color={colors.error} />
                      )}
                    </Pressable>
                  ) : (
                    <View style={{ width: 18 }} />
                  )}
                </View>
                {isExpanded && draftPermissions ? (
                  <View style={styles.permissionsPanel}>
                    {MEMBER_PERMISSIONS.map((p) => (
                      <Pressable
                        key={p}
                        style={styles.permissionRow}
                        onPress={() => setDraftPermissions({ ...draftPermissions, [p]: !draftPermissions[p] })}
                      >
                        <MaterialIcons
                          name={draftPermissions[p] ? 'check-box' : 'check-box-outline-blank'}
                          size={18}
                          color={draftPermissions[p] ? colors.primary : colors.onSurfaceVariant}
                        />
                        <Text style={styles.permissionLabel}>{PERMISSION_LABELS[p]}</Text>
                      </Pressable>
                    ))}
                    <Button
                      title="Save"
                      variant="secondary"
                      fullWidth={false}
                      onPress={() => handleSavePermissions(m.user_id)}
                      loading={isBusy}
                    />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      <View style={styles.inviteRow}>
        <View style={{ flex: 1 }}>
          <TextField
            label="Add member by email"
            value={email}
            onChangeText={setEmail}
            placeholder="teammate@example.com"
            autoCapitalize="none"
            keyboardType="email-address"
          />
        </View>
      </View>
      <View style={styles.roleToggleRow}>
        {(['staff', 'owner'] as const).map((r) => (
          <Pressable key={r} onPress={() => setInviteRole(r)} style={[styles.roleToggle, inviteRole === r && styles.roleToggleActive]}>
            <Text style={[styles.roleToggleText, inviteRole === r && styles.roleToggleTextActive]}>
              {r === 'owner' ? 'Owner' : 'Staff'}
            </Text>
          </Pressable>
        ))}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button title="Add Member" variant="secondary" onPress={handleInvite} loading={inviting} />
      <Text style={styles.hint}>The person must already have an Òwò account. Staff can log sales/expenses and stock, but can't edit, delete, or manage members -- only an owner can.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.sm, marginTop: spacing.sm },
  heading: { ...typography.title, color: colors.primary },
  list: { gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  memberName: { ...typography.body, color: colors.onSurface, flex: 1, minWidth: 0 },
  rolePill: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full, backgroundColor: colors.surfaceContainerLow },
  rolePillOwner: { backgroundColor: colors.secondaryContainer },
  rolePillText: { ...typography.label, color: colors.onSurfaceVariant },
  rolePillTextOwner: { color: colors.primary },
  inviteRow: { flexDirection: 'row', gap: spacing.sm },
  roleToggleRow: { flexDirection: 'row', gap: spacing.xs },
  roleToggle: {
    flex: 1,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    alignItems: 'center',
  },
  roleToggleActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  roleToggleText: { ...typography.bodySm, color: colors.onSurfaceVariant },
  roleToggleTextActive: { color: colors.onPrimary },
  error: { ...typography.bodySm, color: colors.error },
  hint: { ...typography.label, color: colors.onSurfaceVariant },
  permissionsPanel: { gap: spacing.xs, paddingLeft: spacing.sm, paddingBottom: spacing.sm },
  permissionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingVertical: 2 },
  permissionLabel: { ...typography.body, color: colors.onSurface },
});
