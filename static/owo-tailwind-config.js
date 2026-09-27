// The single source of truth for wa's Tailwind theme -- palette (Adire
// Indigo / Camwood / Parchment / Gold / Forest Green), radii, spacing, and
// the type scale. Used in exactly one place now: required directly by the
// root tailwind.config.js at build time (`npm run build:css`, see
// package.json), which compiles it into static/owo-tailwind.css -- the
// stylesheet every template links to. This file is no longer loaded in the
// browser at all (no template has a <script src="/static/owo-tailwind-
// config.js"> tag anymore) -- the module.exports branch below is what
// actually runs. The `typeof window` branch only exists as a defensive
// fallback in case something ever re-adds a browser <script> tag for this
// file by mistake; it is not the live path.
//
// `wp-*` tokens below are a SECOND, additive palette/radius/type scale --
// copied verbatim from mobile/src/lib/theme.ts (the Expo/React Native app,
// "wp"). They exist only so wa's mobile-width UI (<768px) can be reskinned
// to match wp's actual look without touching a single existing token used
// by desktop chrome. Never repurpose an existing bare token name for this --
// add a new `wp-` one instead, so `bg-primary` etc. keep meaning exactly
// what they meant before this existed.
var OwoTailwindConfig = {
  darkMode: "class",
  theme: {
    extend: {
      "colors": {
        "wp-primary": "#2E3A5C",
        "wp-primary-container": "#44527A",
        "wp-on-primary": "#ffffff",
        "wp-on-primary-container": "#DCE0ED",
        "wp-secondary": "#8A5A2B",
        "wp-secondary-container": "#F3DDB0",
        "wp-on-secondary-container": "#6B4423",
        "wp-tertiary-container": "#DCEEDD",
        "wp-on-tertiary-container": "#1F5C3F",
        "wp-error": "#B3261E",
        "wp-error-container": "#F8D9CE",
        "wp-on-error-container": "#8C2F12",
        "wp-background": "#FBF3E7",
        "wp-surface": "#FBF3E7",
        "wp-surface-container-lowest": "#FFFFFF",
        "wp-surface-container-low": "#F6EBD8",
        "wp-surface-container": "#F1E3C9",
        "wp-surface-container-high": "#E9D5AE",
        "wp-surface-container-highest": "#E0C594",
        "wp-on-surface": "#2B2118",
        "wp-on-surface-variant": "#6B5D4A",
        "wp-outline": "#8A7A61",
        "wp-outline-variant": "#DDCBA8",
        "wp-gold": "#C99A2E",
        "wp-terracotta": "#C1592A",
        "wp-forest": "#2C6E49",
        "surface-container-highest": "#D6CCAF",
        "on-tertiary-fixed": "#16301C",
        "outline": "#8C8776",
        "on-tertiary-fixed-variant": "#3C6E47",
        "on-secondary-container": "#6B5313",
        "primary-container": "#2E3B66",
        "on-secondary-fixed-variant": "#6B5313",
        "surface-variant": "#D6CCAF",
        "surface-container-low": "#F5F1E7",
        "primary": "#1E2A52",
        "on-error-container": "#7A2A1F",
        "secondary-fixed-dim": "#E3D291",
        "surface-container": "#EFE9DC",
        "secondary-fixed": "#F0E6C4",
        "surface-container-high": "#E3DCC9",
        "primary-fixed": "#C7CCDA",
        "outline-variant": "#D9D2BF",
        "on-primary": "#ffffff",
        "on-secondary": "#ffffff",
        "background": "#ECE7DD",
        "inverse-on-surface": "#ECE7DD",
        "surface-tint": "#1E2A52",
        "inverse-primary": "#A9B2CC",
        "inverse-surface": "#2A2A2A",
        "on-secondary-fixed": "#4A3A0D",
        "tertiary-container": "#DCEADD",
        "tertiary": "#3C6E47",
        "secondary-container": "#F0E6C4",
        "on-primary-fixed": "#1E2A52",
        "tertiary-fixed": "#DCEADD",
        "on-background": "#1B1B1B",
        "surface": "#ECE7DD",
        "on-surface-variant": "#5C5850",
        "surface-bright": "#ECE7DD",
        "on-surface": "#1B1B1B",
        "tertiary-fixed-dim": "#3C6E47",
        "secondary": "#C9A227",
        "primary-fixed-dim": "#9AA3C2",
        "on-primary-container": "#C7CCDA",
        "surface-container-lowest": "#ffffff",
        "on-tertiary-container": "#3C6E47",
        "error": "#A63D2F",
        "surface-dim": "#DCD2B8",
        "on-tertiary": "#ffffff",
        "error-container": "#F3DAD3",
        "on-error": "#ffffff",
        "on-primary-fixed-variant": "#2E3B66"
      },
      "borderRadius": {
        "DEFAULT": "0.375rem",
        "lg": "0.625rem",
        "xl": "1rem",
        "full": "0.75rem",
        "wp-sm": "0.5rem",
        "wp-md": "0.75rem",
        "wp-lg": "1rem",
        "wp-xl": "1.5rem",
        "wp-full": "9999px"
      },
      "spacing": {
        "stack-lg": "32px",
        "stack-sm": "8px",
        "unit": "8px",
        "gutter": "24px",
        "margin-mobile": "16px",
        "stack-md": "16px",
        "container-max-width": "1280px",
        "margin-desktop": "40px"
      },
      "fontFamily": {
        "mono-data": ["DM Sans"],
        "headline-lg": ["DM Serif Display"],
        "headline-md": ["DM Serif Display"],
        "body-md": ["DM Sans"],
        "body-lg": ["DM Sans"],
        "title-lg": ["DM Sans"],
        "display-lg": ["DM Serif Display"],
        "headline-lg-mobile": ["DM Serif Display"],
        "label-md": ["DM Sans"]
      },
      "fontSize": {
        "mono-data": ["15px", {"lineHeight": "24px", "fontWeight": "500"}],
        "headline-lg": ["40px", {"lineHeight": "50px", "fontWeight": "400"}],
        "headline-md": ["25px", {"lineHeight": "34px", "fontWeight": "400"}],
        "body-md": ["15px", {"lineHeight": "24px", "fontWeight": "400"}],
        "body-lg": ["16px", {"lineHeight": "26px", "fontWeight": "400"}],
        "title-lg": ["18px", {"lineHeight": "28px", "fontWeight": "600"}],
        "display-lg": ["52px", {"lineHeight": "60px", "letterSpacing": "-0.01em", "fontWeight": "400"}],
        "headline-lg-mobile": ["34px", {"lineHeight": "44px", "fontWeight": "400"}],
        "label-md": ["12px", {"lineHeight": "18px", "letterSpacing": "0.05em", "fontWeight": "600"}],
        "wp-display": ["40px", {"lineHeight": "48px", "fontWeight": "700"}],
        "wp-headline": ["24px", {"lineHeight": "30px", "fontWeight": "600"}],
        "wp-headline-sm": ["20px", {"lineHeight": "26px", "fontWeight": "600"}],
        "wp-title": ["17px", {"lineHeight": "22px", "fontWeight": "600"}],
        "wp-body": ["15px", {"lineHeight": "21px", "fontWeight": "400"}],
        "wp-body-sm": ["13px", {"lineHeight": "18px", "fontWeight": "400"}],
        "wp-label": ["11px", {"lineHeight": "14px", "letterSpacing": "0.04em", "fontWeight": "500"}],
        "wp-mono": ["14px", {"lineHeight": "18px", "fontWeight": "500"}]
      }
    }
  }
};

if (typeof module === "object" && module.exports) {
  module.exports = OwoTailwindConfig;
} else if (typeof window !== "undefined") {
  window.OwoTailwindConfig = OwoTailwindConfig;
}
