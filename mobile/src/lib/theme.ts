// African-design palette: warm earthy tones (deep indigo, terracotta, gold,
// forest green) on an ivory base instead of the cool blue-on-white the app
// started with. Token *names* are unchanged from the original web-mockup
// palette so every component that already reads colors.primary/background/
// etc. picks up the new look with zero other changes. `gold`/`terracotta`/
// `forest` are new accent-only tokens, used solely by GeometricBadge and
// PatternDivider (decorative, non-data spots) -- never as the primary color
// for financial figures or data-dense screens, per the agreed design rule.
export const colors = {
  primary: '#2E3A5C', // deep indigo (adire-inspired)
  primaryContainer: '#44527A',
  onPrimary: '#ffffff',
  onPrimaryContainer: '#DCE0ED',
  secondary: '#8A5A2B', // warm terracotta-brown
  secondaryContainer: '#F3DDB0', // soft gold tint -- active nav/sync badge bg
  onSecondaryContainer: '#6B4423',
  tertiaryContainer: '#DCEEDD', // forest-green tint -- income/positive bg
  onTertiaryContainer: '#1F5C3F',
  error: '#B3261E',
  errorContainer: '#F8D9CE', // warm terracotta-tinted, replacing cold pink
  onErrorContainer: '#8C2F12',
  background: '#FBF3E7', // ivory, not stark white
  surface: '#FBF3E7',
  surfaceContainerLowest: '#FFFFFF',
  surfaceContainerLow: '#F6EBD8',
  surfaceContainer: '#F1E3C9',
  surfaceContainerHigh: '#E9D5AE',
  surfaceContainerHighest: '#E0C594',
  onSurface: '#2B2118', // warm near-black
  onSurfaceVariant: '#6B5D4A',
  outline: '#8A7A61',
  outlineVariant: '#DDCBA8',
  // Decorative accents only -- GeometricBadge / PatternDivider.
  gold: '#C99A2E',
  terracotta: '#C1592A',
  forest: '#2C6E49',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  full: 999,
} as const;

export const typography = {
  display: { fontSize: 40, fontWeight: '700' as const, letterSpacing: -0.5 },
  headline: { fontSize: 24, fontWeight: '600' as const },
  headlineSm: { fontSize: 20, fontWeight: '600' as const },
  title: { fontSize: 17, fontWeight: '600' as const },
  body: { fontSize: 15, fontWeight: '400' as const },
  bodySm: { fontSize: 13, fontWeight: '400' as const },
  label: { fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.4 },
  mono: { fontSize: 14, fontWeight: '500' as const },
};
