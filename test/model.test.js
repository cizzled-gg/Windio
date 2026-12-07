/* Run: node test/model.test.js — exercises core/store/model/export against an in-memory folder. */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { DirH } = require('./mock-fs');

const ctx = vm.createContext({ console, setTimeout, clearTimeout, URL, Blob, JSON, Math, Date, Promise });
ctx.globalThis = ctx;
for (const f of ['core', 'store', 'model', 'export']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx, { filename: f + '.js' });
const FT = ctx.FT;
const M = FT.model;
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name + '\n' + (e.stack || e)); process.exitCode = 1; } };

(async () => {
  const root = new DirH('proj');
  let blk, seq, f1, f2;

  await t('create project writes project.json', async () => {
    await M.create(root, { title: 'Demo', description: 'd', type: 'Website' });
    assert.deepStrictEqual(root.tree().filter((f) => f !== '.ft-lock.json'), ['project.json']);
    assert.strictEqual(M.project().title, 'Demo');
  });
  await t('block/sequence/frame create files in the right places', async () => {
    blk = await M.addBlock({ name: 'Login' });
    seq = await M.addSeq(blk.id, { name: 'Password flow' });
    f1 = await M.addFrame(seq.id, { name: 'Login page' });
    f2 = await M.addFrame(seq.id, { name: 'Dashboard' });
    const tree = root.tree();
    assert(tree.includes(`blocks/${blk.id}/block.json`));
    assert(tree.includes(`blocks/${blk.id}/sequences/${seq.id}/sequence.json`));
    assert(tree.includes(`blocks/${blk.id}/sequences/${seq.id}/frames/${f1.id}.json`));
  });
  await t('reopen from disk reproduces hierarchy', async () => {
    await M.flush(); M.close();
    await M.open(root);
    assert.strictEqual(M.listBlocks(false).length, 1);
    assert.strictEqual(M.listSeqs(blk.id, false)[0].frames.length, 2);
    assert.strictEqual((await M.getFrame(f1.id)).name, 'Login page');
  });
  await t('open rejects a non-project folder', async () => {
    M.close();
    await assert.rejects(() => M.open(new DirH('empty')), /not a Feature Tracker project/);
    await M.open(root);
  });
  await t('frame autosave persists element edits', async () => {
    const fr = await M.getFrame(f1.id);
    const panel = M.newElement('panel'); panel.name = 'Login panel';
    const btn = M.newElement('button', { parentId: panel.id }); btn.name = 'Login button';
    btn.controls.events.push({ id: 'ev1', trigger: 'onClick', actions: [{ id: 'a1', type: 'gotoFrame', frameId: f2.id, condition: 'credentials valid', note: 'else show error' }] });
    btn.anims.push({ id: 'an1', kind: 'fadeIn', step: 1, duration: 400, delay: 0 });
    fr.elements.push(panel, btn);
    M.scheduleSave(fr);
    await M.flush();
    M.close(); await M.open(root);
    const again = await M.getFrame(f1.id);
    assert.strictEqual(again.elements.length, 2);
    assert.strictEqual(again.elements[1].controls.events[0].actions[0].frameId, f2.id);
  });
  await t('forget keeps files, hides from lists, shows in forgotten, restores', async () => {
    await M.setForgotten('frame', f2.id, true);
    assert.strictEqual(M.listFrames(seq.id, false).length, 1);
    assert.strictEqual(M.listFrames(seq.id, true).length, 1);
    assert(root.tree().includes(`blocks/${blk.id}/sequences/${seq.id}/frames/${f2.id}.json`), 'file must remain');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(M.seqCounts(seq.id))), { frames: 1, forgottenFrames: 1 });
    assert.strictEqual(M.blockCounts(blk.id).forgottenFrames, 1);
    await M.setForgotten('frame', f2.id, false);
    assert.strictEqual(M.listFrames(seq.id, false).length, 2);
  });
  await t('forget sequence and block, persisted across reopen', async () => {
    const b2 = await M.addBlock({ name: 'Temp' });
    const s2 = await M.addSeq(b2.id, { name: 'S' });
    await M.setForgotten('seq', s2.id, true);
    await M.setForgotten('block', b2.id, true);
    await M.flush(); M.close(); await M.open(root);
    assert.strictEqual(M.listBlocks(true).length, 1);
    assert.strictEqual(M.blockCounts(b2.id).forgottenSeqs, 1);
    assert.strictEqual(M.listSeqs(b2.id, true).length, 1);
    await assert.rejects(() => M.deleteBlock(b2.id), /empty/);
  });
  await t('delete: empty block ok; frame removes file', async () => {
    const b3 = await M.addBlock({ name: 'Empty' });
    await M.deleteBlock(b3.id);
    assert(!root.tree().some((p) => p.includes(b3.id)));
    const f3 = await M.addFrame(seq.id, { name: 'tmp' });
    await M.deleteFrame(f3.id);
    assert(!root.tree().some((p) => p.includes(f3.id)));
    assert.strictEqual(M.listFrames(seq.id, false).length, 2);
  });
  await t('rename keeps sequence index in sync', async () => {
    await M.renameFrame(f2.id, 'Home'); await M.flush();
    M.close(); await M.open(root);
    assert.strictEqual(M.frameName(f2.id), 'Home');
    assert.strictEqual((await M.getFrame(f2.id)).name, 'Home');
  });
  await t('reorder frames and blocks', async () => {
    await M.reorder('frame', seq.id, [f2.id, f1.id]);
    assert.deepStrictEqual(M.listFrames(seq.id, false).map((f) => f.id), [f2.id, f1.id]);
    const b = await M.addBlock({ name: 'Second' });
    await M.reorder('block', null, [b.id, blk.id]);
    assert.strictEqual(M.listBlocks(false)[0].id, b.id);
  });
  await t('duplicate frame re-ids elements and remaps parent links', async () => {
    const copy = await M.duplicateFrame(f1.id);
    const src = await M.getFrame(f1.id);
    assert.notStrictEqual(copy.id, f1.id);
    const [p, b] = copy.elements;
    assert.notStrictEqual(p.id, src.elements[0].id);
    assert.strictEqual(b.parentId, p.id, 'child must point at the cloned panel');
    assert(!JSON.stringify(copy).includes(src.elements[0].id));
  });
  await t('export: markdown covers hierarchy, behaviour, conditions, animations', async () => {
    const out = await FT.exporter.build({ kind: 'frame', ids: [f1.id] }, { includeJson: true });
    const s = out.text;
    for (const needle of ['# Demo', '### Sequence: Password flow', 'Frame: Login page', 'Login button', 'On click on "Login button"', 'only if: credentials valid', 'else show error', 'Step 1', 'Fade in', '```json'])
      assert(s.includes(needle), 'missing: ' + needle);
    assert.strictEqual(out.frames, 1);
  });
  await t('export: forgotten frames are excluded from project scope', async () => {
    await M.setForgotten('frame', f2.id, true);
    const all = await FT.exporter.build({ kind: 'project', ids: [] }, { includeGuide: false });
    assert(!all.text.includes('Frame: Home'));
    assert(all.text.includes('Frame: Login page'));
  });
  await t('moveFrame: relocates file, updates both indexes, keeps id, survives reopen', async () => {
    const seq2 = await M.addSeq(blk.id, { name: 'Second flow' });
    const blkB = await M.addBlock({ name: 'Other block' });
    const seqB = await M.addSeq(blkB.id, { name: 'Elsewhere' });
    const fr = await M.getFrame(f1.id);
    fr.description = 'edited right before moving';   // pending autosave must land in the NEW location
    M.scheduleSave(fr);
    await M.moveFrame(f1.id, seq2.id);               // same block
    await M.moveFrame(f1.id, seqB.id);               // different block
    const tree = root.tree();
    assert(tree.includes(`blocks/${blkB.id}/sequences/${seqB.id}/frames/${f1.id}.json`), 'new file exists');
    assert(!tree.some((p) => p.includes(`${seq.id}/frames/${f1.id}`)), 'old file gone');
    assert(!tree.some((p) => p.includes(`${seq2.id}/frames/${f1.id}`)), 'intermediate file gone');
    assert.strictEqual(M.listFrames(seqB.id, false)[0].id, f1.id);
    assert(!M.listFrames(seq.id, false).concat(M.listFrames(seq.id, true)).some((f) => f.id === f1.id));
    await M.flush(); M.close(); await M.open(root);
    const back = await M.getFrame(f1.id);
    assert.strictEqual(back.description, 'edited right before moving');
    assert.strictEqual(back.blockId, blkB.id); assert.strictEqual(back.seqId, seqB.id);
    assert.strictEqual(M.frameLabel(f1.id), 'Other block › Elsewhere › Login page');
    assert.strictEqual(M.sequenceOptions().length >= 3, true);
  });
  await t('moveFrame: forgotten flag preserved; no-op for same sequence; unknown target rejected', async () => {
    await M.setForgotten('frame', f2.id, true);
    const seq3 = await M.addSeq(blk.id, { name: 'Third' });
    await M.moveFrame(f2.id, seq3.id);
    assert.strictEqual(M.listFrames(seq3.id, true).length, 1);
    await M.moveFrame(f2.id, seq3.id); // no-op
    assert.strictEqual(M.listFrames(seq3.id, true).length, 1);
    await assert.rejects(() => M.moveFrame(f2.id, 'sq_nope'), /not found/);
  });
  await t('moveSeq: moves sequence + all frames (forgotten too) to another block, old folder removed, survives reopen', async () => {
    const dest = await M.addBlock({ name: 'Dest' });
    const mv = await M.addSeq(blk.id, { name: 'Mover' });
    const a = await M.addFrame(mv.id, { name: 'Mv A' });
    const b = await M.addFrame(mv.id, { name: 'Mv B' });
    (await M.getFrame(a.id)).elements.push(M.newElement('button', { name: 'Go' }));
    M.scheduleSave(await M.getFrame(a.id));
    await M.setForgotten('frame', b.id, true);
    await M.flush();
    await M.moveSeq(mv.id, dest.id);
    const tree = root.tree();
    assert(!tree.some((p) => p.startsWith(`blocks/${blk.id}/sequences/${mv.id}/`)), 'old folder gone');
    assert(tree.includes(`blocks/${dest.id}/sequences/${mv.id}/sequence.json`));
    assert(tree.includes(`blocks/${dest.id}/sequences/${mv.id}/frames/${a.id}.json`));
    assert(tree.includes(`blocks/${dest.id}/sequences/${mv.id}/frames/${b.id}.json`));
    await M.flush(); M.close(); await M.open(root);
    assert(!M.listSeqs(blk.id, false).some((s) => s.id === mv.id));
    assert.strictEqual(M.listSeqs(dest.id, false)[0].id, mv.id);
    assert.strictEqual(M.frameLabel(a.id), 'Dest › Mover › Mv A');
    assert.strictEqual((await M.getFrame(a.id)).blockId, dest.id);
    assert.strictEqual((await M.getFrame(a.id)).elements[0].name, 'Go');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(M.seqCounts(mv.id))), { frames: 1, forgottenFrames: 1 });
    await M.moveSeq(mv.id, dest.id); // no-op
    await assert.rejects(() => M.moveSeq(mv.id, 'bk_nope'), /not found/);
    await M.moveSeq(mv.id, blk.id); // and back again
    assert.strictEqual(M.listSeqs(blk.id, false).some((s) => s.id === mv.id), true);
  });
  await t('frames written by older versions (no v0.4 fields) load with defaults; new elements carry them', async () => {
    const fr = await M.getFrame(f1.id);
    const path = M.paths.frame(fr.blockId, fr.seqId, fr.id);
    const raw = await FT.store.readJSON(path);
    raw.elements.forEach((el) => { delete el.rotation; for (const k of ['fillType', 'gradFrom', 'gradTo', 'gradAngle', 'borderStyle', 'shadowX', 'shadowY', 'shadowBlur', 'shadowColor', 'shadowOpacity', 'lineHeight', 'letterSpacing', 'cursor']) delete el.visual[k]; });
    await FT.store.writeJSON(path, raw);
    M.close(); await M.open(root);
    const back = await M.getFrame(f1.id);
    assert(back.elements.length >= 2);
    back.elements.forEach((el) => { assert.strictEqual(el.rotation, 0); assert.strictEqual(el.visual.fillType, 'solid'); assert.strictEqual(el.visual.borderStyle, 'solid'); assert.strictEqual(el.visual.shadowBlur, 18); assert.strictEqual(el.visual.lineHeight, 1.25); });
    assert.strictEqual(M.newElement('shape').visual.cursor, 'auto');
  });
  await t('export describes gradient, border style, shadow, rotation, spacing, cursor', async () => {
    const fr = await M.getFrame(f1.id);
    const el = fr.elements.find((e) => e.type === 'button');
    Object.assign(el.visual, { fillType: 'gradient', gradFrom: '#111111', gradTo: '#eeeeee', gradAngle: 45, strokeWidth: 2, borderStyle: 'dashed', shadow: true, shadowX: 3, shadowY: 4, shadowBlur: 5, lineHeight: 1.6, letterSpacing: 2, cursor: 'pointer' });
    el.rotation = 15;
    const s = (await FT.exporter.build({ kind: 'frame', ids: [f1.id] }, { includeGuide: false })).text;
    for (const needle of ['gradient fill #111111 → #eeeeee at 45°', 'dashed', 'shadow 3px 4px blur 5px', 'rotated 15°', 'line-height 1.6', 'letter-spacing 2px', 'cursor pointer']) assert(s.includes(needle), 'missing: ' + needle);
  });
  console.log(`\n${n} checks passed${process.exitCode ? ' (with failures)' : ''}`);
})();
