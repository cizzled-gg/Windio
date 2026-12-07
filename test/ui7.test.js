/* Run: node test/ui7.test.js — part E: player.html opens a folder read-only, plays it, Stop returns to its overview. */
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
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  let pickerModes = [];
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async (o) => { (window.__modes = window.__modes || []).push(o && o.mode); return (await navigator.storage.getDirectory()).getDirectoryHandle('proj-p', { create: true }); };
  });
  // build a project with the editor app
  await page.goto(base + '/index.html');
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Playable');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Playable")');
  await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'Main' }); const s = await M.addSeq(b.id, { name: 'Flow' });
    const f1 = await M.addFrame(s.id, { name: 'One' }), f2 = await M.addFrame(s.id, { name: 'Two' });
    const a = await M.getFrame(f1.id), c = await M.getFrame(f2.id);
    const btn = M.newElement('button', { name: 'Next', x: 100, y: 100, w: 200, h: 60 }); btn.visual.text = 'Go to two';
    btn.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'gotoFrame', frameId: f2.id }] });
    a.elements.push(btn);
    const t = M.newElement('text', { name: 'Title', x: 100, y: 100, w: 300, h: 50 }); t.visual.text = 'Second frame reached';
    c.elements.push(t);
    M.scheduleSave(a); M.scheduleSave(c); await M.flush();
  });
  const before = await page.evaluate(async () => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('proj-p'); return await (await (await d.getFileHandle('project.json')).getFile()).text(); });

  await page.goto(base + '/player.html');
  await page.waitForSelector('button:has-text("Open project folder")');
  ok('player.html loads its landing page without errors');
  await page.click('button:has-text("Open project folder")');
  await page.waitForSelector('h1:has-text("Playable")');
  assert((await page.locator('.pl-seq').innerText()).includes('Flow'));
  const modes = await page.evaluate(() => window.__modes);
  assert.deepStrictEqual(modes, ['read']);
  ok('opens the folder in read-only mode and lists blocks/sequences');
  await page.click('button:has-text("Play whole project")');
  await page.waitForSelector('.pl');
  await page.locator('.pl .ft-el', { hasText: 'Go to two' }).click();
  await page.waitForSelector('.pl .ft-el:has-text("Second frame reached")');
  ok('plays the project and follows a Go-to-frame click');
  await page.screenshot({ path: path.join(shots, 'player-page.png') });
  await page.click('.pl button:has-text("Stop")');
  await page.waitForSelector('h1:has-text("Playable")');
  assert.strictEqual(await page.locator('.pl').count(), 0);
  ok('Stop returns to the overview');
  await page.locator('.pl-frames button', { hasText: 'Two' }).click();
  await page.waitForSelector('.pl .ft-el:has-text("Second frame reached")');
  await page.keyboard.press('Escape');
  await page.waitForSelector('h1:has-text("Playable")');
  ok('play from a chosen frame; Escape stops');
  const after = await page.evaluate(async () => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle('proj-p'); return await (await (await d.getFileHandle('project.json')).getFile()).text(); });
  assert.strictEqual(after, before, 'project.json untouched');
  ok('project files are not modified by the player');
  await page.click('button:has-text("Close project")');
  await page.waitForSelector('button:has-text("Open project folder")');
  assert.deepStrictEqual(errors, []);
  console.log(`${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
