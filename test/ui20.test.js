/* Run: node test/ui20.test.js — v0.9 interactive flow map: drag boxes (saved), click an arrow to open the control that causes it, keyboard, reset. */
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
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-v09flow', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'V09flow'); await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("V09flow")');
  const ids = await page.evaluate(async () => {
    const M = FT.model, b = await M.addBlock({ name: 'B' }), s = await M.addSeq(b.id, { name: 'S' });
    const f1 = await M.addFrame(s.id, { name: 'Start' }), f2 = await M.addFrame(s.id, { name: 'Middle' }), f3 = await M.addFrame(s.id, { name: 'End' });
    const fr1 = await M.getFrame(f1.id), fr2 = await M.getFrame(f2.id), fr3 = await M.getFrame(f3.id);
    const go = M.newElement('button', { name: 'Go', x: 40, y: 40 }), nx = M.newElement('button', { name: 'Next', x: 60, y: 60 }), dec = M.newElement('shape', { name: 'Decoy', x: 300, y: 300 });
    go.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'gotoFrame', frameId: f2.id }] });
    nx.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'gotoFrame', frameId: f3.id }] });
    fr1.elements.push(dec, go); fr2.elements.push(nx);
    fr3.timers.push({ id: FT.uid('tm'), name: 'Auto', every: 5, actions: [{ id: FT.uid('ac'), type: 'gotoFrame', frameId: f1.id }] });
    [fr1, fr2, fr3].forEach((f) => M.scheduleSave(f)); await M.flush();
    return { s: s.id, b: b.id, f1: f1.id, f2: f2.id, f3: f3.id, go: go.id, nx: nx.id };
  });
  const showMap = async () => { await page.evaluate((id) => FT.app.go('sequence', { seqId: id }), ids.s); await page.waitForSelector('.flow-svg .fl-node'); };
  const t = (id) => page.locator(`.fl-node[data-id="${id}"]`).getAttribute('transform');
  const xy = async (id) => { const m = /translate\(([-\d.]+),([-\d.]+)\)/.exec(await t(id)); return { x: +m[1], y: +m[2] }; };
  const edgeD = (from, to) => page.locator(`.fl-edge-g.act[data-from="${from}"][data-to="${to}"] path.fl-edge`).getAttribute('d');
  const inEditor = async () => page.locator('.ed').count();
  const sel = () => page.evaluate(() => FT.editor._current.S.sel);
  const exitEd = async () => { await page.evaluate(() => FT.editor._current.exit()); await page.waitForSelector('.flow-svg .fl-node'); };

  await page.evaluate(() => localStorage.setItem('ft.seqview', 'flow'));
  await showMap();
  assert.strictEqual(await page.locator('.fl-node').count(), 3);
  assert.strictEqual(await page.locator('.fl-edge-g.act').count(), 3, 'three real links are clickable; dashed "next" arrows are not');
  assert.strictEqual(await page.locator('.fl-edge-g.next.act').count(), 0);
  assert.strictEqual(await page.locator('.fl-reset, button:has-text("Reset layout")').first().isHidden(), true, 'nothing to reset yet');
  ok('flow map opens in the remembered mode; real links are clickable arrows, plain order arrows are not');

  /* drag */
  const before = await xy(ids.f2), d0 = await edgeD(ids.f1, ids.f2);
  const bb = await page.locator(`.fl-node[data-id="${ids.f2}"] rect`).boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2 + 70, bb.y + bb.height / 2 + 60, { steps: 8 });
  await page.mouse.move(bb.x + bb.width / 2 + 140, bb.y + bb.height / 2 + 120, { steps: 8 }); await page.mouse.up();
  const after = await xy(ids.f2);
  assert(Math.abs(after.x - before.x - 140) < 4 && Math.abs(after.y - before.y - 120) < 4, `moved by the drag: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  assert.notStrictEqual(await edgeD(ids.f1, ids.f2), d0, 'arrows follow the box');
  assert.strictEqual(await inEditor(), 0, 'a drag does not open the frame');
  await page.locator('button:has-text("Reset layout")').waitFor({ state: 'visible' });
  ok('drag a box: it moves, its arrows follow, and the drag does not open the frame');

  /* saved in the project (memory and on disk) and survives leaving and coming back */
  const saved = await page.evaluate(async (a) => { await FT.model.flush(); return FT.model.getSeq(a.s).flowPos; }, ids);
  assert(saved[ids.f2] && Math.abs(saved[ids.f2].x - after.x) <= 1);
  const disk = await page.evaluate(async (a) => {
    let d = await navigator.storage.getDirectory(); d = await d.getDirectoryHandle('proj-v09flow');
    for (const n of ['blocks', a.b, 'sequences', a.s]) d = await d.getDirectoryHandle(n);
    return JSON.parse(await (await (await d.getFileHandle('sequence.json')).getFile()).text()).flowPos;
  }, ids);
  assert(disk && disk[ids.f2], 'sequence.json holds flowPos');
  await page.evaluate(() => FT.app.go('project')); await showMap();
  const again = await xy(ids.f2); assert(Math.abs(again.x - after.x) <= 1 && Math.abs(again.y - after.y) <= 1);
  ok('box positions are saved with the sequence (file on disk) and come back');

  /* plain click on a box still opens its frame */
  await page.locator(`.fl-node[data-id="${ids.f3}"]`).click();
  await page.waitForSelector('.ed'); assert.strictEqual(await sel(), null);
  await exitEd();
  ok('clicking a box (no movement) opens its frame; leaving the editor returns to the flow map');

  /* arrow click -> the control that causes it is selected */
  const mid = async (from, to) => { const r = await page.locator(`.fl-edge-g.act[data-from="${from}"][data-to="${to}"] path.fl-hit`).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  await page.mouse.click(...(await mid(ids.f2, ids.f3)));
  await page.waitForSelector('.ed');
  assert.strictEqual(await sel(), ids.nx, 'the Next button is selected');
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.name), 'Middle');
  await exitEd();
  await page.locator(`.fl-edge-g.act[data-from="${ids.f1}"][data-to="${ids.f2}"]`).dispatchEvent('click');
  await page.waitForSelector('.ed'); assert.strictEqual(await sel(), ids.go, 'Go is selected, not the decoy');
  await exitEd();
  ok('click an arrow: the editor opens on the frame it starts in with the causing button selected (the right one of several elements)');

  /* arrow from a timer: opens the frame, nothing selected */
  await page.locator(`.fl-edge-g.act[data-from="${ids.f3}"][data-to="${ids.f1}"]`).dispatchEvent('click');
  await page.waitForSelector('.ed'); assert.strictEqual(await sel(), null); assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.name), 'End');
  await exitEd();
  ok('an arrow caused by a timer opens its frame (no single control to select)');

  /* keyboard */
  const g = page.locator(`.fl-edge-g.act[data-from="${ids.f2}"][data-to="${ids.f3}"]`);
  assert.strictEqual(await g.getAttribute('role'), 'link'); assert(/Middle to End/.test(await g.getAttribute('aria-label')) && /Next/.test(await g.getAttribute('aria-label')));
  await g.focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.ed'); assert.strictEqual(await sel(), ids.nx); await exitEd();
  const n3 = page.locator(`.fl-node[data-id="${ids.f3}"]`), p3 = await xy(ids.f3);
  await n3.focus(); await page.keyboard.press('Alt+ArrowRight'); await page.keyboard.press('Alt+Shift+ArrowDown');
  const p3b = await xy(ids.f3); assert.strictEqual(p3b.x, p3.x + 10); assert.strictEqual(p3b.y, p3.y + 40);
  await page.waitForTimeout(600);
  assert.strictEqual(await page.evaluate((a) => FT.model.getSeq(a.s).flowPos[a.f3].y, ids), p3b.y, 'keyboard moves are saved too');
  await n3.focus(); await page.keyboard.press('Enter'); await page.waitForSelector('.ed'); await exitEd();
  ok('keyboard: arrows are focusable links (Enter opens), Alt+arrows move a box (Shift = bigger), Enter opens a box');

  /* reset */
  await page.locator('button:has-text("Reset layout")').click();
  assert.strictEqual(await page.evaluate((a) => Object.keys(FT.model.getSeq(a.s).flowPos).length, ids), 0);
  const auto = await xy(ids.f2); assert(Math.abs(auto.x - before.x) <= 1 && Math.abs(auto.y - before.y) <= 1, 'back to the automatic place');
  assert.strictEqual(await page.locator('button:has-text("Reset layout")').isHidden(), true);
  ok('Reset layout puts every box back and clears the saved positions');

  /* hostile positions in a file */
  await page.evaluate(async (a) => { await FT.model.updateSeq(a.s, { flowPos: { [a.f1]: { x: 'a', y: null }, nope: { x: 1, y: 1 }, [a.f2]: { x: 1e12, y: -5 } } }); }, ids);
  await page.evaluate(() => FT.app.go('project')); await showMap();
  const hp = await xy(ids.f2); assert(hp.x <= 6000 && hp.y >= 0);
  assert.strictEqual(await page.locator('.fl-node').count(), 3);
  ok('junk in the saved positions is ignored or clamped; the map still draws');

  await browser.close(); server.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} flow-map checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
