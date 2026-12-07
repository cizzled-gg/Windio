/* Run: node test/ui9.test.js — two real browser tabs on one project: warning, take-over, banner, the old tab cannot overwrite. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
let passed = 0; const ok = (m) => { passed++; console.log('  ok  ' + m); };
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 800 } }); // one context = shared OPFS, like two tabs of one browser
  const errors = [];
  const tab = async (name) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(name + ' pageerror: ' + e.message));
    await p.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }); window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('shared-proj', { create: true }); });
    await p.goto(base + '/index.html');
    await p.evaluate(() => { FT.model.lockConfig.beat = 250; });
    return p;
  };
  const A = await tab('A'), B = await tab('B');
  await A.click('text=New Project…'); await A.fill('.modal input[type=text]', 'Shared'); await A.click('.modal button:has-text("Create project")');
  await A.waitForFunction(() => FT.model.isOpen());
  const ids = await A.evaluate(async () => { const b = await FT.model.addBlock({ name: 'Blk' }); const s = await FT.model.addSeq(b.id, { name: 'Seq' }); const f = await FT.model.addFrame(s.id, { name: 'Fr' }); await FT.model.flush(); return { b: b.id, s: s.id, f: f.id }; });
  ok('tab A creates and holds the project');

  await B.click('button.mb:has-text("File")'); await B.click('text=Open Project…');
  await B.waitForSelector('.modal:has-text("open in another window")');
  await B.click('.modal button:has-text("Cancel")');
  assert.strictEqual(await B.evaluate(() => FT.model.isOpen()), false);
  ok('tab B is warned and can decline — nothing opened');

  await B.click('button.mb:has-text("File")'); await B.click('text=Open Project…');
  await B.waitForSelector('.modal:has-text("open in another window")');
  await B.click('.modal button:has-text("Take it over")');
  await B.waitForFunction(() => FT.model.isOpen());
  ok('tab B can take the project over');

  await A.waitForSelector('.lock-banner', { timeout: 5000 });
  ok('tab A shows a clear banner once it notices');

  // A tries to keep editing: it must not be able to overwrite B's work
  await A.evaluate(async (id) => { const f = await FT.model.getFrame(id); f.description = 'from stale tab A'; FT.model.scheduleSave(f); await FT.model.flush().catch(() => {}); }, ids.f);
  await B.evaluate(async (id) => { const f = await FT.model.getFrame(id); f.description = 'from tab B'; FT.model.scheduleSave(f); await FT.model.flush(); }, ids.f);
  await A.evaluate(async (id) => { const f = await FT.model.getFrame(id); f.name = 'A again'; FT.model.scheduleSave(f); await FT.model.flush().catch(() => {}); }, ids.f);
  const disk = await B.evaluate(async (id) => { const r = await navigator.storage.getDirectory(); const walk = async (dh) => { for await (const [n, h] of dh.entries()) { if (h.kind === 'directory') { const x = await walk(h); if (x) return x; } else if (n === id + '.json') return h; } }; const fh = await walk(await r.getDirectoryHandle('shared-proj')); const f = JSON.parse(await (await fh.getFile()).text()); return [f.description, f.name]; }, ids.f);
  assert.deepStrictEqual(disk, ['from tab B', 'Fr'], JSON.stringify(disk));
  ok('the stale tab cannot overwrite the new owner (disk holds B\'s data)');

  // closing the stale tab must leave B's lock alone; closing B releases it
  await A.close();
  const lockAfterA = await B.evaluate(async () => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('shared-proj'); try { await d.getFileHandle('.ft-lock.json'); return true; } catch (e) { return false; } });
  assert.strictEqual(lockAfterA, true);
  await B.evaluate(async () => { await FT.app.closeProject(); });
  await B.waitForTimeout(200);
  const lockAfterB = await B.evaluate(async () => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('shared-proj'); try { await d.getFileHandle('.ft-lock.json'); return true; } catch (e) { return false; } });
  assert.strictEqual(lockAfterB, false);
  ok('closing the stale tab keeps B\'s lock; closing B releases it');

  // a reload of the same tab is never blocked by its own lock
  const C = await tab('C');
  await C.click('button.mb:has-text("File")'); await C.click('text=Open Project…'); await C.waitForFunction(() => FT.model.isOpen());
  await C.reload(); await C.evaluate(() => { FT.model.lockConfig.beat = 250; });
  await C.click('button.mb:has-text("File")'); await C.click('text=Open Project…'); await C.waitForFunction(() => FT.model.isOpen(), null, { timeout: 5000 });
  ok('reloading a tab and reopening is not blocked by its own earlier lock');
  assert.deepStrictEqual(errors, []);
  console.log(`${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
