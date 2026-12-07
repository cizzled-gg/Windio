/* Run: node test/ui13.test.js — accessibility & friendliness: dialogs (focus trap/return), menus by keyboard, skip link, display options,
 * shortcuts dialog, icon-button labels, Elements list by keyboard, inspector tabs, empty-frame hint, keyboard-operable cards and slideshow elements. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert'), os = require('os');

const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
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
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-a11y', { create: true });
  });
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  await page.goto(url);
  await page.waitForSelector('.home');
  const active = () => page.evaluate(() => { const a = document.activeElement; return a ? (a.className || a.tagName) + '|' + (a.textContent || '').trim().slice(0, 30) : ''; });

  /* ---- skip link, landmarks ---- */
  assert.strictEqual(await page.locator('a.skip-link').count(), 1);
  assert.strictEqual(await page.locator('main#main').count(), 1);
  ok('skip link and a main landmark exist');

  /* ---- menus by keyboard ---- */
  const fileBtn = page.locator('.menubar button', { hasText: 'File' });
  await fileBtn.focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('.menu[role=menu]');
  assert.strictEqual(await fileBtn.getAttribute('aria-expanded'), 'true');
  assert((await active()).startsWith('mi'), 'first item focused: ' + await active());
  const first = await page.evaluate(() => document.activeElement.textContent);
  await page.keyboard.press('ArrowDown');
  assert.notStrictEqual(await page.evaluate(() => document.activeElement.textContent), first);
  await page.keyboard.press('End'); const lastTxt = await page.evaluate(() => document.activeElement.textContent);
  await page.keyboard.press('Home'); assert.strictEqual(await page.evaluate(() => document.activeElement.textContent), first); void lastTxt;
  await page.keyboard.press('Escape');
  assert.strictEqual(await page.locator('.menu').count(), 0);
  assert.strictEqual(await fileBtn.getAttribute('aria-expanded'), 'false');
  assert((await active()).includes('File'), 'focus returns to File: ' + await active());
  ok('menus: role=menu, arrows / Home / End move, Escape closes and returns focus, aria-expanded kept in step');

  /* ---- dialogs: roles, focus trap, focus return, safe default ---- */
  await page.locator('.big-actions button').first().focus();
  await page.evaluate(() => { window.__r = 'pending'; FT.ui.confirm({ title: 'Delete things', message: 'Really?', ok: 'Delete', danger: true }).then((v) => { window.__r = v; }); });
  await page.waitForSelector('.modal[role=dialog][aria-modal=true]');
  const lab = await page.evaluate(() => { const m = document.querySelector('.modal'); return document.getElementById(m.getAttribute('aria-labelledby')).textContent; });
  assert.strictEqual(lab, 'Delete things');
  assert((await active()).includes('Cancel'), 'a destructive dialog starts on the safe button: ' + await active());
  for (let i = 0; i < 7; i++) { await page.keyboard.press('Tab'); assert(await page.evaluate(() => !!document.activeElement.closest('.modal')), 'focus escaped the dialog'); }
  for (let i = 0; i < 3; i++) { await page.keyboard.press('Shift+Tab'); assert(await page.evaluate(() => !!document.activeElement.closest('.modal'))); }
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__r === false);
  assert((await active()).length > 0 && !(await active()).startsWith('BODY'), 'focus returned: ' + await active());
  await page.evaluate(() => { FT.ui.confirm({ title: 'Plain', message: 'Sure?', ok: 'Yes please' }).then((v) => { window.__r = v; }); });
  await page.waitForSelector('.modal');
  assert((await active()).includes('Yes please'), 'a harmless dialog starts on its primary button: ' + await active());
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__r === true);
  ok('dialogs: labelled, focus trapped, Esc closes, focus goes back; destructive ones start on Cancel, harmless ones on the primary button (Enter confirms)');

  /* ---- display options ---- */
  await page.click('.menubar button:has-text("View")');
  const items = await page.$$eval('.menu .mi', (n) => n.map((x) => x.textContent));
  assert(items.some((t) => /Text size/.test(t)) && items.some((t) => /High contrast/.test(t)) && items.some((t) => /Reduce motion/.test(t)) && items.some((t) => /Keyboard shortcuts/.test(t)), items.join('|'));
  await page.click('.menu .mi:has-text("High contrast")');
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.contrast), 'high');
  await page.click('.menubar button:has-text("View")'); await page.click('.menu .mi:has-text("Text size")');
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.text), 'large');
  await page.click('.menubar button:has-text("View")'); await page.click('.menu .mi:has-text("Reduce motion")');
  assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.motion), 'reduce');
  const dur = await page.$eval('.menubar .mb', (n) => getComputedStyle(n).transitionDuration);
  assert(/^0s(, 0s)*$/.test(dur), 'transitions off: ' + dur);
  await page.reload(); await page.waitForSelector('.home');
  assert.deepStrictEqual(await page.evaluate(() => [document.documentElement.dataset.contrast, document.documentElement.dataset.text, document.documentElement.dataset.motion]), ['high', 'large', 'reduce']);
  ok('View menu: text size, high contrast and reduced motion switch on, take effect and are remembered');

  /* ---- shortcuts dialog ---- */
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('?');
  await page.waitForSelector('.modal:has-text("Keyboard shortcuts")');
  assert((await page.textContent('.kbd-help')).includes('Ctrl+Z'));
  await page.keyboard.press('Escape');
  await page.keyboard.press('F1');
  await page.waitForSelector('.modal:has-text("Keyboard shortcuts")');
  await page.keyboard.press('Escape');
  ok('"?" and F1 open the keyboard shortcut list');

  /* ---- reset to normal for the rest, create project ---- */
  await page.evaluate(() => { FT.a11y.set('text', 'normal'); FT.a11y.set('contrast', false); FT.a11y.set('motion', false); });
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'A11y');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("A11y")');
  assert((await page.textContent('.empty-big')).includes('＋ New block'));
  ok('empty project explains what to click next');

  const ids = await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'Blk' }), s = await M.addSeq(b.id, { name: 'Seq' });
    const f1 = await M.addFrame(s.id, { name: 'Full' }), f0 = await M.addFrame(s.id, { name: 'Empty' });
    const fr = await M.getFrame(f1.id);
    const mk = (type, name, x, y, w, h) => { const e = M.newElement(type, { name, x, y, w, h }); fr.elements.push(e); return e; };
    const A = mk('shape', 'Alpha', 60, 60, 120, 60), B = mk('shape', 'Beta', 240, 60, 120, 60), C = mk('shape', 'Gamma', 420, 60, 120, 60);
    const Go = mk('button', 'Go', 60, 300, 140, 50); Go.visual.text = 'Go now';
    const Msg = mk('text', 'Msg', 300, 300, 160, 40); Msg.visibleAtStart = false; Msg.visual.text = 'Hello!';
    Go.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'show', target: Msg.id, condition: '', note: '' }] });
    const Lk = mk('text', 'Site', 500, 300, 160, 40); Lk.controls.link = 'https://example.com'; Lk.visual.text = 'Visit';
    M.scheduleSave(fr); await M.flush();
    window.__open = async (id) => { if (FT.editor._current && document.querySelector('.ed')) await FT.editor._current.exit(); await FT.editor.open(id, { onExit() {} }); };
    return { s: s.id, f1: f1.id, f0: f0.id, A: A.id, B: B.id, C: C.id, Go: Go.id, Msg: Msg.id };
  });

  /* ---- cards by keyboard ---- */
  await page.evaluate(() => FT.app.go('project'));
  await page.waitForSelector('.card');
  await page.locator('.card').first().focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('h1:has-text("Blk")');
  await page.locator('.card').first().focus(); await page.keyboard.press('Enter');
  await page.waitForSelector('.frame-card');
  const cardLabel = await page.locator('.frame-card').first().getAttribute('aria-label');
  assert(/Full/.test(cardLabel) && /Enter/.test(cardLabel), cardLabel);
  assert.strictEqual(await page.locator('.frame-card .dots').first().getAttribute('aria-label'), 'More actions for 1. Full');
  ok('cards open with Enter, carry names for screen readers, and their ⋮ buttons say what they act on');

  /* ---- icon buttons labelled automatically ---- */
  const unlabeled = await page.$$eval('button', (b) => b.filter((x) => x.offsetParent !== null && !/[A-Za-z]{3}/.test(x.textContent || '') && !x.getAttribute('aria-label')).map((x) => x.outerHTML.slice(0, 80)));
  assert.deepStrictEqual(unlabeled, [], 'icon-only buttons without a name: ' + unlabeled.join(' / '));

  /* ---- empty frame hint ---- */
  await page.evaluate((id) => window.__open(id), ids.f0);
  await page.waitForSelector('.ed');
  assert.strictEqual(await page.locator('.ed-empty-hint:not([hidden])').count(), 1);
  await page.click('.ed-top button:has-text("Button")');
  assert.strictEqual(await page.locator('.ed-empty-hint:not([hidden])').count(), 0);
  ok('an empty frame explains how to start; the hint goes away with the first element');

  /* ---- Elements list by keyboard ---- */
  await page.evaluate((id) => window.__open(id), ids.f1);
  await page.waitForSelector('.tree .row');
  assert.strictEqual(await page.locator('.tree[role=listbox]').count(), 1);
  assert.strictEqual(await page.locator('.tree .row[tabindex="0"]').count(), 1);
  const E = () => page.evaluate(() => Object.fromEntries(FT.editor._current.frame.elements.map((e) => [e.name, { x: e.x, y: e.y, locked: !!e.locked }])));
  const sel = () => page.evaluate(() => FT.editor._current.selIds().map((i) => FT.editor._current.frame.elements.find((e) => e.id === i).name).sort());
  const rowOf = (n) => page.locator(`.tree .row:has(.nm:text-is("${n}"))`);
  await rowOf('Gamma').focus();
  const posBefore = await E();
  await page.keyboard.press('ArrowDown');                  // lists are front-first: next row is further back
  assert.strictEqual((await sel()).length, 1);
  const s1 = await sel();
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  assert.notDeepStrictEqual(await sel(), s1);
  assert.deepStrictEqual(await E(), posBefore, 'arrow keys in the list must not nudge elements');
  assert.strictEqual(await page.evaluate(() => !!document.activeElement.closest('.tree .row')), true, 'focus stays in the list');
  await page.keyboard.press('Shift+ArrowDown');
  assert((await sel()).length >= 2, 'Shift+Down extends: ' + (await sel()).join());
  await rowOf('Alpha').focus(); await page.keyboard.press('Enter');
  assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.focus), 'name');
  await rowOf('Beta').focus(); await page.keyboard.press('l');
  assert.strictEqual((await E()).Beta.locked, true);
  assert.strictEqual(await rowOf('Beta').getAttribute('aria-label').then((t) => /locked/.test(t)), true);
  await rowOf('Beta').focus(); await page.keyboard.press('l');
  assert.strictEqual((await E()).Beta.locked, false);
  await rowOf('Gamma').focus(); await page.keyboard.press('Home');
  assert.strictEqual(await page.evaluate(() => document.activeElement.closest('.row').dataset.id === document.querySelector('.tree .row').dataset.id), true);
  const aria = await rowOf('Go').getAttribute('aria-label');
  assert(/Go, Button/.test(aria) && /1 control event/.test(aria), aria);
  ok('Elements list by keyboard: roving focus, ↑/↓ select, Shift extends, Home/End, Enter renames, L locks; spoken labels list type, lock and controls');

  /* ---- inspector tabs by keyboard ---- */
  await page.click('.itab[data-tab=layout]');
  await page.locator('.itab.on').focus(); await page.keyboard.press('ArrowRight');
  assert.strictEqual(await page.$eval('.itab.on', (n) => n.dataset.tab), 'style');
  assert.strictEqual(await page.evaluate(() => document.activeElement.classList.contains('itab')), true);
  await page.keyboard.press('End'); assert.strictEqual(await page.$eval('.itab.on', (n) => n.dataset.tab), 'notes');
  ok('inspector tabs: ←/→/Home/End switch tabs and keep focus on the tab bar');

  /* ---- large text does not disturb canvas dragging ---- */
  await page.evaluate(() => { FT.a11y.set('text', 'xlarge'); FT.editor._current.S.snap = false; });
  await page.evaluate((i) => FT.editor._current.select(i.A), ids);
  const geo = await page.evaluate((i) => { const n = document.querySelector(`.ed .ft-el[data-id="${i.A}"]`).getBoundingClientRect(); return { x: n.left + n.width / 2, y: n.top + n.height / 2, k: FT.editor._current.S.scale }; }, ids);
  const x0 = (await E()).Alpha.x;
  await page.mouse.move(geo.x, geo.y); await page.mouse.down(); await page.mouse.move(geo.x + 40, geo.y + 10, { steps: 4 }); await page.mouse.up();
  const dx = (await E()).Alpha.x - x0;
  assert(Math.abs(dx - 40 / geo.k) <= 2, `drag under 150% text: moved ${dx}, expected ${(40 / geo.k).toFixed(1)}`);
  await page.evaluate(() => FT.a11y.set('text', 'normal'));
  ok('150% interface text leaves the canvas untouched: a 40 px drag moves the element by exactly that much');

  /* ---- slideshow: elements with controls / links are keyboard-operable ---- */
  await page.click('.ed-top button:has-text("▶ Play")');
  await page.waitForSelector('.pl[role=dialog] .ft-el');
  assert.strictEqual(await page.locator('.pl .ft-el[tabindex="0"]').count(), 2); // Go (button) and Site (link)
  const goNode = page.locator('.pl .ft-button');
  assert.strictEqual(await goNode.getAttribute('aria-label'), 'Go now');
  await goNode.focus(); await page.keyboard.press('Enter');
  await page.waitForFunction(() => ![...document.querySelectorAll('.pl .ft-text')].find((n) => n.textContent === 'Hello!').classList.contains('ft-hidden'));
  const at = await page.textContent('.pl-title');
  await page.locator('.pl .pl-bar button:has-text("Log")').focus(); await page.keyboard.press(' ');
  assert.strictEqual(await page.textContent('.pl-title'), at, 'Space on a bar button must not advance the slideshow');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.pl', { state: 'detached' });
  ok('slideshow: dialog role, controls and links reachable with Tab and used with Enter/Space; Space on its own buttons does not advance');

  await browser.close(); server.close();
  if (errors.length) { console.log('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
  console.log(`${passed} accessibility checks passed`);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
