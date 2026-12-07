/* Run: node test/ui4.test.js — richer visuals (inspector → rendering → player), snapping + guides, move sequence between blocks. */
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
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-d', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Visual Tests');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Visual Tests")');

  const ids = await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'Blk' });
    const dest = await M.addBlock({ name: 'Dest' });
    const s1 = await M.addSeq(b.id, { name: 'Seq One' });
    const f = await M.addFrame(s1.id, { name: 'F' });
    const fr = await M.getFrame(f.id);
    const mk = (type, name, x, y, w, h) => M.newElement(type, { name, x, y, w, h });
    const R1 = mk('shape', 'R1', 100, 100, 100, 80), R2 = mk('shape', 'R2', 400, 300, 100, 80);
    fr.elements.push(R1, R2); M.scheduleSave(fr); await M.flush();
    await FT.editor.open(f.id, { onExit() {} });
    return { f: f.id, b: b.id, dest: dest.id, s1: s1.id, R1: R1.id, R2: R2.id };
  });
  await page.waitForSelector('.ed .ft-el');
  const field = (label) => page.locator(`.insp-in .frow:has(> span:text-is("${label}"))`);
  const setNum = async (label, v) => { const i = field(label).locator('input'); await i.fill(String(v)); await i.press('Tab'); };
  const css = (id, prop) => page.evaluate(([id, prop]) => getComputedStyle(document.querySelector(`.ed .ft-el[data-id="${id}"]`))[prop], [id, prop]);
  const R1 = (id) => page.locator(`.ed .ft-el[data-id="${id}"]`);

  /* ---- richer visuals through the inspector ---- */
  await R1(ids.R1).click();
  await page.click('.itab[data-tab=style]');
  await field('Fill type').locator('select').selectOption('gradient');
  await field('From').locator('input.hex').fill('#ff0000'); await field('From').locator('input.hex').press('Tab');
  await field('To').locator('input.hex').fill('#0000ff'); await field('To').locator('input.hex').press('Tab');
  await setNum('Angle °', 45);
  const bg = await css(ids.R1, 'backgroundImage');
  assert(/linear-gradient\(45deg/.test(bg) && bg.includes('rgb(255, 0, 0)') && bg.includes('rgb(0, 0, 255)'), bg);
  ok('gradient fill (from/to/angle) renders');
  await setNum('Border width', 4);
  await field('Border style').locator('select').selectOption('dashed');
  assert.strictEqual(await css(ids.R1, 'borderTopStyle'), 'dashed');
  assert.strictEqual(await css(ids.R1, 'borderTopWidth'), '4px');
  ok('border style (dashed) + width render');
  await field('Shadow').locator('input[type=checkbox]').check().catch(async () => { await page.locator('.insp-in label.chk:has-text("Shadow") input').check(); });
  await setNum('Shadow X', 7); await setNum('Shadow Y', 9); await setNum('Shadow blur', 11);
  const sh = await css(ids.R1, 'boxShadow');
  assert(/7px 9px 11px/.test(sh) && sh.includes('rgba'), sh);
  ok('shadow offset/blur/colour/alpha render');
  await page.click('.itab[data-tab=layout]');
  await setNum('Rotation °', 30);
  assert.strictEqual(await css(ids.R1, 'rotate'), '30deg');
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.sel-box')).rotate), '30deg');
  ok('rotation applies to the element and its selection box');
  await page.click('.itab[data-tab=style]');
  await field('Cursor (in play)').locator('select').selectOption('pointer');
  const m = await page.evaluate((id) => { const e = FT.editor._current.frame.elements.find((x) => x.id === id); return { rot: e.rotation, ft: e.visual.fillType, bs: e.visual.borderStyle, cur: e.visual.cursor, sx: e.visual.shadowX }; }, ids.R1);
  assert.deepStrictEqual(m, { rot: 30, ft: 'gradient', bs: 'dashed', cur: 'pointer', sx: 7 });
  ok('values stored in the frame JSON');
  await page.screenshot({ path: path.join(shots, 'visuals.png') });

  await page.click('.ed-top button:has-text("▶ Play")');
  await page.waitForSelector('.pl .ft-shape');
  const pl = await page.evaluate((id) => { const n = document.querySelector(`.pl .ft-el[data-id="${id}"]`); const c = getComputedStyle(n); return { cursor: c.cursor, rotate: c.rotate, bg: c.backgroundImage.slice(0, 15) }; }, ids.R1);
  assert.deepStrictEqual(pl, { cursor: 'pointer', rotate: '30deg', bg: 'linear-gradient' });
  await page.click('.pl button:has-text("Stop")');
  ok('player shows the same visuals plus the cursor');

  /* ---- snapping & guides ---- */
  await page.evaluate((i) => FT.editor._current.select(i.R1), ids); // keep editor state sane
  await page.evaluate(() => { const e = FT.editor._current.frame.elements; e.forEach((x) => { x.rotation = 0; }); });
  const toScreen = (x, y) => page.evaluate(([x, y]) => { const r = document.querySelector('.ed-zoomer').getBoundingClientRect(); const k = FT.editor._current.S.scale; return { x: r.left + x * k, y: r.top + y * k }; }, [x, y]);
  const x2 = () => page.evaluate((id) => FT.editor._current.frame.elements.find((e) => e.id === id).x, ids.R2);
  const dragR2By = async (dxCanvas, o) => {
    const s0 = await toScreen(450, 340), s1 = await toScreen(450 + dxCanvas, 340);
    await page.mouse.move(s0.x, s0.y); await page.mouse.down(); await page.mouse.move((s0.x + s1.x) / 2, s0.y + 1, { steps: 4 }); await page.mouse.move(s1.x, s0.y + 1, { steps: 4 });
    const mid = o && o.mid ? await o.mid() : null;
    await page.mouse.up();
    return mid;
  };
  await page.evaluate((i) => FT.editor._current.select(i.R2), ids);
  // R1.x = 100. Drag R2 so its left edge is ~3px away from 100 (x ≈ 103) -> snaps to 100 and shows a vertical guide.
  const guides = await dragR2By(103 - 400, { mid: async () => ({ v: await page.locator('.guide.v').count() }) });
  assert((await x2()) === 100, 'snapped to R1 left edge, got ' + (await x2()));
  assert(guides.v >= 1, 'guide visible while dragging');
  assert.strictEqual(await page.locator('.guide').count(), 0, 'guides cleared after drop');
  ok('dragging near another element snaps to its edge and shows a guide line (cleared on drop)');
  await page.keyboard.press('Control+z');
  assert.strictEqual(await x2(), 400);
  await page.keyboard.down('Alt');
  await dragR2By(103 - 400);
  await page.keyboard.up('Alt');
  const free = await x2();
  assert(free !== 100 && Math.abs(free - 103) <= 2, 'Alt bypasses snapping, got ' + free);
  ok('holding Alt bypasses snapping');
  await page.keyboard.press('Control+z');
  await page.uncheck('.ed-top .snap input');
  await dragR2By(103 - 400);
  const off = await x2();
  assert(off !== 100 && Math.abs(off - 103) <= 2, 'Snap toggle off, got ' + off);
  await page.check('.ed-top .snap input');
  ok('the Snap checkbox turns snapping off and on');
  await page.keyboard.press('Control+z');
  // canvas centre snap: R2 is 100 wide -> centre at 640 means x=590; drag so centre ~ 643
  await dragR2By(593 - 400);
  assert.strictEqual(await x2(), 590);
  ok('snaps an element centre to the canvas centre line');

  /* ---- move sequence between blocks (UI) ---- */
  await page.evaluate(async (i) => { await FT.editor._current.exit(); FT.app.go('block', { blockId: i.b }); }, ids);
  await page.waitForSelector('.card h3:has-text("Seq One")');
  await page.locator('.card:has(h3:has-text("Seq One")) .dots').click();
  await page.click('.menu .mi:has-text("Move to another block")');
  await page.selectOption('.move-select', { label: 'Dest' });
  await page.click('.modal button:has-text("Move")');
  await page.waitForFunction(() => !document.querySelector('.card h3') || ![...document.querySelectorAll('.card h3')].some((h) => h.textContent === 'Seq One'));
  await page.evaluate((i) => FT.app.go('block', { blockId: i.dest }), ids);
  await page.waitForSelector('.card h3:has-text("Seq One")');
  await page.click('.card h3:has-text("Seq One")');
  await page.waitForSelector('.frame-card');
  await page.waitForSelector('.thumb', { timeout: 5000 });
  const files = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory(); const d = await root.getDirectoryHandle('proj-d');
    const out = []; const walk = async (h, p) => { for await (const [n, x] of h.entries()) { if (x.kind === 'directory') await walk(x, p + n + '/'); else out.push(p + n); } };
    await walk(d, ''); return out;
  });
  assert.strictEqual(files.filter((p) => p.includes('/frames/')).length, 1);
  assert(files.some((p) => p.startsWith(`blocks/${ids.dest}/sequences/${ids.s1}/frames/`)), files.join(', '));
  assert(!files.some((p) => p.startsWith(`blocks/${ids.b}/sequences/`)), 'old folder removed');
  ok('UI: "Move to another block…" moves the sequence, its frame, thumbnail and files');

  if (errors.length) { console.error('\nBROWSER ERRORS:\n' + errors.join('\n')); process.exitCode = 1; }
  console.log(`\n${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; server.close(); setTimeout(() => process.exit(1), 100); });
