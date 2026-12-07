/* Run: node test/bundle.test.js — in-memory folder, .ftproj bundles, and the whole model running on top of them (DOM-free). */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ctx = vm.createContext({ console, JSON, Math, Date, Promise, Blob, File, btoa, atob, TextEncoder, Uint8Array, setTimeout, clearTimeout, URL, structuredClone });
ctx.globalThis = ctx;
for (const f of ['core', 'store', 'model', 'memfs', 'bundle']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx);
const FT = ctx.FT, M = FT.model; let n = 0; const ok = (m) => { n++; console.log('  ok  ' + m); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
(async () => {
  const mem = FT.memfs.create('ws');
  const f = await (await mem.getFileHandle('a.txt', { create: true })).createWritable(); await f.write('héllo'); await f.close();
  assert.strictEqual(await (await (await mem.getFileHandle('a.txt')).getFile()).text(), 'héllo');
  await assert.rejects(() => mem.getFileHandle('nope'), (e) => e.name === 'NotFoundError');
  await assert.rejects(() => mem.getDirectoryHandle('a.txt'), (e) => e.name === 'TypeMismatchError');
  ok('memfs behaves like a folder handle (read/write/missing/mismatch)');

  const ws = FT.memfs.create('proj');
  await M.create(ws, { title: 'Bundle demo', description: 'd', type: 'Web app' });
  const b = await M.addBlock({ name: 'Auth' }), s = await M.addSeq(b.id, { name: 'Login' }), fr = await M.addFrame(s.id, { name: 'Form' });
  const frame = await M.getFrame(fr.id); frame.elements.push(M.newElement('shape', { name: 'Box' }));
  M.scheduleSave(frame); await M.flush();
  await FT.store.setRoot(ws); const aw = await (await (await ws.getDirectoryHandle('assets', { create: true })).getFileHandle('pic.png', { create: true })).createWritable(); await aw.write(new Blob([PNG], { type: 'image/png' })); await aw.close();
  ok('the whole model (create, blocks, sequences, frames, save) runs on an in-memory folder');

  const bundle = await FT.bundle.pack(ws);
  assert.strictEqual(bundle.format, 'feature-tracker-bundle'); assert.strictEqual(bundle.title, 'Bundle demo');
  const names = Object.keys(bundle.files); assert(names.includes('project.json') && names.some((p) => /frames\/.*\.json$/.test(p)) && names.includes('assets/pic.png'));
  assert(!names.some((p) => /ft-lock|exports/.test(p)));
  assert.strictEqual(bundle.files['assets/pic.png'].t, 'b64');
  assert.strictEqual(FT.bundle.validate(JSON.parse(JSON.stringify(bundle))).length, 0);
  ok('pack: whole project in one JSON object; no lock files; binary assets as base64');

  const out = FT.memfs.create('copy');
  const cnt = await FT.bundle.unpack(JSON.parse(JSON.stringify(bundle)), out, (p) => { p.id = 'new-id'; p.forkedFrom = { title: 'Bundle demo' }; });
  assert.strictEqual(cnt, names.length);
  const pj = JSON.parse(await (await (await out.getFileHandle('project.json')).getFile()).text());
  assert.strictEqual(pj.id, 'new-id'); assert.strictEqual(pj.forkedFrom.title, 'Bundle demo');
  const png2 = Buffer.from(await (await (await (await out.getDirectoryHandle('assets')).getFileHandle('pic.png')).getFile()).arrayBuffer());
  assert(png2.equals(PNG));
  await M.open(out, { force: true });
  assert.strictEqual(M.project().title, 'Bundle demo'); assert.strictEqual(M.project().forkedFrom.title, 'Bundle demo');
  const again = await M.getFrame(fr.id); assert.strictEqual(again.elements.length, 1);
  ok('unpack: round-trips byte-exactly, the copy opens as a project, fork metadata survives');

  const hostile = (files) => FT.bundle.validate({ format: 'feature-tracker-bundle', files });
  const P = { 'project.json': { t: 'text', d: JSON.stringify({ format: 'feature-tracker' }) } };
  assert(hostile(Object.assign({}, P, { '../evil.json': { t: 'text', d: '{}' } })).length);
  assert(hostile(Object.assign({}, P, { 'blocks/../../x.json': { t: 'text', d: '{}' } })).length);
  assert(hostile(Object.assign({}, P, { '/abs.json': { t: 'text', d: '{}' } })).length);
  assert(hostile(Object.assign({}, P, { 'assets/run.exe': { t: 'b64', d: 'AA==' } })).length);
  assert(hostile(Object.assign({}, P, { '.ft-lock.json': { t: 'text', d: '{}' } })).length);
  assert(hostile(Object.assign({}, P, { 'assets/a.png': { t: 'weird', d: 'x' } })).length);
  assert(FT.bundle.validate(null).length && FT.bundle.validate({ format: 'x' }).length && FT.bundle.validate({ format: 'feature-tracker-bundle' }).length);
  assert(hostile({}).length); assert(hostile({ 'project.json': { t: 'text', d: 'not json' } }).length);
  await assert.rejects(() => FT.bundle.unpack({ format: 'feature-tracker-bundle', files: { 'project.json': { t: 'text', d: '{}' } } }, FT.memfs.create('x')));
  await assert.rejects(() => FT.bundle.unpack({ format: 'feature-tracker-bundle', files: Object.assign({}, P, { 'blocks/b/block.json': { t: 'text', d: '{broken' } }) }, FT.memfs.create('x')));
  ok('hostile bundles are refused: path escapes, absolute paths, executables, lock files, bad entries, broken JSON');
  console.log(n + ' bundle checks passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
