'use strict';
/* Funzionamento offline. Cambia VERSION (e APP_VERSION in app.js) a ogni aggiornamento.
   Codice e icone vengono dalla rete quando c'è (così gli aggiornamenti arrivano subito),
   altrimenti dalla copia salvata. L'archivio NON passa di qui: sta in IndexedDB, cifrato. */
const VERSION = 'mdh-1.1.0';
const CORE = ['./', 'index.html', 'app.css', 'mobile.css', 'app.js', 'js/catalog.js', 'js/crypto.js', 'js/backend.js',
  'manifest.webmanifest', 'favicon.ico', 'app-icons/apple-touch-icon.png', 'app-icons/icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const isIcon = req.url.includes('/icons/');
  if (isIcon) {
    // icone: prima la copia salvata (non cambiano spesso)
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); } return res; })));
    return;
  }
  e.respondWith(fetch(req).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('index.html'))));
});
