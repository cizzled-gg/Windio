/* Run: node test/model2.test.js — v0.6 model features: duplicate sequence/block, locked flag, frame background image. */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { DirH } = require('./mock-fs');
const ctx = vm.createContext({ console, setTimeout, clearTimeout, URL, Blob, JSON, Math, Date, Promise });
ctx.globalThis = ctx;
for (const f of ['core', 'store', 'model', 'export']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx, { filename: f + '.js' });
const FT = ctx.FT, M = FT.model;
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name + '\n' + (e.stack || e)); process.exitCode = 1; } };

(async () => {
  const root = new DirH('proj');
  await M.create(root, { title: 'Dup', description: '', type: 'App' });
  const b = await M.addBlock({ name: 'Auth' });
  const sA = await M.addSeq(b.id, { name: 'A' }), sB = await M.addSeq(b.id, { name: 'B' });
  const a1 = await M.addFrame(sA.id, { name: 'a1' }), a2 = await M.addFrame(sA.id, { name: 'a2' }), b1 = await M.addFrame(sB.id, { name: 'b1' });
  const link = (f, target) => ({ id: FT.uid('ac'), type: 'gotoFrame', frameId: target });
  // a1 -> a2 (same seq), a2 -> b1 (other seq, same block); a1 has a locked element with a bg image
  const fa1 = await M.getFrame(a1.id);
  fa1.canvas.bgImage = 'assets/bg.png'; fa1.canvas.bgFit = 'tile';
  fa1.elements.push({ id: FT.uid('el'), type: 'shape', name: 'L', parentId: null, x: 1, y: 2, w: 3, h: 4, rotation: 0, visibleAtStart: true, locked: true, visual: {}, controls: { events: [{ id: 'e1', trigger: 'onClick', actions: [link(0, a2.id)] }] }, anims: [], notes: '' });
  M.scheduleSave(fa1);
  const fa2 = await M.getFrame(a2.id);
  fa2.events.push({ id: 'e2', trigger: 'onLoad', actions: [link(0, b1.id)] });
  M.scheduleSave(fa2);
  await M.flush();

  await t('locked flag and background image survive a reload and sanitising', async () => {
    M.close(); await M.open(root);
    const f = await M.getFrame(a1.id);
    assert.strictEqual(f.canvas.bgImage, 'assets/bg.png'); assert.strictEqual(f.canvas.bgFit, 'tile');
    assert.strictEqual(f.elements[0].locked, true);
    const bad = M.sanitizeFrame({ id: 'x', canvas: { bgImage: 5, bgFit: 'zzz' }, elements: [{ id: 'e', locked: 'yes' }] });
    assert.strictEqual(bad.canvas.bgImage, null); assert.strictEqual(bad.canvas.bgFit, 'cover'); assert.strictEqual(bad.elements[0].locked, false);
  });
  await t('duplicate sequence: fresh ids, in-sequence links follow the copy, outside links kept, assets kept', async () => {
    const r = await M.duplicateSeq(sA.id);
    assert.strictEqual(r.added.length, 2);
    assert.strictEqual(r.seq.name, 'A copy');
    const [n1, n2] = r.added.map((id) => M.getFrame(id));
    const c1 = await n1, c2 = await n2;
    assert.notStrictEqual(c1.id, a1.id);
    assert.strictEqual(c1.elements[0].controls.events[0].actions[0].frameId, c2.id);
    assert.strictEqual(c2.events[0].actions[0].frameId, b1.id);
    assert.strictEqual(c1.canvas.bgImage, 'assets/bg.png');
    assert.strictEqual(c1.elements[0].locked, true);
    assert.notStrictEqual(c1.elements[0].id, (await M.getFrame(a1.id)).elements[0].id);
    assert.strictEqual((await M.getFrame(a1.id)).elements[0].controls.events[0].actions[0].frameId, a2.id, 'original untouched');
  });
  await t('duplicate sequence skips forgotten frames', async () => {
    await M.setForgotten('frame', a2.id, true);
    const r = await M.duplicateSeq(sA.id);
    assert.strictEqual(r.added.length, 1);
    await M.setForgotten('frame', a2.id, false);
  });
  await t('duplicate block: cross-sequence links follow the copies', async () => {
    const r = await M.duplicateBlock(b.id);
    assert.strictEqual(r.block.name, 'Auth copy');
    const seqs = M.listSeqs(r.block.id, false);
    assert.strictEqual(seqs.length, 4); // A, B and the two earlier copies of A
    const frames = [];
    for (const s of seqs) for (const f of M.listFrames(s.id, false)) frames.push(await M.getFrame(f.id));
    const copyB1 = frames.find((f) => f.name === 'b1'), a2s = frames.filter((f) => f.name === 'a2');
    assert(copyB1 && a2s.length === 2);
    a2s.forEach((x) => assert.strictEqual(x.events[0].actions[0].frameId, copyB1.id));
    assert(![a1.id, a2.id, b1.id].includes(copyB1.id));
  });
  await t('copies persist on disk', async () => {
    await M.flush(); M.close(); await M.open(root);
    assert.strictEqual(M.listBlocks(false).length, 2);
    const nb = M.listBlocks(false).find((x) => x.name === 'Auth copy');
    assert(nb && M.listSeqs(nb.id, false).length === 4);
  });
  await t('duplicate of a missing sequence/block is refused', async () => {
    await assert.rejects(() => M.duplicateSeq('sq_nope'), /not found/);
    await assert.rejects(() => M.duplicateBlock('bk_nope'), /not found/);
  });
  console.log(`\n${n} checks passed`);
})();
