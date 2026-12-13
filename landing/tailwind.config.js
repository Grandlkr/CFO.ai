// Compiles the landing pages' Tailwind ahead of time (`npm run build:landing-css`
// from the repo root -> landing/landing.css) instead of the cdn.tailwindcss.com
// Play CDN, which recompiled every class in the visitor's browser on every
// load -- render-blocking, and slow on budget phones, which is exactly who
// the landing page is for. Same reasoning as the app's own tailwind.config.js.
//
// Deliberately separate from the app's config: the landing palette is its
// own (copper/bronze in place of the app's gold, per brand direction), and
// the landing site has no runtime dependency on the app. This palette was
// previously inlined as `tailwind.config` in both index.html and
// get-started.html -- this file is now the single copy.
//
// Re-run `npm run build:landing-css` after adding a class that isn't used
// anywhere on the landing pages yet, and commit landing/landing.css.
module.exports = {
  content: ["./landing/**/*.html"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        "wp-primary": "#2E3A5C",
        "wp-primary-container": "#44527A",
        "wp-on-primary": "#ffffff",
        "wp-secondary": "#8A5A2B",
        "wp-secondary-container": "#F3DDB0",
        "wp-on-secondary-container": "#6B4423",
        "wp-error": "#B3261E",
        "wp-error-container": "#F8D9CE",
        "wp-on-error-container": "#8C2F12",
        "wp-background": "#FBF3E7",
        "wp-surface-container-lowest": "#FFFFFF",
        "wp-surface-container-low": "#F6EBD8",
        "wp-surface-container": "#F1E3C9",
        "wp-on-surface": "#2B2118",
        "wp-on-surface-variant": "#6B5D4A",
        "wp-outline": "#8A7A61",
        "wp-outline-variant": "#DDCBA8",
        "wp-copper": "#A9652E",
        "wp-terracotta": "#C1592A",
        "wp-forest": "#2C6E49",
      },
      borderRadius: {
        "wp-sm": "0.5rem",
        "wp-md": "0.75rem",
        "wp-lg": "1rem",
        "wp-xl": "1.5rem",
      },
    },
  },
  plugins: [require("@tailwindcss/forms"), require("@tailwindcss/container-queries")],
};
