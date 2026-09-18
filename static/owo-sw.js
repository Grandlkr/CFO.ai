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

// Separate cache, separate lifetime -- business logos and inventory item
// photos (Supabase Storage, a different origin entirely, so the app-shell
// logic below never touches them on its own). Cache-first is safe here in
// a way it wouldn't be for anything else in this app: every upload gets a
// fresh UUID filename specifically so a re-upload is never served stale
// (see businesses.py's upload_business_logo comment) -- so a URL already in
// this cache can never actually be showing outdated bytes, only ever a
// picture that's since been replaced by a different URL, which simply
// isn't requested anymore. This is what makes "switch business, switch
// back, switch to Stock" not re-fetch the same logo/photo every single
// time. No eviction policy yet -- fine while this is a handful of images
// per business, would want one if that stops being true.
const IMAGE_CACHE = 'owo-images-v1';
const SUPABASE_STORAGE_HOST = 'twymrdyknhrijlzwpvpt.supabase.co';

function isCacheableStorageImage(url) {
  return url.hostname === SUPABASE_STORAGE_HOST && url.pathname.startsWith('/storage/v1/object/public/');
}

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
      Promise.all(keys.filter((k) => k !== CACHE_VERSION && k !== IMAGE_CACHE).map((k) => caches.delete(k)))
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

  if (isCacheableStorageImage(url)) {
    // Cache-first, not stale-while-revalidate -- see IMAGE_CACHE's own
    // comment above for why that's safe here specifically. A cache hit
    // means never touching the network again for that exact logo/photo,
    // which is the actual "don't reload every screen" fix.
    event.respondWith(
      caches.open(IMAGE_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            // A plain <img src> with no crossorigin attribute -- every
            // logo/photo <img> in this app -- fetches as mode "no-cors",
            // so a successful cross-origin response comes back opaque:
            // status 0, ok always false, unreadable, but still perfectly
            // real and still exactly what should get cached (that's the
            // normal, intentional way to cache cross-origin <img> requests
            // in a service worker). Checking res.ok here would silently
            // skip caching every single one of these.
            if (res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
            return res;
          });
        })
      )
    );
    return;
  }

  if (!isAppShellRequest(url)) {
    // Every FastAPI data/auth route (including /chat/stream's SSE) and every
    // other cross-origin request -- untouched passthrough, no caching involved.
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

// -- Web Push -----------------------------------------------------------
// A push event only ever reaches this service worker, never the page
// directly -- this is what makes it a REAL push (arrives even if no tab is
// open), unlike owo-app.js's notifyReportReady() which is a same-tab-only
// Notification() call with no server round trip. The payload is whatever
// push.py's send_push_to_user() sent as its JSON `data` string.
self.addEventListener('push', (event) => {
  let payload = { title: 'Òwò', body: '' };
  try {
    if (event.data) payload = Object.assign(payload, event.data.json());
  } catch (e) {
    // Not JSON (shouldn't happen, this app always sends JSON) -- fall back
    // to showing SOMETHING rather than silently dropping the push.
    if (event.data) payload.body = event.data.text();
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/static/icons/icon-192.png',
      badge: '/static/icons/icon-192.png',
      data: payload.data || {},
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Member-added today; other push types can extend this switch later
  // without touching push.py's send call, since `data` is a free-form dict.
  const data = event.notification.data || {};
  const url = data.type === 'member_added' ? '/dashboard' : '/dashboard';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.indexOf(self.location.origin) === 0 && 'focus' in client) {
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
