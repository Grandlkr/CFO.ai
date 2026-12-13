import { MaterialIcons } from './icons/MaterialIcons';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../lib/theme';

interface Props {
  icon: keyof typeof MaterialIcons.glyphMap;
  size?: number;
}

// The one spot in the app that carries decorative personality, per the
// African-design direction: a plain indigo circle wears a thin diagonal
// kente-strip sash (gold/terracotta/forest-green) across one corner. Used
// only for the Òwò chat avatar and the business-switcher's default (no-logo)
// icon -- deliberately not reused on data screens, where legibility comes
// first. Pure RN Views (no SVG/image dependency, since none is installed).
export function GeometricBadge({ icon, size = 44 }: Props) {
  const ribbonHeight = size * 0.24;
  return (
    <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2 }]}>
      <View
        style={[
          styles.ribbon,
          {
            width: size * 1.7,
            height: ribbonHeight,
            top: size * 0.58,
            left: -size * 0.35,
            transform: [{ rotate: '-32deg' }],
          },
        ]}
        pointerEvents="none"
      >
        {STRIPE_COLORS.map((c, i) => (
          <View key={i} style={{ flex: 1, backgroundColor: c }} />
        ))}
      </View>
      <MaterialIcons name={icon} size={size * 0.42} color={colors.onPrimary} style={styles.icon} />
    </View>
  );
}

const STRIPE_COLORS = [colors.gold, colors.terracotta, colors.forest, colors.gold];

const styles = StyleSheet.create({
  circle: {
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  ribbon: { position: 'absolute', flexDirection: 'row' },
  icon: { zIndex: 1 },
});
