import React from 'react';
import { View } from 'react-native';
import { colors } from '../lib/theme';

// The reference's actual graphic: a handful of diamond outlines cascading
// from the top-right corner, largest at the corner and shrinking as they
// step down and to the left -- not a uniform tiled texture across the
// whole screen (that was the wrong read of it the first time). Plain
// Views (bordered, rotated squares), same technique as GeometricBadge,
// since no SVG/image asset pipeline is set up here. Absolutely positioned
// in the corner of whatever it's placed in, non-interactive.
const DIAMONDS = [
  { size: 120, top: -50, right: -40 },
  { size: 90, top: 20, right: 60 },
  { size: 64, top: 90, right: -10 },
  { size: 46, top: 140, right: 90 },
  { size: 32, top: 185, right: 20 },
];

export function BackgroundPattern() {
  return (
    <View style={{ position: 'absolute', top: 0, right: 0, width: 220, height: 260, overflow: 'hidden' }} pointerEvents="none">
      {DIAMONDS.map((d, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            top: d.top,
            right: d.right,
            width: d.size,
            height: d.size,
            borderWidth: 1.5,
            borderColor: colors.gold,
            opacity: 0.18,
            transform: [{ rotate: '45deg' }],
          }}
        />
      ))}
    </View>
  );
}
