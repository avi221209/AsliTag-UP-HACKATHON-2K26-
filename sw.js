/**
 * GramLedger — Cache-First Service Worker
 *
 * Pre-caches the core operational shell so GramLedger loads and runs
 * reliably even when device connectivity drops before a page reload.
 */

const CACHE_VERSION = 'gramledger-cache-v20';

const CORE_ASSETS = [
  './',
  './index.html',
  './about.html',
  './styles.css',
  './app.js',
  './agent.js',
  './db.js',
  './sync.js',
  './manifest.webmanifest',
  './assets/gramledger-icon-teal.svg',
  './assets/gramledger-logo-teal.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isAboutRoute(url) {
  const normalized = url.pathname.replace(/\/+$/, '');
  return normalized.endsWith('/about') || normalized.endsWith('/about.html');
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const aboutNav = request.mode === 'navigate' && isAboutRoute(url);

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }

      if (aboutNav) {
        return caches.match('./about.html').then((aboutCached) => {
          if (aboutCached) return aboutCached;
          return fetch(request)
            .then((networkResponse) => {
              if (
                networkResponse &&
                networkResponse.status === 200 &&
                networkResponse.type === 'basic'
              ) {
                const copy = networkResponse.clone();
                void caches.open(CACHE_VERSION).then((cache) => cache.put('./about.html', copy));
              }
              return networkResponse;
            })
            .catch(() => new Response('Offline', { status: 503, statusText: 'Offline' }));
        });
      }

      return fetch(request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.status === 200 &&
            networkResponse.type === 'basic'
          ) {
            const copy = networkResponse.clone();
            void caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(() => {
          if (request.mode === 'navigate') {
            return caches.match(isAboutRoute(url) ? './about.html' : './index.html');
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        });
    })
  );
});
