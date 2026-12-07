/* Run: node test/ui12.test.js — v0.7 features: row badges, attach to any element, shapes/arrows, fill transparency, image fills,
 * tree toolbar, greyed "differs" fields + overwrite confirm, additive mass controls, Reuse dialog, New frame from Go-to,
 * unreachable warnings, player: control-less button, hyperlink, delay / show-for / "when this frame appears". */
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
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-v07', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'V07 Tests');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("V07 Tests")');

  const ids = await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'Blk' });
    const s1 = await M.addSeq(b.id, { name: 'Seq One' });
    const f1 = await M.addFrame(s1.id, { name: 'One' });
    const f2 = await M.addFrame(s1.id, { name: 'Two' });
    const f3 = await M.addFrame(s1.id, { name: 'Three' });
    const mk = (fr, type, name, x, y, w, h, extra) => { const e = Object.assign(M.newElement(type, { name, x, y, w, h }), extra || {}); fr.elements.push(e); return e; };
    const ev = (trigger, actions) => ({ id: FT.uid('ev'), trigger, actions: actions.map((a) => Object.assign({ id: FT.uid('ac'), condition: '', note: '' }, a)) });
    const fr1 = await M.getFrame(f1.id);
    const A = mk(fr1, 'shape', 'A', 50, 50, 100, 60), B = mk(fr1, 'shape', 'B', 250, 80, 100, 60), C = mk(fr1, 'shape', 'C', 450, 200, 100, 60);
    A.visual.fill = '#ff0000'; B.visual.fill = '#00ff00';
    const Box = mk(fr1, 'panel', 'Box', 700, 50, 300, 250);
    const Rich = mk(fr1, 'button', 'Rich', 50, 400, 140, 44);
    Rich.controls.events.push(ev('onClick', [{ type: 'nextStep' }])); Rich.controls.link = 'https://example.com'; Rich.anims.push({ id: FT.uid('an'), kind: 'fadeIn', step: 1, duration: 400, delay: 0 }); Rich.notes = 'n'; Rich.visibleAtStart = false;
    const Plain = mk(fr1, 'text', 'Plain', 250, 400, 140, 44);
    A.controls.events.push(ev('onClick', [{ type: 'hide', target: C.id }]));
    M.scheduleSave(fr1);
    const fr2 = await M.getFrame(f2.id);
    mk(fr2, 'button', 'Dead', 20, 20, 140, 44);
    mk(fr2, 'shape', 'F2 Thing', 300, 200, 120, 80).visual.fill = '#3366ff';
    M.scheduleSave(fr2);
    const fr3 = await M.getFrame(f3.id);
    const Pop = mk(fr3, 'shape', 'Pop', 50, 150, 100, 60, { visibleAtStart: false });
    Pop.controls.events.push(ev('onFrameLoad', [{ type: 'showFor', target: Pop.id, seconds: 1 }]));
    const Late = mk(fr3, 'shape', 'Late', 200, 150, 100, 60, { visibleAtStart: false });
    Late.controls.events.push(ev('onFrameLoad', [{ type: 'show', target: Late.id, delay: 1 }]));
    const Lnk = mk(fr3, 'text', 'Lnk', 50, 20, 200, 40); Lnk.controls.link = 'https://example.com/'; Lnk.visual.text = 'link';
    const Bad = mk(fr3, 'button', 'Bad', 300, 20, 120, 40); Bad.controls.link = 'javascript:window.__x=1';
    M.scheduleSave(fr3);
    await M.flush();
    window.__open = async (id) => { if (FT.editor._current && document.querySelector('.ed')) await FT.editor._current.exit(); await FT.editor.open(id, { onExit() {} }); };
    return { f1: f1.id, f2: f2.id, f3: f3.id, s1: s1.id, A: A.id, B: B.id, C: C.id, Box: Box.id, Rich: Rich.id, Plain: Plain.id };
  });
  await page.evaluate((id) => window.__open(id), ids.f1);
  await page.waitForSelector('.ed .ft-el');

  const el = (name) => page.evaluate((n) => { const e = FT.editor._current.frame.elements.find((x) => x.name === n); return e && JSON.parse(JSON.stringify(e)); }, name);
  const row = (id) => page.locator(`.tree .row[data-id="${id}"]`);
  const field = (label) => page.locator(`.insp-in .frow:has(> span:text-is("${label}"))`);

  /* ---- 1. row badges ---- */
  const bd = await page.$$eval(`.tree .row[data-id="${ids.Rich}"] .bd`, (n) => n.map((x) => x.textContent));
  assert.deepStrictEqual(bd.sort(), ['⊘', '⚡', '✦', '🔗', '📝'].sort());
  assert.strictEqual(await page.locator(`.tree .row[data-id="${ids.Plain}"] .bd`).count(), 0);
  assert.strictEqual(await page.locator(`.tree .row[data-id="${ids.A}"] .bd-ev`).count(), 1);
  ok('row badges: controls ⚡, link 🔗, animation ✦, notes 📝, hidden ⊘ — and none on a plain element');

  /* ---- 2. attach to ANY element ---- */
  await row(ids.A).click();
  const opts = await page.$$eval('.insp-in .frow:has(> span:text-is("Attached to")) select option', (o) => o.map((x) => x.textContent));
  assert(!opts.includes('A') && opts.includes('B') && opts.includes('Plain') && opts.includes('Box'), opts.join('|'));
  await page.selectOption('.insp-in .frow:has(> span:text-is("Attached to")) select', { label: 'B' });
  let A = await el('A'); assert.strictEqual(A.parentId, ids.B);
  assert.strictEqual(await page.evaluate((i) => { const a = document.querySelector(`.ed .ft-el[data-id="${i.A}"]`); return a.parentElement.closest('.ft-el').dataset.id === i.B; }, ids), true);
  // a parent cannot be attached to its own child
  await row(ids.B).click();
  const opts2 = await page.$$eval('.insp-in .frow:has(> span:text-is("Attached to")) select option', (o) => o.map((x) => x.textContent));
  assert(!opts2.some((t) => t === 'A' || t.startsWith('A ')), 'cycle offered: ' + opts2.join('|'));
  // drag & drop a row onto the middle of another row
  await page.dragAndDrop(`.tree .row[data-id="${ids.C}"]`, `.tree .row[data-id="${ids.Plain}"]`);
  const C = await el('C'); assert.strictEqual(C.parentId, ids.Plain);
  await page.keyboard.press('Control+z');
  assert.strictEqual((await el('C')).parentId, null);
  ok('attach to any element: inspector list (no self / no descendants), nesting in the canvas, drag-and-drop onto a row, undo');

  /* ---- 3. Paint-like shapes ---- */
  await page.click('.ed-top button:has-text("Arrows & shapes")');
  await page.getByText('Arrow →', { exact: true }).click();
  const arrow = await page.evaluate(() => { const e = FT.editor._current.frame.elements.slice(-1)[0]; const n = document.querySelector(`.ed .ft-el[data-id="${e.id}"]`); return { shape: e.visual.shape, clip: n.style.clipPath, id: e.id }; });
  assert.strictEqual(arrow.shape, 'arrowRight'); assert(/^polygon/.test(arrow.clip), arrow.clip);
  await page.evaluate(() => FT.editor._current.edit('stroke', () => { const e = FT.editor._current.frame.elements.slice(-1)[0]; e.visual.strokeWidth = 4; e.visual.stroke = '#000000'; }));
  assert.strictEqual(await page.locator(`.ed .ft-el[data-id="${arrow.id}"] svg.ft-outline`).count(), 1);
  const nShapes = await page.evaluate(() => FT.SHAPES.length);
  assert(nShapes >= 20, 'shapes: ' + nShapes);
  ok('shapes menu adds an arrow (clip-path polygon) and an outline follows the arrow shape');

  /* ---- 4. fill transparency keeps text opaque ---- */
  await page.evaluate((i) => FT.editor._current.edit('t', () => { const e = FT.editor._current.frame.elements.find((x) => x.id === i.Rich); e.visibleAtStart = true; e.visual.fill = '#2255ff'; e.visual.fillOpacity = 0.4; }), ids);
  const tr = await page.evaluate((i) => { const n = document.querySelector(`.ed .ft-el[data-id="${i.Rich}"]`); const l = n.querySelector('.ft-bgl'); return { has: !!l, op: l && l.style.opacity, nodeOp: getComputedStyle(n).opacity, bg: n.style.background }; }, ids);
  assert(tr.has && tr.op === '0.4' && tr.nodeOp === '1', JSON.stringify(tr));
  ok('fill transparency paints on a back layer (text, borders and children stay fully opaque)');

  /* ---- 5. any image as the background of a button / panel ---- */
  await page.setInputFiles('.ed-top input[type=file]', { name: 'bg.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('.tree .row .nm:has-text("Image 1")');
  const imgPath = await page.evaluate(() => FT.editor._current.frame.elements.find((e) => e.type === 'image').visual.image);
  await page.evaluate(([i, p]) => FT.editor._current.edit('img', () => { for (const id of [i.Rich, i.Box]) { const e = FT.editor._current.frame.elements.find((x) => x.id === id); e.visual.fillType = 'image'; e.visual.fillImage = p; e.visual.fillOpacity = 1; } }), [ids, imgPath]);
  await page.waitForFunction((i) => [i.Rich, i.Box].every((id) => /url\(/.test(document.querySelector(`.ed .ft-el[data-id="${id}"]`).style.backgroundImage)), ids);
  ok('image fill works on a button and a panel (not only on image elements)');

  /* ---- 6. tree toolbar: multi-select, mass lock / unlock / hide, locked rows ---- */
  await row(ids.A).click();
  await row(ids.B).click({ modifiers: ['Control'] });
  await page.waitForSelector('.tree-bar:not([hidden])');
  assert((await page.textContent('.tree-bar .tb-n')).startsWith('2'));
  await page.click('.tree-bar button:has-text("Hide at start")');
  assert.deepStrictEqual([(await el('A')).visibleAtStart, (await el('B')).visibleAtStart], [false, false]);
  await page.click('.tree-bar button:has-text("Show at start")');
  await page.click('.tree-bar button:has-text("Lock")');
  assert.deepStrictEqual([(await el('A')).locked, (await el('B')).locked], [true, true]);
  await row(ids.A).click(); // a locked row can be picked in the list, so that it can be unlocked
  await page.waitForSelector('.tree-bar:not([hidden])');
  await page.click('.tree-bar button:has-text("Unlock")');
  assert.strictEqual((await el('A')).locked, false);
  await row(ids.B).locator('button.lk').click();
  assert.strictEqual((await el('B')).locked, false);
  // Shift selects a range
  await row(ids.Plain).click(); await row(ids.Rich).click({ modifiers: ['Shift'] });
  const ranged = await page.evaluate(() => FT.editor._current.selIds().length);
  assert(ranged >= 2, 'range ' + ranged);
  ok('left list: Ctrl/Shift multi-select, mass Hide/Show/Lock/Unlock, locked rows can be picked and unlocked');

  /* ---- 7. greyed "differs" fields + overwrite confirm + one undo ---- */
  await row(ids.A).click(); await row(ids.B).click({ modifiers: ['Control'] });
  await page.click('.itab[data-tab=layout]');
  const x0 = [(await el('A')).x, (await el('B')).x];
  assert(await field('X').evaluate((n) => n.classList.contains('mixed')), 'X should be marked mixed (50 vs 250)');
  assert(!(await field('Width').evaluate((n) => n.classList.contains('mixed'))), 'Width equal -> not mixed');
  await field('X').locator('input').click({ force: true });
  await page.waitForSelector('.modal:has-text("Overwrite together?")');
  assert((await page.textContent('.modal')).includes('single undo'));
  await page.click('.modal button:has-text("Cancel")');
  assert(await field('X').evaluate((n) => n.classList.contains('mixed')));
  await field('X').locator('input').click({ force: true });
  await page.click('.modal button:has-text("Overwrite together")');
  assert(!(await field('X').evaluate((n) => n.classList.contains('mixed'))));
  const xi = field('X').locator('input'); await xi.fill('77'); await xi.press('Tab');
  assert.deepStrictEqual([(await el('A')).x, (await el('B')).x], [77, 77]);
  await page.click('.ed-top button:has-text("Undo")');
  assert.deepStrictEqual([(await el('A')).x, (await el('B')).x], x0);
  ok('multi-edit: differing fields are greyed, ask "Overwrite together?", and one Ctrl+Z restores every element');

  /* ---- 8. mass controls are additive ---- */
  await page.click('.itab[data-tab=controls]');
  await page.click('.insp-in button:has-text("＋ Add event")');
  await page.click('.insp-in button:has-text("to all 2")');
  assert.deepStrictEqual([(await el('A')).controls.events.length, (await el('B')).controls.events.length], [2, 1]);
  ok('mass controls: added to every selected element, each keeps the controls it already had');

  /* ---- 9. New frame from Go to frame; unreachable warnings ---- */
  await row(ids.Plain).click();
  await page.click('.itab[data-tab=controls]');
  await page.click('.insp-in button:has-text("＋ Add event")');
  await page.selectOption('.insp-in .add-sel', 'gotoFrame');
  await page.selectOption('.insp-in .action select >> nth=1', '__new__');
  await page.waitForSelector('.modal input[type=text]');
  await page.fill('.modal input[type=text]', 'Checkout');
  await page.click('.modal button:has-text("Create frame")');
  await page.waitForFunction(() => FT.editor._current.frame.elements.find((e) => e.name === 'Plain').controls.events[0].actions[0].frameId);
  const nf = await page.evaluate(() => { const a = FT.editor._current.frame.elements.find((e) => e.name === 'Plain').controls.events[0].actions[0]; return { id: a.frameId, name: FT.model.frameName(a.frameId) }; });
  assert.strictEqual(nf.name, 'Checkout');
  const u = await page.evaluate(async () => { const r = await FT.model.unreachable(); return { frames: [...r.frames], seqs: [...r.seqs], blocks: [...r.blocks] }; });
  assert(!u.frames.includes(nf.id), 'new frame is linked, so not unreachable');
  assert(u.frames.includes(ids.f3) && u.frames.includes(ids.f2), 'two and three have nothing leading to them');
  assert(!u.frames.includes(ids.f1), 'the first frame is exempt');
  ok('Go to frame ▸ New frame creates, names and links it in one step; unreachable() flags unlinked frames');
  await page.evaluate((i) => FT.editor._current.exit().then(() => FT.app.go('sequence', { seqId: i.s1 })), ids);
  await page.waitForSelector('.frame-card');
  await page.waitForSelector('.card-warn:not([hidden])');
  const warned = await page.$$eval('.frame-card .card-warn:not([hidden])', (n) => n.length);
  assert(warned >= 2, 'warnings on cards: ' + warned);
  ok('frame cards show "Nothing leads here" for unreachable frames');
  await page.evaluate((id) => window.__open(id), ids.f1);
  await page.waitForSelector('.ed .ft-el');

  /* ---- 10. Reuse dialog ---- */
  const before = await page.evaluate(() => FT.editor._current.frame.elements.length);
  await page.click('.ed-top button:has-text("Reuse")');
  await page.waitForSelector('.ru-modal');
  await page.click('.ru-modal button:has-text("Copy picked")'); // nothing picked: stays open
  assert.strictEqual(await page.locator('.ru-modal').count(), 1);
  await page.selectOption('.ru-pane select', { label: (await page.$$eval('.ru-pane select option', (o) => o.map((x) => x.textContent).find((t) => /Two/.test(t)))) });
  await page.waitForSelector('.ru-stage .ft-el');
  await page.locator('.ru-list label:has-text("F2 Thing") input').check();
  await page.click('.ru-modal button:has-text("Copy picked")');
  await page.waitForFunction((n) => FT.editor._current.frame.elements.length === n + 1, before);
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.elements.some((e) => e.name === 'F2 Thing')), true);
  assert.strictEqual(await page.evaluate(async (i) => (await FT.model.getFrame(i.f2)).elements.length, ids), 2);
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.name), 'One');
  // history by kind
  await page.click('.ed-top button:has-text("Reuse")');
  await page.click('.ru-tab:has-text("History")');
  await page.waitForSelector('.ru-card');
  const pills = await page.$$eval('.ru-pill', (n) => n.map((x) => x.textContent));
  assert(pills.some((t) => /^Buttons\s+\d/.test(t)) && pills.some((t) => /^Shapes\s+\d/.test(t)), pills.join('|'));
  await page.click('.ru-pill:has-text("Buttons")');
  const caps = await page.$$eval('.ru-card .ru-cap', (n) => n.map((x) => x.textContent));
  assert(caps.length >= 1 && caps.every((c) => /Rich|Dead|Bad|Button/.test(c)), caps.join('|'));
  await page.locator('.ru-card').first().click();
  await page.click('.ru-modal button:has-text("Copy picked")');
  await page.waitForFunction((n) => FT.editor._current.frame.elements.length > n + 1, before);
  ok('Reuse: look at another frame without leaving this one, copy into this frame; History grouped by kind');
  await page.evaluate(() => FT.editor._current.exit());

  /* ---- 11. player ---- */
  await page.evaluate((id) => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; return window.__open(id); }, ids.f2);
  await page.waitForSelector('.ed .ft-el');
  await page.click('.ed-top button:has-text("▶ Play")');
  await page.waitForSelector('.pl .ft-button');
  await page.click('.pl .ft-button');                   // control-less button: nothing happens
  await page.waitForTimeout(250);
  assert((await page.textContent('.pl')).includes('(2/4)'), 'button must not advance the slideshow');
  assert.strictEqual(await page.locator('.pl .ft-button').count(), 1);
  await page.mouse.click(1000, 700);                     // empty space: next frame
  await page.waitForFunction(() => document.querySelector('.pl') && document.querySelector('.pl').textContent.includes('(3/4)'));
  ok('control-less button does nothing; empty space still advances the slideshow');

  // elements of frame three in creation order: Pop, Late, Lnk, Bad
  const flags = () => page.$$eval('.pl .ft-el', (n) => n.map((x) => x.classList.contains('ft-hidden')));
  await page.waitForTimeout(150);
  let fl = await flags();
  assert.deepStrictEqual(fl.slice(0, 2), [false, true], 'Pop is shown by "when this frame appears", Late waits for its delay: ' + fl);
  await page.waitForTimeout(1250);
  fl = await flags();
  assert.deepStrictEqual(fl.slice(0, 2), [true, false], 'Pop hidden again after 1 s; Late shown after its 1 s delay: ' + fl);
  ok('"When this frame appears", Show-for-N-seconds and per-action delay behave like PowerPoint timings');

  await page.locator('.pl .ft-el').nth(2).click();
  await page.locator('.pl .ft-el').nth(3).click();
  const opened = await page.evaluate(() => window.__opened.slice());
  assert.deepStrictEqual(opened, ['https://example.com/'], JSON.stringify(opened));
  assert.strictEqual(await page.evaluate(() => window.__x), undefined);
  ok('hyperlink control opens http(s) links; javascript: links are refused');

  await page.screenshot({ path: path.join(shots, 'ui12-player.png') });
  await browser.close(); server.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} v0.7 checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
