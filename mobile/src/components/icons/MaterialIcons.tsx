import React from 'react';
import type { ColorValue, StyleProp, ViewStyle } from 'react-native';
import Svg, { Circle, Ellipse, Path, Polygon, Rect } from 'react-native-svg';

import { glyphs, type GlyphName } from './glyphs';

// Drop-in replacement for `MaterialIcons` from @expo/vector-icons, drawn as
// inline SVG instead of from the MaterialIcons .ttf icon font. Font files
// load slowly or fail outright on budget Android WebViews and offline (the
// web build), and the user sees blank boxes; these paths ship inside the JS
// bundle, so icons render instantly with nothing to load.
//
// Same props call sites already pass (name, size, color, style) and the
// same `glyphMap` static for `keyof typeof MaterialIcons.glyphMap` typings
// -- but typed to ONLY the glyphs in glyphs.ts, so using an icon that hasn't
// been generated yet fails tsc instead of rendering nothing. Add one by
// using its name anywhere in app/ or src/ and re-running
// `node scripts/generate-icons.js`.

const ELEMENTS = { path: Path, circle: Circle, rect: Rect, polygon: Polygon, ellipse: Ellipse } as const;

export interface MaterialIconsProps {
  name: GlyphName;
  size?: number;
  color?: ColorValue;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

function MaterialIconsComponent({ name, size = 12, color = 'black', style, accessibilityLabel }: MaterialIconsProps) {
  const elements = glyphs[name];
  if (!elements) {
    if (__DEV__) console.warn(`MaterialIcons: no generated glyph for "${String(name)}" -- run scripts/generate-icons.js`);
    return null;
  }
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={color}
      style={style}
      accessibilityLabel={accessibilityLabel}
      accessible={!!accessibilityLabel}
    >
      {elements.map(([tag, attrs], i) => {
        // Attribute names/values come straight from the generated SVG data.
        const Element = ELEMENTS[tag] as unknown as React.ComponentType<Record<string, string | number>>;
        return <Element key={i} {...(attrs as Record<string, string>)} />;
      })}
    </Svg>
  );
}

// Static glyphMap mirrors @expo/vector-icons' API shape (only its keys are
// ever used, for typing).
export const MaterialIcons = Object.assign(MaterialIconsComponent, { glyphMap: glyphs });
