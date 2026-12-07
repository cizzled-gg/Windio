/* Run: node test/ui15.test.js — v0.8 editor features: transitions, JSON dock, (more sections are added below as tools land). */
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
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-v08', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'V08'); await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("V08")');
  const ids = await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'B' }), s = await M.addSeq(b.id, { name: 'S' });
    const f1 = await M.addFrame(s.id, { name: 'One' }), f2 = await M.addFrame(s.id, { name: 'Two' });
    const fr = await M.getFrame(f1.id);
    for (const [t, n, x] of [['shape', 'A', 60], ['button', 'B1', 260], ['text', 'C', 460]]) fr.elements.push(M.newElement(t, { name: n, x, y: 80, w: 150, h: 60 }));
    fr.elements[0].controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'nextStep', condition: '', note: '' }] });
    const fr2 = await M.getFrame(f2.id); fr2.transition = { type: 'slideLeft', ms: 600 }; fr2.elements.push(M.newElement('shape', { name: 'T2', x: 100, y: 100, w: 100, h: 100 }));
    M.scheduleSave(fr); M.scheduleSave(fr2); await M.flush();
    window.__open = async (id) => { if (FT.editor._current && document.querySelector('.ed')) await FT.editor._current.exit(); await FT.editor.open(id, { onExit() {} }); };
    return { f1: f1.id, f2: f2.id, s: s.id };
  });
  await page.evaluate((id) => window.__open(id), ids.f1); await page.waitForSelector('.ed .ft-el');
  const cur = () => page.evaluate(() => JSON.parse(JSON.stringify(FT.editor._current.frame)));

  /* ---- transitions ---- */
  await page.click('.ed-left button:has-text("Frame settings")');
  await page.selectOption('.insp-in .frow:has(> span:text-is("Slideshow transition")) select', 'fade');
  assert.strictEqual((await cur()).transition.type, 'fade');
  await page.click('.ed-top button:has-text("▶ Play")'); await page.waitForSelector('.pl .ft-el');
  await page.mouse.click(1300, 700); // empty area → next frame (has slideLeft)
  await page.waitForFunction(() => document.querySelector('.pl-title').textContent.includes('(2/2)'));
  const anim = await page.evaluate(() => (FT.player._last && FT.player._last.S && FT.player._last.S.lastTransition) ? 'ok' : 'none');
  assert.strictEqual(anim, 'ok');
  await page.keyboard.press('Escape'); await page.waitForSelector('.pl', { state: 'detached' });
  ok('frame transition is a setting; the slideshow plays it when that frame arrives');

  /* ---- JSON dock ---- */
  assert.strictEqual(await page.locator('.json-dock:not([hidden])').count(), 0);
  await page.click('.ed-top button:has-text("{ } JSON")');
  await page.waitForSelector('.json-dock:not([hidden]) .jd-text');
  let txt = await page.inputValue('.jd-text');
  const parsed = JSON.parse(txt); assert.strictEqual(parsed.elements.length, 3);
  assert((await page.textContent('.jd-status')).includes('In sync'));
  assert((await page.textContent('.jd-gutter')).split('\n').length > 20);
  // live sync from the UI
  await page.evaluate(() => FT.editor._current.edit('x', () => { FT.editor._current.frame.elements[0].name = 'Renamed'; }));
  await page.waitForFunction(() => document.querySelector('.jd-text').value.includes('"Renamed"'));
  // typing invalid JSON
  await page.fill('.jd-text', txt.slice(0, -5));
  await page.waitForFunction(() => document.querySelector('.jd-status').classList.contains('bad'));
  assert(/line \d+/.test(await page.textContent('.jd-status')), await page.textContent('.jd-status'));
  assert.strictEqual(await page.isDisabled('.json-dock button:has-text("Apply")'), true);
  // edit valid JSON: rename + move element, add a brand-new element, apply as one undo
  const edited = JSON.parse(await page.evaluate(() => JSON.stringify(FT.editor._current.frame)));
  edited.elements[1].x = 777; edited.elements[1].name = 'FromJson';
  edited.elements.push({ type: 'shape', name: 'Brand new', x: 5, y: 5, w: 40, h: 40 });
  await page.fill('.jd-text', JSON.stringify(edited, null, 2));
  await page.waitForFunction(() => document.querySelector('.jd-status').classList.contains('warn'));
  await page.click('.json-dock button:has-text("Apply")');
  let f = await cur();
  assert.strictEqual(f.elements.length, 4); assert.strictEqual(f.elements[1].x, 777); assert.strictEqual(f.elements[1].name, 'FromJson');
  assert(f.elements[3].id && f.elements[3].visual && typeof f.elements[3].controls === 'object', 'new element repaired by the sanitiser');
  assert.strictEqual(f.id, edited.id);
  await page.click('.ed-top button:has-text("Undo")');
  f = await cur(); assert.strictEqual(f.elements.length, 3); assert.notStrictEqual(f.elements[1].x, 777);
  ok('JSON panel: shows the frame, follows UI edits, flags errors with a line number, applies edits (add/rename/move) as ONE undo');
  // hostile JSON is repaired, not trusted
  await page.fill('.jd-text', JSON.stringify({ name: 'x', canvas: { w: 'abc', h: -5 }, elements: [{ type: 'weird', x: 'NaN', w: 1e12 }, 5, null], events: 'no' }));
  await page.keyboard.press('Control+Enter');
  f = await cur();
  assert(f.canvas.w >= 1 && f.canvas.h >= 1 && Array.isArray(f.events));
  assert(f.elements.every((e) => typeof e.x === 'number' && isFinite(e.x) && FT_OK(e)));
  function FT_OK(e) { return ['panel', 'shape', 'button', 'text', 'textbox', 'image', 'graphic', 'sketch'].includes(e.type); }
  await page.click('.ed-top button:has-text("Undo")');
  ok('hostile or sloppy JSON is repaired by the same sanitiser used for files; nothing crashes');
  // selection scope
  await page.click('.tree .row >> nth=0'); await page.click('.jd-tab:has-text("Selection")');
  const selTxt = JSON.parse(await page.inputValue('.jd-text')); assert(Array.isArray(selTxt) && selTxt.length === 1);
  selTxt[0].visual.fill = '#123456';
  await page.fill('.jd-text', JSON.stringify(selTxt, null, 2)); await page.keyboard.press('Control+Enter');
  f = await cur(); assert(f.elements.some((e) => e.visual.fill === '#123456'));
  ok('Selection tab edits just the selected elements');
  // toggle shortcut and canvas keeps working
  await page.keyboard.press('Escape'); await page.keyboard.press('Control+`');
  assert.strictEqual(await page.locator('.json-dock:not([hidden])').count(), 0);
  ok('Ctrl+` hides the panel');

  await browser.close(); server.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} v0.8 editor checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
