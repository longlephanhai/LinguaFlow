// LinguaFlow Service Worker - Offline-First App Shell & Asset Caching
const CACHE_NAME = 'linguaflow-app-v2';

const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon.svg',
];

const API_PREFIXES = [
  '/auth',
  '/users',
  '/vocabulary',
  '/review',
  '/quiz',
  '/chat',
  '/writing',
  '/dashboard',
  '/video',
  '/dictation',
  '/shadowing',
  '/reader',
  '/voice',
  '/spatial',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Only handle HTTP/HTTPS GET requests
  if (request.method !== 'GET' || !url.protocol.startsWith('http')) {
    return;
  }

  // Requests with an Authorization header must never be intercepted or cached
  if (request.headers.has('authorization')) {
    return;
  }

  // Cross-origin resources (e.g. YouTube iframes, external CDNs) bypass SW cache
  if (url.origin !== self.location.origin) {
    return;
  }

  const acceptHeader = request.headers.get('accept') || '';
  const isNavigation =
    request.mode === 'navigate' || acceptHeader.includes('text/html');

  // Non-navigation JSON/API requests bypass the Service Worker directly
  const isApiPath =
    url.pathname.startsWith('/api/') ||
    API_PREFIXES.some(
      (prefix) =>
        url.pathname === prefix || url.pathname.startsWith(`${prefix}/`),
    );

  if (!isNavigation && (isApiPath || acceptHeader.includes('application/json'))) {
    return;
  }

  // Navigation requests (HTML documents): Network-first with cached index.html fallback
  if (isNavigation) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          const fallback = await caches.match('/index.html');
          if (fallback) return fallback;
          return new Response('Offline - LinguaFlow App', {
            status: 503,
            headers: { 'Content-Type': 'text/plain' },
          });
        })
    );
    return;
  }

  // Static assets (JS, CSS, images, fonts): Stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseClone));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});

