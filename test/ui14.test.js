/* Run: node test/ui14.test.js — remembering projects (REAL IndexedDB): Continue, auto-reopen, recents, default Projects folder,
 * new/open without the picker, moved folder, settings. Folder picker is stubbed with the browser's private file system (OPFS). */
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
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    window.__picks = [];
    window.showDirectoryPicker = async (o) => {
      window.__picks.push(o && o.id);
      const root = await navigator.storage.getDirectory();
      return root.getDirectoryHandle(o && o.id === 'ft-projects-root' ? 'pf-root' : 'proj-x', { create: true });
    };
  });
  // The headless test browser cannot keep real folder handles in IndexedDB, so stand-ins (the folder's name) are stored instead.
  await page.addInitScript(() => {
    const install = () => {
      if (!window.FT || !FT.store) return setTimeout(install, 5);
      FT.store._codec.enc = (h) => (h && h.kind === 'directory' ? { __opfs: h.name } : h);
      FT.store._codec.dec = async (v) => {
        if (!(v && v.__opfs)) return v;
        const root = await navigator.storage.getDirectory();
        try { return await root.getDirectoryHandle(v.__opfs); } catch (e) {
          try { return await (await root.getDirectoryHandle('pf-root')).getDirectoryHandle(v.__opfs); } // test stand-ins live in the root or in pf-root
          catch (e2) { // deleted/moved folder: a real browser still hands back a handle, whose use fails with NotFoundError
            const gone = async () => { throw new DOMException('A requested file or directory could not be found.', 'NotFoundError'); };
            return { kind: 'directory', name: v.__opfs, queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => false, getFileHandle: gone, getDirectoryHandle: gone, entries: gone, values: gone, removeEntry: gone };
          }
        }
      };
    };
    install();
  });
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const picks = () => page.evaluate(() => window.__picks.length);
  const menu = async (btn, item) => { await page.click(`.menubar button:has-text("${btn}")`); await page.click(`.menu .mi:has-text("${item}")`); };

  await page.goto(url); await page.waitForSelector('.home');
  assert.strictEqual(await page.locator('.continue').count(), 0);
  assert((await page.textContent('.pf-panel')).includes('Set projects folder'));
  assert.strictEqual(await page.locator('.home .warn').count(), 0, 'storage works, so no warning');
  ok('fresh start: no Continue button, the projects-folder invitation is shown, no "cannot remember" warning');

  // classic project via picker
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Alpha'); await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Alpha")');
  await page.waitForTimeout(300);
  await page.reload();
  await page.waitForSelector('h1:has-text("Alpha")', { timeout: 8000 });
  assert.strictEqual(await picks(), 0, 'no picker after reload');
  ok('reload → the last project reopens by itself, without the folder picker');

  await menu('File', 'Close project'); await page.waitForSelector('.home .continue');
  assert((await page.textContent('.continue')).includes('Alpha'));
  assert.strictEqual(await page.locator('.recents .recent').count(), 1);
  await page.click('.continue'); await page.waitForSelector('h1:has-text("Alpha")');
  assert.strictEqual(await picks(), 0);
  ok('home shows "Continue: Alpha" and the Recent list; one click opens it, no picker');

  // default projects folder
  await menu('File', 'Set a default projects folder'); await page.waitForFunction(() => window.__picks.length === 1);
  await page.waitForTimeout(200);
  assert.deepStrictEqual(await page.evaluate(() => window.__picks), ['ft-projects-root']);
  await menu('File', 'Close project'); await page.waitForSelector('.pf-panel.col');
  assert((await page.textContent('.pf-panel')).includes('pf-root'));
  ok('default Projects folder can be set from the File menu and is shown on the home screen');

  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Beta shop'); await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Beta shop")');
  assert.strictEqual(await picks(), 1, 'no extra picker for a new project');
  await menu('File', 'Close project'); await page.waitForSelector('.home');
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Beta shop'); await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Beta shop")');
  const dirs = await page.evaluate(async () => { const r = await (await navigator.storage.getDirectory()).getDirectoryHandle('pf-root'); const n = []; for await (const [k] of r.entries()) n.push(k); return n.sort(); });
  assert.deepStrictEqual(dirs, ['beta-shop', 'beta-shop-2']);
  ok('New Project goes straight into the Projects folder as its own sub-folder (name taken → -2); no picker');

  await menu('File', 'Close project'); await page.waitForSelector('.pf-panel.col .recent');
  assert.strictEqual(await page.locator('.pf-panel .recent').count(), 2);
  await page.locator('.pf-panel .recent').first().click(); await page.waitForSelector('h1:has-text("Beta shop")');
  await menu('File', 'Close project');
  await page.click('text=Open Project…');
  await page.waitForSelector('.modal .pf-item');
  assert.strictEqual(await page.locator('.modal .pf-item').count(), 2);
  await page.locator('.modal .pf-item').first().click();
  await page.waitForSelector('h1:has-text("Beta shop")');
  assert.strictEqual(await picks(), 1);
  ok('Open Project lists the projects in the folder (home list too) and opens one with a click');

  // settings: no auto reopen
  await menu('File', 'Reopen the last project'); await page.waitForSelector('.toast:has-text("home screen")');
  await page.reload(); await page.waitForSelector('.home');
  await page.waitForTimeout(400);
  assert.strictEqual(await page.locator('h1:has-text("Feature Tracker")').count(), 1, 'stays on home');
  assert.strictEqual(await page.locator('.continue').count(), 1);
  ok('"Reopen the last project when the app starts" can be switched off (Continue stays available)');
  await menu('File', 'Reopen the last project'); await page.waitForSelector('.toast:has-text("reopen your last")');

  // moved/deleted folder
  await page.evaluate(async () => { await (await navigator.storage.getDirectory()).removeEntry('proj-x', { recursive: true }); });
  await page.reload(); await page.waitForSelector('h1:has-text("Beta shop")');
  await menu('File', 'Close project'); await page.waitForSelector('.home');
  await page.locator('.recents > .recent', { hasText: 'Alpha' }).click();
  await page.waitForSelector('.modal:has-text("Folder not found")');
  await page.click('.modal button:has-text("Remove from list")');
  await page.waitForFunction(() => ![...document.querySelectorAll('.recents > .recent')].some((n) => /Alpha/.test(n.textContent)));
  ok('a recent project whose folder was moved/deleted offers to remove itself instead of failing');

  // stop using default
  await menu('File', 'Stop using a default'); await page.waitForSelector('.pf-panel:not(.col)');
  assert.strictEqual(await page.evaluate(async () => (await FT.store.getProjectsFolder())), null);
  ok('the default Projects folder can be switched off again (nothing is deleted)');

  await browser.close(); server.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} remember-projects checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
