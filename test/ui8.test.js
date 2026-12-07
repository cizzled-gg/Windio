/* Run: node test/ui8.test.js — part A: variables, conditions (when), {{name}} text, goBack, playAnim, key/long-press/right-click triggers, variables dialog, export text. */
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
  const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text()); });
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { value: undefined });
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('proj-v', { create: true });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…');
  await page.fill('.modal input[type=text]', 'Vars');
  await page.click('.modal button:has-text("Create project")');
  await page.waitForSelector('h1:has-text("Vars")');

  /* ---- variables dialog (UI) ---- */
  await page.click('button:has-text("Variables…")');
  await page.click('.modal button:has-text("Add variable")');
  await page.locator('.var-row input').nth(0).fill('score'); await page.locator('.var-row input').nth(1).fill('0'); await page.locator('.var-row input').nth(2).fill('points so far');
  await page.click('.modal button:has-text("Add variable")');
  await page.locator('.var-row:not(.head)').nth(1).locator('input').nth(0).fill('loggedIn'); await page.locator('.var-row:not(.head)').nth(1).locator('input').nth(1).fill('false');
  await page.click('.modal button:has-text("Save")');
  await page.waitForFunction(() => FT.model.variables().length === 2);
  assert.deepStrictEqual(await page.evaluate(() => FT.model.variables().map((v) => v.name + '=' + v.initial)), ['score=0', 'loggedIn=false']);
  ok('variables dialog saves names, initial values and notes');
  await page.click('button:has-text("Variables…")');
  await page.click('.modal button:has-text("Add variable")');
  await page.locator('.var-row:not(.head)').nth(2).locator('input').nth(0).fill('score');
  await page.click('.modal button:has-text("Save")');
  await page.waitForSelector('.toast.error >> text=unique');
  await page.click('.modal button.x');
  ok('duplicate variable names are refused');

  /* ---- build frames with behaviours ---- */
  const ids = await page.evaluate(async () => {
    const M = FT.model;
    const b = await M.addBlock({ name: 'B' }), s = await M.addSeq(b.id, { name: 'S' });
    const f1 = await M.addFrame(s.id, { name: 'Home' }), f2 = await M.addFrame(s.id, { name: 'Next' });
    const a = await M.getFrame(f1.id), c = await M.getFrame(f2.id);
    const mk = (t, name, x, y, w = 200, h = 50) => M.newElement(t, { name, x, y, w, h });
    const act = (type, p) => Object.assign({ id: FT.uid('ac'), type }, p);
    const ev = (trigger, actions, extra) => Object.assign({ id: FT.uid('ev'), trigger, actions }, extra);
    const score = mk('text', 'Score', 20, 20); score.visual.text = 'Score: {{score}}';
    const add = mk('button', 'Add', 20, 100); add.visual.text = 'add 5';
    add.controls.events.push(ev('onClick', [act('setVar', { variable: 'score', op: 'add', value: '5' })]));
    const gate = mk('button', 'Gate', 20, 180); gate.visual.text = 'gate';
    gate.controls.events.push(ev('onClick', [
      act('setVar', { variable: 'loggedIn', op: 'set', value: 'true', when: { var: 'score', op: '>', value: '9' } }),
      act('show', { target: null }),
    ]));
    const flag = mk('text', 'Flag', 20, 260); flag.visual.text = 'in:{{loggedIn}}';
    const rc = mk('button', 'RightClick', 300, 100); rc.visual.text = 'rc';
    rc.controls.events.push(ev('onRightClick', [act('setVar', { variable: 'score', op: 'set', value: '100' })]));
    const lp = mk('button', 'LongPress', 300, 180); lp.visual.text = 'lp';
    lp.controls.events.push(ev('onLongPress', [act('setVar', { variable: 'score', op: 'set', value: '200' })]));
    const tb = mk('textbox', 'Box', 300, 260);
    tb.controls.events.push(ev('onKeyPress', [act('setVar', { variable: 'score', op: 'set', value: '300' })], { key: 'x' }));
    const pulse = mk('shape', 'Pulse', 600, 100, 80, 80);
    const pl = mk('button', 'PlayAnim', 600, 220); pl.visual.text = 'anim';
    pl.controls.events.push(ev('onClick', [act('playAnim', { target: pulse.id, kind: 'pulse' })]));
    const nxt = mk('button', 'ToNext', 600, 300); nxt.visual.text = 'next';
    nxt.controls.events.push(ev('onClick', [act('gotoFrame', { frameId: f2.id })]));
    a.elements.push(score, add, gate, flag, rc, lp, tb, pulse, pl, nxt);
    a.events.push(ev('onKeyPress', [act('setVar', { variable: 'score', op: 'set', value: '7' })], { key: 'k' }));
    const back = mk('button', 'Back', 20, 100); back.visual.text = 'back';
    back.controls.events.push(ev('onClick', [act('goBack', {})]));
    const sc2 = mk('text', 'Score2', 20, 20); sc2.visual.text = 'Now {{score}}';
    c.elements.push(back, sc2);
    M.scheduleSave(a); M.scheduleSave(c); await M.flush();
    return { s: s.id, f1: f1.id, f2: f2.id, pulse: pulse.id };
  });
  await page.evaluate((s) => FT.views.play('sequence', [s]), ids.s);
  await page.waitForSelector('.pl .ft-el:has-text("Score: 0")');
  const el = (name) => page.locator('.pl .ft-el', { hasText: name }).first();
  const vars = () => page.evaluate(() => FT.player._last.S.vars);
  assert.strictEqual((await vars()).score, 0); assert.strictEqual((await vars()).loggedIn, false);
  ok('player starts with the initial variable values (typed)');
  await el('add 5').click();
  await page.waitForSelector('.pl .ft-el:has-text("Score: 5")');
  ok('{{score}} text updates after a Set variable (add) action');
  await el('gate').click();
  await page.waitForSelector('.pl .ft-el:has-text("in:false")');
  assert.strictEqual((await vars()).loggedIn, false);
  ok('an action whose condition fails is skipped (score 5 is not > 9)');
  await el('add 5').click(); await el('add 5').click();
  await page.waitForSelector('.pl .ft-el:has-text("Score: 15")');
  await el('gate').click();
  await page.waitForSelector('.pl .ft-el:has-text("in:true")');
  ok('the same action runs once the condition holds (score 15 > 9)');
  await page.locator('.pl .ft-el', { hasText: 'rc' }).first().click({ button: 'right' });
  await page.waitForSelector('.pl .ft-el:has-text("Score: 100")');
  ok('On right click trigger fires');
  const lp = await page.locator('.pl .ft-el', { hasText: 'lp' }).first().boundingBox();
  await page.mouse.move(lp.x + 10, lp.y + 10); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.up();
  await page.waitForSelector('.pl .ft-el:has-text("Score: 200")');
  ok('On long press trigger fires after holding');
  await page.locator('.pl .ft-el input').first().click(); await page.keyboard.press('y');
  assert.strictEqual((await vars()).score, 200);
  await page.keyboard.press('x');
  await page.waitForSelector('.pl .ft-el:has-text("Score: 300")');
  ok('text-box key trigger fires only for its key');
  await page.locator('.pl .ft-el', { hasText: 'anim' }).first().click();
  await page.waitForSelector('.pl .k-anim', { state: 'attached' });
  assert(/play .*on "Pulse"/i.test(await page.locator('.pl .k-anim').last().textContent()));
  ok('Play animation action runs (logged)');
  await page.locator('.pl').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.mouse.click(5, 5);
  await page.keyboard.press('k');
  await page.waitForSelector('.pl .ft-el:has-text("Score: 7")');
  ok('frame-level key event fires anywhere in the frame');
  await el('next').click();
  await page.waitForSelector('.pl .ft-el:has-text("Now 7")');
  ok('variables persist across frames');
  await el('back').click();
  await page.waitForSelector('.pl .ft-el:has-text("Score: 7")');
  ok('Go back returns to the previous frame');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.pl', { state: 'detached' });

  /* ---- editor UI for when-conditions & new actions ---- */
  await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f1);
  await page.waitForSelector('.ed .ft-el');
  await page.evaluate(() => { const E = FT.editor._current; const el = E.frame.elements.find((e) => e.name === 'Gate'); E.select(el.id); });
  await page.click('.itab[data-tab=controls]');
  await page.waitForSelector('.insp-in .when');
  const whenTxt = await page.locator('.insp-in .when').first().innerText();
  assert(/score/.test(whenTxt) || (await page.locator('.insp-in .when select').count()) > 0, whenTxt);
  ok('inspector shows the “only if variable…” row for actions');
  await page.screenshot({ path: path.join(shots, 'partA-editor.png') });
  await page.evaluate(async () => { await FT.editor._current.exit(); });

  /* ---- export text ---- */
  const md = await page.evaluate(async (s) => (await FT.exporter.build({ kind: 'sequence', ids: [s] }, { includeGuide: false })).text, ids.s);
  assert(/## Variables/.test(md) && /\*\*score\*\* = 0 — points so far/.test(md), md.slice(0, 400));
  assert(/only if/i.test(md) && /On right click/i.test(md) && /On long press/i.test(md) && /go back/i.test(md) && /play/i.test(md), 'behaviour lines missing');
  ok('AI export lists variables, conditions and the new triggers/actions');
  // standalone slideshow honours variables too
  const sa = await page.evaluate(async (s) => { const r = await FT.standalone.build({ kind: 'sequence', ids: [s] }); return { html: r.html.length, vars: /"score"/.test(r.html) }; }, ids.s);
  assert(sa.vars, 'variables embedded'); ok('standalone slideshow embeds the project variables');
  assert.deepStrictEqual(errors, []);
  console.log(`${passed} checks passed`);
  await browser.close(); server.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
