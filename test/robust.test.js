/* Run: node test/robust.test.js — randomised model fuzzing, corrupt/odd data on disk, hostile packages, exports of odd names. Node only. */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { DirH } = require('./mock-fs');
const ctx = vm.createContext({ console, setTimeout, clearTimeout, URL, Blob, JSON, Math, Date, Promise, atob, btoa });
ctx.globalThis = ctx;
for (const f of ['core', 'store', 'model', 'export']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx, { filename: f + '.js' });
const FT = ctx.FT, M = FT.model;
let n = 0, failed = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log('  ok  ' + name); } catch (e) { failed++; process.exitCode = 1; console.error('FAIL  ' + name + '\n' + (e.stack || e)); } };

/* deterministic PRNG */
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* what the model believes, as plain data */
function allIndexes() {
  return M.project().blocks.map((be) => { const b = M.getBlock(be.id); return { id: be.id, f: !!be.forgotten, name: b.name, seqs: b.sequences.map((se) => { const s = M.getSeq(se.id); return { id: se.id, f: !!se.forgotten, name: s.name, frames: s.frames.map((fe) => [fe.id, fe.name, !!fe.forgotten]) }; }) }; });
}
/** Every index entry has a file; every frame file is indexed exactly once; no duplicate ids anywhere. */
function checkDisk(root) {
  const files = new Set(root.tree());
  const seenIds = new Set();
  const uniq = (id) => { assert(!seenIds.has(id), 'duplicate id ' + id); seenIds.add(id); };
  const meta = M.project();
  const framesOnDisk = new Set([...files].filter((f) => /\/frames\/[^/]+\.json$/.test(f)));
  const indexed = new Set();
  for (const be of meta.blocks) {
    uniq(be.id); assert(files.has(`blocks/${be.id}/block.json`), 'block.json missing for ' + be.id);
    for (const se of M.getBlock(be.id).sequences) {
      uniq(se.id); assert(files.has(`blocks/${be.id}/sequences/${se.id}/sequence.json`), 'sequence.json missing ' + se.id);
      for (const fe of M.getSeq(se.id).frames) {
        uniq(fe.id); const fp = `blocks/${be.id}/sequences/${se.id}/frames/${fe.id}.json`;
        assert(files.has(fp), 'frame file missing ' + fp); indexed.add(fp);
        assert.strictEqual(M.frameName(fe.id), fe.name, 'frame lookup wrong for ' + fe.id);
      }
    }
  }
  for (const f of framesOnDisk) assert(indexed.has(f), 'orphan frame file ' + f);
}

(async () => {
  /* ======== 1. fuzz ======== */
  for (const seed of [1, 2, 3, 7, 42, 1234]) {
    await t(`fuzz seed ${seed}: 400 random operations keep disk, indexes and reopen state consistent`, async () => {
      const R = rng(seed), pick = (a) => a[Math.floor(R() * a.length)];
      const root = new DirH('p' + seed);
      await M.create(root, { title: 'Fuzz', description: '', type: 'Website' });
      const blocks = () => M.project().blocks.map((b) => b.id);
      const seqs = () => blocks().flatMap((b) => M.getBlock(b).sequences.map((s) => s.id));
      const frames = () => seqs().flatMap((s) => M.getSeq(s).frames.map((f) => f.id));
      const log = [];
      const NAMES = ['A', 'B b', '../x', 'CON', '日本語', '😀', 'a/b\\c', '', '   ', '<script>', 'x'.repeat(300), '"q"', "it's", '{{v}}', '`tick`', '|pipe|'];
      for (let i = 0; i < 400; i++) {
        const op = Math.floor(R() * 14);
        const name = pick(NAMES);
        log.push(op);
        try {
          switch (op) {
            case 0: await M.addBlock({ name: name || 'x' }); break;
            case 1: if (blocks().length) await M.addSeq(pick(blocks()), { name: name || 'x' }); break;
            case 2: if (seqs().length) await M.addFrame(pick(seqs()), { name: name || 'x' }); break;
            case 3: if (frames().length) await M.renameFrame(pick(frames()), name || 'x'); break;
            case 4: { const k = pick(['block', 'seq', 'frame']); const l = k === 'block' ? blocks() : k === 'seq' ? seqs() : frames(); if (l.length) await M.setForgotten(k, pick(l), R() < 0.6); break; }
            case 5: if (seqs().length) { const s = pick(seqs()); const ids = M.getSeq(s).frames.map((f) => f.id).sort(() => R() - 0.5); await M.reorder('frame', s, ids); } break;
            case 6: if (blocks().length) { const b = pick(blocks()); await M.reorder('seq', b, M.getBlock(b).sequences.map((s) => s.id).sort(() => R() - 0.5)); } break;
            case 7: if (frames().length && seqs().length) await M.moveFrame(pick(frames()), pick(seqs())); break;
            case 8: if (seqs().length && blocks().length) await M.moveSeq(pick(seqs()), pick(blocks())); break;
            case 9: if (frames().length) await M.duplicateFrame(pick(frames())); break;
            case 10: if (frames().length) await M.deleteFrame(pick(frames())); break;
            case 11: if (frames().length) { const fr = await M.getFrame(pick(frames())); fr.elements.push(M.newElement(pick(['panel', 'button', 'text', 'shape', 'textbox']), { name })); M.scheduleSave(fr); } break;
            case 12: { const e = blocks().find((b) => !M.getBlock(b).sequences.length); if (e) await M.deleteBlock(e); break; }
            case 13: await M.reorder('block', null, blocks().sort(() => R() - 0.5)); break;
          }
        } catch (e) {
          if (!/Move|same|already|only be deleted|not found|Unknown/i.test(e.message)) throw new Error(`op ${op} failed unexpectedly at step ${i}: ${e.message}`);
        }
        if (i % 50 === 49) {
          await M.flush();
          const before = JSON.stringify(allIndexes());
          checkDisk(root);
          M.close(); await M.open(root);
          assert.strictEqual(M.problems().length, 0, 'problems on reopen: ' + M.problems().join('; '));
          assert.strictEqual(JSON.stringify(allIndexes()), before, 'reopen differs from in-memory state');
          checkDisk(root);
        }
      }
      // names never leak into the file system layout
      for (const f of root.tree()) assert(/^(project\.json|\.ft-lock\.json|blocks\/(bk_[a-z0-9]+)(\/block\.json|\/sequences\/sq_[a-z0-9]+\/(sequence\.json|frames\/fr_[a-z0-9]+\.json)))$/.test(f), 'unexpected path ' + f);
      M.close();
    });
  }

  /* ======== 2. corrupt / odd files ======== */
  async function mkProject(name) {
    const root = new DirH(name);
    await M.create(root, { title: 'C', description: '', type: 'Website' });
    const b = await M.addBlock({ name: 'B' }); const s = await M.addSeq(b.id, { name: 'S' });
    const f1 = await M.addFrame(s.id, { name: 'F1' }), f2 = await M.addFrame(s.id, { name: 'F2' });
    await M.flush(); M.close();
    return { root, b, s, f1, f2, dir: root.kids.get('blocks').kids.get(b.id), sdir: root.kids.get('blocks').kids.get(b.id).kids.get('sequences').kids.get(s.id) };
  }
  const setFile = async (dir, name, text) => { const h = await dir.getFileHandle(name, { create: true }); const w = await h.createWritable(); await w.write(text); await w.close(); };

  await t('project.json that is not JSON: open fails with a readable message, nothing crashes', async () => {
    const P = await mkProject('c1'); await setFile(P.root, 'project.json', '{not json');
    await assert.rejects(() => M.open(P.root), (e) => e.message.length > 5 && !/undefined/.test(e.message));
  });
  await t('project.json is a JSON array / null / number', async () => {
    for (const bad of ['[]', 'null', '5', '"x"', '{}']) {
      const P = await mkProject('c1b'); await setFile(P.root, 'project.json', bad);
      let ok = false;
      try { await M.open(P.root); ok = true; } catch (e) { assert(e.message && e.message.length > 5); }
      if (ok) { assert(Array.isArray(M.listBlocks(false))); M.close(); }
    }
  });
  await t('block.json missing: project still opens, problem reported, other blocks fine', async () => {
    const P = await mkProject('c2'); const b2 = await (async () => { await M.open(P.root); const b = await M.addBlock({ name: 'Second' }); await M.flush(); M.close(); return b; })();
    P.root.kids.get('blocks').kids.get(P.b.id).kids.delete('block.json');
    await M.open(P.root);
    assert(M.problems().length >= 1);
    assert(M.listBlocks(false).some((b) => b.id === b2.id));
    M.close();
  });
  await t('sequence.json corrupt: block opens, problem reported', async () => {
    const P = await mkProject('c3'); await setFile(P.sdir, 'sequence.json', '<<<');
    await M.open(P.root); assert(M.problems().length >= 1); M.close();
  });
  await t('frame file corrupt: only that frame errors, clearly; siblings and export still work', async () => {
    const P = await mkProject('c4');
    await setFile(P.sdir.kids.get('frames'), P.f1.id + '.json', '{"id":');
    await M.open(P.root);
    await assert.rejects(() => M.getFrame(P.f1.id), (e) => /F1|fr_|parse|JSON|read|Unexpected/i.test(e.message));
    assert.strictEqual((await M.getFrame(P.f2.id)).name, 'F2');
    let md; try { md = await FT.exporter.build({ kind: 'project', ids: [] }, { includeGuide: false }); } catch (e) { md = { error: e.message }; }
    assert(!md.error, 'project export must survive a broken frame, got: ' + md.error);
    assert(/F2/.test(md.text), 'export should still contain the healthy frame');
    M.close();
  });
  await t('frame file missing: getFrame says so; export survives', async () => {
    const P = await mkProject('c5'); P.sdir.kids.get('frames').kids.delete(P.f1.id + '.json');
    await M.open(P.root);
    await assert.rejects(() => M.getFrame(P.f1.id), /missing|not found/i);
    const md = await FT.exporter.build({ kind: 'sequence', ids: [P.s.id] }, { includeGuide: false });
    assert(/F2/.test(md.text)); M.close();
  });
  await t('frame JSON with missing/odd fields is normalised (no throw, usable elements)', async () => {
    const P = await mkProject('c6');
    const weird = { id: P.f1.id, name: 'F1', elements: [null, 5, 'str', { id: 'e1' }, { id: 'e2', type: 'banana', x: 'a', w: null, visual: null, controls: null, anims: 'no', parentId: 'ghost' }, { id: 'e3', type: 'text', visual: { text: 7 }, controls: { events: [{ trigger: 'onClick' }, null, { trigger: 'onClick', actions: [null, { type: 'gotoFrame' }] }] } }], events: null, timers: [null, { name: 't' }], canvas: null };
    await setFile(P.sdir.kids.get('frames'), P.f1.id + '.json', JSON.stringify(weird));
    await M.open(P.root);
    const f = await M.getFrame(P.f1.id);
    for (const el of f.elements) {
      assert(el && typeof el === 'object' && typeof el.id === 'string', 'element must be an object with id');
      assert(Array.isArray(el.controls.events) && Array.isArray(el.anims) && el.visual && typeof el.visual === 'object');
      for (const k of ['x', 'y', 'w', 'h']) assert(Number.isFinite(el.x) && Number.isFinite(el[k]), `${k} must be a finite number`);
      assert(Object.prototype.hasOwnProperty.call(FT.ELEMENT_TYPES, el.type), 'unknown type must fall back: ' + el.type);
      for (const ev of el.controls.events) assert(ev && Array.isArray(ev.actions) && ev.actions.every((a) => a && typeof a === 'object'));
    }
    assert(Array.isArray(f.events) && f.timers.every((x) => x && Array.isArray(x.actions || [])) );
    const md = await FT.exporter.build({ kind: 'frame', ids: [P.f1.id] }, { includeGuide: false });
    assert(md.text.length > 20);
    M.close();
  });
  await t('operations on a closed project throw a clear error (not TypeError)', async () => {
    M.close();
    for (const fn of [() => M.addBlock({ name: 'x' }), () => M.listBlocks(false), () => M.getFrame('x'), () => M.search('x')]) {
      let err; try { await fn(); } catch (e) { err = e; }
      if (err) assert(!/Cannot read|undefined/.test(err.message), 'got: ' + err.message);
    }
  });

  /* ======== 3. concurrency / write queue ======== */
  await t('300 rapid scheduleSave calls + flush: file holds the last state, nothing lost or interleaved', async () => {
    const P = await mkProject('w1'); await M.open(P.root);
    const f = await M.getFrame(P.f1.id);
    for (let i = 0; i < 300; i++) { f.description = 'v' + i; M.scheduleSave(f); if (i % 7 === 0) await new Promise((r) => setTimeout(r, 1)); }
    await M.flush();
    const raw = JSON.parse(await (await P.sdir.kids.get('frames').kids.get(P.f1.id + '.json').getFile()).text());
    assert.strictEqual(raw.description, 'v299');
    M.close();
  });
  await t('parallel structural changes (Promise.all of 40 addFrame) produce 40 distinct, indexed frames', async () => {
    const P = await mkProject('w2'); await M.open(P.root);
    await Promise.all(Array.from({ length: 40 }, (_, i) => M.addFrame(P.s.id, { name: 'P' + i })));
    await M.flush();
    assert.strictEqual(M.getSeq(P.s.id).frames.length, 42);
    checkDisk(P.root); M.close(); await M.open(P.root);
    assert.strictEqual(M.getSeq(P.s.id).frames.length, 42); assert.strictEqual(M.problems().length, 0); M.close();
  });

  /* ======== 4. hostile / odd frame packages ======== */
  async function target() { const P = await mkProject('k' + Math.random()); await M.open(P.root); return P; }
  const validPkg = (frames, extra) => Object.assign({ format: 'feature-tracker-frames', version: 1, frames, assets: {}, variables: [] }, extra || {});
  const mkFrame = (over) => Object.assign({ id: 'fr_old1', name: 'Imp', description: '', canvas: { w: 100, h: 100, bg: '#fff' }, elements: [], events: [], timers: [], notes: '' }, over);

  await t('package: not an object / wrong format / frames not an array are rejected, project unchanged', async () => {
    const P = await target(); const before = JSON.stringify(allIndexes());
    for (const bad of [null, undefined, 5, 'x', [], {}, { format: 'x' }, { format: 'feature-tracker-frames' }, { format: 'feature-tracker-frames', frames: {} }, { format: 'feature-tracker-frames', frames: 'no' }])
      await assert.rejects(() => M.importFramePackage(P.s.id, bad), /not a Feature Tracker|frame package/i);
    assert.strictEqual(JSON.stringify(allIndexes()), before); M.close();
  });
  await t('package: unknown target sequence is rejected', async () => {
    const P = await target(); await assert.rejects(() => M.importFramePackage('sq_nope', validPkg([mkFrame()])), /sequence/i); M.close();
  });
  await t('package: __proto__ / constructor keys cannot pollute Object.prototype', async () => {
    const P = await target();
    const pkg = JSON.parse('{"format":"feature-tracker-frames","frames":[{"id":"fr_p","name":"P","__proto__":{"polluted":1},"elements":[{"id":"el_p","type":"shape","visual":{"__proto__":{"polluted2":1}},"constructor":{"prototype":{"polluted3":1}}}]}],"assets":{},"variables":[{"name":"__proto__","initial":"1"}]}');
    try { await M.importFramePackage(P.s.id, pkg); } catch (e) { /* refusing is fine */ }
    assert.strictEqual(({}).polluted, undefined); assert.strictEqual(({}).polluted2, undefined); assert.strictEqual(({}).polluted3, undefined);
    assert.strictEqual(vm.runInContext('Object.prototype.polluted', ctx), undefined);
    M.close();
  });
  await t('package: tiny ids ("a", "e") must not corrupt the JSON structure when re-id-ing', async () => {
    const P = await target();
    const pkg = validPkg([mkFrame({ id: 'e', name: 'Name with e and a', elements: [{ id: 'a', type: 'text', name: 'a', x: 1, y: 1, w: 50, h: 20, parentId: null, visual: { text: 'banana' }, controls: { events: [] }, anims: [] }] })]);
    const r = await M.importFramePackage(P.s.id, pkg);
    const f = await M.getFrame(r.added[0]);
    assert.strictEqual(f.name, 'Name with e and a'); assert.strictEqual(f.elements.length, 1);
    assert.strictEqual(f.elements[0].visual.text, 'banana', 'text must be untouched'); assert.notStrictEqual(f.elements[0].id, 'a');
    assert.strictEqual(M.getSeq(P.s.id).frames.length, 3); M.close();
  });
  await t('package: same id used by two frames, duplicate element ids, parentId cycles — import survives and ids end unique', async () => {
    const P = await target();
    const el = (id, parentId) => ({ id, type: 'panel', name: id, x: 0, y: 0, w: 10, h: 10, parentId, visual: {}, controls: { events: [] }, anims: [] });
    const pkg = validPkg([mkFrame({ id: 'fr_dup', elements: [el('x1', 'x2'), el('x2', 'x1'), el('x2', null)] }), mkFrame({ id: 'fr_dup', name: 'Second' })]);
    const r = await M.importFramePackage(P.s.id, pkg);
    assert.strictEqual(r.added.length, 2); assert.notStrictEqual(r.added[0], r.added[1]);
    const ids = []; for (const id of r.added) (await M.getFrame(id)).elements.forEach((e) => ids.push(e.id));
    assert.strictEqual(new Set(ids).size, ids.length, 'element ids must be unique after import');
    M.close();
  });
  await t('package: bad embedded image data fails cleanly BEFORE any frame is added', async () => {
    const P = await target(); const before = JSON.stringify(allIndexes());
    for (const url of ['not a data url', 'data:image/png;base64,%%%%', 'data:,']) {
      let threw = false; try { await M.importFramePackage(P.s.id, validPkg([mkFrame()], { assets: { 'assets/a.png': url } })); } catch (e) { threw = true; assert(!/Cannot read|undefined/.test(e.message), e.message); }
      assert.strictEqual(JSON.stringify(allIndexes()), before, 'no frame may be added when the package is bad (url: ' + url + ')');
    }
    M.close();
  });
  await t('package: asset keys with path tricks only ever land under assets/<id>.<ext>', async () => {
    const P = await target(); const png = 'data:image/png;base64,iVBORw0KGgo=';
    const keys = ['../../evil.png', 'assets/../../x.sh', 'a.b/../../c', 'C:\\win\\x.exe', 'x.' + 'p'.repeat(50), '', '.', '..', 'assets/'];
    const assets = {}; keys.forEach((k) => (assets[k] = png));
    const f = mkFrame({ elements: keys.map((k, i) => ({ id: 'el' + i, type: 'image', name: 'i' + i, x: 0, y: 0, w: 5, h: 5, visual: { image: k }, controls: { events: [] }, anims: [] })) });
    let r; try { r = await M.importFramePackage(P.s.id, validPkg([f], { assets })); } catch (e) { r = null; }
    for (const file of P.root.tree().filter((x) => x !== '.ft-lock.json')) if (file.startsWith('assets/') || !/^(project\.json|blocks\/|assets\/)/.test(file)) assert(/^assets\/im_[a-z0-9]+\.[a-z0-9]{1,5}$/.test(file), 'bad asset path ' + file);
    assert(!P.root.tree().some((x) => x.includes('..')), 'path escaped');
    M.close();
  });
  await t('package: 3000-element frame and 200-frame package import without error', async () => {
    const P = await target();
    const big = mkFrame({ elements: Array.from({ length: 3000 }, (_, i) => ({ id: 'el_' + i, type: 'shape', name: 'n' + i, x: i, y: i, w: 10, h: 10, parentId: null, visual: {}, controls: { events: [] }, anims: [] })) });
    const many = Array.from({ length: 200 }, (_, i) => mkFrame({ id: 'fr_m' + i, name: 'M' + i }));
    const t0 = Date.now();
    await M.importFramePackage(P.s.id, validPkg([big])); await M.importFramePackage(P.s.id, validPkg(many));
    assert(Date.now() - t0 < 20000, 'too slow: ' + (Date.now() - t0) + 'ms');
    assert.strictEqual(M.getSeq(P.s.id).frames.length, 203); M.close();
  });
  await t('package: round trip export→import preserves every element property', async () => {
    const P = await target(); await M.setVariables([{ name: 'v1', initial: '3', note: 'n' }]);
    const f = await M.getFrame(P.f1.id);
    const a = M.newElement('button', { name: 'Btn', x: 11, y: 22, w: 133, h: 44 }); a.visual.text = 'Hi "there" <b>'; a.visual.fillType = 'gradient'; a.rotation = 33; a.notes = 'note ✓';
    a.controls.events.push({ id: FT.uid('ev'), trigger: 'onClick', actions: [{ id: FT.uid('ac'), type: 'setVar', variable: 'v1', op: 'add', value: '2', when: { var: 'v1', op: '>', value: '1' } }, { id: FT.uid('ac'), type: 'gotoFrame', frameId: P.f2.id }] });
    f.elements.push(a); M.scheduleSave(f); await M.flush();
    const pkg = JSON.parse(JSON.stringify(await M.buildFramePackage([P.f1.id])));
    const r = await M.importFramePackage(P.s.id, pkg);
    const g = await M.getFrame(r.added[0]); const b = g.elements.find((e) => e.name === 'Btn');
    const strip = (e) => { const c = JSON.parse(JSON.stringify(e)); delete c.id; (c.controls.events || []).forEach((v) => { delete v.id; v.actions.forEach((x) => delete x.id); }); return c; };
    assert.deepStrictEqual(strip(b), strip(a));
    assert.strictEqual(b.controls.events[0].actions[1].frameId, P.f2.id, 'link to an existing frame is kept');
    M.close();
  });

  /* ======== 5. odd names through export & search ======== */
  await t('export + search cope with markdown/HTML/regex-special/emoji/very long names and text', async () => {
    const P = await target();
    const nasty = ['<script>alert(1)</script>', '| a | b |', '```', '# heading', '([{^$.*+?\\', '😀 日本語', 'x'.repeat(5000), '\u0000 nul', '{{score}}', 'a\nb\r\nc', '\u2028 ls'];
    const f = await M.getFrame(P.f1.id);
    nasty.forEach((s, i) => { const e = M.newElement('text', { name: s, x: i, y: i, w: 100, h: 20 }); e.visual.text = s; e.notes = s; f.elements.push(e); });
    M.scheduleSave(f); await M.flush();
    await M.updateBlock(P.b.id, { name: nasty[0], description: nasty[1] });
    for (const kind of ['project', 'block', 'sequence', 'frame']) {
      const ids = kind === 'project' ? [] : [kind === 'block' ? P.b.id : kind === 'sequence' ? P.s.id : P.f1.id];
      const md = await FT.exporter.build({ kind, ids }, { includeGuide: true }); assert(typeof md.text === 'string' && md.text.length > 50);
    }
    for (const q of nasty) { const r = await M.search(q.slice(0, 40), { deep: true }); assert(Array.isArray(r)); }
    assert((await M.search('   ', { deep: true })).length === 0);
    M.close();
  });
  await t('setVariables: duplicates, blanks, odd names and non-strings are cleaned without throwing', async () => {
    const P = await target();
    await M.setVariables([{ name: 'a' }, { name: ' a ' }, { name: '' }, { name: null }, { name: 5, initial: 7 }, { name: '__proto__', initial: 'x' }, { name: 'constructor' }, { name: 'toString' }]);
    const names = M.variables().map((v) => v.name); assert(new Set(names).size === names.length);
    assert.strictEqual(({}).x, undefined); M.close();
  });
  await t('evalWhen/parseValue never throw on odd input', async () => {
    for (const w of [null, undefined, {}, { var: 'x' }, { var: 'x', op: '??' }, { var: '__proto__', op: '=', value: 'a' }, { var: 'toString', op: 'true' }, { var: 'x', op: '>', value: {} }])
      for (const vars of [{}, { x: undefined }, { x: null }, { x: NaN }, { x: 'a' }, Object.create(null)]) { FT.evalWhen(w, vars); }
    for (const v of [null, undefined, 5, {}, [], '  ', '1e999', '0x10', ' true ']) FT.parseValue(v);
    FT.whenText({ var: 'x', op: '=', value: 1 });
  });


  /* ======== 6. one window per project ======== */
  const loadWindow = () => { // a second "browser window": its own FT instance, its own session id, sharing the same folder
    const c = vm.createContext({ console, setTimeout, clearTimeout, URL, Blob, JSON, Math, Date, Promise, atob, btoa }); c.globalThis = c;
    for (const f of ['core', 'store', 'model']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), c, { filename: f + '.js' });
    return c.FT;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const lockText = async (root) => { const h = root.kids.get('.ft-lock.json'); return h ? JSON.parse(await (await h.getFile()).text()) : null; };

  await t('lock: a second window is refused (code LOCKED, says who/when); force takes over; the first window stops saving', async () => {
    const P = await mkProject('l1'); const B = loadWindow();
    M.lockConfig.beat = 40; B.model.lockConfig.beat = 40;
    await M.open(P.root);
    const lk = await lockText(P.root); assert(lk && lk.session && lk.beat);
    await assert.rejects(() => B.model.open(P.root), (e) => e.code === 'LOCKED' && e.lock.session === lk.session);
    assert.strictEqual(B.model.isOpen(), false, 'refused window must not be left half-open');
    await B.model.open(P.root, { force: true });
    await sleep(250); // A's next heartbeat notices the takeover
    let lost = false; M.onLockLost = () => { lost = true; };
    await sleep(250);
    const f = await M.getFrame(P.f1.id); f.description = 'written by A after takeover'; M.scheduleSave(f);
    await assert.rejects(() => M.flush(), /taken over|no longer saves/i);
    await assert.rejects(() => M.addBlock({ name: 'nope' }), /taken over|no longer saves/i);
    const g = await B.model.getFrame(P.f1.id); g.description = 'written by B'; B.model.scheduleSave(g); await B.model.flush();
    const raw = JSON.parse(await (await P.sdir.kids.get('frames').kids.get(P.f1.id + '.json').getFile()).text());
    assert.strictEqual(raw.description, 'written by B', 'the old window must not have overwritten the new owner');
    M.close(); // lost window must NOT delete B's lock
    assert(P.root.kids.get('.ft-lock.json'), 'new owner lock was deleted by the lost window');
    B.model.close(); await sleep(30); assert(!P.root.kids.get('.ft-lock.json'), 'lock must be released on close');
  });
  await t('lock: an expired lock (crashed window) is taken silently; reopening in the same window is never blocked', async () => {
    const P = await mkProject('l2');
    const h = await P.root.getFileHandle('.ft-lock.json', { create: true }); const w = await h.createWritable(); await w.write(JSON.stringify({ session: 'ss_dead', since: 'x', beat: Date.now() - 60000 })); await w.close();
    M.lockConfig.ttl = 12000; await M.open(P.root); assert.notStrictEqual((await lockText(P.root)).session, 'ss_dead'); M.close();
    await M.open(P.root); M.close(); await M.open(P.root); // open → close → open
    M.close();
  });
  await t('lock: read-only open (player.html) is never blocked, never writes the lock, never writes at all', async () => {
    const P = await mkProject('l3'); const B = loadWindow(); await M.open(P.root);
    const before = JSON.stringify(P.root.tree());
    await B.model.open(P.root, { readOnly: true });
    assert.strictEqual(JSON.stringify(P.root.tree()), before);
    assert.strictEqual((await lockText(P.root)).session !== undefined, true);
    B.model.close(); assert(P.root.kids.get('.ft-lock.json'), 'read-only close must not remove the editor\'s lock');
    M.close();
  });
  await t('lock: heartbeat keeps the lock fresh while open (beat advances)', async () => {
    const P = await mkProject('l4'); M.lockConfig.beat = 30; await M.open(P.root);
    const a = (await lockText(P.root)).beat; await sleep(200); const b = (await lockText(P.root)).beat;
    assert(b > a, 'beat did not advance'); M.close(); M.lockConfig.beat = 4000;
  });

  console.log(`${n} checks passed${failed ? `, ${failed} FAILED` : ''}`);
})();
