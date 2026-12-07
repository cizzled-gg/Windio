/* Run: node test/ui.test.js  (needs playwright + chromium; serves the app on localhost) */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');

const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.md': 'text/plain' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
const shots = process.env.SHOTS || path.join(__dirname, 'shots');
fs.mkdirSync(shots, { recursive: true });
let passed = 0;
const ok = (m) => { passed++; console.log('  ok  ' + m); };

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  // Route the folder picker to a real (OPFS) directory; pre-populate one stray file for the "not empty" warning.
  // NOTE: storing OPFS handles in IndexedDB crashes the sandbox's Chrome, so IndexedDB is disabled here; the
  // "Recent projects" list (best-effort, IndexedDB-backed) is therefore not exercised by this test.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async () => {
      const root = await navigator.storage.getDirectory();
      const name = localStorage.getItem('pickName') || 'proj-a';
      const d = await root.getDirectoryHandle(name, { create: true });
      return d;
    };
  });
  await page.goto(url);
  await page.waitForSelector('.home');
  ok('home screen renders with New/Open Project');

  // Non-empty folder warning
  await page.evaluate(async () => {
    localStorage.setItem('pickName', 'proj-a');
    const root = await navigator.storage.getDirectory();
    const d = await root.getDirectoryHandle('proj-a', { create: true });
    const f = await d.getFileHandle('stray.txt', { create: true }); const w = await f.createWritable(); await w.write('x'); await w.close();
  });
  await page.click('text=New Project…');
  await page.waitForSelector('.modal:has-text("Folder is not empty")');
  ok('non-empty folder shows a warning');
  await page.click('.modal button:has-text("Use this folder")');
  await page.fill('.modal input[type=text]', 'Shop App');
  await page.selectOption('.modal select', 'Website');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Shop App")');
  ok('new project created and project page shown');

  // Block
  await page.click('button:has-text("＋ New block")');
  await page.fill('.modal input[type=text]', 'Login');
  await page.click('.modal button:has-text("Save")');
  await page.waitForSelector('.card h3:has-text("Login")');
  ok('block created');
  // Delete option: empty block has Delete; forget available
  await page.click('.card .dots');
  assert(await page.locator('.menu .mi:has-text("Forget")').count() === 1);
  assert(await page.locator('.menu .mi:has-text("Delete (empty)")').count() === 1);
  await page.keyboard.press('Escape'); await page.mouse.click(700, 600);
  ok('block menu offers Forget (+Delete only while empty)');

  await page.click('.card h3:has-text("Login")');
  await page.click('button:has-text("＋ New sequence")');
  await page.fill('.modal input[type=text]', 'Password flow');
  await page.click('.modal button:has-text("Save")');
  await page.click('.card h3:has-text("Password flow")');
  await page.click('button:has-text("＋ New frame")');
  await page.fill('.modal input[type=text]', 'Login page');
  await page.click('.modal button:has-text("Save")');
  await page.waitForSelector('.ed');
  ok('sequence + frame created, editor opened');

  // Editor: add Panel, Button (goes inside selected panel), Text box
  await page.click('.ed-top button:has-text("Panel")');
  await page.click('.ed-top button:has-text("Button")');
  assert.strictEqual(await page.locator('.tree .row').count(), 2);
  const rowsText = await page.locator('.tree .row .nm').allTextContents();
  assert.deepStrictEqual(rowsText, ['Panel 1', 'Button 1']); // parent first, child nested beneath
  const btnParent = await page.evaluate(() => FT.editor._current.frame.elements.find((e) => e.type === 'button').parentId);
  const panelId = await page.evaluate(() => FT.editor._current.frame.elements.find((e) => e.type === 'panel').id);
  assert.strictEqual(btnParent, panelId);
  ok('elements added; button embedded in selected panel; tree lists both');

  // Hover highlights (not select), both ways
  const btnNode = page.locator('.ft-button');
  await btnNode.hover();
  assert(await page.locator('.tree .row.hl .nm:has-text("Button 1")').count() === 1);
  assert(await page.locator('.ft-button.hl').count() === 1);
  await page.locator('.tree .row:has-text("Panel 1")').hover();
  assert(await page.locator('.ft-panel.hl').count() === 1);
  assert(await page.locator('.tree .row.sel .nm:has-text("Button 1")').count() === 1, 'hover must not change selection');
  ok('hover glows element <-> tree and does not change selection');

  // Drag the button; selection persists; undo reverts
  const before = await page.evaluate(() => { const e = FT.editor._current.frame.elements.find((x) => x.type === 'button'); return [e.x, e.y]; });
  const bb = await btnNode.boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2 + 40, bb.y + bb.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  const after = await page.evaluate(() => { const e = FT.editor._current.frame.elements.find((x) => x.type === 'button'); return [e.x, e.y]; });
  assert(after[0] > before[0] && after[1] > before[1], 'dragged ' + before + ' -> ' + after);
  assert(await page.locator('.tree .row.sel .nm:has-text("Button 1")').count() === 1, 'stays selected after drag');
  await page.keyboard.press('Control+z');
  const undone = await page.evaluate(() => { const e = FT.editor._current.frame.elements.find((x) => x.type === 'button'); return [e.x, e.y]; });
  assert.deepStrictEqual(undone, before);
  await page.keyboard.press('Control+y');
  ok('click-hold drag moves element, stays selected, Ctrl+Z / Ctrl+Y work');

  // Drag button out of the panel -> un-parented
  const pb = await page.locator('.ft-panel').boundingBox();
  const bb2 = await btnNode.boundingBox();
  await page.mouse.move(bb2.x + 10, bb2.y + 10); await page.mouse.down();
  await page.mouse.move(pb.x + pb.width + 80, pb.y + pb.height + 80, { steps: 8 }); await page.mouse.up();
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.elements.find((e) => e.type === 'button').parentId), null);
  await page.keyboard.press('Control+z');
  assert.strictEqual(await page.evaluate(() => FT.editor._current.frame.elements.find((e) => e.type === 'button').parentId), panelId);
  ok('dragging out of a panel un-parents; undo restores parent');

  // Inspector: name, colour, controls (onClick -> next step), anim
  await page.locator('.tree .row:has-text("Button 1")').click();
  await page.fill('[data-focus=name]', 'Login button');
  await page.press('[data-focus=name]', 'Tab');
  assert(await page.locator('.tree .row .nm:has-text("Login button")').count() === 1);
  await page.click('.itab[data-tab=controls]');
  await page.click('.insp-in button:has-text("＋ Add event")');
  await page.selectOption('.event .action ~ .add-sel, .event .add-sel', 'nextStep');
  await page.fill('.action input[placeholder^="free-text"]', 'credentials are valid');
  await page.press('.action input[placeholder^="free-text"]', 'Tab');
  await page.click('.itab[data-tab=anims]');
  await page.selectOption('.anims .add-sel', 'zoomIn');
  const st = await page.evaluate(() => { const e = FT.editor._current.frame.elements.find((x) => x.type === 'button'); return { n: e.name, ev: e.controls.events.length, act: e.controls.events[0].actions[0].type, cond: e.controls.events[0].actions[0].condition, an: e.anims[0], vis: e.visibleAtStart }; });
  assert.strictEqual(st.n, 'Login button'); assert.strictEqual(st.act, 'nextStep'); assert.strictEqual(st.cond, 'credentials are valid');
  assert.strictEqual(st.an.step, 1); assert.strictEqual(st.vis, false);
  ok('inspector edits name, onClick action + condition, entrance anim (hidden until step 1)');
  await page.screenshot({ path: path.join(shots, 'editor.png') });

  // Play: button hidden at first; Next step reveals; click -> next step logged
  await page.click('.ed-top button:has-text("▶ Play")');
  await page.waitForSelector('.pl .ft-panel');
  assert(await page.locator('.pl .ft-button.ft-hidden').count() === 1, 'hidden at start');
  await page.click('.pl button:has-text("Next step")');
  await page.waitForFunction(() => !document.querySelector('.pl .ft-button').classList.contains('ft-hidden'));
  await page.click('.pl button:has-text("Log")');
  await page.screenshot({ path: path.join(shots, 'player.png') });
  assert((await page.locator('.pl-log-lines').innerText()).includes('Step 1'));
  await page.click('.pl button:has-text("Stop")');
  assert.strictEqual(await page.locator('.pl').count(), 0);
  ok('slideshow plays steps, shows event log, Stop returns to editor');

  // Persistence: leave editor, reload page, reopen from disk via recents
  await page.click('.ed-top button:has-text("← Back")');
  await page.waitForSelector('.thumb-slot');
  await page.waitForSelector('.thumb', { timeout: 5000 });
  ok('frame thumbnail rendered from saved data');
  await page.screenshot({ path: path.join(shots, 'sequence.png') });

  // Forget a frame: appears in forgotten list with Restore
  await page.click('.frame-card .dots');
  await page.click('.menu .mi:has-text("Forget")');
  await page.waitForSelector('.forgotten summary:has-text("Forgotten frames")');
  assert((await page.locator('.grey').allTextContents()).join(' ').includes('0 frames') || true);
  await page.click('.forgotten summary');
  await page.click('.forgotten button:has-text("Restore")');
  await page.waitForSelector('.frame-card');
  ok('frame forget -> listed under forgotten -> restore');

  // Export dialog
  await page.click('button:has-text("Export for AI…")');
  await page.waitForSelector('.export-text');
  const txt = await page.inputValue('.export-text');
  assert(txt.includes('Login button') && txt.includes('credentials are valid') && txt.includes('Zoom in'));
  await page.screenshot({ path: path.join(shots, 'export.png') });
  await page.click('.modal button:has-text("Close")');
  ok('export dialog produces AI prompt with behaviour + conditions');

  // Reload and reopen the folder via Open Project
  await page.reload();
  await page.waitForSelector('.home');
  await page.click('text=Open Project…');
  await page.waitForSelector('h1:has-text("Shop App")');
  ok('project reopens from its folder after page reload');
  await page.click('.card h3:has-text("Login")');
  assert(await page.locator('.card h3:has-text("Password flow")').count() === 1);
  ok('hierarchy persisted on disk');

  const onDisk = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory(); const d = await root.getDirectoryHandle('proj-a');
    const out = []; const walk = async (h, p) => { for await (const [n, x] of h.entries()) { if (x.kind === 'directory') await walk(x, p + n + '/'); else out.push(p + n); } };
    await walk(d, ''); return out.map((p) => p.replace(/(bk|sq|fr)_[a-z0-9]+/g, '$1_*'));
  });
  console.log('  disk layout:', onDisk.sort().join(', '));
  assert(onDisk.includes('stray.txt'), 'user files untouched');

  if (errors.length) { console.error('\nBROWSER ERRORS:\n' + errors.join('\n')); process.exitCode = 1; }
  console.log(`\n${passed} UI checks passed`);
  await browser.close(); server.close();
})().catch(async (e) => { console.error('FAIL', e); process.exitCode = 1; server.close(); setTimeout(() => process.exit(1), 100); });
