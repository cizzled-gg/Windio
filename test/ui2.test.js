/* Run: node test/ui2.test.js — timers, image import, forgotten blocks/sequences, standalone slideshow export. */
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
// 1x1 red PNG padded to a visible size is overkill; a 2x2 PNG is enough to prove the image pipeline.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFUlEQVR4nGP8z8Dwn4EIwESMolGFqAIA7xcCEvgYI9IAAAAASUVORK5CYII=', 'base64');

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined }); // see ui.test.js note
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-b', { create: true });
  });
  await page.goto(url);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Second App');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Second App")');

  /* ---- forgotten blocks & sequences via the UI ---- */
  const addBlock = async (name) => { await page.click('button:has-text("＋ New block")'); await page.fill('.modal input[type=text]', name); await page.click('.modal button:has-text("Save")'); await page.waitForSelector(`.card h3:has-text("${name}")`); };
  await addBlock('Onboarding'); await addBlock('Scratch');
  // add a sequence to Onboarding so it cannot be deleted
  await page.click('.card h3:has-text("Onboarding")');
  await page.click('button:has-text("＋ New sequence")'); await page.fill('.modal input[type=text]', 'Welcome'); await page.click('.modal button:has-text("Save")');
  await page.click('button:has-text("＋ New sequence")'); await page.fill('.modal input[type=text]', 'Old idea'); await page.click('.modal button:has-text("Save")');
  await page.waitForSelector('.card h3:has-text("Old idea")');
  await page.locator('.card:has(h3:has-text("Old idea")) .dots').click();
  await page.click('.menu .mi:has-text("Forget")');
  await page.waitForSelector('.forgotten summary:has-text("Forgotten sequences")');
  assert.strictEqual(await page.locator('.card h3:has-text("Old idea")').count(), 0);
  await page.click('.forgotten summary');
  assert((await page.locator('.forgotten').innerText()).includes('Old idea'));
  ok('forgotten sequence leaves the list and appears under "Forgotten sequences"');
  await page.click('a:has-text("Second App")');
  await page.waitForSelector('h1:has-text("Second App")');
  // block with only a forgotten + active sequence: no Delete in menu. Greyed forgotten counts shown.
  await page.locator('.card:has(h3:has-text("Onboarding")) .dots').click();
  assert.strictEqual(await page.locator('.menu .mi:has-text("Delete (empty)")').count(), 0);
  await page.keyboard.press('Escape'); await page.mouse.click(900, 700);
  assert((await page.locator('.card:has(h3:has-text("Onboarding")) .grey').innerText()).includes('1 forgotten sequence'));
  ok('block shows grey "1 forgotten sequence" and cannot be deleted while non-empty');
  await page.locator('.card:has(h3:has-text("Scratch")) .dots').click();
  await page.click('.menu .mi:has-text("Forget")');
  await page.waitForSelector('.forgotten summary:has-text("Forgotten blocks")');
  await page.click('.forgotten summary'); await page.click('.forgotten button:has-text("Restore")');
  await page.waitForSelector('.card h3:has-text("Scratch")');
  ok('block forget -> forgotten blocks list -> restore');

  /* ---- build a two-frame flow with image + timer through the real editor ---- */
  await page.click('.card h3:has-text("Onboarding")');
  await page.click('.card h3:has-text("Welcome")');
  const mkFrame = async (n) => { await page.click('button:has-text("＋ New frame")'); await page.fill('.modal input[type=text]', n); await page.click('.modal button:has-text("Save")'); await page.waitForSelector('.ed'); };
  await mkFrame('Frame two');
  await page.click('.ed-top button:has-text("Text")'); // title text on frame two
  await page.click('.ed-top button:has-text("← Back")');
  await page.waitForSelector('.frame-card');
  await page.click('.toolbar button:has-text("＋ New frame")'); await page.fill('.modal input[type=text]', 'Frame one'); await page.click('.modal button:has-text("Save")');
  await page.waitForSelector('.ed');

  // image import through the editor
  await page.setInputFiles('.ed-top input[type=file]', { name: 'logo.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('.tree .row .nm:has-text("Image 1")');
  const imgPath = await page.evaluate(() => FT.editor._current.frame.elements.find((e) => e.type === 'image').visual.image);
  assert(/^assets\/im_.*\.png$/.test(imgPath), imgPath);
  await page.waitForFunction(() => { const i = document.querySelector('.ft-image img'); return i && i.complete && i.naturalWidth > 0; });
  ok('image import: stored under assets/ and rendered in the editor');

  // Button -> go to Frame two ; Text "Ready" hidden at start, shown by a timer
  await page.click('.ed-top button:has-text("Button")');
  await page.click('.ed-top button:has-text("Text")');
  await page.locator('.tree .row:has-text("Text 1")').click();
  await page.fill('textarea >> nth=0', 'Ready!').catch(() => {});
  await page.uncheck('text=Visible when frame loads');
  await page.locator('.tree .row:has-text("Button 1")').click();
  await page.click('.itab[data-tab=controls]');
  await page.click('.insp-in button:has-text("＋ Add event")');
  await page.selectOption('.event .add-sel', 'gotoFrame');
  await page.selectOption('.action select >> nth=1', { label: 'Onboarding › Welcome › Frame two' });
  // frame-level timer: after 300ms show "Text 1"
  await page.click('.ed-top button:has-text("Frame settings")').catch(() => {});
  await page.click('.pane-f button:has-text("Frame settings")');
  await page.click('.itab[data-tab=timers]');
  await page.click('.insp-in button:has-text("＋ Add timer")');
  await page.fill('.timer .frow:has(span:text("Delay ms")) input', '300');
  await page.press('.timer .frow:has(span:text("Delay ms")) input', 'Tab');
  await page.selectOption('.timer .add-sel', 'show');
  await page.selectOption('.timer .action select >> nth=1', { label: 'Text 1' });
  const model = await page.evaluate(() => { const f = FT.editor._current.frame; return { timers: f.timers.length, a: f.timers[0] && f.timers[0].actions[0], goto: f.elements.find((e) => e.type === 'button').controls.events[0].actions[0] }; });
  assert.strictEqual(model.timers, 1); assert.strictEqual(model.a.type, 'show'); assert(model.a.target);
  assert.strictEqual(model.goto.type, 'gotoFrame'); assert(model.goto.frameId);
  ok('editor configures a timer (show element) and a go-to-frame action');

  /* ---- timer runs in the in-app player ---- */
  await page.click('.ed-top button:has-text("▶ Play")');
  await page.waitForSelector('.pl');
  await page.click('.pl button:has-text("Log")');
  assert(await page.locator('.pl .ft-text.ft-hidden').count() === 1, 'text hidden before timer');
  await page.waitForFunction(() => document.querySelector('.pl-log-lines').innerText.includes('fired'), null, { timeout: 4000 });
  assert(await page.locator('.pl .ft-text.ft-hidden').count() === 0, 'timer revealed the text');
  ok('timer fires after its delay and shows the hidden element (in-app player)');
  await page.click('.pl .ft-button');
  await page.waitForFunction(() => document.querySelector('.pl-title').textContent.includes('Frame two'));
  ok('clicking the button navigates to the target frame');
  await page.click('.pl button:has-text("Stop")');
  await page.click('.ed-top button:has-text("← Back")');
  await page.waitForSelector('.frame-card');

  /* ---- standalone slideshow export ---- */
  await page.click('button:has-text("Export for AI…")');
  await page.waitForSelector('.export-text');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.modal button:has-text("Download slideshow")')]);
  const out = path.join(shots, 'slideshow.html');
  await dl.saveAs(out);
  const html = fs.readFileSync(out, 'utf8');
  assert(/slideshow\.html$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  assert(!/<script[^>]+src=/.test(html), 'must not reference external scripts');
  assert(!/<link[^>]+href=/.test(html), 'must not reference external stylesheets');
  assert(html.includes('data:image/png;base64,'), 'image embedded');
  ok(`standalone file written (${Math.round(html.length / 1024)} KB), no external references, image embedded`);
  await page.click('.modal button:has-text("Close")');

  const sp = await ctx.newPage();
  const sErr = []; const reqs = [];
  sp.on('pageerror', (e) => sErr.push(e.message));
  sp.on('request', (r) => reqs.push(r.url()));
  await sp.goto('file://' + out);
  await sp.waitForSelector('.sa-land');
  assert((await sp.innerText('.sa-land')).includes('Second App'));
  await sp.click('button:has-text("Play slideshow")');
  await sp.waitForFunction(() => document.querySelector('.pl-title') && document.querySelector('.pl-title').textContent.includes('Frame two')); // sequence order: Frame two is first
  await sp.click('.pl button[title^="Next frame"]');
  await sp.waitForSelector('.pl .ft-button');
  await sp.waitForFunction(() => { const i = document.querySelector('.pl .ft-image img'); return i && i.complete && i.naturalWidth > 0; });
  await sp.waitForFunction(() => !document.querySelector('.pl .ft-text').classList.contains('ft-hidden'), null, { timeout: 4000 });
  await sp.screenshot({ path: path.join(shots, 'standalone.png') });
  await sp.click('.pl .ft-button');
  await sp.waitForFunction(() => document.querySelector('.pl-title').textContent.includes('Frame two'));
  await sp.click('.pl button:has-text("Stop")');
  await sp.waitForSelector('.sa-land');
  assert(reqs.every((u) => u.startsWith('file://') || u.startsWith('data:')), 'unexpected network: ' + reqs.filter((u) => !u.startsWith('file://') && !u.startsWith('data:')));
  assert.deepStrictEqual(sErr, []);
  ok('standalone slideshow runs from file://: image, timer, navigation, Stop -> landing; zero network requests');

  if (errors.length) { console.error('\nBROWSER ERRORS:\n' + errors.join('\n')); process.exitCode = 1; }
  console.log(`\n${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; server.close(); setTimeout(() => process.exit(1), 100); });
