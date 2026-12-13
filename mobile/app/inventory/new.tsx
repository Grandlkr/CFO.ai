import { MaterialIcons } from '../../src/components/icons/MaterialIcons';
import { Image } from 'expo-image';
import { useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Button } from '../../src/components/Button';
import { TextField } from '../../src/components/TextField';
import { useBusiness } from '../../src/hooks/useBusiness';
import { useLedger } from '../../src/hooks/useLedger';
import { useMyRole } from '../../src/hooks/useMyRole';
import { useServices } from '../../src/hooks/useServices';
import { inventoryApi, servicesApi } from '../../src/lib/api';
import { currencySymbol } from '../../src/lib/format';
import { goBackOrReplace } from '../../src/lib/navigation';
import { colors, radius, spacing, typography } from '../../src/lib/theme';

// One screen for both add and edit, and for both business types -- ?id=
// switches it into edit mode, prefilling from the already-loaded cache
// (mirrors wa's Inventory.html, where tapping a card opens the same
// slide-up form pre-filled instead of a separate edit screen). Which form
// (item vs service) it renders is driven by the active business's
// business_type, not by anything about the id itself.
export default function NewInventoryItemScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { profile, businesses, activeBusinessId } = useBusiness();
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) ?? null;
  const isService = activeBusiness?.business_type === 'service';
  const { inventory } = useLedger();
  const { services } = useServices();
  const editingItem = id && !isService ? inventory.find((i) => i.id === id) ?? null : null;
  const editingService = id && isService ? services.find((s) => s.id === id) ?? null : null;
  const isEditing = Boolean(id);
  const { permissions } = useMyRole(profile?.businessId);
  // Only PATCHing an existing item/service needs the can_edit_records grant
  // now -- always true for an owner, opt-in for staff. Creating a new one
  // (isEditing === false) stays open to any member, same as before. Fails
  // safe: useMyRole defaults permissions to all-false while loading, so a
  // staff viewer briefly sees the same read-only state as once it resolves.
  const readOnly = isEditing && !permissions.can_edit_records;

  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('0');
  const [costPrice, setCostPrice] = useState('');
  const [sellPrice, setSellPrice] = useState('');
  const [servicePrice, setServicePrice] = useState('');
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [pickedImage, setPickedImage] = useState<{ uri: string; mimeType: string; fileName: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false); // synchronous re-entrancy guard, see transactions/new.tsx

  const currency = profile?.currency ?? 'NGN';

  useEffect(() => {
    if (editingItem) {
      setName(editingItem.name);
      setQuantity(String(editingItem.quantity));
      setCostPrice(String(editingItem.cost_price));
      setSellPrice(String(editingItem.sell_price));
      setImageUri(editingItem.image_url ?? null);
    }
  }, [editingItem?.id]);

  useEffect(() => {
    if (editingService) {
      setName(editingService.name);
      setServicePrice(String(editingService.price));
      setImageUri(editingService.image_url ?? null);
    }
  }, [editingService?.id]);

  async function handlePickImage() {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setError('Photo library access is needed to add a photo.');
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
    const fileName = asset.fileName ?? `stock-${Date.now()}.jpg`;
    const mimeType = asset.mimeType ?? 'image/jpeg';
    setImageUri(asset.uri);
    setPickedImage({ uri: asset.uri, mimeType, fileName });
  }

  async function handleSubmit() {
    if (savingRef.current) return;
    savingRef.current = true;
    setError(null);
    if (!name.trim()) {
      setError(isService ? 'Please enter a service name.' : 'Please enter an item name.');
      savingRef.current = false;
      return;
    }
    if (!profile) {
      setError('No business is set up yet.');
      savingRef.current = false;
      return;
    }
    setSaving(true);
    try {
      let recordId: string | undefined;
      if (isService) {
        const payload = { business_id: profile.businessId, name: name.trim(), price: Number(servicePrice) || 0 };
        recordId = editingService
          ? editingService.id
          : (await servicesApi.create(payload))[0]?.id;
        if (editingService) {
          await servicesApi.update(profile.businessId, editingService.id, payload);
        }
        if (pickedImage && recordId) {
          await servicesApi.uploadImage(profile.businessId, recordId, pickedImage.uri, pickedImage.mimeType, pickedImage.fileName);
        }
      } else {
        const payload = {
          business_id: profile.businessId,
          name: name.trim(),
          quantity: Number(quantity) || 0,
          cost_price: Number(costPrice) || 0,
          sell_price: Number(sellPrice) || 0,
        };
        recordId = editingItem
          ? editingItem.id
          : (await inventoryApi.create(payload))[0]?.id;
        if (editingItem) {
          await inventoryApi.update(profile.businessId, editingItem.id, payload);
        }
        if (pickedImage && recordId) {
          await inventoryApi.uploadImage(profile.businessId, recordId, pickedImage.uri, pickedImage.mimeType, pickedImage.fileName);
        }
      }
      goBackOrReplace('/inventory');
    } catch (e) {
      setError(
        e instanceof Error
          ? `Couldn't save — ${e.message}. This needs a connection; changes aren't queued offline.`
          : 'Something went wrong.'
      );
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  return (
    <KeyboardAwareScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" bottomOffset={spacing.lg}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>
          {isEditing ? (isService ? 'Edit Service' : 'Edit Item') : (isService ? 'Add New Service' : 'Add New Item')}
        </Text>
        <Pressable onPress={() => goBackOrReplace('/inventory')}>
          <MaterialIcons name="close" size={24} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>

      <Pressable style={styles.imagePicker} onPress={handlePickImage} disabled={readOnly}>
        {imageUri ? (
          <Image source={{ uri: imageUri }} style={styles.imagePreview} />
        ) : (
          <View style={styles.imagePlaceholder}>
            <MaterialIcons name="add-a-photo" size={26} color={colors.onSurfaceVariant} />
          </View>
        )}
        {!readOnly ? <Text style={styles.imageHint}>{imageUri ? 'Change photo' : 'Add a photo (optional)'}</Text> : null}
      </Pressable>

      {isService ? (
        <>
          <TextField label="Service Name" value={name} onChangeText={setName} placeholder="e.g. Haircut" editable={!readOnly} />
          <TextField label="Price" value={servicePrice} onChangeText={setServicePrice} keyboardType="decimal-pad" prefix={currencySymbol(currency)} placeholder="0.00" editable={!readOnly} />
        </>
      ) : (
        <>
          <TextField label="Item Name" value={name} onChangeText={setName} placeholder="e.g. Rice (50kg bag)" editable={!readOnly} />
          <TextField label="Quantity" value={quantity} onChangeText={setQuantity} keyboardType="numeric" editable={!readOnly} />
          <View style={styles.row}>
            <View style={styles.flexField}>
              <TextField label="Cost Price (per unit)" value={costPrice} onChangeText={setCostPrice} keyboardType="decimal-pad" prefix={currencySymbol(currency)} placeholder="0.00" editable={!readOnly} />
            </View>
            <View style={styles.flexField}>
              <TextField label="Sell Price (per unit)" value={sellPrice} onChangeText={setSellPrice} keyboardType="decimal-pad" prefix={currencySymbol(currency)} placeholder="0.00" editable={!readOnly} />
            </View>
          </View>
        </>
      )}

      {readOnly ? <Text style={styles.error}>Only the business owner can edit an existing {isService ? 'service' : 'item'} -- ask them to make this change.</Text> : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {!readOnly ? <Button title={isEditing ? 'Update' : 'Save'} onPress={handleSubmit} loading={saving} /> : null}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: spacing.lg, gap: spacing.md, backgroundColor: colors.background, flexGrow: 1 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { ...typography.headline, color: colors.primary },
  imagePicker: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  imagePreview: { width: 64, height: 64, borderRadius: radius.md, backgroundColor: colors.surfaceContainer },
  imagePlaceholder: {
    width: 64,
    height: 64,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageHint: { ...typography.bodySm, color: colors.onSurfaceVariant },
  row: { flexDirection: 'row', gap: spacing.md },
  flexField: { flex: 1, minWidth: 0 },
  error: { ...typography.bodySm, color: colors.error },
});
