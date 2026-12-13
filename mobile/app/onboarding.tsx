import { MaterialIcons } from '../src/components/icons/MaterialIcons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import React, { useRef, useState } from 'react';
import { ImageBackground, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../src/components/Button';
import { Card } from '../src/components/Card';
import { GeometricBadge } from '../src/components/GeometricBadge';
import { PatternDivider } from '../src/components/PatternDivider';
import { TextField } from '../src/components/TextField';
import { useBusiness } from '../src/hooks/useBusiness';
import { inventoryApi } from '../src/lib/api';
import { CURRENCIES } from '../src/lib/currencies';
import { currencySymbol } from '../src/lib/format';
import { colors, radius, spacing, typography } from '../src/lib/theme';
import type { BusinessType } from '../src/types';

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

// Mirrors wa's #addBizModalOverlay / wp's AddBusinessModal field set (logo,
// name, currency dropdown, opening balance, optional starting stock) --
// this is the first business a new account creates, so it gets the same
// capabilities as adding any later one from the drawer, just as a full
// screen instead of a popup (there's no "drawer" to pop it over yet).
export default function OnboardingScreen() {
  const { addBusiness, updateBusinessLogo } = useBusiness();
  const insets = useSafeAreaInsets();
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
  const savingRef = useRef(false); // synchronous re-entrancy guard, see transactions/new.tsx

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

  async function handleSave() {
    if (savingRef.current) return;
    savingRef.current = true;
    setError(null);
    setWarning(null);
    if (!name.trim()) {
      setError('Please enter your business name.');
      savingRef.current = false;
      return;
    }
    const balance = Number(openingBalance || '0');
    if (Number.isNaN(balance)) {
      setError('Opening balance must be a number.');
      savingRef.current = false;
      return;
    }
    setSaving(true);
    try {
      const created = await addBusiness(name.trim(), currency, balance, businessType);

      // Business creation is the one hard-fail point -- logo upload and
      // starting stock are best-effort so a hiccup in either doesn't strand
      // a brand-new account re-submitting into a duplicate business, same
      // reasoning as AddBusinessModal.
      const warnings: string[] = [];
      if (logo) {
        try {
          await updateBusinessLogo(created.id, logo.uri, logo.mimeType, logo.fileName);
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
      if (warnings.length) setWarning(warnings.join(' '));

      router.replace('/(drawer)/(tabs)/dashboard');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create your business. Please try again.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  return (
    <View style={styles.flex}>
      {/* A single large illustration, not a seamless tile -- unlike
          pattern.png (dashboard/insight cards), 'repeat' here just stacked
          multiple copies of the whole plant+bird graphic down the screen,
          which is what was overflowing/breaking the layout. 'cover' scales
          it as one watermark filling the screen behind the form instead. */}
      <ImageBackground
        source={require('../assets/images/plant.png')}
        resizeMode="cover"
        style={[StyleSheet.absoluteFill, styles.bgPattern]}
        imageStyle={styles.bgPatternImage}
      />
      {/* A real row in normal flow, not a chip floating over the content --
          this is what let the old version's title need an artificial
          paddingRight just to avoid the button. Modern onboarding flows
          (Linear, Notion, Stripe's own onboarding, ...) put the close
          control alone in its own slim top bar, then let the heading breathe
          on its own line below with nothing to dodge. */}
      <View style={[styles.topBar, { paddingTop: insets.top + spacing.xs }]}>
        <Pressable
          onPress={() => router.replace('/(drawer)/(tabs)/dashboard')}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        >
          <MaterialIcons name="close" size={24} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>
      <KeyboardAwareScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" bottomOffset={spacing.lg}>
        <View style={styles.header}>
          <Text style={styles.title}>Set up your business</Text>
          <Text style={styles.subtitle}>Takes less than a minute — this shapes everything else in the app.</Text>
        </View>

        <PatternDivider />

        <View style={styles.form}>
          <Pressable style={styles.logoPicker} onPress={handlePickLogo}>
            {logo ? <Image source={{ uri: logo.uri }} style={styles.logoImage} /> : <GeometricBadge icon="storefront" size={72} />}
            <View style={styles.logoEditBadge}>
              <MaterialIcons name="add-a-photo" size={13} color={colors.onPrimary} />
            </View>
          </Pressable>
          <Text style={styles.logoHint}>Business logo (optional)</Text>

          <View style={{ gap: spacing.xs }}>
            <Text style={styles.fieldLabel}>WHAT DOES THIS BUSINESS DO?</Text>
            <View style={styles.row}>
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

          <TextField label="Business Name" value={name} onChangeText={setName} placeholder="e.g. Ada's Provisions Store" />

          {/* Currency + opening balance collapsed into one row -- currency
              is a dropdown (CURRENCIES, same list AddBusinessModal uses),
              not free text, so it can't end up as anything but a real
              supported code. */}
          <View style={styles.row}>
            <View style={styles.currencyFlexField}>
              <Text style={styles.fieldLabel}>CURRENCY</Text>
              <Pressable style={styles.currencyField} onPress={() => setCurrencyPickerOpen(true)}>
                <Text style={styles.currencyFieldText} numberOfLines={1}>{currency}</Text>
                <MaterialIcons name="expand-more" size={18} color={colors.onSurfaceVariant} />
              </Pressable>
            </View>
            <View style={styles.balanceFlexField}>
              <TextField
                label="Opening Balance"
                value={openingBalance}
                onChangeText={setOpeningBalance}
                keyboardType="decimal-pad"
                prefix={currencySymbol(currency)}
                placeholder="0.00"
              />
            </View>
          </View>
          <Text style={styles.fieldHint}>Currency can't be changed once the business is created.</Text>
        </View>

        {businessType === 'item' ? (
          <View style={styles.form}>
            <View style={styles.divider} />
            <Text style={styles.fieldLabel}>STARTING STOCK (OPTIONAL)</Text>
            <Text style={styles.fieldHint}>Stock you already have — this won't affect your opening balance.</Text>

            {items.map((it) => (
              <View key={it.id} style={styles.itemRow}>
                <View style={styles.itemRowTop}>
                  <View style={styles.itemNameField}>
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
          </View>
        ) : null}

        <Card style={styles.explainer}>
          <View style={styles.explainerHeader}>
            <MaterialIcons name="auto-awesome" size={18} color={colors.primary} />
            <Text style={styles.explainerTitle}>How entries work</Text>
          </View>
          <Text style={styles.explainerText}>
            {businessType === 'item'
              ? "Every Sale or Expense you log names an item. A Sale automatically reduces that item's stock in Inventory; a restock Expense automatically increases it. If an item isn't in Inventory yet, or a sale would exceed what's in stock, Òwò always asks you to confirm first — nothing changes silently."
              : 'Every Sale or Expense you log names the service or cost involved. There\'s no stock to track, so nothing else happens automatically — just a clean record of what came in and went out.'}
          </Text>
        </Card>

        <Card style={styles.explainer}>
          <View style={styles.explainerHeader}>
            <MaterialIcons name="storefront" size={18} color={colors.primary} />
            <Text style={styles.explainerTitle}>Multiple businesses</Text>
          </View>
          <Text style={styles.explainerText}>
            You can add more businesses any time from the menu (swipe from the left edge, or tap your business
            name at the top of any screen) and switch between them — each keeps its own transactions, inventory,
            and chat history.
          </Text>
        </Card>

        {error ? <Text style={styles.error}>{error}</Text> : null}
        {warning ? <Text style={styles.warning}>{warning}</Text> : null}
        <Button title="Get Started" onPress={handleSave} loading={saving} />
      </KeyboardAwareScrollView>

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
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background, overflow: 'hidden' },
  bgPattern: { overflow: 'hidden' },
  bgPatternImage: { opacity: 0.25 },
  // No backgroundColor here (unlike before) -- that would paint over and
  // fully hide the pattern image sitting behind it. `flex` above now
  // carries the solid background instead.
  container: { padding: spacing.lg, paddingTop: spacing.md, gap: spacing.lg, flexGrow: 1 },
  // A real row above the ScrollView, not an overlay -- nothing for the
  // heading below to dodge, so it no longer needs artificial padding to
  // avoid overlapping a floating button.
  topBar: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xs, alignItems: 'flex-end' },
  header: { gap: spacing.xs },
  title: { ...typography.headline, fontWeight: '800', color: colors.primary },
  subtitle: { ...typography.body, color: colors.onSurfaceVariant },
  form: { gap: spacing.md },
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
  logoHint: { ...typography.bodySm, color: colors.onSurfaceVariant, textAlign: 'center' },
  row: { flexDirection: 'row', gap: spacing.sm },
  currencyFlexField: { gap: spacing.xs, width: 110 },
  balanceFlexField: { flex: 1, minWidth: 0 },
  fieldLabel: { ...typography.label, color: colors.onSurfaceVariant, textTransform: 'uppercase' },
  fieldHint: { ...typography.bodySm, color: colors.onSurfaceVariant },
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
  divider: { height: 1, backgroundColor: colors.outlineVariant },
  itemRow: { gap: spacing.sm, backgroundColor: colors.surfaceContainerLow, borderRadius: radius.md, padding: spacing.sm },
  itemRowTop: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  itemNameField: { flex: 1, minWidth: 0 },
  itemRemoveButton: { padding: spacing.sm },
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
  explainer: { gap: spacing.xs, backgroundColor: colors.surfaceContainerLow, borderColor: 'transparent' },
  explainerHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  explainerTitle: { ...typography.title, color: colors.primary },
  explainerText: { ...typography.bodySm, color: colors.onSurfaceVariant },
  error: { ...typography.bodySm, color: colors.error },
  warning: { ...typography.bodySm, color: colors.secondary },
  currencyOverlay: { flex: 1, backgroundColor: 'rgba(43, 33, 24, 0.4)', alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  currencyCard: { width: '100%', maxWidth: 340, maxHeight: '70%', backgroundColor: colors.surfaceContainerLowest, borderRadius: radius.lg, padding: spacing.xs },
  currencyOption: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.md, paddingVertical: spacing.sm + 4, borderRadius: radius.md },
  currencyOptionActive: { backgroundColor: colors.surfaceContainerLow },
  currencyOptionText: { ...typography.body, color: colors.onSurface },
  currencyOptionTextActive: { color: colors.primary, fontWeight: '600' },
});
