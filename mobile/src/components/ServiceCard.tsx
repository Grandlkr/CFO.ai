import { MaterialIcons } from './icons/MaterialIcons';
import { Image } from 'expo-image';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatCurrency } from '../lib/format';
import { colors, radius, spacing, typography } from '../lib/theme';
import type { Service } from '../types';
import { Card } from './Card';

interface Props {
  service: Service;
  currency: string;
  onPress?: () => void;
}

export function ServiceCard({ service, currency, onPress }: Props) {
  return (
    <Pressable onPress={onPress} disabled={!onPress}>
      <Card style={styles.card}>
        <View style={styles.row}>
          <View style={styles.left}>
            {service.image_url ? (
              <Image source={{ uri: service.image_url }} style={styles.thumb} />
            ) : (
              <View style={styles.thumbPlaceholder}>
                <MaterialIcons name="design-services" size={20} color={colors.onSurfaceVariant} />
              </View>
            )}
            <Text style={styles.name} numberOfLines={1}>{service.name}</Text>
          </View>
          <Text style={styles.price}>{formatCurrency(service.price, currency)}</Text>
        </View>
        {service.logged_by ? <Text style={styles.loggedBy}>by {service.logged_by}</Text> : null}
        {service.edited_by_name ? <Text style={styles.loggedBy}>edited by {service.edited_by_name}</Text> : null}
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.sm, gap: spacing.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  left: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1, minWidth: 0 },
  thumb: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.surfaceContainer },
  thumbPlaceholder: {
    width: 36,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { ...typography.title, color: colors.primary, flexShrink: 1 },
  price: { ...typography.mono, color: colors.primary },
  loggedBy: { ...typography.label, color: colors.onSurfaceVariant },
});
