import { MaterialIcons } from '../../../src/components/icons/MaterialIcons';
import { router } from 'expo-router';
import React, { useMemo } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { EmptyState } from '../../../src/components/EmptyState';
import { InventoryCard } from '../../../src/components/InventoryCard';
import { OfflineBanner } from '../../../src/components/OfflineBanner';
import { ServiceCard } from '../../../src/components/ServiceCard';
import { StatCard } from '../../../src/components/StatCard';
import { useBusiness } from '../../../src/hooks/useBusiness';
import { useLedger } from '../../../src/hooks/useLedger';
import { useServices } from '../../../src/hooks/useServices';
import { formatCurrency } from '../../../src/lib/format';
import { isLowStock } from '../../../src/lib/inventoryMatch';
import { colors, radius, spacing, typography } from '../../../src/lib/theme';

// Same tab slot/route for both business types -- see (tabs)/_layout.tsx.
// A service business has nothing to track here, so this renders its
// Services catalog (name/price/photo) instead of Stock.
export default function InventoryScreen() {
  const { profile, businesses, activeBusinessId } = useBusiness();
  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) ?? null;
  const isService = activeBusiness?.business_type === 'service';

  return isService ? <ServicesContent /> : <StockContent />;
}

function StockContent() {
  const { profile } = useBusiness();
  const { inventory, refreshing, isOnline, lastSyncedAt, refresh } = useLedger();
  const currency = profile?.currency ?? 'NGN';

  const stats = useMemo(() => {
    const totalValue = inventory.reduce((s, i) => s + i.quantity * i.sell_price, 0);
    const lowStockCount = inventory.filter(isLowStock).length;
    return { totalValue, lowStockCount };
  }, [inventory]);

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Text style={styles.title}>Stock</Text>
        <Pressable style={styles.addButton} onPress={() => router.push('/inventory/new')}>
          <MaterialIcons name="add" size={18} color={colors.onPrimary} />
          <Text style={styles.addButtonText}>Add Item</Text>
        </Pressable>
      </View>

      {!isOnline ? (
        <View style={styles.bannerWrap}>
          <OfflineBanner lastSyncedAt={lastSyncedAt} />
        </View>
      ) : null}

      {!profile ? (
        <EmptyState icon="storefront" title="Add your first business" message="Switch or add a business to start tracking inventory." />
      ) : inventory.length === 0 ? (
        <EmptyState
          icon="inventory-2"
          title="No inventory yet"
          message="Add the items you sell or stock so Òwò can track quantities and value automatically."
          actionLabel="Add First Item"
          onAction={() => router.push('/inventory/new')}
        />
      ) : (
        <FlatList
          data={inventory}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => refresh()} />}
          ListHeaderComponent={
            <View style={styles.statsRow}>
              <StatCard label="Total Value" value={formatCurrency(stats.totalValue, currency)} icon="payments" />
              <StatCard label="Low Stock" value={`${stats.lowStockCount} Items`} icon="warning" tone={stats.lowStockCount > 0 ? 'negative' : 'default'} />
            </View>
          }
          renderItem={({ item }) => (
            <InventoryCard item={item} currency={currency} onPress={() => router.push(`/inventory/new?id=${item.id}`)} />
          )}
        />
      )}
    </View>
  );
}

function ServicesContent() {
  const { profile } = useBusiness();
  const { services, refreshing, refresh } = useServices();
  const currency = profile?.currency ?? 'NGN';

  return (
    <View style={styles.flex}>
      <View style={styles.header}>
        <Text style={styles.title}>Services</Text>
        <Pressable style={styles.addButton} onPress={() => router.push('/inventory/new')}>
          <MaterialIcons name="add" size={18} color={colors.onPrimary} />
          <Text style={styles.addButtonText}>Add Service</Text>
        </Pressable>
      </View>

      {!profile ? (
        <EmptyState icon="storefront" title="Add your first business" message="Switch or add a business to start listing services." />
      ) : services.length === 0 ? (
        <EmptyState
          icon="design-services"
          title="No services yet"
          message="List the services this business offers so Òwò can suggest their price automatically."
          actionLabel="Add First Service"
          onAction={() => router.push('/inventory/new')}
        />
      ) : (
        <FlatList
          data={services}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => refresh()} />}
          ListHeaderComponent={
            <View style={styles.statsRow}>
              <StatCard label="Total Services" value={String(services.length)} icon="design-services" />
            </View>
          }
          renderItem={({ item }) => (
            <ServiceCard service={item} currency={currency} onPress={() => router.push(`/inventory/new?id=${item.id}`)} />
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.outlineVariant,
  },
  title: { ...typography.headlineSm, color: colors.primary },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
  },
  addButtonText: { ...typography.label, color: colors.onPrimary },
  bannerWrap: { paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  list: { padding: spacing.md, paddingBottom: spacing.xl * 2, gap: spacing.sm },
  statsRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md },
});
