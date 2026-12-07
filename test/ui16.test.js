/* Run: node test/ui16.test.js — v0.8 tools: pen/sketch, onion skin, paste & drop images, flow map. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
let passed = 0; const ok = (m) => { passed++; console.log('  ok  ' + m); };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-v08b', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'V08b'); await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("V08b")');
  const ids = await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'B' }), s = await M.addSeq(b.id, { name: 'S' }), s2 = await M.addSeq(b.id, { name: 'Other' });
    const f1 = await M.addFrame(s.id, { name: 'One' }), f2 = await M.addFrame(s.id, { name: 'Two' }), f3 = await M.addFrame(s.id, { name: 'Three' }), fo = await M.addFrame(s2.id, { name: 'Far away' });
    const fr1 = await M.getFrame(f1.id), fr2 = await M.getFrame(f2.id);
    fr1.elements.push(M.newElement('shape', { name: 'Ghosty', x: 120, y: 90, w: 140, h: 90 }));
    const bt = M.newElement('button', { name: 'Next', x: 50, y: 50 });
    bt.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'gotoFrame', frameId: f3.id }, { id: FT.uid('ac'), type: 'gotoFrame', frameId: fo.id }] });
    fr2.elements.push(bt);
    M.scheduleSave(fr1); M.scheduleSave(fr2); await M.flush();
    return { f1: f1.id, f2: f2.id, f3: f3.id, s: s.id };
  });
  const open = async (id) => { if (await page.locator('.ed').count()) await page.evaluate(() => FT.editor._current.exit()); await page.evaluate((i) => FT.editor.open(i, { onExit() {} }), id); await page.waitForSelector('.ed'); };
  const cur = () => page.evaluate(() => JSON.parse(JSON.stringify(FT.editor._current.frame)));

  /* ---- pen ---- */
  await open(ids.f1);
  const before = (await cur()).elements.length;
  await page.click('.ed-top button.add:has-text("Sketch")');
  await page.waitForSelector('.pen-bar:not([hidden])');
  const zr = await page.locator('.ed-zoomer').boundingBox();
  const sc = await page.evaluate(() => FT.editor._current.S.scale);
  const P = (x, y) => [zr.x + x * sc, zr.y + y * sc];
  await page.mouse.move(...P(300, 200)); await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(...P(300 + i * 15, 200 + Math.sin(i / 2) * 40));
  await page.mouse.up();
  await page.mouse.move(...P(320, 320)); await page.mouse.down(); await page.mouse.move(...P(420, 380)); await page.mouse.up();
  assert.strictEqual(await page.locator('.pen-layer path').count(), 2);
  await page.keyboard.press('Control+z');            // undo last stroke only
  assert.strictEqual(await page.locator('.pen-layer path').count(), 1);
  await page.mouse.move(...P(500, 150)); await page.mouse.down(); await page.mouse.move(...P(540, 190)); await page.mouse.move(...P(580, 150)); await page.mouse.up();
  await page.click('.pen-bar button:has-text("Done")');
  let f = await cur();
  assert.strictEqual(f.elements.length, before + 1);
  const sk = f.elements[f.elements.length - 1];
  assert.strictEqual(sk.type, 'sketch'); assert.strictEqual(sk.visual.strokes.length, 2);
  assert(sk.x >= 280 && sk.x < 300 && sk.w > 150, `box hugs the drawing: x=${sk.x} w=${sk.w}`);
  assert(sk.visual.strokes.every((s) => s.p.length >= 4 && s.p.every((n) => n >= 0 && n <= sk.w + 2)), 'points are stored relative to the box');
  assert.strictEqual(await page.locator('.ed-zoomer .ft-sketch path').count(), 2);
  assert.strictEqual(await page.locator('.pen-bar:not([hidden])').count(), 0);
  await page.click('.ed-top button:has-text("Undo")');
  assert.strictEqual((await cur()).elements.length, before);
  await page.click('.ed-top button:has-text("Redo")');
  ok('pen: draw strokes, undo a stroke, Done makes ONE sketch element that hugs the drawing; the whole thing undoes/redoes in one step');
  // resize scales the drawing (viewBox), move keeps the strokes, recolour all
  await page.evaluate((id) => FT.editor._current.edit('r', () => { const e = FT.editor._current.frame.elements.find((x) => x.id === id); e.w *= 2; e.x += 10; }), sk.id);
  const vb = await page.evaluate((id) => document.querySelector(`.ft-el[data-id="${id}"] svg`).getAttribute('viewBox'), sk.id);
  assert.strictEqual(vb, `0 0 ${sk.visual.sketchW} ${sk.visual.sketchH}`);
  await page.evaluate((id) => FT.editor._current.select(id), sk.id);
  await page.locator('.ed-right [role=tab]:has-text("Style"), .ed-right button:has-text("Style")').first().click();
  await page.locator('.ed-right input[aria-label="Recolour all strokes"]').evaluate((el) => { el.value = '#ff0000'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  assert((await cur()).elements.find((e) => e.id === sk.id).visual.strokes.every((s) => s.c === '#ff0000'));
  ok('sketch resizes by scaling its drawing; "Recolour all strokes" works');
  // Esc commits, empty pen does nothing, Discard throws away
  await page.keyboard.press('Escape'); await page.click('.ed-top button.add:has-text("Sketch")'); await page.keyboard.press('Enter');
  assert.strictEqual(await page.locator('.pen-bar:not([hidden])').count(), 0);
  await page.click('.ed-top button.add:has-text("Sketch")');
  await page.mouse.move(...P(700, 500)); await page.mouse.down(); await page.mouse.move(...P(760, 560)); await page.mouse.up();
  const n1 = (await cur()).elements.length;
  await page.click('.pen-bar button:has-text("Discard")');
  assert.strictEqual((await cur()).elements.length, n1);
  // a dot (click without drag) is a valid stroke
  await page.click('.ed-top button.add:has-text("Sketch")'); await page.mouse.click(...P(800, 600)); await page.keyboard.press('Enter');
  const fd = await cur(); const dot = fd.elements[fd.elements.length - 1];
  assert.strictEqual(dot.type, 'sketch'); assert.strictEqual(dot.visual.strokes.length, 1);
  ok('pen: empty drawing is ignored, Discard drops it, a single click makes a dot');
  // hostile sketch data is cleaned
  const clean = await page.evaluate(() => { const f = FT.clone(FT.editor._current.frame); f.elements.push({ type: 'sketch', x: 0, y: 0, w: 10, h: 10, visual: { strokes: [{ c: 'url(javascript:alert(1))', w: 1e9, p: [1, 2, 'x', null, 3] }, { p: 'no' }, 7], sketchW: -5 } }); return FT.model.sanitizeFrame(f).elements.pop().visual; });
  // and the renderer itself survives junk that skipped the sanitiser
  await page.evaluate(() => { const n = document.createElement('div'); const el = FT.model.newElement('sketch'); el.visual.strokes = [7, { p: 'no' }, null, { c: '#000', w: 2, p: [1, 2, 3, 4] }]; FT.render.frame({ canvas: { w: 100, h: 100 }, elements: [el] }, n, { mode: 'edit' }); if (n.querySelectorAll('path').length !== 1) throw new Error('renderer should keep only the valid stroke'); });
  assert.strictEqual(clean.strokes.length, 1); assert.strictEqual(clean.strokes[0].c, '#222222'); assert(clean.strokes[0].w <= 80 && clean.strokes[0].p.length % 2 === 0); assert(clean.sketchW >= 1);
  ok('sketch data from files is sanitised (colour, width, numbers)');
  await open(ids.f1);

  /* ---- onion skin ---- */
  await open(ids.f2);
  assert.strictEqual(await page.locator('.onion-layer:not([hidden])').count(), 0);
  await page.check('.ed-top label:has-text("Onion skin") input[type=checkbox]');
  await page.waitForSelector('.onion-layer:not([hidden]) .ft-el');
  const nPrev = await page.evaluate(async (id) => (await FT.model.getFrame(id)).elements.length, ids.f1);
  assert.strictEqual(await page.locator('.onion-layer .ft-el').count(), nPrev, 'the ghost is the previous frame (One)');
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.onion-layer')).pointerEvents), 'none');
  const op = await page.evaluate(() => getComputedStyle(document.querySelector('.onion-layer')).opacity); assert(Number(op) > 0 && Number(op) < 1);
  // clicking through the ghost still selects the real element
  const nb = await page.locator('.ed-zoomer > .ft-stage .ft-el').first().boundingBox();
  await page.mouse.click(nb.x + nb.width / 2, nb.y + nb.height / 2);
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.elements.find((e) => e.id === FT.editor._current.S.sel).name), 'Next');
  ok('onion skin: previous frame shows faintly, never intercepts clicks');
  await page.evaluate(() => FT.editor._current.select(null));
  await page.uncheck('.ed-top label:has-text("Onion skin") input[type=checkbox]');
  assert.strictEqual(await page.locator('.onion-layer:not([hidden])').count(), 0);

  /* ---- paste & drop images ---- */
  const countImgs = () => page.evaluate(() => FT.editor._current.frame.elements.filter((e) => e.type === 'image').length);
  const img0 = await countImgs();
  const mkFile = `(() => { const b = atob('${PNG}'); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return new File([u], 'shot.png', { type: 'image/png' }); })()`;
  await page.evaluate(async (mk) => {
    FT.editor._current.copySel(false); // a stale internal clipboard must NOT also paste
    const dt = new DataTransfer(); dt.items.add(eval(mk));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, mkFile);
  await page.waitForFunction((n) => FT.editor._current.frame.elements.filter((e) => e.type === 'image').length === n + 1, img0);
  await page.waitForTimeout(400);
  const total1 = await page.evaluate(() => FT.editor._current.frame.elements.length);
  assert.strictEqual(await countImgs(), img0 + 1);
  const im = await page.evaluate(() => { const f = FT.editor._current.frame; return f.elements.filter((e) => e.type === 'image').pop(); });
  assert(im.visual.image && im.w > 0 && Math.abs(im.x + im.w / 2 - 640) < 2, 'pasted image is centred on the canvas');
  ok('Ctrl+V with an image on the clipboard adds an Image element (and does not also paste the old internal clipboard)');
  // a plain Ctrl+V (nothing but the internal clipboard) still pastes elements
  await page.evaluate(() => { FT.editor._current.select(FT.editor._current.frame.elements[0].id); FT.editor._current.copySel(false); FT.editor._current.select(null); });
  await page.evaluate(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true })); document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: new DataTransfer(), bubbles: true, cancelable: true })); });
  await page.waitForFunction((n) => FT.editor._current.frame.elements.length === n + 1, total1);
  ok('Ctrl+V without an image still pastes copied elements');
  // drop an image file at a point
  const cb = await page.locator('.ed-zoomer').boundingBox(); const sc2 = await page.evaluate(() => FT.editor._current.S.scale);
  await page.evaluate(async ({ mk, x, y }) => {
    const dt = new DataTransfer(); dt.items.add(eval(mk));
    const c = document.querySelector('.ed-center');
    c.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    c.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, { mk: mkFile, x: cb.x + 900 * sc2, y: cb.y + 400 * sc2 });
  await page.waitForFunction((n) => FT.editor._current.frame.elements.filter((e) => e.type === 'image').length === n + 2, img0);
  const dropped = await page.evaluate(() => FT.editor._current.frame.elements.filter((e) => e.type === 'image').pop());
  assert(Math.abs(dropped.x + dropped.w / 2 - 900) < 3 && Math.abs(dropped.y + dropped.h / 2 - 400) < 3, `dropped at the pointer: ${dropped.x},${dropped.y} ${dropped.w}x${dropped.h}`);
  // dropping a non-image is refused politely
  await page.evaluate(() => { const dt = new DataTransfer(); dt.items.add(new File(['hi'], 'a.txt', { type: 'text/plain' })); document.querySelector('.ed-center').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); });
  assert.strictEqual(await countImgs(), img0 + 2);
  ok('drag-and-drop: images land under the pointer; other files are refused');
  await page.evaluate(() => FT.editor._current.exit());

  /* ---- flow map ---- */
  await page.evaluate((id) => FT.app.go('sequence', { seqId: id }), ids.s);
  await page.waitForSelector('.frames .frame-card');
  await page.click('button:has-text("Flow map")');
  await page.waitForSelector('.flow-svg .fl-node');
  assert.strictEqual(await page.locator('.flow-svg .fl-node').count(), 4, '3 frames + 1 in another sequence');
  assert.strictEqual(await page.locator('.flow-svg .fl-edge.goto').count(), 4, 'Two has the Next button and its pasted copy, each with two links');
  assert.strictEqual(await page.locator('.flow-svg .fl-edge.next').count(), 2);
  assert.strictEqual(await page.locator('.fl-node.ext').count(), 1);
  assert((await page.textContent('.flow-list')).includes('Two → Three'));
  assert.strictEqual(await page.locator('.frames').isHidden(), true);
  ok('flow map: frames as boxes, Go-to-frame actions as arrows, other-sequence target drawn outside, text list alongside');
  await page.reload().catch(() => {});
  await browser.close(); server.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} v0.8 tool checks passed `);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
