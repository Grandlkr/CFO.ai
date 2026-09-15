import React from 'react';
import { View, ViewStyle } from 'react-native';
import { colors } from '../lib/theme';

interface Props {
  size?: number;
  style?: ViewStyle;
}

// A small abstract plant accent -- three overlapping rounded, rotated
// "leaf" shapes in the same gold/terracotta/forest palette as
// GeometricBadge's kente sash. Pure Views, no image asset -- the real
// plant.png export had no usable transparency (a checkerboard flattened
// into an opaque JPEG saved with a .png extension), so this hand-built
// stand-in is what's actually in use. Deliberately small, corner-
// positioned, and non-interactive so it reads as texture rather than
// competing with the real figures on the card it sits on.
export function LeafAccent({ size = 64, style }: Props) {
  return (
    <View style={[{ width: size, height: size }, style]} pointerEvents="none">
      <Leaf color={colors.forest} rotate="25deg" w={size * 0.42} h={size * 0.95} top={size * 0.02} left={size * 0.3} />
      <Leaf color={colors.terracotta} rotate="-18deg" w={size * 0.36} h={size * 0.8} top={size * 0.14} left={size * 0.06} />
      <Leaf color={colors.gold} rotate="42deg" w={size * 0.3} h={size * 0.68} top={size * 0.22} left={size * 0.5} />
    </View>
  );
}

function Leaf({ color, rotate, w, h, top, left }: { color: string; rotate: string; w: number; h: number; top: number; left: number }) {
  return (
    <View
      style={{
        position: 'absolute',
        width: w,
        height: h,
        borderRadius: w,
        backgroundColor: color,
        opacity: 0.85,
        top,
        left,
        transform: [{ rotate }],
      }}
    />
  );
}
