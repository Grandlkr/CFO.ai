// Òwò's service worker -- app-shell caching ONLY, never API data. This is a
// financial app: a stale cached balance or transaction list is worse than no
// offline support at all, so nothing under any FastAPI route (transactions,
// inventory, businesses, chat, reports, auth) is ever touched here -- those
// requests are always a plain passthrough fetch(), live from the network,
// exactly as if this service worker didn't exist.
//
// What IS cached: the 5 app-shell pages (each is a static Jinja shell
// hydrated entirely client-side -- no server-injected data, confirmed
// against every route in main.py) plus this app's own static JS/CSS/image
// assets. That's enough for a fast repeat load and to satisfy a browser's
// installability check; it's not "browse your data offline".
//
// Registered from the ROOT (/owo-sw.js, see main.py's dedicated route) so
// its default scope is "/" and it can control every page, not just /static/.
//
// Bump CACHE_VERSION whenever the precached asset list changes -- same
// manual-bump convention as the `?v=N` query params on script tags
// throughout the templates.
const CACHE_VERSION = 'owo-shell-v1';

const SHELL_URLS = [
  '/dashboard',
  '/transactions',
  '/inventory',
  '/reports',
  '/chat',
  '/static/owo-app.js',
  '/static/owo-business-switcher.js',
  '/static/owo-sayings.js',
  '/static/owo-tailwind-config.js',
  '/static/favicon.png',
  '/static/images/plant.png',
  '/static/images/pattern.png',
  '/static/icons/icon-192.png',
  '/static/icons/icon-512.png',
  '/static/apple-touch-icon.png',
  '/static/manifest.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(SHELL_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function isAppShellRequest(url) {
  // Same-origin only -- a cross-origin request (Supabase, Tailwind CDN,
  // Google Fonts, jsPDF, ...) is never something this worker should try to
  // own; those fall straight through to the network-only branch below.
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith('/static/')) return true;
  return SHELL_URLS.indexOf(url.pathname) !== -1;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return; // never intersect a write

  const url = new URL(req.url);
  if (!isAppShellRequest(url)) {
    // Every FastAPI data/auth route (including /chat/stream's SSE) and every
    // cross-origin request -- untouched passthrough, no caching involved.
    return;
  }

  // Stale-while-revalidate: serve the cached shell instantly if present,
  // and always refresh the cache in the background so the next load picks
  // up a redeploy -- never blocks the response on the network round trip.
  event.respondWith(
    caches.open(CACHE_VERSION).then((cache) =>
      cache.match(req).then((cached) => {
        const network = fetch(req).then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        }).catch(() => cached); // offline and nothing new -- fall back to cache
        return cached || network;
      })
    )
  );
});
