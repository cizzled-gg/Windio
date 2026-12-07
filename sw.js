/* Feature Tracker — service worker: makes the hosted page installable and usable offline.
 * Strategy: on a real host, everything is cached at install under one version name and served cache-first (fast on phones, consistent versions).
 * A new version installs in the background and waits; the app shows "Update ready" and the person decides when to reload.
 * On localhost / 127.0.0.1 (run.bat, development) it is network-first so edited files always show up; the cache is only the offline fallback.
 * Cross-origin requests (the optional cloud address) are never touched. Bump VERSION whenever any cached file changes. */
const VERSION = '0.9.0';
const CACHE = 'ft-' + VERSION;
const ASSETS = [
  './', 'index.html', 'player.html', 'manifest.webmanifest', 'css/styles.css',
  'js/core.js', 'js/store.js', 'js/model.js', 'js/memfs.js', 'js/bundle.js', 'js/export.js', 'js/flow.js', 'js/ui.js', 'js/render.js', 'js/player.js',
  'js/standalone.js', 'js/a11y.js', 'js/reuse.js', 'js/jsondock.js', 'js/editor.js', 'js/views.js', 'js/workspace.js', 'js/pwa.js', 'js/cloud.js', 'js/app.js', 'js/playerapp.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'icons/icon.svg',
];
const NETWORK_FIRST = new URL(self.location).searchParams.get('strategy') === 'network';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' })));
    try { // the starter gallery, so templates open offline too (best effort)
      const r = await fetch('gallery/index.json', { cache: 'no-cache' });
      const j = await r.clone().json(); await c.put('gallery/index.json', r);
      await Promise.all((j.items || []).map((it) => c.add(new Request(it.file, { cache: 'reload' })).catch(() => {})));
    } catch (err) { /* no gallery on this host */ }
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('ft-') && k !== CACHE) await caches.delete(k); await self.clients.claim(); })());
});
self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); if (e.data === 'VERSION' && e.source) e.source.postMessage({ version: VERSION }); });

const fromNet = async (req) => { const r = await fetch(req); if (r && r.ok && r.type === 'basic') { const c = await caches.open(CACHE); c.put(req, r.clone()); } return r; };
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('/sw.js')) return;
  const live = /\/config\.json$/.test(url.pathname) || /\/gallery\//.test(url.pathname); // changes after a deploy: try the network first, fall back to the saved copy
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = () => c.match(req, { ignoreSearch: true }); // "?open=…" and "?new=1" are the same page
    if (NETWORK_FIRST || live) {
      try { return await fromNet(req); } catch (err) { return (await hit()) || (req.mode === 'navigate' ? await c.match('index.html') : Response.error()); }
    }
    const cached = await hit();
    if (cached) return cached;
    try { return await fromNet(req); } catch (err) { return req.mode === 'navigate' ? (await c.match('index.html')) || Response.error() : Response.error(); }
  })());
});
