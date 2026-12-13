import { MaterialIcons } from './icons/MaterialIcons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import React, { useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { inventoryApi } from '../lib/api';
import { CURRENCIES } from '../lib/currencies';
import { currencySymbol } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Business, BusinessType } from '../types';
import { Button } from './Button';
import { GeometricBadge } from './GeometricBadge';
import { TextField } from './TextField';

interface StartingItem {
  id: string;
  name: string;
  quantity: string;
  costPrice: string;
  sellPrice: string;
}

function newItem(): StartingItem {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name: '', quantity: '', costPrice: '', sellPrice: '' };
}

interface Props {
  visible: boolean;
  onClose: () => void;
  onCreate: (name: string, currency: string, openingBalance: number, businessType: BusinessType) => Promise<Business>;
  onUploadLogo: (businessId: string, uri: string, mimeType: string, fileName: string) => Promise<Business>;
}

// A real popup, matching wa's #addBizModalOverlay: logo, name, currency,
// opening balance, and an optional starting-inventory list -- replacing the
// old inline expand-in-drawer form. Business creation is the one hard-fail
// point; logo upload and starting inventory are best-effort so a hiccup in
// either doesn't strand the user with (or make them re-submit into) a
// duplicate business, same reasoning as the web version.
export function AddBusinessModal({ visible, onClose, onCreate, onUploadLogo }: Props) {
  const [businessType, setBusinessType] = useState<BusinessType>('item');
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('NGN');
  const [currencyPickerOpen, setCurrencyPickerOpen] = useState(false);
  const [openingBalance, setOpeningBalance] = useState('');
  const [items, setItems] = useState<StartingItem[]>([]);
  const [logo, setLogo] = useState<{ uri: string; mimeType: string; fileName: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  function reset() {
    setBusinessType('item');
    setName('');
    setCurrency('NGN');
    setOpeningBalance('');
    setItems([]);
    setLogo(null);
    setError(null);
    setWarning(null);
  }

  function handleClose() {
    if (saving) return;
    reset();
    onClose();
  }

  function updateItem(id: string, patch: Partial<StartingItem>) {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  }

  function removeItem(id: string) {
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  async function handlePickLogo() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Photo library access is needed to set a logo.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    setLogo({ uri: asset.uri, mimeType: asset.mimeType ?? 'image/jpeg', fileName: asset.fileName ?? `logo-${Date.now()}.jpg` });
  }

  async function handleCreate() {
    if (savingRef.current) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Business name is required.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    setWarning(null);
    try {
      const balance = Number(openingBalance || '0') || 0;
      const created = await onCreate(trimmed, currency, balance, businessType);

      const warnings: string[] = [];
      if (logo) {
        try {
          await onUploadLogo(created.id, logo.uri, logo.mimeType, logo.fileName);
        } catch {
          warnings.push('Logo upload failed — you can add it later from business settings.');
        }
      }

      const validItems = businessType === 'service' ? [] : items.filter((it) => it.name.trim());
      let inventoryFailures = 0;
      for (const it of validItems) {
        try {
          await inventoryApi.create({
            business_id: created.id,
            name: it.name.trim(),
            quantity: Number(it.quantity) || 0,
            cost_price: Number(it.costPrice) || 0,
            sell_price: Number(it.sellPrice) || 0,
          });
        } catch {
          inventoryFailures += 1;
        }
      }
      if (inventoryFailures > 0) {
        warnings.push(`${inventoryFailures} starting stock item(s) couldn't be added — add them from Stock.`);
      }

      if (warnings.length) {
        // The business itself is already safely created at this point --
        // surface the warning but still close, same as the web modal.
        setWarning(warnings.join(' '));
      }
      reset();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? `Could not create the business — ${e.message}` : 'Could not create the business.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  const currencyLabel = CURRENCIES.find((c) => c.code === currency)?.label ?? currency;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>New Business</Text>
            <Pressable onPress={handleClose} hitSlop={8}>
              <MaterialIcons name="close" size={22} color={colors.onSurfaceVariant} />
            </Pressable>
          </View>

          <KeyboardAwareScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" bottomOffset={spacing.lg}>
            <Pressable style={styles.logoPicker} onPress={handlePickLogo}>
              {logo ? <Image source={{ uri: logo.uri }} style={styles.logoImage} /> : <GeometricBadge icon="storefront" size={72} />}
              <View style={styles.logoEditBadge}>
                <MaterialIcons name="add-a-photo" size={13} color={colors.onPrimary} />
              </View>
            </Pressable>
            <Text style={styles.logoHint}>Business logo (optional)</Text>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>WHAT DOES THIS BUSINESS DO?</Text>
              <View style={styles.typeRow}>
                <Pressable
                  style={[styles.typeChip, businessType === 'item' && styles.typeChipActive]}
                  onPress={() => setBusinessType('item')}
                >
                  <Text style={[styles.typeChipText, businessType === 'item' && styles.typeChipTextActive]}>Sells Items</Text>
                </Pressable>
                <Pressable
                  style={[styles.typeChip, businessType === 'service' && styles.typeChipActive]}
                  onPress={() => setBusinessType('service')}
                >
                  <Text style={[styles.typeChipText, businessType === 'service' && styles.typeChipTextActive]}>Offers Services</Text>
                </Pressable>
              </View>
              <Text style={styles.fieldHint}>Can't be changed once the business is created.</Text>
            </View>

            <TextField label="Business Name" value={name} onChangeText={setName} placeholder="e.g. Ada's Fabric Shop" />

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>CURRENCY</Text>
              <Pressable style={styles.currencyField} onPress={() => setCurrencyPickerOpen(true)}>
                <Text style={styles.currencyFieldText}>{currencyLabel} ({currency})</Text>
                <MaterialIcons name="expand-more" size={20} color={colors.onSurfaceVariant} />
              </Pressable>
              <Text style={styles.fieldHint}>Can't be changed once the business is created.</Text>
            </View>

            <TextField
              label="Opening Balance (Optional)"
              value={openingBalance}
              onChangeText={setOpeningBalance}
              keyboardType="decimal-pad"
              prefix={currencySymbol(currency)}
              placeholder="0.00"
            />

            {businessType === 'item' ? (
              <>
                <View style={styles.divider} />
                <Text style={styles.fieldLabel}>STARTING STOCK (OPTIONAL)</Text>
                <Text style={styles.fieldHint}>Stock you already have — this won't affect your opening balance.</Text>

                {items.map((it) => (
                  <View key={it.id} style={styles.itemRow}>
                    <View style={styles.itemRowTop}>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <TextField label="Item name" value={it.name} onChangeText={(v) => updateItem(it.id, { name: v })} placeholder="e.g. Rice (50kg bag)" />
                      </View>
                      <Pressable onPress={() => removeItem(it.id)} style={styles.itemRemoveButton} hitSlop={8}>
                        <MaterialIcons name="delete-outline" size={18} color={colors.error} />
                      </Pressable>
                    </View>
                    <View style={styles.row}>
                      <View style={styles.flexField}>
                        <TextField label="Qty" value={it.quantity} onChangeText={(v) => updateItem(it.id, { quantity: v })} keyboardType="numeric" placeholder="0" />
                      </View>
                      <View style={styles.flexField}>
                        <TextField label="Cost" value={it.costPrice} onChangeText={(v) => updateItem(it.id, { costPrice: v })} keyboardType="decimal-pad" prefix={currencySymbol(currency)} placeholder="0.00" />
                      </View>
                      <View style={styles.flexField}>
                        <TextField label="Sell" value={it.sellPrice} onChangeText={(v) => updateItem(it.id, { sellPrice: v })} keyboardType="decimal-pad" prefix={currencySymbol(currency)} placeholder="0.00" />
                      </View>
                    </View>
                  </View>
                ))}

                <Pressable style={styles.addItemButton} onPress={() => setItems((prev) => [...prev, newItem()])}>
                  <MaterialIcons name="add" size={18} color={colors.primary} />
                  <Text style={styles.addItemText}>Add item</Text>
                </Pressable>
              </>
            ) : null}

            {error ? <Text style={styles.error}>{error}</Text> : null}
            {warning ? <Text style={styles.warning}>{warning}</Text> : null}
          </KeyboardAwareScrollView>

          <View style={styles.footer}>
            <View style={styles.flexField}>
              <Button title="Cancel" variant="secondary" onPress={handleClose} disabled={saving} />
            </View>
            <View style={[styles.flexField, { flex: 2 }]}>
              <Button title="Create Business" onPress={handleCreate} loading={saving} />
            </View>
          </View>
        </View>
      </View>

      <Modal visible={currencyPickerOpen} transparent animationType="fade" onRequestClose={() => setCurrencyPickerOpen(false)}>
        <Pressable style={styles.currencyOverlay} onPress={() => setCurrencyPickerOpen(false)}>
          <View style={styles.currencyCard}>
            <ScrollView>
              {CURRENCIES.map((c) => (
                <Pressable
                  key={c.code}
                  style={[styles.currencyOption, currency === c.code && styles.currencyOptionActive]}
                  onPress={() => {
                    setCurrency(c.code);
                    setCurrencyPickerOpen(false);
                  }}
                >
                  <Text style={[styles.currencyOptionText, currency === c.code && styles.currencyOptionTextActive]}>
                    {c.label} ({c.code})
                  </Text>
                  {currency === c.code ? <MaterialIcons name="check" size={18} color={colors.primary} /> : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(43, 33, 24, 0.4)', justifyContent: 'flex-end' },
  card: {
    width: '100%',
    maxHeight: '90%',
    backgroundColor: colors.background,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.outlineVariant,
  },
  title: { ...typography.title, color: colors.primary },
  body: { padding: spacing.lg, gap: spacing.md },
  logoPicker: { alignSelf: 'center' },
  logoImage: { width: 72, height: 72, borderRadius: radius.full },
  logoEditBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: radius.full,
    backgroundColor: colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.background,
  },
  logoHint: { ...typography.bodySm, color: colors.onSurfaceVariant, textAlign: 'center', marginTop: -spacing.sm },
  fieldGroup: { gap: spacing.xs },
  fieldLabel: { ...typography.label, color: colors.onSurfaceVariant, textTransform: 'uppercase' },
  fieldHint: { ...typography.bodySm, color: colors.onSurfaceVariant },
  typeRow: { flexDirection: 'row', gap: spacing.sm },
  typeChip: {
    flex: 1,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    alignItems: 'center',
  },
  typeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  typeChipText: { ...typography.label, color: colors.primary },
  typeChipTextActive: { color: colors.onPrimary },
  currencyField: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  currencyFieldText: { ...typography.body, color: colors.onSurface },
  divider: { height: 1, backgroundColor: colors.outlineVariant, marginTop: spacing.xs },
  itemRow: { gap: spacing.sm, backgroundColor: colors.surfaceContainerLow, borderRadius: radius.md, padding: spacing.sm },
  itemRowTop: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  itemRemoveButton: { padding: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  flexField: { flex: 1, minWidth: 0 },
  addItemButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderStyle: 'dashed',
    borderRadius: radius.md,
    paddingVertical: spacing.sm + 2,
  },
  addItemText: { ...typography.title, color: colors.primary },
  error: { ...typography.bodySm, color: colors.error },
  warning: { ...typography.bodySm, color: colors.secondary },
  footer: {
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.outlineVariant,
  },
  currencyOverlay: { flex: 1, backgroundColor: 'rgba(43, 33, 24, 0.4)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  currencyCard: { width: '100%', maxWidth: 340, maxHeight: '70%', backgroundColor: colors.surfaceContainerLowest, borderRadius: radius.lg, padding: spacing.xs },
  currencyOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 4, borderRadius: radius.md },
  currencyOptionActive: { backgroundColor: colors.surfaceContainerLow },
  currencyOptionText: { ...typography.body, color: colors.onSurface },
  currencyOptionTextActive: { color: colors.primary, fontWeight: '600' },
});
