// Basket offline support (SPEC G-1). Every app file is kept on the phone, so the app opens with no signal.
// Files are served from the phone first (fast, works in a shop with bad signal); each time, a fresh copy is
// fetched in the background when there is a connection, so the next open has the newest version.
// The list itself is never here: it lives in IndexedDB and is never sent anywhere.
'use strict';
const CACHE = 'basket-app';
const FILES = ['./', 'index.html', 'styles.css', 'core.js', 'ui.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // only Basket's own old caches: on GitHub Pages other apps (the tracker) share this origin and keep theirs
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('basket-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return; // only the app's own files
  e.respondWith(caches.open(CACHE).then(async c => {
    const key = req.mode === 'navigate' ? 'index.html' : req;
    const hit = await c.match(key, { ignoreSearch: true });
    const fresh = fetch(req).then(r => { if (r && r.ok) c.put(key, r.clone()); return r; }).catch(() => null);
    if (hit) { e.waitUntil(fresh); return hit; }
    return (await fresh) || new Response('Basket is offline and this file was never saved on the phone.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }));
});
