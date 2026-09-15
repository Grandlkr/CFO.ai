import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../lib/theme';

// A restrained adinkra-style row of small diamonds -- the other decorative
// spot the African-design direction calls for, confined to non-data areas
// (onboarding, empty states) and never placed behind real numbers/tables.
export function PatternDivider() {
  return (
    <View style={styles.row} pointerEvents="none">
      {DOT_COLORS.map((c, i) => (
        <View key={i} style={[styles.diamond, { backgroundColor: c }]} />
      ))}
    </View>
  );
}

const DOT_COLORS = [colors.terracotta, colors.gold, colors.forest, colors.gold, colors.terracotta];

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  diamond: { width: 7, height: 7, transform: [{ rotate: '45deg' }] },
});
