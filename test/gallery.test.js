/* Run: node test/gallery.test.js — every starter template is a valid project, opens, has notes, and has no broken links. */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ctx = vm.createContext({ console, JSON, Math, Date, Promise, Blob, File, btoa, atob, TextEncoder, Uint8Array, setTimeout, clearTimeout, URL });
ctx.globalThis = ctx;
for (const f of ['core', 'store', 'model', 'memfs', 'bundle', 'flow']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx);
const FT = ctx.FT, M = FT.model; let n = 0; const ok = (m) => { n++; console.log('  ok  ' + m); };
(async () => {
  const idx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'gallery', 'index.json'), 'utf8'));
  assert(idx.items.length >= 13, 'at least 13 templates');
  assert.strictEqual(new Set(idx.items.map((i) => i.id)).size, idx.items.length, 'unique ids');
  ok(idx.items.length + ' templates listed, ids unique');
  let frames = 0, links = 0;
  for (const it of idx.items) {
    assert(it.title && it.description && it.tags && it.tags.length && !/^[a-z]+:/i.test(it.file) && !it.file.includes('..'), it.id + ': metadata');
    const b = JSON.parse(fs.readFileSync(path.join(__dirname, '..', it.file), 'utf8'));
    assert.strictEqual(FT.bundle.validate(b).length, 0, it.id + ': valid bundle');
    const mem = FT.memfs.create(it.id); await FT.bundle.unpack(b, mem); await M.open(mem, { force: true });
    assert.strictEqual(M.problems().length, 0, it.id + ': opens without problems');
    const ids = new Set(), loaded = {};
    for (const bl of M.listBlocks(false)) for (const sq of M.listSeqs(bl.id, false)) for (const f of M.listFrames(sq.id, false)) { ids.add(f.id); loaded[f.id] = await M.getFrame(f.id); }
    for (const [id, fr] of Object.entries(loaded)) {
      frames++;
      assert(fr.notes && fr.notes.length > 20, `${it.id}/${fr.name}: has designer notes (the point of a template)`);
      assert(fr.elements.length >= 1, `${it.id}/${fr.name}: not empty`);
      for (const l of FT.flow.links(fr)) { links++; assert(ids.has(l.to), `${it.id}/${fr.name}: link to a frame that does not exist`); }
    }
    assert(ids.size >= 3, it.id + ': at least 3 frames');
    M.close();
  }
  ok(`${frames} frames across all templates have notes and elements; ${links} links all point at real frames`);
  console.log(n + ' gallery checks passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
