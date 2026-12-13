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
const CACHE_VERSION = 'owo-shell-v20';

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
// time.
//
// Bounded two ways, so it can't grow forever on a small device:
//  - a replaced image is dropped as soon as its replacement is cached: each
//    logo lives under <bucket>/<business_id>/ and each photo under
//    <bucket>/<business_id>/<item_id>/, and only the current file there is
//    ever requested again, so older siblings in the same folder are dead;
//  - a hard cap of IMAGE_CACHE_MAX_ENTRIES, trimming the oldest first.
// v2: v1 was full of opaque (no-CORS) responses, which Chrome bills at
// several MB each against the storage quota. The <img> tags now carry
// crossorigin="anonymous" (Supabase Storage sends CORS headers), so new
// entries are normal, correctly-sized responses; v1 is dropped on activate.
const IMAGE_CACHE = 'owo-images-v2';
const IMAGE_CACHE_MAX_ENTRIES = 150;
const SUPABASE_STORAGE_HOST = 'twymrdyknhrijlzwpvpt.supabase.co';

function isCacheableStorageImage(url) {
  return url.hostname === SUPABASE_STORAGE_HOST && url.pathname.startsWith('/storage/v1/object/public/');
}

function storageFolder(pathname) {
  return pathname.slice(0, pathname.lastIndexOf('/') + 1);
}

// Runs after a new image is put: drop older files from the same folder
// (replaced logo/photo), then trim to the cap, oldest first -- cache.keys()
// returns entries in insertion order.
function pruneImageCache(cache, newUrl) {
  const folder = storageFolder(newUrl.pathname);
  return cache.keys().then((keys) => {
    const stale = keys.filter((k) => {
      const u = new URL(k.url);
      return u.pathname !== newUrl.pathname && storageFolder(u.pathname) === folder;
    });
    return Promise.all(stale.map((k) => cache.delete(k))).then(() => cache.keys());
  }).then((keys) => {
    const excess = keys.length - IMAGE_CACHE_MAX_ENTRIES;
    if (excess <= 0) return;
    return Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
  });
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
  '/static/owo-tailwind.css',
  // Self-hosted icon font subset -- see scripts/build_icon_font.py. Precached
  // so icons render offline instead of as raw ligature text.
  '/static/owo-icons.css?v=1',
  '/static/fonts/material-symbols-outlined.woff2',
  '/static/favicon.png',
  '/static/images/plant.webp',
  '/static/images/pattern.webp',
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
  // Same-origin only -- a cross-origin request (Supabase,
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
            // Only real, successful responses. The <img> tags carry
            // crossorigin="anonymous", so these arrive as normal CORS
            // responses; an opaque one (some <img> missing the attribute)
            // is deliberately NOT cached -- Chrome counts each opaque entry
            // as several MB of quota, and we can't even tell if it's an error.
            if (res && res.ok) {
              const copy = res.clone();
              event.waitUntil(cache.put(req, copy).then(() => pruneImageCache(cache, url)).catch(() => {}));
            }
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
