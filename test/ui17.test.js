/* Run: node test/ui17.test.js — web mode (browser workspace, .ftproj, gallery, fork) and the optional cloud, using the REAL worker code with a fake KV. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const fakeKV = require('./fake-kv');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.ftproj': 'application/json' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
let passed = 0; const ok = (m) => { passed++; console.log('  ok  ' + m); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ft17-'));

(async () => {
  const Wk = await import('../cloud/worker.js');
  const env = { FT_KV: fakeKV(), ADMIN_TOKEN: 'adm' };
  const wsrv = http.createServer(async (q, r) => {
    const chunks = []; for await (const c of q) chunks.push(c);
    const body = Buffer.concat(chunks);
    const resp = await Wk.default.fetch(new Request('http://x' + q.url, { method: q.method, headers: q.headers, body: ['GET', 'HEAD', 'OPTIONS'].includes(q.method) ? undefined : body }), env);
    r.writeHead(resp.status, Object.fromEntries(resp.headers)); r.end(Buffer.from(await resp.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); await new Promise((r) => wsrv.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}`, CLOUD = `http://127.0.0.1:${wsrv.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  const newPage = async (ctx, init) => {
    const page = await ctx.newPage(); await page.setViewportSize({ width: 1400, height: 900 });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource|net::ERR|Cannot open this file|not a Feature Tracker project|Could not (download|reach)/.test(m.text())) errors.push('console: ' + m.text()); });
    if (init) await page.addInitScript(init);
    return page;
  };
  const LIMITED = () => { delete window.showDirectoryPicker; delete window.showSaveFilePicker; delete window.showOpenFilePicker; };

  /* ===== A. a browser without folder access (Firefox / Android) ===== */
  const ctxA = await browser.newContext({ acceptDownloads: true });
  const page = await newPage(ctxA, LIMITED);
  await page.goto(BASE + '/index.html');
  await page.waitForSelector('.web-banner:has-text("Browser mode")');
  await page.waitForSelector('.g-card');
  assert.strictEqual(await page.locator('.g-card').count(), 13);
  ok('no folder access: the home page explains browser mode and lists the gallery');

  await page.click('button:has-text("New Project…")');
  await page.fill('.modal input[type=text]', 'Web demo'); await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Web demo")');
  await page.evaluate(async () => { await FT.model.addBlock({ name: 'First block' }); await FT.model.flush(); });
  await page.waitForFunction(() => document.querySelector('.web-badge').textContent.includes('Not saved'));
  assert((await page.textContent('.web-banner')).includes('Firefox and Android cannot overwrite a file'));
  ok('new project lives in an in-memory folder; badge says it is not saved to a file; the notice names the Firefox/Android limitation');

  await page.click('.web-badge');
  await page.waitForSelector('.modal:has-text("Save a copy to your device")');
  assert((await page.inputValue('.modal input[type=text]')).startsWith('web-demo-'), 'a fresh suggested name each time');
  await page.fill('.modal input[type=text]', 'my demo');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal button:has-text("Download")')]);
  assert.strictEqual(dl.suggestedFilename(), 'my demo.ftproj');
  const savedPath = path.join(tmp, 'my demo.ftproj'); await dl.saveAs(savedPath);
  const saved = JSON.parse(fs.readFileSync(savedPath, 'utf8'));
  assert.strictEqual(saved.format, 'feature-tracker-bundle'); assert(Object.keys(saved.files).some((k) => /block\.json$/.test(k)));
  await page.waitForFunction(() => document.querySelector('.web-badge').textContent.includes('Saved'));
  ok('Save to file downloads a .ftproj with the name you typed; the badge turns to Saved');

  await page.evaluate(async () => { await FT.model.addBlock({ name: 'Second block' }); await FT.model.flush(); });
  await page.waitForFunction(() => document.querySelector('.web-badge').textContent.includes('Not saved'));
  assert.strictEqual(await page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }), true);
  await page.waitForTimeout(3200); // cache snapshot
  await page.evaluate(() => { FT.app.closeProject(); }); // (not awaited: it waits for the dialog)
  await page.waitForSelector('.modal:has-text("Save before leaving")');
  await page.click('.modal button:has-text("Stay")');
  assert.strictEqual(await page.locator('h1:has-text("Web demo")').count(), 1);
  await page.evaluate(() => { FT.app.closeProject(); });
  await page.click('.modal button:has-text("Leave without saving")');
  await page.waitForSelector('h3:has-text("Kept in this browser")');
  assert((await page.textContent('.recents:has(h3:has-text("Kept in this browser"))')).includes('Web demo'));
  ok('unsaved changes: the page warns before closing; leaving asks first; the browser cache kept a copy that shows on the home page');

  await page.click('.recents:has(h3:has-text("Kept in this browser")) button:has-text("Open")');
  await page.waitForSelector('h1:has-text("Web demo")');
  assert.strictEqual(await page.evaluate(() => FT.model.listBlocks(false).length), 2);
  ok('the cached copy reopens with the latest work (2 blocks)');

  await page.evaluate(() => FT.web.leave()); // test shortcut: the previous project was just restored (clean)
  await page.evaluate(() => FT.app.closeProject());
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Open project file…")')]);
  await fc.setFiles(savedPath);
  await page.waitForSelector('h1:has-text("Web demo")');
  assert.strictEqual(await page.evaluate(() => FT.model.listBlocks(false).length), 1);
  ok('Open project file loads the downloaded file (1 block, as saved)');

  await page.evaluate(() => { FT.web.leave(); return FT.app.closeProject(); });
  await page.evaluate(async (text) => { const dt = new DataTransfer(); dt.items.add(new File([text], 'dropped.ftproj')); window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }, fs.readFileSync(savedPath, 'utf8'));
  await page.waitForSelector('h1:has-text("Web demo")');
  ok('dropping a .ftproj anywhere on the home page opens it');

  // hostile / wrong files
  await page.evaluate(() => { FT.web.leave(); return FT.app.closeProject(); });
  for (const [label, content] of [['wrong format', '{"format":"x"}'], ['not json', 'hello'], ['escape path', JSON.stringify({ format: 'feature-tracker-bundle', files: { 'project.json': { t: 'text', d: '{"format":"feature-tracker"}' }, '../x.json': { t: 'text', d: '{}' } } })]]) {
    const f = path.join(tmp, 'bad.ftproj'); fs.writeFileSync(f, content);
    const [c2] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Open project file…")')]);
    await c2.setFiles(f);
    await page.waitForSelector('.modal, .toast.error, .toast', { timeout: 4000 });
    assert.strictEqual(await page.locator('h1:has-text("Web demo")').count(), 0, label);
    await page.evaluate(() => { document.querySelectorAll('.modal-back').forEach((m) => m.remove()); });
  }
  ok('wrong, non-JSON and hostile files are refused with a message; nothing opens');

  // gallery: open as fork
  const orig = await (await fetch(BASE + '/gallery/projects/login-flow.ftproj')).json(); const origId = JSON.parse(orig.files['project.json'].d).id;
  await page.evaluate(() => FT.app.go('home')); await page.waitForSelector('.g-card');
  await page.click('.g-card:has-text("Login & sign-up flow") button:has-text("Open a copy")');
  await page.waitForSelector('h1:has-text("Login & sign-up flow")');
  const fk = await page.evaluate(() => FT.model.project());
  assert(fk.forkedFrom && fk.forkedFrom.title === 'Login & sign-up flow' && fk.forkedFrom.source.includes('login-flow.ftproj'));
  assert.notStrictEqual(fk.id, origId);
  assert.strictEqual(await page.evaluate(() => document.querySelector('.web-badge').textContent.includes('Not saved')), true);
  const frames = await page.evaluate(async () => { const b = FT.model.listBlocks(false)[0]; const s = FT.model.listSeqs(b.id, false)[0]; return FT.model.listFrames(s.id, false).length; });
  assert.strictEqual(frames, 3);
  const orig2 = await (await fetch(BASE + '/gallery/projects/login-flow.ftproj')).json(); assert.strictEqual(JSON.parse(orig2.files['project.json'].d).id, origId);
  ok('gallery "Open a copy" = fork: new id, forkedFrom remembers the source, original file untouched');
  // flow map works on the template (gotos from the starter content)
  await page.evaluate(async () => { const b = FT.model.listBlocks(false)[0]; const s = FT.model.listSeqs(b.id, false)[0]; FT.app.go('sequence', { seqId: s.id }); });
  await page.waitForSelector('.frames .frame-card'); await page.click('button:has-text("Flow map")'); await page.waitForSelector('.fl-node');
  assert((await page.locator('.fl-edge.goto').count()) >= 4);
  ok('starter template opens with working Go-to-frame links (flow map shows them)');

  // fork from the File menu
  await page.click('.mb:has-text("File")'); await page.click('[role=menuitem]:has-text("Fork this project")');
  await page.fill('.modal input[type=text]', 'My login'); await page.click('.modal button:has-text("Make my copy")');
  await page.waitForFunction(() => { try { return FT.model.project().title === 'My login'; } catch (e) { return false; } });
  const fk2 = await page.evaluate(() => FT.model.project().forkedFrom); assert.strictEqual(fk2.title, 'Login & sign-up flow');
  ok('File ▸ Fork this project makes an independent, renamed copy that remembers its parent');

  // ?open=
  await page.goto(BASE + '/index.html?open=' + encodeURIComponent('gallery/projects/checkout.ftproj'));
  await page.waitForSelector('h1:has-text("Checkout in three steps")');
  ok('a link with ?open=<address> opens that project directly as the visitor’s own copy');
  await page.goto(BASE + '/index.html?open=' + encodeURIComponent('nothing/here.ftproj'));
  await page.waitForSelector('.modal, .toast'); assert.strictEqual(await page.locator('h1:has-text("Checkout")').count(), 0);
  await ctxA.close();

  /* ===== B. Chrome/Edge: silent re-save into a chosen file ===== */
  const ctxB = await browser.newContext();
  const pageB = await newPage(ctxB, () => {
    window.__picks = 0; delete window.showDirectoryPicker;
    window.showDirectoryPicker = undefined; delete window.showDirectoryPicker;
    Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
    window.showSaveFilePicker = async () => { window.__picks++; return (await navigator.storage.getDirectory()).getFileHandle('picked.ftproj', { create: true }); };
  });
  await pageB.goto(BASE + '/index.html'); await pageB.waitForSelector('.g-card');
  await pageB.click('.g-card:has-text("Checkout") button:has-text("Open a copy")'); await pageB.waitForSelector('h1:has-text("Checkout in three steps")');
  assert(!(await pageB.textContent('.web-banner')).includes('cannot overwrite'));
  await pageB.click('.web-badge'); await pageB.waitForFunction(() => document.querySelector('.web-badge').textContent.includes('picked.ftproj'));
  await pageB.evaluate(async () => { await FT.model.addBlock({ name: 'Added after save' }); await FT.model.flush(); });
  await pageB.waitForFunction(async () => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle('picked.ftproj')).getFile(); return (await f.text()).includes('Added after save'); }, null, { timeout: 15000 });
  assert.strictEqual(await pageB.evaluate(() => window.__picks), 1);
  ok('Chrome/Edge: the first save asks where; later changes are written to that same file by themselves (no new dialog)');
  await ctxB.close();

  /* ===== C. the optional cloud (real worker code, fake KV) ===== */
  const ctxC = await browser.newContext();
  const pc = await newPage(ctxC, LIMITED);
  await pc.goto(BASE + '/index.html'); await pc.waitForSelector('.g-card');
  await pc.click('.g-card:has-text("Empty, loading") button:has-text("Open a copy")'); await pc.waitForSelector('h1:has-text("Empty, loading")');
  await pc.click('.mb:has-text("File")'); await pc.click('[role=menuitem]:has-text("Cloud backup")');
  await pc.waitForSelector('.modal:has-text("Cloud backup")');
  await pc.fill('input[aria-label="Cloud address"]', 'http://127.0.0.1:1');
  await pc.click('.modal button:has-text("Make a code")');
  const code = await pc.inputValue('input[aria-label="Backup code"]'); assert(/^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/.test(code), code);
  await pc.click('.modal button:has-text("Back up now")'); await pc.waitForSelector('.cloud-out .warn');
  assert((await pc.textContent('.cloud-out')).includes('Could not reach'));
  ok('cloud: an unreachable address gives a plain message, not a crash');
  await pc.fill('input[aria-label="Cloud address"]', CLOUD);
  await pc.click('.modal button:has-text("Back up now")'); await pc.waitForSelector('.cloud-out:has-text("Backed up")');
  assert.strictEqual([...env.FT_KV.m.keys()].filter((k) => k.startsWith('b:')).length, 1);
  assert(![...env.FT_KV.m.keys()].some((k) => k.includes(code.replace(/-/g, ''))), 'the code itself is never sent, only its hash');
  await pc.click('.modal button:has-text("Make a share link")'); await pc.waitForSelector('input[aria-label="Share link"]');
  const link = await pc.inputValue('input[aria-label="Share link"]'); assert(link.includes('?open='));
  await pc.click('.modal button:has-text("Suggest for the public gallery")');
  const sf = pc.locator('.modal:has-text("Send for review")');
  await sf.locator('input[type=text]').nth(0).fill('Great list states'); await sf.locator('input[type=text]').nth(2).fill('lists, states');
  await pc.click('.modal button:has-text("Send for review")'); await pc.waitForSelector('.cloud-out:has-text("review queue")');
  ok('cloud: backup, share link and gallery submission all succeed; the secret code never leaves the browser (only its hash)');

  const ctxD = await browser.newContext(); const pd = await newPage(ctxD, LIMITED);
  await pd.goto(link); await pd.waitForSelector('h1:has-text("Empty, loading")');
  assert((await pd.evaluate(() => FT.model.project().forkedFrom)).title.includes('Empty'));
  ok('opening the share link in a fresh browser gives a working copy');
  await pd.evaluate(() => FT.app.go('home')); await pd.evaluate(() => { FT.web.leave(); return FT.app.closeProject(); });
  await pd.evaluate((c) => { localStorage.setItem('ft.cloud', JSON.stringify(c)); }, { endpoint: CLOUD, code });
  await pd.evaluate(() => FT.app.go('home')); await pd.click('.mb:has-text("File")'); await pd.click('[role=menuitem]:has-text("Cloud backup")');
  await pd.click('.modal button:has-text("Get my backup")'); await pd.waitForSelector('h1:has-text("Empty, loading")');
  ok('"Get my backup" with the same code restores the project on another device');

  const q = await (await fetch(CLOUD + '/admin/queue', { headers: { authorization: 'Bearer adm' } })).json(); assert.strictEqual(q.items.length, 1);
  assert((await fetch(CLOUD + '/gallery')).ok); assert.strictEqual((await (await fetch(CLOUD + '/gallery')).json()).items.length, 0);
  await fetch(CLOUD + '/admin/approve/' + q.items[0].id, { method: 'POST', headers: { authorization: 'Bearer adm' } });
  await pd.evaluate(() => { FT.web.leave(); return FT.app.closeProject(); });
  await pd.evaluate(() => FT.app.go('home')); await pd.waitForSelector('.g-card:has-text("Great list states")');
  assert((await pd.textContent('.g-card:has-text("Great list states")')).includes('community'));
  await pd.click('.g-card:has-text("Great list states") button:has-text("Open a copy")'); await pd.waitForSelector('h1:has-text("Empty, loading")');
  ok('after approval the submission appears in everyone’s gallery as "community" and opens as a copy; before approval it was not public');
  await browser.close(); server.close(); wsrv.close(); fs.rmSync(tmp, { recursive: true, force: true });
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} web-mode and cloud checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
