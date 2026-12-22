/* MICO service worker — deliberately minimal and safe.
   Strategy:
   - Navigations (HTML): network-first, so platform updates always win;
     cache is only an offline fallback.
   - Same-origin static assets (icons, manifest): stale-while-revalidate.
   - Everything else (Supabase, Google Forms, fonts, APIs, POST): untouched,
     straight to the network. No client data is ever cached.
   Bump CACHE_VERSION to force-clear old caches on activation. */
'use strict';

const CACHE_VERSION = 'mico-v1';
const STATIC_CACHE = CACHE_VERSION + '-static';
const PAGE_CACHE = CACHE_VERSION + '-pages';
const PRECACHE = ['./manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .catch(() => { /* precache is best-effort; never block install */ })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !k.startsWith(CACHE_VERSION)).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only handle GET; uploads, logins and form posts go straight through.
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Cross-origin (Supabase, Google, fonts, exchange rates): never intercept.
  if (url.origin !== self.location.origin) return;

  // Page navigations: network-first so updates are never stale.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(PAGE_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request, { ignoreSearch: true })
          .then((cached) => cached || caches.match('./', { ignoreSearch: true })))
    );
    return;
  }

  // Same-origin static assets: serve cache fast, refresh in background.
  if (/\.(?:png|jpe?g|svg|webp|ico|json|css|js|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response && response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
  // Any other same-origin GET: default network handling.
});
