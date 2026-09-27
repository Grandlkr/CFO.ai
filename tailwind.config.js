// Compiles wa's Tailwind CSS ahead of time (`npm run build:css` ->
// static/owo-tailwind.css) instead of shipping the cdn.tailwindcss.com Play
// CDN script, which recompiles every utility class IN THE BROWSER on every
// single page load -- render-blocking, and repeated on every one of wa's 7
// pages. The theme itself lives in exactly one place, static/owo-tailwind-
// config.js (required below), which every template used to load directly as
// a browser script; see that file's own header comment for the full story.
//
// Whenever a template or static/owo-app.js / owo-business-switcher.js gains
// a NEW Tailwind class that isn't already used elsewhere in the app, or
// static/owo-tailwind-config.js's theme changes, re-run `npm run build:css`
// and commit the regenerated static/owo-tailwind.css -- CI
// (.github/workflows/ci.yml's "wa-css" job) fails the build if it's out of
// date, so this can't silently drift.
const sharedTheme = require("./static/owo-tailwind-config.js");

module.exports = {
  content: ["./templates/**/*.html", "./static/*.js"],
  darkMode: sharedTheme.darkMode,
  theme: sharedTheme.theme,
  plugins: [require("@tailwindcss/forms"), require("@tailwindcss/container-queries")],
};
