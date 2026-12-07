/* Run: node test/ui6.test.js — part D: drag-reorder cards, frame packages across projects, project search. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert'), os = require('os');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
const shots = process.env.SHOTS || path.join(os.tmpdir(), 'ft-shots'); fs.mkdirSync(shots, { recursive: true });
let passed = 0; const ok = (m) => { passed++; console.log('  ok  ' + m); };
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.__dir = 'proj-a';
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(window.__dir, { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Source');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Source")');

  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const ids = await page.evaluate(async (png) => {
    const M = FT.model;
    await M.setVariables([{ name: 'score', initial: '0', note: 'points' }]);
    const b1 = await M.addBlock({ name: 'Alpha block' }), b2 = await M.addBlock({ name: 'Beta block' }), b3 = await M.addBlock({ name: 'Gamma block' });
    const s1 = await M.addSeq(b1.id, { name: 'Login flow', description: 'user signs in' });
    const f1 = await M.addFrame(s1.id, { name: 'Welcome' }), f2 = await M.addFrame(s1.id, { name: 'Dashboard' }), f3 = await M.addFrame(s1.id, { name: 'Settings' });
    const a = await M.getFrame(f1.id), b = await M.getFrame(f2.id);
    const mk = (t, name, x, y) => M.newElement(t, { name, x, y, w: 160, h: 60 });
    const btn = mk('button', 'Go button', 100, 100); btn.visual.text = 'Zebra text';
    btn.notes = 'secret quokka note';
    btn.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'gotoFrame', frameId: f2.id }, { id: FT.uid('ac'), type: 'gotoFrame', frameId: f3.id }] });
    const img = M.newElement('image', { name: 'Pic', x: 300, y: 100, w: 100, h: 100 });
    const blob = await (await fetch(png)).blob();
    img.visual.image = await M.importAsset(Object.assign(blob, { name: 'x.png' }));
    a.elements.push(btn, img); M.scheduleSave(a); await M.flush();
    return { b1: b1.id, b2: b2.id, b3: b3.id, s1: s1.id, f1: f1.id, f2: f2.id, f3: f3.id, btn: btn.id };
  }, png);

  /* ---- drag-reorder blocks ---- */
  await page.evaluate(() => FT.app.go('project'));
  await page.waitForSelector('.card h3:has-text("Gamma block")');
  const titles = () => page.$$eval('.grid .card h3', (e) => e.map((x) => x.textContent));
  assert.deepStrictEqual(await titles(), ['Alpha block', 'Beta block', 'Gamma block']);
  await page.locator('.grid .card', { hasText: 'Gamma block' }).dragTo(page.locator('.grid .card', { hasText: 'Alpha block' }), { targetPosition: { x: 5, y: 30 } });
  await page.waitForFunction(() => document.querySelector('.grid .card h3').textContent === 'Gamma block');
  assert.deepStrictEqual(await titles(), ['Gamma block', 'Alpha block', 'Beta block']);
  const persisted = await page.evaluate(() => FT.model.listBlocks(false).map((b) => b.name));
  assert.deepStrictEqual(persisted, ['Gamma block', 'Alpha block', 'Beta block']);
  ok('blocks reorder by dragging and the order is saved');

  /* ---- drag-reorder frames ---- */
  await page.evaluate((s) => FT.app.go('sequence', { seqId: s }), ids.s1);
  await page.waitForSelector('.frame-card');
  const ft = () => page.$$eval('.frame-card h3', (e) => e.map((x) => x.textContent));
  assert.deepStrictEqual(await ft(), ['1. Welcome', '2. Dashboard', '3. Settings']);
  await page.locator('.frame-card', { hasText: 'Welcome' }).dragTo(page.locator('.frame-card', { hasText: 'Settings' }), { targetPosition: { x: 200, y: 30 } });
  await page.waitForFunction(() => document.querySelector('.frame-card h3').textContent.includes('Dashboard'));
  assert.deepStrictEqual(await ft(), ['1. Dashboard', '2. Settings', '3. Welcome']);
  ok('frames reorder by dragging (numbering follows)');

  /* ---- search ---- */
  await page.click('button:has-text("Search…")');
  await page.fill('.search-in', 'zebra');
  await page.waitForSelector('.hit');
  assert.strictEqual(await page.locator('.hit').count(), 1);
  assert(/Go button/.test(await page.locator('.hit').first().innerText()));
  await page.fill('.search-in', 'quokka');
  await page.waitForFunction(() => /notes/.test(document.querySelector('.hit') ? document.querySelector('.hit').innerText : ''));
  await page.fill('.search-in', 'gamma');
  await page.waitForFunction(() => /Block/.test(document.querySelector('.hit') ? document.querySelector('.hit').innerText : ''));
  await page.fill('.search-in', 'user signs');
  await page.waitForFunction(() => /Login flow/.test(document.querySelector('.hit') ? document.querySelector('.hit').innerText : ''));
  ok('search finds element text, notes, block names and descriptions');
  await page.fill('.search-in', 'zebra');
  await page.waitForFunction(() => /Go button/.test(document.querySelector('.hit') ? document.querySelector('.hit').innerText : ''));
  await page.locator('.hit').first().click();
  await page.waitForSelector('.ed .ft-el');
  await page.waitForFunction((id) => FT.editor._current.S.sel === id, ids.btn);
  ok('clicking an element hit opens the editor with it selected');
  await page.evaluate(async () => { await FT.editor._current.exit(); });
  await page.waitForSelector('.frame-card');

  /* ---- package: save ---- */
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Save frames as package")')]);
  const pkgPath = path.join(os.tmpdir(), 'pkg.ftframes.json'); await dl.saveAs(pkgPath);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  assert.strictEqual(pkg.format, 'feature-tracker-frames'); assert.strictEqual(pkg.frames.length, 3);
  assert.strictEqual(Object.keys(pkg.assets).length, 1); assert(pkg.assets[Object.keys(pkg.assets)[0]].startsWith('data:image/png'));
  ok('frames saved as a package with embedded image and variables');

  /* ---- package: import into a different project ---- */
  await page.evaluate(() => { window.__dir = 'proj-b'; });
  await page.evaluate(() => FT.app.closeProject());
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Target');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Target")');
  const t = await page.evaluate(async () => { const b = await FT.model.addBlock({ name: 'T' }); const s = await FT.model.addSeq(b.id, { name: 'TS' }); FT.app.go('sequence', { seqId: s.id }); return s.id; });
  await page.waitForSelector('text=No frames yet');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import frames")')]);
  await fc.setFiles(pkgPath);
  await page.waitForSelector('.frame-card >> nth=2');
  assert.deepStrictEqual(await ft(), ['1. Dashboard', '2. Settings', '3. Welcome']);
  const res = await page.evaluate(async (t) => {
    const M = FT.model; const list = M.listFrames(t, false); const out = { vars: M.variables().map((v) => v.name) };
    const frames = []; for (const f of list) frames.push(await M.getFrame(f.id));
    const welcome = frames.find((f) => f.name === 'Welcome');
    const btn = welcome.elements.find((e) => e.name === 'Go button');
    const img = welcome.elements.find((e) => e.name === 'Pic');
    out.targets = btn.controls.events[0].actions.map((a) => a.frameId);
    out.ids = frames.map((f) => f.id);
    out.names = Object.fromEntries(frames.map((f) => [f.id, f.name]));
    out.img = img.visual.image; out.imgOk = !!(await FT.store.readBlob(img.visual.image));
    out.elIds = frames.flatMap((f) => f.elements.map((e) => e.id));
    return out;
  }, t);
  assert.deepStrictEqual(res.vars, ['score']);
  assert.deepStrictEqual(res.targets.map((x) => res.names[x]), ['Dashboard', 'Settings']);
  assert(res.targets.every((x) => res.ids.includes(x)), 'links remapped to new ids');
  assert(!res.ids.includes(ids.f1) && !res.ids.includes(ids.f2), 'frame ids are fresh');
  assert(res.imgOk && res.img.startsWith('assets/'), 'image present in target project');
  ok('import re-ids frames, remaps links inside the package, brings images and variables');

  /* ---- links to frames outside the package get cleared ---- */
  const partial = JSON.parse(JSON.stringify(pkg)); partial.frames = partial.frames.filter((f) => f.name === 'Welcome'); // keeps links to Dashboard/Settings which are not in it
  fs.writeFileSync(pkgPath, JSON.stringify(partial));
  const [fc2] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import frames")')]);
  await fc2.setFiles(pkgPath);
  await page.waitForFunction(() => document.querySelectorAll('.frame-card').length === 4);
  const toastTxt = await page.locator('.toast').last().innerText();
  assert(/2 links to frames outside the package cleared/.test(toastTxt), toastTxt);
  ok('links to frames outside the package are cleared and reported');

  /* ---- bad file is rejected clearly ---- */
  fs.writeFileSync(pkgPath, '{"hello":1}');
  const [fc3] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import frames")')]);
  await fc3.setFiles(pkgPath);
  await page.waitForSelector('.toast.error >> text=not a Feature Tracker frame package');
  ok('a wrong file is rejected with a clear message');

  assert.deepStrictEqual(errors.filter((e) => !/not a Feature Tracker frame package/.test(e)), []);
  console.log(`${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
