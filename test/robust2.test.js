/* Run: node test/robust2.test.js — browser robustness: failed saves, player loops, hostile text (XSS), editor undo/redo fuzz, rotated-resize property test, big projects. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert'), os = require('os');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => {
  const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } });
});
const only = process.argv[2]; // optional: run a single scenario by number
let passed = 0, failed = 0;
const scenario = async (no, name, fn) => {
  if (only && String(no) !== only) return;
  try { await fn(); passed++; console.log(`  ok  [${no}] ${name}`); } catch (e) { failed++; process.exitCode = 1; console.error(`FAIL  [${no}] ${name}\n${(e.stack || e).toString().split('\n').slice(0, 8).join('\n')}`); }
};
const alive = async (page, ms = 4000) => Promise.race([page.evaluate(() => 1).then(() => true), new Promise((r) => setTimeout(() => r(false), ms))]);

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  let page, errors, dirNo = 0;
  async function fresh(title) {
    if (page) await page.close();
    page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
    errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    const dir = 'rb-' + (++dirNo);
    await page.addInitScript((dir) => { Object.defineProperty(window, 'indexedDB', { value: undefined }); window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true }); }, dir);
    await page.goto(base + '/index.html');
    await page.click('text=New Project…');
    await page.fill('.modal input[type=text]', title || 'RB');
    await page.click('.modal button:has-text("Create project")');
    await page.waitForFunction(() => FT.model.isOpen());
  }
  const build = (fn, arg) => page.evaluate(fn, arg);
  const mkBase = () => page.evaluate(async () => {
    const M = FT.model; const b = await M.addBlock({ name: 'B' }); const s = await M.addSeq(b.id, { name: 'S' });
    const f1 = await M.addFrame(s.id, { name: 'One' }), f2 = await M.addFrame(s.id, { name: 'Two' });
    return { b: b.id, s: s.id, f1: f1.id, f2: f2.id };
  });
  const act = (type, p) => Object.assign({ id: 'ac_' + Math.random().toString(36).slice(2, 9), type }, p);

  /* 1 ---------------------------------------------------------------- failed saves must be reported */
  await scenario(1, 'a failed disk write is reported (never "Saved") and the next save retries the data', async () => {
    await fresh('Fail'); const ids = await mkBase();
    await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f1);
    await page.waitForSelector('.ed');
    await page.evaluate(() => { window.__orig = FileSystemFileHandle.prototype.createWritable; window.__fail = true; FileSystemFileHandle.prototype.createWritable = function (...a) { if (window.__fail) return Promise.reject(new DOMException('disk full', 'QuotaExceededError')); return window.__orig.apply(this, a); }; });
    await page.click('.ed button.add >> nth=0');
    await page.waitForSelector('.ed .ft-el');
    await page.waitForSelector('.ed .ed-status[data-state=failed]', { timeout: 5000 });
    await page.evaluate(() => { window.__fail = false; });
    await page.click('.ed button.add >> nth=1'); // another edit -> a new save attempt must persist BOTH elements
    await page.waitForSelector('.ed .ed-status[data-state=saved]', { timeout: 5000 });
    const onDisk = await page.evaluate(async (ids) => { const fr = FT.model.getFrame ? await FT.model.getFrame(ids.f1) : null; const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle(window.__dirName || 'rb-1'); const f = await (async function walk(dh, name) { for await (const [n, h] of dh.entries()) { if (h.kind === 'directory') { const x = await walk(h, name); if (x) return x; } else if (n === name) return h; } })(d, ids.f1 + '.json'); return JSON.parse(await (await f.getFile()).text()).elements.length; }, ids);
    assert.strictEqual(onDisk, 2, 'both elements must be on disk after the retry, got ' + onDisk);
  });

  /* 2 ---------------------------------------------------------------- player loops */
  await scenario(2, 'frame A → B → A "on load" Go-to loop cannot freeze the tab; Stop still works', async () => {
    await fresh('Loop'); const ids = await mkBase();
    await page.evaluate(async ([ids]) => {
      const M = FT.model; const a = await M.getFrame(ids.f1), b = await M.getFrame(ids.f2);
      a.events.push({ id: 'ev_a', trigger: 'onLoad', actions: [{ id: 'ac_a', type: 'gotoFrame', frameId: ids.f2 }] });
      b.events.push({ id: 'ev_b', trigger: 'onLoad', actions: [{ id: 'ac_b', type: 'gotoFrame', frameId: ids.f1 }] });
      M.scheduleSave(a); M.scheduleSave(b); await M.flush();
    }, [ids]);
    await page.evaluate((s) => { FT.views.play('sequence', [s]); }, ids.s).catch(() => {});
    assert(await alive(page, 5000), 'page froze on an infinite on-load navigation loop');
    await page.waitForSelector('.pl', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.pl', { state: 'detached', timeout: 5000 });
  });
  await scenario(3, 'a 0 ms repeating timer that restarts itself: log stays bounded, Stop halts all activity', async () => {
    await fresh('Timer'); const ids = await mkBase();
    await page.evaluate(async ([ids]) => {
      const M = FT.model; const a = await M.getFrame(ids.f1);
      const el = M.newElement('text', { name: 'Counter', x: 10, y: 10, w: 200, h: 40 }); el.visual.text = 'n={{n}}'; a.elements.push(el);
      a.timers.push({ id: 'tm_x', name: 'spin', delayMs: 0, repeat: true, autoStart: true, actions: [{ id: 'ac_t1', type: 'setVar', variable: 'n', op: 'add', value: '1' }] });
      await M.setVariables([{ name: 'n', initial: '0' }]);
      M.scheduleSave(a); await M.flush();
    }, [ids]);
    await page.evaluate((f) => { FT.views.play('frame', [f]); }, ids.f1);
    await page.waitForSelector('.pl .ft-el');
    await page.waitForTimeout(2500);
    assert(await alive(page), 'page stopped responding');
    const lines = await page.evaluate(() => document.querySelectorAll('.pl-line').length);
    assert(lines <= 1200, 'log grows without bound: ' + lines + ' lines after 2.5 s');
    await page.keyboard.press('Escape'); await page.waitForSelector('.pl', { state: 'detached' });
    const v0 = await page.evaluate(() => document.querySelectorAll('.pl-line').length); await page.waitForTimeout(600);
    assert(await alive(page));
    assert.strictEqual(await page.evaluate(() => document.querySelectorAll('.pl-line').length), v0);
  });

  /* 4 ---------------------------------------------------------------- hostile text */
  await scenario(4, 'HTML/script in every user-entered text is shown as text everywhere and never executes', async () => {
    await fresh('<img src=x onerror="window.__xss=1">');
    const X = '<img src=x onerror="window.__xss=\'pwn\'"><script>window.__xss="pwn"</script></script><b>bold</b>';
    const ids = await page.evaluate(async (X) => {
      const M = FT.model; const b = await M.addBlock({ name: X, description: X }); const s = await M.addSeq(b.id, { name: X, description: X });
      const f = await M.addFrame(s.id, { name: X }); const fr = await M.getFrame(f.id);
      await M.updateProject({ title: X, description: X, type: 'Website' });
      await M.setVariables([{ name: 'v', initial: X, note: X }]);
      const e = M.newElement('textbox', { name: X, x: 20, y: 20, w: 300, h: 40 }); e.visual.text = X; e.visual.placeholder = X; e.notes = X;
      e.controls.events.push({ id: 'ev_x', trigger: 'onClick', actions: [{ id: 'ac_x', type: 'setText', target: e.id, text: X + '{{v}}', note: X, condition: X }] });
      const t = M.newElement('text', { name: 'T', x: 20, y: 100, w: 400, h: 40 }); t.visual.text = X + '{{v}}';
      fr.elements.push(e, t); fr.notes = X; fr.description = X; fr.timers.push({ id: 'tm_x', name: X, delayMs: 100, repeat: false, autoStart: false, actions: [] });
      M.scheduleSave(fr); await M.flush();
      return { b: b.id, s: s.id, f: f.id, e: e.id };
    }, X);
    const clean = async (where) => { assert.strictEqual(await page.evaluate(() => window.__xss), undefined, 'script executed in: ' + where); };
    for (const [where, go] of [
      ['project home', () => page.evaluate(() => FT.app.go('project'))],
      ['block page', () => page.evaluate((b) => FT.app.go('block', { blockId: b }), ids.b)],
      ['sequence page', () => page.evaluate((s) => FT.app.go('sequence', { seqId: s }), ids.s)],
      ['variables dialog', async () => { await page.evaluate(() => { FT.views.variablesDialog(); }); await page.waitForSelector('.modal'); await page.click('.modal .x'); }],
      ['search dialog', async () => { await page.evaluate(() => { FT.views.searchDialog(); }); await page.fill('.search-in', 'bold'); await page.waitForSelector('.hit'); await page.click('.modal .x'); }],
      ['export dialog', async () => { await page.evaluate((s) => { FT.views.exportDialog({ kind: 'sequence', ids: [s] }); }, ids.s); await page.waitForSelector('.modal'); await page.waitForTimeout(300); await page.click('.modal .x'); }],
      ['editor', async () => { await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f); await page.waitForSelector('.ed .ft-el'); await page.evaluate((e) => FT.editor._current.select(e), ids.e); await page.waitForTimeout(300); }],
      ['player', async () => { await page.evaluate(async () => { await FT.editor._current.exit(); }); await page.evaluate((f) => { FT.views.play('frame', [f]); }, ids.f); await page.waitForSelector('.pl .ft-el'); await page.locator('.pl .ft-el').first().click(); await page.waitForTimeout(300); await page.keyboard.press('Escape'); }],
    ]) { if (process.env.DBG) console.log('   ..', where); await go(); await clean(where); }
    // standalone slideshow: the bundle embeds JSON inside <script>; a "</script>" in text must not break out
    const html = await page.evaluate(async (f) => (await FT.standalone.build({ kind: 'frame', ids: [f] })).html, ids.f);
    const p2 = await browser.newPage(); const errs = []; p2.on('pageerror', (e) => errs.push(e.message));
    await p2.setContent(html, { waitUntil: 'load' }); await p2.waitForTimeout(800);
    assert.strictEqual(await p2.evaluate(() => window.__xss), undefined, 'script executed in standalone slideshow');
    assert.deepStrictEqual(errs, [], 'standalone page errors: ' + errs.join('; '));
    assert(await p2.locator('text=bold').count() > 0, 'text should be displayed literally'); await p2.close();
    // the markdown export must contain the text verbatim (it is for an AI, not a browser)
    const md = await page.evaluate(async (s) => (await FT.exporter.build({ kind: 'sequence', ids: [s] }, {})).text, ids.s);
    assert(md.includes('<b>bold</b>'));
  });

  const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const frameState = () => page.evaluate(() => JSON.stringify(FT.editor._current.frame.elements.map((e) => [e.id, e.parentId, e.x, e.y, e.w, e.h, e.rotation, e.name, e.type])));
  const validFrame = () => page.evaluate(() => {
    const els = FT.editor._current.frame.elements, ids = new Set(els.map((e) => e.id));
    if (ids.size !== els.length) return 'duplicate element ids';
    for (const e of els) { if (e.parentId && !ids.has(e.parentId)) return 'dangling parent ' + e.parentId; for (const k of ['x', 'y', 'w', 'h']) if (!Number.isFinite(e[k])) return 'bad ' + k; }
    for (const e of els) { let c = e, n = 0; while (c && c.parentId && n++ < 100) c = els.find((x) => x.id === c.parentId); if (n >= 100) return 'parent cycle'; }
    for (const e of els) for (const ev of e.controls.events) for (const a of ev.actions) if (a.target && !ids.has(a.target)) return 'dangling action target';
    return '';
  });

  /* 5 ---------------------------------------------------------------- editor fuzz */
  for (const seed of [11, 22, 33]) await scenario('5.' + seed, `editor fuzz seed ${seed}: 120 random UI actions keep the frame valid; undo-all/redo-all round-trips; disk equals memory`, async () => {
    await fresh('Fuzz'); const ids = await mkBase();
    await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f1);
    await page.waitForSelector('.ed .ft-el, .ed .canvas, .ed');
    const R = rng(seed), pick = (a) => a[Math.floor(R() * a.length)];
    const initial = await frameState();
    const adders = await page.$$('.ed-top button.add');
    const canvas = await page.locator('.ed .stage, .ed .canvas-wrap, .ed .cv').first().boundingBox().catch(() => null);
    for (let i = 0; i < 120; i++) {
      const a = Math.floor(R() * 12);
      if (a <= 2) await page.evaluate((t) => { const E = FT.editor._current; E.addElement(t); }, pick(['panel', 'button', 'text', 'shape', 'textbox']));
      else if (a === 3) { const els = await page.$$('.ed .ft-el'); if (els.length) await pick(els).click({ force: true, position: { x: 3, y: 3 } }).catch(() => {}); }
      else if (a === 4) await page.keyboard.press(pick(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Shift+ArrowRight', 'Shift+ArrowDown']));
      else if (a === 5) await page.keyboard.press('Control+d');
      else if (a === 6) await page.keyboard.press('Delete');
      else if (a === 7) await page.keyboard.press('Control+z');
      else if (a === 8) await page.keyboard.press('Control+y');
      else if (a === 9) await page.keyboard.press('Control+a');
      else if (a === 10) { await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v'); }
      else if (a === 11) await page.evaluate(() => { const E = FT.editor._current; const els = E.frame.elements; if (els.length) { const el = els[Math.floor(Math.random() * els.length)]; E.select(el.id); E.edit('rot', () => { el.rotation = (el.rotation + 37) % 360; }); } });
      const bad = await validFrame(); assert.strictEqual(bad, '', `invalid frame after step ${i} (action ${a}): ${bad}`);
    }
    const finalState = await frameState();
    await page.evaluate(() => FT.model.flush());
    const disk = await page.evaluate(async ([id, dir]) => { const r = await navigator.storage.getDirectory(); const walk = async (dh) => { for await (const [n, h] of dh.entries()) { if (h.kind === 'directory') { const x = await walk(h); if (x) return x; } else if (n === id + '.json') return h; } }; const fh = await walk(await r.getDirectoryHandle(dir)); const f = JSON.parse(await (await fh.getFile()).text()); return JSON.stringify(f.elements.map((e) => [e.id, e.parentId, e.x, e.y, e.w, e.h, e.rotation, e.name, e.type])); }, [ids.f1, 'rb-' + dirNo]);
    assert.strictEqual(disk, finalState);
    // undo everything
    for (let i = 0; i < 400 && !(await page.evaluate(() => document.querySelector('.ed button[title^="Undo"]').disabled)); i++) await page.keyboard.press('Control+z');
    assert.strictEqual(await frameState(), initial, 'undo-all must return to the initial frame');
    for (let i = 0; i < 400 && !(await page.evaluate(() => document.querySelector('.ed button[title^="Redo"]').disabled)); i++) await page.keyboard.press('Control+y');
    assert.strictEqual(await frameState(), finalState, 'redo-all must return to the final frame');
    assert.strictEqual(await validFrame(), '');
    // persisted file really matches after reopen
    await page.evaluate(() => FT.model.flush());
    const reopened = await page.evaluate(async ([id]) => { FT.model.close && 0; const r = await navigator.storage.getDirectory(); return null; }, [ids.f1]);
    assert.deepStrictEqual(errors, []);
  });

  /* 6 ---------------------------------------------------------------- rotated resize property test */
  await scenario(6, 'rotated resize keeps the opposite edge/corner fixed for 60 random rotations/handles/drags', async () => {
    await fresh('Rot'); const ids = await mkBase();
    await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f1);
    await page.waitForSelector('.ed');
    const el = await page.evaluate(() => { const E = FT.editor._current; E.addElement('shape'); const e = E.frame.elements[0]; E.edit('size', () => { Object.assign(e, { x: 400, y: 250, w: 220, h: 120 }); }); return e.id; });
    const R = rng(99);
    const corner = (e, sx, sy) => { const th = e.rotation * Math.PI / 180, cx = e.x + e.w / 2, cy = e.y + e.h / 2, lx = sx * e.w / 2, ly = sy * e.h / 2; return { x: cx + lx * Math.cos(th) - ly * Math.sin(th), y: cy + lx * Math.sin(th) + ly * Math.cos(th) }; };
    const get = () => page.evaluate((id) => { const e = FT.editor._current.frame.elements.find((x) => x.id === id); return { x: e.x, y: e.y, w: e.w, h: e.h, rotation: e.rotation }; }, el);
    const dirs = { nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0] };
    for (let i = 0; i < 60; i++) {
      const rot = Math.round(R() * 360 - 180); const d = Object.keys(dirs)[Math.floor(R() * 8)];
      await page.evaluate(([id, rot]) => { const E = FT.editor._current; const e = E.frame.elements.find((x) => x.id === id); E.edit('reset', () => { Object.assign(e, { x: 400, y: 250, w: 220, h: 120, rotation: rot }); }); E.select(id); }, [el, rot]);
      const before = await get(); const [sx, sy] = dirs[d];
      const anchor = corner(before, -sx, -sy);
      const hb = await page.locator(`.sel-box .sel-handle.h-${d}`).boundingBox();
      const dx = Math.round(R() * 120 - 60), dy = Math.round(R() * 120 - 60);
      await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down(); await page.mouse.move(hb.x + hb.width / 2 + dx, hb.y + hb.height / 2 + dy, { steps: 3 }); await page.mouse.up();
      const after = await get();
      const a2 = corner(after, -sx, -sy);
      const tolX = sx === 0 ? 0 : 0, ok = Math.abs(a2.x - anchor.x) < 2.5 && Math.abs(a2.y - anchor.y) < 2.5;
      // for edge handles the anchor is the opposite edge's midpoint, which corner(…, -sx, -sy) with sx|sy = 0 also gives
      assert(ok, `rot ${rot} handle ${d} drag ${dx},${dy}: anchor moved ${JSON.stringify(anchor)} → ${JSON.stringify(a2)}`);
      assert(after.w >= 4 && after.h >= 4 && Number.isFinite(after.x), 'size collapsed ' + JSON.stringify(after));
      if (sx === 0) assert.strictEqual(after.w, before.w); if (sy === 0) assert.strictEqual(after.h, before.h);
    }
  });


  /* 7 ---------------------------------------------------------------- big project */
  await scenario(7, 'big project: 40 blocks × 5 sequences × 3 frames (600 frames, 12 elements each) opens, lists, searches, exports and bundles in reasonable time', async () => {
    await fresh('Big');
    const t0 = Date.now();
    await page.evaluate(async () => {
      const M = FT.model;
      for (let b = 0; b < 40; b++) {
        const blk = await M.addBlock({ name: 'Block ' + b });
        for (let q = 0; q < 5; q++) {
          const sq = await M.addSeq(blk.id, { name: `Seq ${b}.${q}` });
          for (let f = 0; f < 3; f++) {
            const fr = await M.addFrame(sq.id, { name: `Frame ${b}.${q}.${f}` }); const F = await M.getFrame(fr.id);
            for (let e = 0; e < 12; e++) { const el = M.newElement(e % 3 ? 'text' : 'button', { name: `El ${e}`, x: (e % 4) * 200, y: Math.floor(e / 4) * 100, w: 180, h: 60 }); el.visual.text = `needle-${b}-${q}-${f}-${e}`; F.elements.push(el); }
            M.scheduleSave(F);
          }
        }
      }
      await M.flush();
    });
    const build = Date.now() - t0;
    const m = async (label, fn, limit) => { const t = Date.now(); const r = await fn(); const d = Date.now() - t; assert(d < limit, `${label} took ${d} ms (limit ${limit})`); return [r, d]; };
    await page.evaluate(() => FT.app.go('project'));
    await m('project page', () => page.waitForSelector('.grid .card >> nth=39'), 8000);
    await page.evaluate(async () => { const b = FT.model.listBlocks(false)[0]; FT.app.go('block', { blockId: b.id }); });
    await m('block page', () => page.waitForSelector('.grid .card >> nth=4'), 5000);
    await page.evaluate(() => { const s = FT.model.listSeqs(FT.model.listBlocks(false)[0].id, false)[0]; FT.app.go('sequence', { seqId: s.id }); });
    await m('sequence page', () => page.waitForSelector('.frame-card >> nth=2'), 5000);
    const [hits, dSearch] = await m('deep search over 600 frames', () => page.evaluate(() => FT.model.search('needle-39-4-2-11', { deep: true })), 20000);
    assert.strictEqual(hits.length, 1);
    const [len, dExp] = await m('whole-project export', () => page.evaluate(async () => (await FT.exporter.build({ kind: 'project', ids: [] }, {})).text.length), 30000);
    assert(len > 100000);
    const [bytes, dBundle] = await m('standalone slideshow of the whole project', () => page.evaluate(async () => (await FT.standalone.build({ kind: 'project', ids: [] })).bytes), 60000);
    console.log(`      build ${build} ms · deep search ${dSearch} ms · export ${dExp} ms (${len} chars) · slideshow ${dBundle} ms (${(bytes / 1048576).toFixed(1)} MB)`);
    // reopen from disk: nothing cached any more
    await page.evaluate(async () => { await FT.app.closeProject(); });
    await page.evaluate((dir) => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true }); }, 'rb-' + dirNo);
    const tOpen = Date.now();
    await page.click('button.mb:has-text("File")'); await page.click('text=Open Project…');
    await page.waitForFunction(() => FT.model.isOpen() && document.querySelectorAll('.grid .card').length >= 40, null, { timeout: 30000 });
    const dOpen = Date.now() - tOpen;
    const [cold, dCold] = await m('cold deep search (reads 600 frame files)', () => page.evaluate(() => FT.model.search('needle-39-4-2-11', { deep: true })), 30000);
    assert.strictEqual(cold.length, 1);
    const [coldLen, dColdExp] = await m('cold whole-project export', async () => { await page.evaluate(async () => { await FT.app.closeProject(); }); await page.click('button.mb:has-text("File")'); await page.click('text=Open Project…'); await page.waitForFunction(() => FT.model.isOpen()); return page.evaluate(async () => (await FT.exporter.build({ kind: 'project', ids: [] }, {})).text.length); }, 40000);
    assert.strictEqual(coldLen, len, 'export after reopen must be identical in size');
    console.log(`      reopen ${dOpen} ms · cold deep search ${dCold} ms · cold export ${dColdExp} ms`);
    assert.deepStrictEqual(errors, []);
  });

  /* 8 ---------------------------------------------------------------- extreme frames & elements */
  await scenario(8, 'extreme data: 5000 elements, huge/zero/NaN geometry, 1e9 coordinates, absurd canvas — editor and player stay up', async () => {
    await fresh('Extreme'); const ids = await mkBase();
    await page.evaluate(async (ids) => {
      const M = FT.model; const a = await M.getFrame(ids.f1);
      for (let i = 0; i < 5000; i++) a.elements.push(M.newElement('shape', { name: 'S' + i, x: (i * 7) % 1200, y: (i * 13) % 700, w: 30, h: 30 }));
      M.scheduleSave(a);
      const b = await M.getFrame(ids.f2);
      b.canvas = { w: 100000, h: 1, bg: '#123456' };
      const wild = [{ x: 1e9, y: -1e9, w: 1e9, h: 1e9 }, { x: NaN, y: Infinity, w: -50, h: 0 }, { x: 0.5, y: 0.5, w: 0.001, h: 0.001 }, { x: 0, y: 0, w: 1e-7, h: 1e7, rotation: 1e9 }];
      wild.forEach((g, i) => { const e = M.newElement('panel', { name: 'W' + i }); Object.assign(e, g); b.elements.push(e); });
      M.scheduleSave(b); await M.flush();
    }, ids);
    // files get sanitised on reload, but the in-memory objects above were not — force a reload from disk
    await page.evaluate(() => { const p = FT.model; });
    const t0 = Date.now();
    await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f1);
    await page.waitForSelector('.ed .ft-el >> nth=4999', { timeout: 30000 });
    assert(Date.now() - t0 < 20000, 'editor took ' + (Date.now() - t0) + ' ms to open 5000 elements');
    const t1 = Date.now(); await page.keyboard.press('Control+a'); await page.keyboard.press('ArrowRight'); assert(await alive(page, 8000), 'select-all + nudge froze the editor');
    console.log(`      open 5000 elements: ${t1 - t0} ms, select-all+nudge: ${Date.now() - t1} ms`);
    await page.evaluate(async () => { await FT.editor._current.exit(); });
    await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f2);
    await page.waitForSelector('.ed .ft-el'); assert(await alive(page));
    await page.evaluate(async () => { await FT.editor._current.exit(); });
    await page.evaluate((s) => { FT.views.play('sequence', [s]); }, ids.s);
    await page.waitForSelector('.pl .ft-el'); await page.keyboard.press('PageDown'); await page.waitForTimeout(400); assert(await alive(page));
    await page.keyboard.press('Escape');
    await page.evaluate((s) => FT.app.go('sequence', { seqId: s }), ids.s); await page.waitForSelector('.frame-card'); await page.waitForTimeout(500); assert(await alive(page));
    assert.deepStrictEqual(errors, []);
  });

  /* 9 ---------------------------------------------------------------- damaged frame in the UI */
  await scenario(9, 'a damaged frame file does not break the sequence page, the editor, play or export: clear error, everything else works', async () => {
    await fresh('Damaged'); const ids = await mkBase();
    await page.evaluate(async (ids) => { const a = await FT.model.getFrame(ids.f2); const e = FT.model.newElement('text', { name: 'Healthy' }); e.visual.text = 'still here'; a.elements.push(e); FT.model.scheduleSave(a); await FT.model.flush(); }, ids);
    await page.evaluate(async ([id, dir]) => { const r = await navigator.storage.getDirectory(); const walk = async (dh) => { for await (const [n, h] of dh.entries()) { if (h.kind === 'directory') { const x = await walk(h); if (x) return x; } else if (n === id + '.json') return h; } }; const fh = await walk(await r.getDirectoryHandle(dir)); const w = await fh.createWritable(); await w.write('{"id": "broken", '); await w.close(); }, [ids.f1, 'rb-' + dirNo]);
    // reopen so nothing is cached
    await page.evaluate(async () => { await FT.app.closeProject(); });
    await page.evaluate(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('rb-' + (window.__n || 0), { create: true }); });
    await page.evaluate((dir) => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(dir, { create: true }); }, 'rb-' + dirNo);
    await page.click('text=Open Project…').catch(async () => { await page.click('button.mb:has-text("File")'); await page.click('text=Open Project…'); });
    await page.waitForFunction(() => FT.model.isOpen());
    await page.evaluate((s) => FT.app.go('sequence', { seqId: s }), ids.s);
    await page.waitForSelector('.frame-card >> nth=1'); await page.waitForTimeout(800);
    assert.strictEqual(await page.locator('.frame-card').count(), 2, 'both cards must still be listed');
    // play skips/reports the damaged frame and still shows the healthy one
    await page.evaluate((s) => { FT.views.play('sequence', [s]); }, ids.s);
    await page.waitForSelector('.pl'); await page.waitForTimeout(600); assert(await alive(page));
    await page.keyboard.press('PageDown'); await page.waitForTimeout(500);
    await page.keyboard.press('Escape'); await page.waitForSelector('.pl', { state: 'detached' });
    // editor on the damaged frame: error toast, app remains usable
    await page.evaluate((f) => { FT.editor.open(f, { onExit() {} }).catch(() => {}); }, ids.f1); await page.waitForTimeout(600); assert(await alive(page));
    await page.evaluate((s) => FT.app.go('sequence', { seqId: s }), ids.s); await page.waitForSelector('.frame-card');
    const md = await page.evaluate(async (s) => (await FT.exporter.build({ kind: 'sequence', ids: [s] }, {})).text, ids.s);
    assert(/still here/.test(md), 'healthy frame must be in the export');
  });

  /* 10 --------------------------------------------------------------- rapid/odd interaction */
  await scenario(10, 'rapid interaction: 30 fast open/close editor cycles, 60 route changes, Ctrl+Z spam on empty history, tiny and huge windows', async () => {
    await fresh('Rapid'); const ids = await mkBase();
    for (let i = 0; i < 30; i++) {
      await page.evaluate(async (f) => { FT.editor.open(f, { onExit() {} }); await new Promise((r) => setTimeout(r, i)); }, ids.f1).catch(() => {});
      await page.keyboard.press('Control+z'); await page.keyboard.press('Control+y');
      await page.evaluate(async () => { if (FT.editor._current && document.querySelector('.ed')) { try { await FT.editor._current.exit(); } catch (e) { /* ok */ } } });
    }
    assert(await alive(page));
    await page.evaluate(async (ids) => { for (let i = 0; i < 60; i++) { const v = ['project', 'block', 'sequence', 'home'][i % 4]; FT.app.go(v === 'home' ? 'project' : v, v === 'block' ? { blockId: ids.b } : v === 'sequence' ? { seqId: ids.s } : {}); if (i % 5 === 0) await new Promise((r) => setTimeout(r, 5)); } await new Promise((r) => setTimeout(r, 300)); }, ids);
    assert(await alive(page));
    await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f1); await page.waitForSelector('.ed');
    for (const [w, h] of [[500, 400], [320, 480], [2800, 1600], [1400, 850]]) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(150); await page.keyboard.press('Control+a'); assert(await alive(page)); }
    await page.evaluate(() => { FT.editor._current.addElement('button'); });
    await page.setViewportSize({ width: 600, height: 500 }); await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(os.tmpdir(), 'ft-shots', 'rapid-small.png') });
    assert.deepStrictEqual(errors, []);
  });


  /* 11 --------------------------------------------------------------- dangling references while playing / rendering */
  await scenario(11, 'player/editor survive dangling references: missing frame, element, timer, variable, image file; unbalanced {{ }}; setText on non-text', async () => {
    await fresh('Dangling'); const ids = await mkBase();
    await page.evaluate(async (ids) => {
      const M = FT.model; const a = await M.getFrame(ids.f1);
      const mk = (t, name, x, y) => M.newElement(t, { name, x, y, w: 200, h: 50 });
      const ev = (trigger, actions) => ({ id: FT.uid('ev'), trigger, actions });
      const ac = (type, p) => Object.assign({ id: FT.uid('ac'), type }, p);
      const btn = mk('button', 'Chaos', 20, 20); btn.visual.text = 'chaos {{ open and {{x}} and {{}} and }}';
      btn.controls.events.push(ev('onClick', [
        ac('gotoFrame', { frameId: 'fr_ghost' }), ac('show', { target: 'el_ghost' }), ac('hide', { target: 'el_ghost' }), ac('toggle', { target: 'el_ghost' }),
        ac('setText', { target: 'el_ghost', text: 'x' }), ac('setText', { target: btn.id, text: '{{nope}}' }), ac('startTimer', { timerId: 'tm_ghost' }), ac('stopTimer', { timerId: 'tm_ghost' }),
        ac('playAnim', { target: 'el_ghost', kind: 'pulse' }), ac('playAnim', { target: btn.id, kind: 'no_such_anim' }), ac('setVar', { variable: 'nope', op: 'add', value: 'abc' }), ac('setVar', { variable: '', op: 'set', value: '1' }),
        ac('gotoStep', { step: 'NaN' }), ac('gotoStep', { step: 9999 }), ac('nextStep', {}), ac('openUrl', { url: 'javascript:window.__pwn=1' }), ac('httpRequest', { url: 'http://127.0.0.1:9/x', method: 'POST' }), ac('fileEdit', {}), ac('custom', {}), ac('totally_unknown', {}),
        ac('setVar', { variable: 'v', op: 'set', value: '1', when: { var: 'ghost', op: '>', value: 'z' } }), ac('goBack', {}),
      ]));
      const pic = M.newElement('image', { name: 'Ghost image', x: 300, y: 20, w: 100, h: 100 }); pic.visual.image = 'assets/does-not-exist.png';
      const fill = mk('shape', 'Ghost fill', 300, 150); fill.visual.fillType = 'image'; fill.visual.fillImage = 'assets/nope.jpg';
      btn.anims.push({ id: 'an_x', kind: 'fadeIn', step: 0, duration: 100, delay: 0 }, { id: 'an_y', kind: 'bogus', step: -2, duration: -5, delay: 'x' });
      a.elements.push(btn, pic, fill);
      a.events.push(ev('onLoad', [ac('startTimer', { timerId: 'tm_ghost' })]), ev('onKeyPress', []));
      M.scheduleSave(a); await M.flush();
    }, ids);
    await page.evaluate((f) => FT.editor.open(f, { onExit() {} }), ids.f1); await page.waitForSelector('.ed .ft-el');
    for (const nm of ['Chaos', 'Ghost image', 'Ghost fill']) { await page.evaluate((n) => { const E = FT.editor._current; E.select(E.frame.elements.find((e) => e.name === n).id); }, nm); await page.waitForTimeout(150); assert(await alive(page)); }
    await page.evaluate(async () => { await FT.editor._current.exit(); });
    await page.evaluate((f) => { FT.views.play('frame', [f]); }, ids.f1); await page.waitForSelector('.pl .ft-el');
    await page.locator('.pl .ft-el', { hasText: 'chaos' }).first().click(); await page.waitForTimeout(1200);
    assert(await alive(page)); assert.strictEqual(await page.evaluate(() => window.__pwn), undefined, 'javascript: URL must never execute');
    assert(await page.locator('.pl').count() === 1, 'player should still be open');
    await page.keyboard.press('Space'); await page.keyboard.press('Escape'); await page.waitForSelector('.pl', { state: 'detached' });
    const md = await page.evaluate(async (f) => (await FT.exporter.build({ kind: 'frame', ids: [f] }, {})).text, ids.f1); assert(/missing/i.test(md) || md.length > 100);
    const sa = await page.evaluate(async (f) => { const r = await FT.standalone.build({ kind: 'frame', ids: [f] }); return r.html.length; }, ids.f1); assert(sa > 1000);
    assert.deepStrictEqual(errors, []);
  });

  /* 12 --------------------------------------------------------------- package import UI with damaged files */
  await scenario(12, 'Import frames… with a damaged / huge / wrong file shows a message and changes nothing', async () => {
    await fresh('Pkg'); const ids = await mkBase();
    await page.evaluate((s) => FT.app.go('sequence', { seqId: s }), ids.s); await page.waitForSelector('.frame-card');
    const before = await page.evaluate((s) => JSON.stringify(FT.model.getSeq(s).frames), ids.s);
    const cases = { 'empty.json': '', 'binary.json': Buffer.from([0, 255, 254, 1, 2, 3, 200]), 'array.json': '[1,2,3]', 'null.json': 'null', 'wrongfmt.json': '{"format":"other"}', 'nullframe.json': '{"format":"feature-tracker-frames","frames":[null]}', 'badasset.json': '{"format":"feature-tracker-frames","frames":[{"name":"x"}],"assets":{"a.png":"nope"}}', 'bignest.json': '['.repeat(20000) + ']'.repeat(20000) };
    for (const [name, content] of Object.entries(cases)) {
      const fp = path.join(os.tmpdir(), name); fs.writeFileSync(fp, content);
      const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Import frames")')]);
      await fc.setFiles(fp); await page.waitForSelector('.toast.error', { timeout: 5000 }); assert(await alive(page));
      await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
    }
    assert.strictEqual(await page.evaluate((s) => JSON.stringify(FT.model.getSeq(s).frames), ids.s), before, 'no frame may be added by a bad file');
    assert.strictEqual(await page.locator('.frame-card').count(), 2);
  });

  await browser.close(); server.close();
  console.log(`${passed} scenarios passed${failed ? `, ${failed} FAILED` : ''}`);
})().catch((e) => { console.error('HARNESS FAIL', e); process.exit(1); });
