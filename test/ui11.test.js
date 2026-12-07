/* Run: node test/ui11.test.js — v0.6 in the real UI: Lite mode, duplicate block/sequence menus, frame background image, editor slideshow play. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
let passed = 0; const ok = (m) => { passed++; console.log('  ok  ' + m); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
  const errors = [];
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }); window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('p' + Math.random().toString(36).slice(2), { create: true }); });
  await page.goto(base + '/index.html');

  /* Lite mode */
  await page.click('button.mb:has-text("View")'); await page.click('.menu .mi:has-text("Lite mode")');
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.lite), '1');
  assert.strictEqual(await page.$eval('.menubar', (n) => getComputedStyle(n).boxShadow), 'none');
  await page.reload();
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.lite), '1', 'remembered after reload');
  await page.click('button.mb:has-text("View")'); await page.click('.menu .mi:has-text("Lite mode")');
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.lite), undefined);
  assert.notStrictEqual(await page.$eval('.menubar', (n) => getComputedStyle(n).boxShadow), 'none');
  ok('Lite mode toggles from the View menu, strips shadows, and is remembered');

  await page.click('text=New Project…'); await page.fill('.modal input[type=text]', 'V06'); await page.click('.modal button:has-text("Create project")');
  await page.waitForFunction(() => FT.model.isOpen());
  const ids = await page.evaluate(async () => {
    const M = FT.model; const b = await M.addBlock({ name: 'Blk' }); const s = await M.addSeq(b.id, { name: 'Seq' });
    const f1 = await M.addFrame(s.id, { name: 'One' }), f2 = await M.addFrame(s.id, { name: 'Two' });
    return { b: b.id, s: s.id, f1: f1.id, f2: f2.id };
  });

  /* duplicate sequence + block through the menus */
  await page.evaluate((i) => FT.app.go('block', { blockId: i.b }), ids);
  await page.click('.card:has-text("Seq") .dots'); await page.click('.menu .mi:has-text("Duplicate")');
  await page.waitForSelector('.card:has-text("Seq copy")');
  assert.strictEqual(await page.evaluate((i) => FT.model.listFrames(FT.model.listSeqs(i.b, false)[1].id, false).length, ids), 2);
  await page.evaluate(() => FT.app.go('project'));
  await page.click('.card:has-text("Blk") .dots'); await page.click('.menu .mi:has-text("Duplicate")');
  await page.waitForSelector('.card:has-text("Blk copy")');
  assert.strictEqual(await page.evaluate(() => FT.model.listBlocks(false).length), 2);
  ok('Duplicate works from the sequence and block menus');

  /* frame background image */
  await page.evaluate((i) => FT.app.go('sequence', { seqId: i.s }), ids);
  await page.click('.frame-card:has-text("One") .dots'); await page.click('.menu .mi:has-text("Open editor")');
  await page.waitForSelector('.ed');
  await page.click('.pane-f button:has-text("Frame settings")');
  await page.click('.itab[data-tab=frame]');
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('.insp-in button:has-text("Choose…")')]);
  await fc.setFiles({ name: 'bg.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(() => /url\(/.test(document.querySelector('.ed-stage, .stage, [class*=stage]').style.backgroundImage || ''), null, { timeout: 5000 }).catch(async () => {
    throw new Error('stage background not set; frame.canvas=' + JSON.stringify(await page.evaluate(() => FT.editor._current.frame.canvas)));
  });
  const cv = await page.evaluate(() => FT.editor._current.frame.canvas);
  assert(/^assets\/.+\.png$/.test(cv.bgImage), cv.bgImage);
  await page.selectOption('.insp-in .frow:has(> span:text-is("Image fit")) select', 'contain');
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.canvas.bgFit), 'contain');
  await page.click('.insp-in button:has-text("Remove")');
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.canvas.bgImage), null);
  assert(!/url\(/.test(await page.evaluate(() => document.querySelector('.ed-stage, .stage, [class*=stage]').style.backgroundImage)), 'image gone from the canvas');
  ok('frame background image: choose, fit, shows on the canvas, remove');

  /* editor Play = slideshow over the sequence */
  await page.click('.ed-top button:has-text("▶ Play")');
  await page.waitForSelector('.pl');
  assert(/\(1\/2\)/.test(await page.textContent('.pl-title')), await page.textContent('.pl-title'));
  await page.waitForSelector('.pl-hint:not([hidden])');
  await page.click('.pl-stage', { position: { x: 20, y: 20 } });
  await page.waitForFunction(() => /\(2\/2\)/.test(document.querySelector('.pl-title').textContent));
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => /\(1\/2\)/.test(document.querySelector('.pl-title').textContent));
  await page.uncheck('.pl-adv input');
  await page.click('.pl-stage', { position: { x: 20, y: 20 } });
  await page.waitForTimeout(150);
  assert(/\(1\/2\)/.test(await page.textContent('.pl-title')), 'toggle off: click no longer advances');
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => /\(2\/2\)/.test(document.querySelector('.pl-title').textContent));
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.pl-hint:not([hidden])');
  await page.click('.pl button:has-text("Stop")');
  await page.waitForSelector('.pl', { state: 'detached' });
  ok('editor Play runs the sequence as a slideshow; click/→/← move; toggle works; hint appears');

  assert.deepStrictEqual(errors, [], errors.join('\n'));
  console.log(`\n${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
