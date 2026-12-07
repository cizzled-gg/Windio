/* Run: node test/ui19.test.js — v0.9 pen: "Draw more" into an existing sketch, and the eraser. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
let passed = 0; const ok = (m) => { passed++; console.log('  ok  ' + m); };
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-v09pen', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'V09pen'); await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("V09pen")');
  const fid = await page.evaluate(async () => {
    const M = FT.model, b = await M.addBlock({ name: 'B' }), s = await M.addSeq(b.id, { name: 'S' }), f = await M.addFrame(s.id, { name: 'Pen' });
    return f.id;
  });
  await page.evaluate((i) => FT.editor.open(i, { onExit() {} }), fid);
  await page.waitForSelector('.ed');
  const cur = () => page.evaluate(() => JSON.parse(JSON.stringify(FT.editor._current.frame)));
  const el = async (id) => (await cur()).elements.find((e) => e.id === id);
  const zr = await page.locator('.ed-zoomer').boundingBox();
  const sc = await page.evaluate(() => FT.editor._current.S.scale);
  const P = (x, y) => [zr.x + x * sc, zr.y + y * sc];
  const drag = async (a, b, steps = 12) => { await page.mouse.move(...P(...a)); await page.mouse.down(); await page.mouse.move(...P(...b), { steps }); await page.mouse.up(); };
  const mk = (o) => page.evaluate((o) => {
    const E = FT.editor._current, e = FT.model.newElement(o.type || 'sketch', o.el);
    if (o.strokes) Object.assign(e.visual, { strokes: o.strokes, sketchW: e.w, sketchH: e.h });
    E.edit('mk', () => { E.frame.elements.push(e); }); return e.id;
  }, o);
  const rect = (sel) => page.locator(sel).first().boundingBox();
  const pathSel = (id) => `.ft-el[data-id="${id}"] svg path`;
  const startEdit = async (id, how) => {
    await page.evaluate((i) => FT.editor._current.select(i), id);
    await page.locator('.ed-right [role=tab]:has-text("Style"), .ed-right button:has-text("Style")').first().click();
    await page.locator(`.ed-right button:has-text("${how}")`).first().click();
    await page.waitForSelector('.pen-bar:not([hidden])');
  };
  const done = () => page.click('.pen-bar button:has-text("Done")');
  const S3 = (x1, y1, x2, y2) => ({ c: '#222222', w: 3, p: [x1, y1, (x1 + x2) / 2, (y1 + y2) / 2, x2, y2] });

  /* 1. draw more: same element, box grows, one undo */
  const A = await mk({ el: { name: 'Squiggle', x: 300, y: 300, w: 120, h: 60 }, strokes: [S3(10, 10, 110, 40)] });
  const a0 = await rect(pathSel(A));
  await startEdit(A, 'Draw more');
  assert.strictEqual(await page.locator(`.ft-el[data-id="${A}"]`).evaluate((n) => n.style.visibility), 'hidden', 'the original is hidden while it is edited');
  assert.strictEqual(await page.locator('.pen-layer path').count(), 1, 'existing stroke is loaded into the pen');
  const n0 = (await cur()).elements.length;
  await drag([200, 200], [260, 240]);
  await done();
  let a = await el(A);
  assert.strictEqual((await cur()).elements.length, n0, 'no new element');
  assert.strictEqual(a.name, 'Squiggle'); assert.strictEqual(a.visual.strokes.length, 2);
  assert(a.x < 215 && a.y < 215 && a.w > 200 && a.h > 120, `box grew: ${a.x},${a.y} ${a.w}x${a.h}`);
  assert.strictEqual(await page.locator('.pen-bar:not([hidden])').count(), 0);
  assert.notStrictEqual(await page.locator(`.ft-el[data-id="${A}"]`).evaluate((n) => n.style.visibility), 'hidden');
  const a1 = await rect(pathSel(A));
  near(a1.x, a0.x, 1.5, 'old stroke x unchanged'); near(a1.y, a0.y, 1.5, 'old stroke y unchanged');
  await page.click('.ed-top button:has-text("Undo")');
  a = await el(A); assert.strictEqual(a.visual.strokes.length, 1); assert.strictEqual(a.x, 300); assert.strictEqual(a.w, 120);
  ok('draw more: same element and name, box grows, old strokes stay where they were, ONE undo');

  /* 2. Esc commits, Discard leaves the element alone */
  await startEdit(A, 'Draw more'); await drag([500, 150], [560, 190]); await page.keyboard.press('Escape');
  assert.strictEqual((await el(A)).visual.strokes.length, 2); assert.strictEqual(await page.locator('.pen-bar:not([hidden])').count(), 0);
  await page.click('.ed-top button:has-text("Undo")');
  await startEdit(A, 'Draw more'); await drag([500, 150], [560, 190]);
  await page.click('.pen-bar button:has-text("Discard")');
  a = await el(A); assert.strictEqual(a.visual.strokes.length, 1); assert.strictEqual(a.w, 120);
  assert.notStrictEqual(await page.locator(`.ft-el[data-id="${A}"]`).evaluate((n) => n.style.visibility), 'hidden', 'Discard shows the original again');
  ok('draw more: Esc keeps the additions, Discard changes nothing and shows the original again');

  /* 3. eraser inside a fresh pen session (whole strokes, Undo, mode keys) */
  await page.click('.ed-top button.add:has-text("Sketch")'); await page.waitForSelector('.pen-bar:not([hidden])');
  await drag([700, 100], [800, 100]); await drag([700, 160], [800, 160]);
  assert.strictEqual(await page.locator('.pen-layer path').count(), 2);
  await page.keyboard.press('e');
  assert.strictEqual(await page.locator('.pen-bar button[aria-pressed=true]').first().textContent().then((t) => /Eraser/.test(t)), true);
  await page.mouse.move(...P(750, 80)); await page.mouse.move(...P(750, 110), { steps: 6 });
  assert.notStrictEqual(await page.locator('.pen-layer circle').getAttribute('display'), 'none', 'eraser ring follows the pointer');
  await page.mouse.down(); await page.mouse.move(...P(750, 120), { steps: 6 }); await page.mouse.up();
  assert.strictEqual(await page.locator('.pen-layer path').count(), 1, 'touched stroke is gone, the other stays');
  await page.keyboard.press('Control+z');
  assert.strictEqual(await page.locator('.pen-layer path').count(), 2, 'Undo brings the erased stroke back');
  await page.keyboard.press('p'); await drag([700, 220], [800, 220]);
  assert.strictEqual(await page.locator('.pen-layer path').count(), 3);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  assert.strictEqual(await page.locator('.pen-layer path').count(), 1, 'undo walks back through draws');
  await page.click('.pen-bar button:has-text("Discard")');
  ok('eraser: rubs out whole strokes of a new drawing, ring cursor, E/P keys, Undo after an erase');

  /* 4. erase everything */
  const B = await mk({ el: { name: 'Doomed', x: 300, y: 500, w: 120, h: 60 }, strokes: [S3(10, 30, 110, 30)] });
  const n1 = (await cur()).elements.length;
  await startEdit(B, 'Eraser');
  assert.strictEqual(await page.locator('.pen-bar button[aria-pressed=true]').first().textContent().then((t) => /Eraser/.test(t)), true, 'opens in eraser mode');
  await drag([360, 480], [360, 560], 16); await page.keyboard.press('Enter');
  assert.strictEqual((await cur()).elements.length, n1 - 1, 'erasing everything removes the sketch');
  await page.click('.ed-top button:has-text("Undo")');
  assert.strictEqual((await cur()).elements.length, n1); assert.strictEqual((await el(B)).visual.strokes.length, 1);
  const C = await mk({ el: { name: 'Holder', x: 600, y: 500, w: 120, h: 60 }, strokes: [S3(10, 30, 110, 30)] });
  await page.evaluate(async (c) => { const E = FT.editor._current, k = FT.model.newElement('shape', { name: 'Kid', x: 5, y: 5, w: 20, h: 20, parentId: c }); E.edit('kid', () => E.frame.elements.push(k)); }, C);
  await startEdit(C, 'Eraser'); await drag([660, 480], [660, 560], 16); await page.keyboard.press('Enter');
  const c = await el(C); assert(c, 'a sketch that other elements hang on is kept'); assert.strictEqual(c.visual.strokes.length, 0);
  ok('eraser: erasing everything removes the sketch (Undo restores it) — unless something is attached to it');

  /* 5. erasing part of an existing sketch shrinks the box without moving what is left */
  const D = await mk({ el: { name: 'Two bits', x: 900, y: 300, w: 250, h: 60 }, strokes: [S3(10, 30, 50, 30), S3(200, 30, 240, 30)] });
  const d0 = await rect(pathSel(D));
  await startEdit(D, 'Eraser'); await drag([1120, 270], [1120, 360], 14); await done();
  const d = await el(D);
  assert.strictEqual(d.visual.strokes.length, 1); assert(d.w < 80, `box shrank: ${d.w}`);
  const d1 = await rect(pathSel(D));
  near(d1.x, d0.x, 1.5, 'remaining stroke x'); near(d1.y, d0.y, 1.5, 'remaining stroke y');
  ok('eraser on an existing sketch: the box refits to what is left, the rest does not move');

  /* 6. rotated sketch with an attached child: nothing visibly moves */
  const R = await mk({ el: { name: 'Tilted', x: 400, y: 650, w: 160, h: 80, rotation: 30 }, strokes: [S3(10, 40, 150, 40), S3(20, 10, 40, 70)] });
  await page.evaluate(async (r) => { const E = FT.editor._current, k = FT.model.newElement('shape', { name: 'Pin', x: 20, y: 20, w: 30, h: 30, parentId: r }); E.edit('kid', () => E.frame.elements.push(k)); }, R);
  const kid = (await cur()).elements.find((e) => e.name === 'Pin');
  const r0 = await rect(pathSel(R)), k0 = await rect(`.ft-el[data-id="${kid.id}"]`);
  await startEdit(R, 'Draw more'); await drag([150, 620], [300, 560]); await done();
  const r = await el(R);
  assert.strictEqual(r.rotation, 30); assert.strictEqual(r.visual.strokes.length, 3);
  const r1 = await rect(pathSel(R)), k1 = await rect(`.ft-el[data-id="${kid.id}"]`);
  near(r1.x, r0.x, 1.5, 'tilted stroke x'); near(r1.y, r0.y, 1.5, 'tilted stroke y');
  near(k1.x, k0.x, 1.5, 'child x'); near(k1.y, k0.y, 1.5, 'child y');
  await page.click('.ed-top button:has-text("Undo")');
  assert.strictEqual((await el(R)).visual.strokes.length, 2);
  ok('rotated sketch + attached child: strokes and child stay exactly where they were after drawing more; one undo');

  /* 7. a rotated panel above the sketch is refused with a message, nothing changes */
  const PN = await mk({ type: 'panel', el: { name: 'Tilted panel', x: 900, y: 500, w: 300, h: 200, rotation: 20 } });
  const IN = await mk({ el: { name: 'Inside', x: 20, y: 20, w: 100, h: 50, parentId: PN }, strokes: [S3(5, 25, 95, 25)] });
  await page.evaluate((i) => FT.editor._current.select(i), IN);
  await page.locator('.ed-right [role=tab]:has-text("Style"), .ed-right button:has-text("Style")').first().click();
  await page.locator('.ed-right button:has-text("Draw more")').first().click();
  assert.strictEqual(await page.locator('.pen-bar:not([hidden])').count(), 0, 'pen did not open');
  assert((await page.textContent('body')).includes('Reset the rotation'), 'tells the user why');
  assert.strictEqual((await el(IN)).visual.strokes.length, 1);
  ok('draw more inside a rotated panel is refused with an explanation (no silent distortion)');

  /* 8. adding a non-sketch element while editing a sketch keeps the edit */
  await startEdit(A, 'Draw more'); await drag([500, 60], [560, 100]);
  assert.strictEqual(await page.locator('.pen-layer path').count(), 2);
  await page.locator('.ed-top button.add:has-text("Text")').first().click();
  assert.strictEqual(await page.locator('.pen-bar:not([hidden])').count(), 0);
  assert.strictEqual((await el(A)).visual.strokes.length, 2);
  ok('adding another element while editing a sketch commits the sketch first');

  await browser.close(); server.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} pen-extension checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
