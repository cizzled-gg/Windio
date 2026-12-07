/* Run: node test/ui18.test.js — PWA: manifest, icons, service worker precache, offline use, update flow, install prompt, file handler. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.ftproj': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
let swVersion = null; // lets the test pretend a new version was deployed
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => {
    if (e) { r.writeHead(404); r.end(); return; }
    if (swVersion && p.endsWith('sw.js')) d = Buffer.from(String(d).replace("const VERSION = '" + require('../package.json').version + "'", `const VERSION = '${swVersion}'`));
    r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-cache' }); r.end(d);
  });
});
let passed = 0; const ok = (m) => { passed++; console.log('  ok  ' + m); };
const pngSize = (f) => { const b = fs.readFileSync(f); assert.strictEqual(b.slice(1, 4).toString(), 'PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

(async () => {
  /* ---- static checks ---- */
  const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
  assert(man.name && man.short_name && man.display === 'standalone' && man.start_url.startsWith('./') && man.scope === './', 'relative start_url/scope so it works under a GitHub Pages sub-path');
  for (const i of man.icons) { assert(fs.existsSync(path.join(ROOT, i.src)), i.src); if (i.type === 'image/png') { const [w, h] = pngSize(path.join(ROOT, i.src)); assert.strictEqual(`${w}x${h}`, i.sizes, i.src); } }
  assert(man.icons.some((i) => i.purpose === 'maskable') && man.icons.some((i) => i.sizes === '192x192') && man.icons.some((i) => i.sizes === '512x512'));
  assert(man.file_handlers[0].accept['application/json'].includes('.ftproj'));
  ok('manifest: installable fields, icons exist with the sizes they claim (192, 512, maskable), .ftproj file handler');
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const list = eval(sw.match(/const ASSETS = (\[[\s\S]*?\]);/)[1]);
  for (const a of list) if (a !== './') assert(fs.existsSync(path.join(ROOT, a)), 'sw lists a missing file: ' + a);
  const need = new Set(); for (const f of ['index.html', 'player.html']) for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(/(?:src|href)="([^":]+?)"/g)) need.add(m[1]);
  for (const n of need) assert(list.includes(n), `index.html/player.html use ${n} but sw.js does not cache it (offline would break)`);
  assert.strictEqual(sw.match(/const VERSION = '([^']+)'/)[1], require('../package.json').version);
  assert.strictEqual(fs.readFileSync(path.join(ROOT, 'js/core.js'), 'utf8').match(/FT.VERSION = '([^']+)'/)[1], require('../package.json').version);
  ok('sw.js caches every file the pages load, lists no missing file, and its VERSION matches the app version');

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const mk = async (ctx, init) => { const page = await ctx.newPage(); await page.setViewportSize({ width: 1300, height: 850 });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource|net::ERR/.test(m.text())) errors.push('console: ' + m.text()); });
    if (init) await page.addInitScript(init); return page; };
  const LIMITED = () => { delete window.showDirectoryPicker; delete window.showSaveFilePicker; delete window.showOpenFilePicker; try { localStorage.setItem('ft.pwaForce', '1'); } catch (e) { /* ignore */ } };

  /* ---- A. real-host behaviour: cache-first ---- */
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  await ctx.addInitScript(() => { window.__lq = null; Object.defineProperty(window, 'launchQueue', { value: { setConsumer(fn) { window.__lq = fn; } }, configurable: true }); window.__prompted = 0; });
  const page = await mk(ctx, LIMITED);
  await page.goto(BASE + '/index.html');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => (await caches.keys()).some((k) => k.startsWith('ft-')) && !!navigator.serviceWorker.controller || (await navigator.serviceWorker.getRegistration()).active, null, { timeout: 15000 });
  await page.reload(); await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const cached = await page.evaluate(async () => { const k = (await caches.keys()).find((x) => x.startsWith('ft-')); const c = await caches.open(k); return { k, urls: (await c.keys()).map((r) => new URL(r.url).pathname) }; });
  assert.strictEqual(cached.k, 'ft-' + require('../package.json').version);
  for (const a of list) if (a !== './') assert(cached.urls.includes('/' + a), 'precached: ' + a);
  assert(cached.urls.includes('/gallery/index.json') && cached.urls.some((u) => /gallery\/projects\/.*\.ftproj$/.test(u)));
  ok('first visit installs the service worker and precaches the app + the gallery under a versioned cache');

  await ctx.setOffline(true);
  await page.reload(); await page.waitForSelector('.g-card');
  assert.strictEqual(await page.locator('.pwa-offline:not([hidden])').count(), 1);
  assert((await page.locator('.g-card').count()) >= 3);
  ok('offline: the page reloads from the cache, the gallery is listed, an Offline pill shows');
  await page.click('.g-card >> nth=0 >> button:has-text("Open a copy")'); await page.waitForSelector('.page h1');
  await page.evaluate(async () => { await FT.model.addBlock({ name: 'Added offline' }); await FT.model.flush(); });
  assert.strictEqual(await page.evaluate(() => FT.model.listBlocks(false).some((b) => b.name === 'Added offline')), true);
  await page.evaluate(() => { FT.web.leave(); return FT.app.closeProject(); });
  await page.goto(BASE + '/index.html?open=' + encodeURIComponent('gallery/projects/checkout.ftproj'));
  await page.waitForSelector('h1:has-text("Checkout in three steps")');
  await page.evaluate(() => FT.app.go('home')); await page.evaluate(() => { FT.web.leave(); return FT.app.closeProject(); });
  const failed = await page.evaluate(async () => { try { await FT.cloud.call('/x'); return 'no error'; } catch (e) { return e.message; } });
  assert(/No cloud address|Could not reach/.test(failed));
  ok('offline: templates open, projects can be edited, links with ?open= work, cloud features fail with a plain message');
  await ctx.setOffline(false);
  await page.goto(BASE + '/index.html'); await page.waitForSelector('.g-card');

  // update flow
  swVersion = '9.9.9';
  await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
  await page.waitForSelector('.pwa-pill:not([hidden])', { timeout: 15000 });
  assert.strictEqual((await page.evaluate(async () => (await caches.keys()).sort())).includes('ft-0.9.0'), true, 'old cache kept until the person updates');
  await page.click('.pwa-pill'); // pill -> skip waiting -> controllerchange -> reload
  await page.waitForFunction(async () => (await caches.keys()).join() === 'ft-9.9.9', null, { timeout: 15000 });
  await page.waitForSelector('.g-card');
  assert.strictEqual(await page.locator('.pwa-pill:not([hidden])').count(), 0);
  ok('a new version waits quietly ("Update ready"), switches only when clicked, then removes the old cache');
  swVersion = null;

  // install prompt
  await page.evaluate(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); e.prompt = () => { window.__prompted++; }; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); });
  await page.click('.mb:has-text("View")'); await page.click('[role=menuitem]:has-text("Install Feature Tracker as an app")');
  assert.strictEqual(await page.evaluate(() => window.__prompted), 1);
  ok('View ▸ "Install Feature Tracker as an app…" appears when the browser offers installation and triggers its prompt');

  // file handler + shortcut
  const text = await page.evaluate(async () => (await fetch('gallery/projects/checkout.ftproj')).text());
  await page.evaluate(async (t) => { await window.__lq({ files: [{ getFile: async () => new File([t], 'from-os.ftproj') }] }); }, text);
  await page.waitForSelector('h1:has-text("Checkout in three steps")');
  ok('a .ftproj handed over by the operating system (installed app) opens as a project');
  await page.evaluate(() => { FT.web.leave(); return FT.app.closeProject(); });
  await page.goto(BASE + '/index.html?new=1'); await page.waitForSelector('.modal:has-text("New project")');
  ok('the "New project" app shortcut (?new=1) opens the new-project form');
  await ctx.close();

  /* ---- B. local server (run.bat): network-first, but offline still works afterwards ---- */
  const ctx2 = await browser.newContext({ serviceWorkers: 'allow' });
  const p2 = await mk(ctx2, () => { delete window.showDirectoryPicker; delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  await p2.goto(BASE + '/index.html'); await p2.evaluate(() => navigator.serviceWorker.ready);
  await p2.waitForFunction(async () => (await caches.keys()).length > 0);
  assert.strictEqual(await p2.evaluate(async () => (await navigator.serviceWorker.getRegistration()).active.scriptURL.includes('strategy=network')), true);
  await p2.reload(); await ctx2.setOffline(true); await p2.reload(); await p2.waitForSelector('.home h1');
  ok('on localhost the worker is network-first (edits show immediately) yet the app still starts offline');
  await ctx2.setOffline(false);
  await browser.close(); server.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} PWA checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
