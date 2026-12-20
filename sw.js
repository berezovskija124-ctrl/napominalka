/* Сервис-воркер: показывает уведомления, открывает сайт по нажатию на них
   и позволяет сайту запускаться без интернета. */
const CACHE = 'napominalka-v3';
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './schedule.js',
  './app.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/badge-96.png',
  './fonts/golos-text-cyrillic-wght-normal.woff2',
  './fonts/golos-text-latin-wght-normal.woff2',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Сначала сеть (чтобы обновления сайта приходили сразу), без сети — из кэша.
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })
        .then(hit => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined))
        .then(hit => hit || Response.error()))
  );
});

// Push с сервера: показываем уведомление, даже если приложение закрыто.
// iOS требует показывать уведомление на каждый push, поэтому показываем всегда.
self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(self.registration.showNotification(data.title || 'Напоминалка', {
    body: data.body || '',
    tag: data.tag || undefined,
    timestamp: data.ts || Date.now(),
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-96.png',
    requireInteraction: true,
    data: { url: self.registration.scope },
  }));
});

// Нажатие на уведомление: переключаемся на открытую вкладку или открываем сайт.
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const scope = self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if (client.url.startsWith(scope) && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow(scope) : undefined;
    })
  );
});
