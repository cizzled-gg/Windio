/* Run: node test/ui5.test.js — part B: rotation handle, rotated resize, group resize, per-side borders, text shadow, image fill. */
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
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-e', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Part B');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Part B")');
  const ids = await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'Blk' }); const s = await M.addSeq(b.id, { name: 'Seq' });
    const f = await M.addFrame(s.id, { name: 'F' }); const fr = await M.getFrame(f.id);
    const mk = (type, name, x, y, w, h) => M.newElement(type, { name, x, y, w, h });
    const A = mk('shape', 'A', 200, 200, 200, 100), B = mk('shape', 'B', 600, 200, 100, 100), C = mk('shape', 'C', 800, 400, 100, 100);
    A.visual.text = 'Hello'; fr.elements.push(A, B, C); M.scheduleSave(fr); await M.flush();
    await FT.editor.open(f.id, { onExit() {} });
    return { f: f.id, A: A.id, B: B.id, C: C.id };
  });
  await page.waitForSelector('.ed .ft-el');
  const el = (id) => page.evaluate((id) => { const e = FT.editor._current && null; return null; }, id);
  const frameEl = (id) => page.evaluate(async ([f, id]) => { await FT.model.flush(); const fr = await FT.model.getFrame(f); const e = fr.elements.find((x) => x.id === id); return JSON.parse(JSON.stringify(e)); }, [ids.f, id]);
  const node = (id) => page.locator(`.ed .ft-el[data-id="${id}"]`);
  const field = (label) => page.locator(`.insp-in .frow:has(> span:text-is("${label}"))`);

  /* ---- rotate by handle ---- */
  await node(ids.A).click();
  const rh = await page.locator('.rot-handle').boundingBox();
  const bx = await node(ids.A).boundingBox();
  const cx = bx.x + bx.width / 2, cy = bx.y + bx.height / 2;
  await page.mouse.move(rh.x + rh.width / 2, rh.y + rh.height / 2); await page.mouse.down();
  await page.mouse.move(cx + 150, cy, { steps: 6 }); // handle dragged to the right of centre => 90°
  await page.keyboard.down('Shift'); await page.mouse.move(cx + 150, cy + 5, { steps: 3 }); await page.keyboard.up('Shift');
  await page.mouse.up();
  let a = await frameEl(ids.A);
  assert.strictEqual(a.rotation, 90, 'rotation ' + a.rotation);
  ok('rotation handle drags to 90° (Shift snaps to 15°)');

  /* ---- resize a rotated element keeps the opposite corner fixed ---- */
  await page.evaluate(() => { });
  const before = await frameEl(ids.A);
  const corner = (e, sx, sy) => { // world position of a local corner
    const th = e.rotation * Math.PI / 180, cx = e.x + e.w / 2, cy = e.y + e.h / 2, lx = sx * e.w / 2, ly = sy * e.h / 2;
    return { x: cx + lx * Math.cos(th) - ly * Math.sin(th), y: cy + lx * Math.sin(th) + ly * Math.cos(th) };
  };
  const nw0 = corner(before, -1, -1);
  const se = await page.locator('.sel-box .sel-handle.h-se').boundingBox();
  await page.mouse.move(se.x + se.width / 2, se.y + se.height / 2); await page.mouse.down();
  await page.mouse.move(se.x + se.width / 2 + 40, se.y + se.height / 2 + 60, { steps: 6 }); await page.mouse.up();
  const after = await frameEl(ids.A);
  const nw1 = corner(after, -1, -1);
  assert(Math.abs(nw1.x - nw0.x) <= 1.5 && Math.abs(nw1.y - nw0.y) <= 1.5, JSON.stringify({ nw0, nw1 }));
  assert(after.w !== before.w || after.h !== before.h, 'size changed');
  ok('rotated resize keeps the opposite corner fixed (' + before.w + 'x' + before.h + ' → ' + after.w + 'x' + after.h + ')');

  /* ---- group resize ---- */
  await node(ids.B).click();
  await page.keyboard.down('Shift'); await node(ids.C).click(); await page.keyboard.up('Shift');
  await page.waitForSelector('.mgroup .sel-handle.h-se');
  const b0 = await frameEl(ids.B), c0 = await frameEl(ids.C);
  const g = await page.locator('.mgroup .sel-handle.h-se').boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 + 150, g.y + g.height / 2 + 150, { steps: 6 }); await page.mouse.up();
  const b1 = await frameEl(ids.B), c1 = await frameEl(ids.C);
  assert.strictEqual(b1.x, b0.x); assert.strictEqual(b1.y, b0.y);
  assert(b1.w > b0.w && c1.w > c0.w && c1.x > c0.x, JSON.stringify({ b0, b1, c0, c1 }));
  ok('group handles scale a multi-selection');

  /* ---- group rotation ---- */
  const b2 = await frameEl(ids.B), c2 = await frameEl(ids.C);
  const bx0 = Math.min(b2.x, c2.x), bx1 = Math.max(b2.x + b2.w, c2.x + c2.w), by0 = Math.min(b2.y, c2.y), by1 = Math.max(b2.y + b2.h, c2.y + c2.h);
  const gc = { x: (bx0 + bx1) / 2, y: (by0 + by1) / 2 };
  const grh = await page.locator('.mgroup .rot-handle').boundingBox();
  const gbb = await page.locator('.mgroup').boundingBox();
  const gcx = gbb.x + gbb.width / 2, gcy = gbb.y + gbb.height / 2;
  await page.mouse.move(grh.x + grh.width / 2, grh.y + grh.height / 2); await page.mouse.down();
  await page.mouse.move(gcx + 200, gcy, { steps: 8 }); // handle sat straight above the centre: moving it to the right turns the group by 90°
  await page.keyboard.down('Shift'); await page.mouse.move(gcx + 200, gcy + 4, { steps: 2 }); await page.keyboard.up('Shift');
  await page.mouse.up();
  const b3 = await frameEl(ids.B), c3 = await frameEl(ids.C);
  const orbit = (e) => { const cx = e.x + e.w / 2 - gc.x, cy = e.y + e.h / 2 - gc.y; return { x: gc.x - cy, y: gc.y + cx }; }; // +90° clockwise on screen
  for (const [before, after] of [[b2, b3], [c2, c3]]) {
    const exp = orbit(before);
    assert(Math.abs(after.x + after.w / 2 - exp.x) <= 2 && Math.abs(after.y + after.h / 2 - exp.y) <= 2, `orbit ${JSON.stringify(exp)} vs ${JSON.stringify(after)}`);
    assert.strictEqual(after.rotation, ((before.rotation || 0) + 90));
  }
  ok('multi-selection rotates as a group around its centre (positions orbit, angles add)');

  /* ---- per-side border, text shadow, image fill ---- */
  await page.keyboard.press('Escape'); await node(ids.A).click(); await page.click('.itab[data-tab=style]');
  const num = async (label, v) => { const i = field(label).locator('input'); await i.fill(String(v)); await i.press('Tab'); };
  await num('Border width', 3);
  await page.locator('.insp-in label.chk:has-text("Border top") input').uncheck();
  await page.locator('.insp-in label.chk:has-text("Border left") input').uncheck();
  const cs = await page.evaluate((id) => { const s = getComputedStyle(document.querySelector(`.ed .ft-el[data-id="${id}"]`)); return [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth]; }, ids.A);
  assert.deepStrictEqual(cs, ['0px', '3px', '3px', '0px']);
  ok('per-side borders render');
  await page.locator('.insp-in label.chk:has-text("Text shadow") input').check();
  const ts = await page.evaluate((id) => { const n = document.querySelector(`.ed .ft-el[data-id="${id}"]`); return [...n.querySelectorAll('*')].map((x) => getComputedStyle(x).textShadow).find((t) => t && t !== 'none'); }, ids.A);
  assert(ts && /rgba/.test(ts), String(ts));
  ok('text shadow renders');
  // image fill via a real png
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const pngPath = path.join(os.tmpdir(), 'px.png'); fs.writeFileSync(pngPath, png);
  await field('Fill type').locator('select').selectOption('image');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.insp-in .frow:has(> span:text-is("Fill image")) button').click()]);
  await fc.setFiles(pngPath);
  await page.waitForFunction((id) => /^url\(/.test(document.querySelector(`.ed .ft-el[data-id="${id}"]`).style.backgroundImage), ids.A, { timeout: 5000 });
  const a2 = await frameEl(ids.A);
  assert(a2.visual.fillImage && a2.visual.fillImage.startsWith('assets/'), a2.visual.fillImage);
  ok('image fill imports to assets/ and renders');
  const md = await page.evaluate(([f]) => FT.exporter.build({ kind: 'frame', ids: [f] }, {}), [ids.f]);
  const mdText = typeof md === 'string' ? md : (md && md.text) || '';
  assert(mdText, 'export returned nothing'); { assert(/image fill assets\//.test(mdText) && /border only on/.test(mdText) && /text shadow/.test(mdText), mdText.slice(0, 600)); ok('AI export describes image fill, border sides, text shadow'); }
  // standalone slideshow embeds the fill image
  const sa = await page.evaluate(async (f) => { const r = await FT.standalone.build({ kind: 'frame', ids: [f] }); return { has: /data:image\/png;base64/.test(r.html) }; }, ids.f).catch((e) => ({ err: String(e) }));
  assert(sa.has, JSON.stringify(sa)); ok('standalone slideshow embeds fill image');
  /* ---- part C: export of selected elements only; remembered prefs ---- */
  await node(ids.B).click();
  const selMd = await page.evaluate(async ([f, b]) => (await FT.exporter.build({ kind: 'frame', ids: [f], elementIds: [b] }, { includeGuide: false })).text, [ids.f, ids.B]);
  assert(/\*\*Elements\*\*/.test(selMd) && /\*\*B\*\*/.test(selMd) && !/\*\*A\*\*/.test(selMd) && !/\*\*C\*\*/.test(selMd) && /a selection from this frame/.test(selMd), selMd);
  ok('export can be limited to selected elements');
  await page.locator('.ed-top select[title=Zoom]').selectOption('0.75');
  await page.locator('.ed-top label.snap input').uncheck();
  const saved = await page.evaluate(() => localStorage.getItem('ft.prefs'));
  const sp = JSON.parse(saved); assert.strictEqual(sp.snap, false); assert.strictEqual(sp.zoom, '0.75');
  await page.evaluate(async (f) => { FT.editor.close && FT.editor.close(); await FT.editor.open(f, { onExit() {} }); }, ids.f);
  await page.waitForSelector('.ed .ft-el');
  assert.strictEqual(await page.locator('.ed-top select[title=Zoom]').inputValue(), '0.75');
  assert.strictEqual(await page.locator('.ed-top label.snap input').isChecked(), false);
  ok('snap + zoom preferences persist across editor sessions');
  await page.screenshot({ path: path.join(shots, 'partB.png') });
  assert.deepStrictEqual(errors, []);
  console.log(`${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
