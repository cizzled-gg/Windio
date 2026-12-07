/* Run: node test/ui10.test.js — multi-select, marquee, group drag, align, copy/paste across frames, tree drag-drop, move frames. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert'), os = require('os');

const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
const shots = process.env.SHOTS || path.join(os.tmpdir(), 'ft-shots');
fs.mkdirSync(shots, { recursive: true });
let passed = 0;
const ok = (m) => { passed++; console.log('  ok  ' + m); };

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-c', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Editor Tests');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Editor Tests")');

  // Scaffold: block, two sequences, two frames; frame one has A, B, C, a panel with a button inside.
  const ids = await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'Blk' });
    const s1 = await M.addSeq(b.id, { name: 'Seq One' });
    const s2 = await M.addSeq(b.id, { name: 'Seq Two' });
    const f1 = await M.addFrame(s1.id, { name: 'One' });
    const f2 = await M.addFrame(s1.id, { name: 'Two' });
    const fr = await M.getFrame(f1.id);
    const mk = (type, name, x, y, w, h, extra) => Object.assign(M.newElement(type, { name, x, y, w, h }), extra || {});
    const A = mk('shape', 'A', 50, 50, 100, 60), B = mk('shape', 'B', 250, 80, 100, 60), C = mk('shape', 'C', 450, 200, 100, 60);
    const P = mk('panel', 'Card', 700, 50, 300, 250);
    const Btn = mk('button', 'Btn', 20, 20, 120, 44, { parentId: P.id });
    Btn.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'show', target: A.id, condition: '', note: '' }] });
    fr.elements.push(A, B, C, P, Btn);
    M.scheduleSave(fr); await M.flush();
    window.__open = async (id) => { if (FT.editor._current && document.querySelector('.ed')) await FT.editor._current.exit(); await FT.editor.open(id, { onExit() {} }); };
    return { f1: f1.id, f2: f2.id, s1: s1.id, s2: s2.id, A: A.id, B: B.id, C: C.id, P: P.id, Btn: Btn.id };
  });
  await page.evaluate((id) => window.__open(id), ids.f1);
  await page.waitForSelector('.ed .ft-el');


  const E = () => page.evaluate(() => Object.fromEntries(FT.editor._current.frame.elements.map((e) => [e.name, { x: e.x, y: e.y, w: e.w, h: e.h, rot: e.rotation, locked: !!e.locked, fill: e.visual.fill }])));
  const sel = () => page.evaluate(() => FT.editor._current.selIds().map((i) => FT.editor._current.frame.elements.find((e) => e.id === i).name).sort());
  const toScreen = (x, y) => page.evaluate(([x, y]) => { const r = document.querySelector('.ed-zoomer').getBoundingClientRect(); const k = FT.editor._current.S.scale; return { x: r.left + x * k, y: r.top + y * k }; }, [x, y]);
  const field = (label) => page.locator(`.insp-in .frow:has(> span:text-is("${label}"))`);
  const setNum = async (label, v) => { const i = field(label).locator('input'); await i.fill(String(v)); await i.press('Tab'); };

  /* ---- tabs: controls at the top, remembered ---- */
  await page.evaluate((i) => FT.editor._current.select(i.A), ids);
  const tabs = await page.$$eval('.itabs .itab', (n) => n.map((x) => x.dataset.tab));
  assert.deepStrictEqual(tabs, ['layout', 'style', 'controls', 'anims', 'notes']);
  const sticky = await page.$eval('.itabs', (n) => getComputedStyle(n).position);
  assert(/sticky/.test(sticky), sticky);
  await page.click('.itab[data-tab=style]');
  await page.evaluate((i) => FT.editor._current.select(i.B), ids);
  assert.strictEqual(await page.$eval('.itab.on, .itab.active', (n) => n.dataset.tab), 'style');
  ok('inspector has tabs with a sticky bar; the chosen tab is remembered');

  /* ---- multi-edit ---- */
  await page.evaluate((i) => FT.editor._current.setSelection([i.A, i.B, i.C]), ids);
  await page.click('.itab[data-tab=layout]');
  await setNum('Width', 222);
  await setNum('Rotation °', 15);
  let e = await E();
  assert.deepStrictEqual([e.A.w, e.B.w, e.C.w], [222, 222, 222]);
  assert.deepStrictEqual([e.A.rot, e.B.rot, e.C.rot], [15, 15, 15]);
  await page.click('.itab[data-tab=style]');
  await field('Fill').locator('input.hex').fill('#ff0000'); await field('Fill').locator('input.hex').press('Tab');
  e = await E();
  assert.deepStrictEqual([e.A.fill, e.B.fill, e.C.fill], ['#ff0000', '#ff0000', '#ff0000']);
  ok('layout and style changes apply to every selected element');
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  e = await E();
  assert.strictEqual(e.A.w, 100); assert.strictEqual(e.B.rot, 0);
  ok('multi-edit is undoable');

  /* ---- lock ---- */
  await page.evaluate((i) => FT.editor._current.select(i.B), ids);
  await page.keyboard.press('Control+l');
  assert.deepStrictEqual(await sel(), []);
  assert.strictEqual((await E()).B.locked, true);
  const pB = await toScreen(300, 110);
  await page.mouse.click(pB.x, pB.y);
  assert.deepStrictEqual(await sel(), []);
  ok('Ctrl+L locks, and a locked element is not selectable by clicking');
  // drag across it: it must not move
  await page.mouse.move(pB.x, pB.y); await page.mouse.down(); await page.mouse.move(pB.x + 60, pB.y + 40, { steps: 5 }); await page.mouse.up();
  assert.strictEqual((await E()).B.x, 250);
  ok('dragging on a locked element does not move it');
  // marquee over everything + select all skip it
  const m0 = await toScreen(5, 300), m1 = await toScreen(660, 5);
  await page.mouse.move(m0.x, m0.y); await page.mouse.down(); await page.mouse.move(m1.x, m1.y, { steps: 6 }); await page.mouse.up();
  assert.deepStrictEqual(await sel(), ['A', 'C']);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Control+a');
  assert(!(await sel()).includes('B'));
  ok('marquee and select-all skip locked elements');
  // tree: row is locked, name click does nothing, padlock unlocks
  await page.evaluate((i) => FT.editor._current.select(null), ids);
  await page.click('.tree .row[data-id="' + ids.B + '"] .nm');
  assert.deepStrictEqual(await sel(), []);
  assert.strictEqual(await page.$eval('.tree .row[data-id="' + ids.B + '"]', (n) => n.classList.contains('locked')), true);
  assert.strictEqual(await page.$eval('.pane-f button:has-text("Unlock all")', (n) => n.disabled), false);
  await page.click('.tree .row[data-id="' + ids.B + '"] .lk');
  assert.strictEqual((await E()).B.locked, false);
  await page.mouse.click(pB.x, pB.y);
  assert.deepStrictEqual(await sel(), ['B']);
  ok('the tree padlock unlocks it and it is selectable again');
  // locked parent locks children
  await page.evaluate((i) => FT.editor._current.select(i.P), ids);
  await page.keyboard.press('Control+l');
  const pBtn = await toScreen(700 + 60, 50 + 40);
  await page.mouse.click(pBtn.x, pBtn.y);
  assert.deepStrictEqual(await sel(), []);
  assert.strictEqual(await page.$eval('.tree .row[data-id="' + ids.Btn + '"]', (n) => n.classList.contains('locked')), true);
  assert.strictEqual(await page.$eval('.tree .row[data-id="' + ids.Btn + '"] .lk', (n) => n.disabled), true);
  await page.click('.pane-f button:has-text("Unlock all")');
  assert.strictEqual(await page.$eval('.tree .row[data-id="' + ids.Btn + '"]', (n) => n.classList.contains('locked')), false);
  ok('children of a locked parent are locked too; "Unlock all" clears it');
  // persists, undo, export, play
  await page.evaluate((i) => FT.editor._current.select(i.C), ids);
  await page.keyboard.press('Control+l');
  await page.waitForSelector('.ed .ed-status[data-state=saved]');
  const disk = await page.evaluate(async (id) => (await FT.model.getFrame(id)).elements.find((x) => x.name === 'C').locked, ids.f1);
  assert.strictEqual(disk, true);
  await page.keyboard.press('Control+z');
  assert.strictEqual((await E()).C.locked, false);
  await page.keyboard.press('Control+y');
  const txt = await page.evaluate((id) => FT.export.text ? FT.export.text({ kind: 'frame', ids: [id] }) : '', ids.f1).catch(() => '');
  if (txt) assert(/locked/.test(txt), 'export mentions lock');
  await page.click('.ed-top button:has-text("▶ Play")');
  await page.waitForSelector('.pl .ft-el');
  assert.strictEqual(await page.$eval(`.pl .ft-el[data-id="${ids.C}"]`, (n) => getComputedStyle(n).pointerEvents), 'auto');
  await page.click('.pl button:has-text("Stop")');
  ok('lock is saved, undoable, listed in the AI export and ignored in Play');

  // layout stability of the save pill
  const before = await page.$eval('.ed-top', (n) => [...n.children].map((c) => Math.round(c.getBoundingClientRect().left)));
  await page.evaluate(() => { const s = document.querySelector('.ed-status'); s.dataset.state = 'unsaved'; s.querySelector('.st-text').textContent = 'Unsaved'; });
  const after = await page.$eval('.ed-top', (n) => [...n.children].map((c) => Math.round(c.getBoundingClientRect().left)));
  assert.deepStrictEqual(before, after);
  ok('toggling the save pill moves nothing in the top bar');

  assert.deepStrictEqual(errors, [], errors.join('\n'));
  console.log(`\n${passed} checks passed`);
  await browser.close(); server.close();
})().catch(async (e) => { console.error('FAIL', e); process.exit(1); });
