/* Run: node test/ui3.test.js — multi-select, marquee, group drag, align, copy/paste across frames, tree drag-drop, move frames. */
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

  const names = () => page.evaluate(() => FT.editor._current.selIds().map((i) => FT.editor._current.frame.elements.find((e) => e.id === i).name).sort());
  const pos = (n) => page.evaluate((n) => { const f = FT.editor._current.frame; const e = f.elements.find((x) => x.name === n); return e ? { x: e.x, y: e.y, parentId: e.parentId } : null; }, n);
  const toScreen = (x, y) => page.evaluate(([x, y]) => { const r = document.querySelector('.ed-zoomer').getBoundingClientRect(); const k = FT.editor._current.S.scale; return { x: r.left + x * k, y: r.top + y * k }; }, [x, y]);
  const el = (n) => page.locator(`.ed .ft-el[data-id="${n}"]`);

  /* ---- multi-select ---- */
  await el(ids.A).click();
  await el(ids.B).click({ modifiers: ['Control'] });
  assert.deepStrictEqual(await names(), ['A', 'B']);
  await el(ids.C).click({ modifiers: ['Shift'] });
  assert.deepStrictEqual(await names(), ['A', 'B', 'C']);
  assert((await page.locator('.insp-in .pane-h').innerText()).includes('3 elements selected'));
  await el(ids.B).click({ modifiers: ['Control'] });
  assert.deepStrictEqual(await names(), ['A', 'C']);
  ok('Ctrl/Shift+click toggles multi-selection; inspector switches to the multi panel');

  /* ---- group drag ---- */
  await el(ids.B).click({ modifiers: ['Control'] }); // A,B,C again
  const before = { A: await pos('A'), B: await pos('B'), C: await pos('C') };
  const bb = await el(ids.B).boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2 + 50, bb.y + bb.height / 2 + 30, { steps: 6 }); await page.mouse.up();
  const after = { A: await pos('A'), B: await pos('B'), C: await pos('C') };
  const d = (n) => [after[n].x - before[n].x, after[n].y - before[n].y];
  assert(d('A')[0] > 20 && d('A')[1] > 10, 'moved ' + d('A'));
  assert.deepStrictEqual(d('A'), d('B')); assert.deepStrictEqual(d('B'), d('C'));
  assert.deepStrictEqual(await names(), ['A', 'B', 'C']);
  await page.keyboard.press('Control+z');
  assert.deepStrictEqual(await pos('A'), before.A); assert.deepStrictEqual(await pos('C'), before.C);
  ok('dragging one member moves the whole group identically, selection kept; one Ctrl+Z undoes the whole move');

  // click (no drag) on a member collapses to that single element
  await el(ids.B).click();
  assert.deepStrictEqual(await names(), ['B']);
  ok('plain click on a member of a multi-selection collapses to just that element');

  /* ---- marquee ---- */
  const p0 = await toScreen(10, 10), p1 = await toScreen(400, 160); // encloses A (50,50..150,110) and B (250,80..350,140)
  await page.mouse.move(p0.x, p0.y); await page.mouse.down(); await page.mouse.move(p1.x, p1.y, { steps: 8 }); await page.mouse.up();
  assert.deepStrictEqual(await names(), ['A', 'B']);
  const q1 = await toScreen(1200, 650), q0 = await toScreen(30, 20);
  await page.mouse.move(q1.x - 10, q1.y - 10); await page.mouse.down(); await page.mouse.move(q0.x, q0.y, { steps: 8 }); await page.mouse.up();
  const all = await names();
  assert(all.includes('A') && all.includes('C') && all.includes('Btn'), 'big marquee: ' + all);
  assert(all.includes('Card'), 'panel fully enclosed is selected');
  await page.mouse.click(q1.x, q1.y); // click on empty space clears
  assert.deepStrictEqual(await names(), []);
  ok('rubber-band selects intersecting elements (panels only when fully enclosed); empty click clears');

  /* ---- align & distribute ---- */
  await page.evaluate((i) => FT.editor._current.setSelection([i.A, i.B, i.C]), ids);
  await page.click('.insp-in button[title="Align left"]');
  assert.deepStrictEqual([(await pos('A')).x, (await pos('B')).x, (await pos('C')).x], [50, 50, 50]);
  await page.click('.insp-in button[title="Align top"]');
  assert.deepStrictEqual([(await pos('A')).y, (await pos('B')).y, (await pos('C')).y], [50, 50, 50]);
  await page.evaluate((i) => { const f = FT.editor._current.frame; f.elements.find((e) => e.id === i.B).x = 400; f.elements.find((e) => e.id === i.C).x = 1000; }, ids);
  await page.evaluate((i) => FT.editor._current.setSelection([i.A, i.B, i.C]), ids);
  await page.click('.insp-in button:has-text("Distribute ↔")');
  const xs = [(await pos('A')).x, (await pos('B')).x, (await pos('C')).x];
  assert.strictEqual(xs[0], 50); assert.strictEqual(xs[2], 1000);
  assert(Math.abs((xs[1] - (xs[0] + 100)) - (xs[2] - (xs[1] + 100))) <= 1, 'equal gaps ' + xs);
  ok('align left/top and distribute horizontally work on the group');

  /* ---- copy / cut / paste across frames ---- */
  await page.evaluate((i) => FT.editor._current.setSelection([i.P]), ids);
  await page.keyboard.press('Control+c');
  await page.evaluate((id) => window.__open(id), ids.f2);
  await page.waitForSelector('.ed');
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.elements.length), 0);
  await page.keyboard.press('Control+v');
  const f2a = await page.evaluate(() => JSON.parse(JSON.stringify(FT.editor._current.frame.elements)));
  assert.strictEqual(f2a.length, 2, 'panel + button pasted');
  const pnl = f2a.find((e) => e.type === 'panel'), btn = f2a.find((e) => e.type === 'button');
  assert.strictEqual(btn.parentId, pnl.id, 'child still points at the pasted panel');
  assert(pnl.id !== ids.P && btn.id !== ids.Btn, 'fresh ids');
  assert.strictEqual(pnl.x, 700); assert.strictEqual(pnl.y, 50);
  assert.strictEqual(btn.controls.events[0].actions[0].target, '', 'reference to element missing in this frame was cleared');
  assert.strictEqual(pnl.name, 'Card');
  await page.keyboard.press('Control+v'); // second paste: offset + unique name
  const f2b = await page.evaluate(() => FT.editor._current.frame.elements.filter((e) => e.type === 'panel').map((e) => [e.name, e.x, e.y]));
  assert.strictEqual(f2b.length, 2); assert.strictEqual(f2b[1][0], 'Card 2'); assert(f2b[1][1] > 700);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.elements.length), 0);
  ok('copy in frame One, paste in frame Two: subtree re-id\'d, parent link kept, dangling action target cleared, unique names, undoable');
  // source frame unchanged (its action still points at A)
  await page.evaluate((id) => window.__open(id), ids.f1);
  assert.strictEqual(await page.evaluate((i) => FT.editor._current.frame.elements.find((e) => e.id === i.Btn).controls.events[0].actions[0].target, ids), ids.A);
  // cut + paste round trip within a frame
  await page.evaluate((i) => FT.editor._current.setSelection([i.C]), ids);
  await page.keyboard.press('Control+x');
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.elements.some((e) => e.name === 'C')), false);
  await page.keyboard.press('Control+v');
  const cAfter = await page.evaluate(() => FT.editor._current.frame.elements.filter((e) => e.name === 'C').length);
  assert.strictEqual(cAfter, 1);
  ok('cut removes the element; paste restores it; source frame untouched by cross-frame paste');

  // paste INTO a selected panel (one that was not just pasted)
  await page.evaluate((i) => FT.editor._current.setSelection([i.C]), ids);
  await page.keyboard.press('Control+c');
  await page.evaluate(() => FT.editor._current.select(FT.editor._current.frame.elements.find((e) => e.name === 'Card').id));
  await page.keyboard.press('Control+v');
  const into = await page.evaluate(() => { const f = FT.editor._current.frame; const card = f.elements.find((e) => e.name === 'Card'); const c2 = f.elements.find((e) => e.name === 'C 2'); return c2 && { parent: c2.parentId === card.id, inside: c2.x >= 0 && c2.y >= 0 && c2.x + c2.w <= card.w && c2.y + c2.h <= card.h }; });
  assert.deepStrictEqual(into, { parent: true, inside: true });
  ok('pasting while a panel is selected places the copy inside it, clamped within its bounds');

  /* ---- tree drag & drop ---- */
  // current z-order (array): A, B, C, Card, Btn(child of Card). Rows are front-first.
  const row = (n) => page.locator(`.tree .row:has(.nm:text-is("${n}"))`);
  await row('A').dragTo(row('C'), { targetPosition: { x: 40, y: 20 } }); // bottom half of C => behind C
  let order = await page.evaluate(() => FT.editor._current.frame.elements.filter((e) => !e.parentId).map((e) => e.name));
  assert(order.indexOf('A') < order.indexOf('C'), 'A now behind C: ' + order);
  ok('tree drag: dropping on the lower half of a row sends the element behind it');
  await row('B').dragTo(row('Card'), { targetPosition: { x: 40, y: 12 } }); // middle of panel row => inside
  let b = await pos('B');
  const cardId = await page.evaluate(() => FT.editor._current.frame.elements.find((e) => e.name === 'Card').id);
  assert.strictEqual(b.parentId, cardId);
  ok('tree drag: dropping on the middle of a Panel row re-parents into it (position clamped inside)');
  const treeBox = await page.locator('.tree').boundingBox();
  await row('B').dragTo(page.locator('.tree'), { targetPosition: { x: 60, y: treeBox.height - 8 } });
  b = await pos('B');
  assert.strictEqual(b.parentId, null);
  ok('tree drag: dropping on empty list space moves it back to the frame root');
  const parentOfA = await pos('Card');
  await row('Card').dragTo(row('Btn'), { targetPosition: { x: 40, y: 12 } }).catch(() => {}); // cannot drop a panel into its own child
  assert.strictEqual((await pos('Card')).parentId, parentOfA.parentId);
  await page.keyboard.press('Control+z');
  assert.strictEqual((await pos('B')).parentId, cardId);
  ok('dropping an element into its own descendant is refused; Ctrl+Z undoes a tree move');
  await page.screenshot({ path: path.join(shots, 'editor-multi.png') });

  /* ---- move frames between sequences (UI) ---- */
  await page.evaluate(async (i) => { await FT.editor._current.exit(); FT.app.go('sequence', { seqId: i.s1 }); }, ids);
  await page.waitForSelector('.frame-card');
  assert.strictEqual(await page.locator('.frame-card').count(), 2);
  await page.locator('.frame-card:has(h3:has-text("Two")) .dots').click();
  await page.click('.menu .mi:has-text("Move to another sequence")');
  await page.selectOption('.move-select', { label: 'Blk › Seq Two' });
  await page.click('.modal button:has-text("Move")');
  await page.waitForFunction(() => document.querySelectorAll('.frame-card').length === 1);
  await page.evaluate((i) => FT.app.go('sequence', { seqId: i.s2 }), ids);
  await page.waitForSelector('.frame-card h3:has-text("Two")');
  await page.waitForSelector('.thumb', { timeout: 5000 });
  const onDisk = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory(); const d = await root.getDirectoryHandle('proj-c');
    const out = []; const walk = async (h, p) => { for await (const [n, x] of h.entries()) { if (x.kind === 'directory') await walk(x, p + n + '/'); else out.push(p + n); } };
    await walk(d, ''); return out;
  });
  const f2files = onDisk.filter((p) => p.includes(ids.f2));
  assert.strictEqual(f2files.length, 1); assert(f2files[0].includes(`/${ids.s2}/frames/`), f2files[0]);
  ok('UI: "Move to another sequence…" moves the frame (card, thumbnail and file all follow)');

  if (errors.length) { console.error('\nBROWSER ERRORS:\n' + errors.join('\n')); process.exitCode = 1; }
  console.log(`\n${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; server.close(); setTimeout(() => process.exit(1), 100); });
