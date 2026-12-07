/* Feature Tracker — PWA: service worker registration, "Install app", "Update ready", offline pill, and opening .ftproj files handed to the installed app. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT, h = FT.h, ui = FT.ui;
  let deferred = null, waiting = null, reloading = false;
  const dev = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const forced = () => { try { return localStorage.getItem('ft.pwaForce') === '1'; } catch (e) { return false; } };

  const pill = h('button', { class: 'mb pwa-pill', hidden: true, title: 'A new version is ready. Click to switch to it (your project is saved first).', onClick: () => P.applyUpdate() }, '⟳ Update ready — reload');
  const offline = h('span', { class: 'mb pwa-offline', hidden: true, role: 'status', title: 'No internet. Everything except cloud features still works.' }, 'Offline');
  const syncNet = () => { offline.hidden = navigator.onLine !== false; };

  const P = (FT.pwa = {
    badge: [pill, offline],
    get installed() { return g.matchMedia && (g.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true); },
    canInstall: () => !!deferred,
    isIOS: () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !P.installed,
    async install() {
      if (!deferred) return;
      deferred.prompt(); const r = await deferred.userChoice.catch(() => null); deferred = null;
      if (r && r.outcome === 'accepted') ui.toast('Installed. Find “Feature Tracker” with your other apps.');
    },
    async applyUpdate() {
      try { if (FT.model.isOpen()) await FT.model.flush(); } catch (e) { /* the page will still reload; unsaved work is protected by the usual warnings */ }
      if (waiting) waiting.postMessage('SKIP_WAITING'); else location.reload();
    },
    /** Entries for the File/View menu. */
    menuItems() {
      const out = [];
      if (P.canInstall()) out.push({ label: 'Install Feature Tracker as an app…', onClick: () => P.install() });
      else if (P.isIOS()) out.push({ label: 'Install on iPhone/iPad: Share ▸ Add to Home Screen', onClick: () => ui.toast('Tap the Share button in Safari, then “Add to Home Screen”.') });
      if (waiting) out.push({ label: 'Update ready — reload now', onClick: () => P.applyUpdate() });
      return out;
    },
    async init() {
      syncNet(); g.addEventListener('online', syncNet); g.addEventListener('offline', syncNet);
      g.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
      g.addEventListener('appinstalled', () => { deferred = null; });
      // .ftproj files opened from the operating system with the installed app (desktop Chrome/Edge)
      if (g.launchQueue && g.launchQueue.setConsumer) g.launchQueue.setConsumer(async (p) => {
        for (const fh of (p && p.files) || []) { try { await FT.web.openFile(await fh.getFile(), fh); break; } catch (e) { ui.error(e); } }
      });
      if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
      if (dev && !forced() && location.search.indexOf('sw=') < 0) { /* still register, network-first, so offline works for run.bat users too */ }
      try {
        const hadController = !!navigator.serviceWorker.controller; // first visit: the worker takes control quietly, no reload
        const reg = await navigator.serviceWorker.register('sw.js' + (dev && !forced() ? '?strategy=network' : ''));
        const watch = (w) => w && w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { waiting = w; pill.hidden = false; } });
        if (reg.waiting && navigator.serviceWorker.controller) { waiting = reg.waiting; pill.hidden = false; }
        reg.addEventListener('updatefound', () => watch(reg.installing));
        navigator.serviceWorker.addEventListener('controllerchange', () => { if (reloading || !(hadController || waiting)) return; reloading = true; location.reload(); });
        setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
      } catch (e) { /* no service worker (private window, blocked): the app simply works online only */ }
    },
  });
})(globalThis);
