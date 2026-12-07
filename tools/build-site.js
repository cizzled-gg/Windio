#!/usr/bin/env node
/* Copy exactly the files the hosted app needs into a folder (default _site) and check that the service worker's file list is complete.
 *   node tools/build-site.js [out-dir]
 * Used by the GitHub Pages workflow; also handy for any static host (Cloudflare Pages, Netlify drop, a USB stick). Tests, cloud/ and docs are left out. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const FILES = ['index.html', 'player.html', 'selftest.html', 'manifest.webmanifest', 'sw.js', 'config.json'], DIRS = ['css', 'js', 'icons', 'gallery'];

function build(out) {
  out = path.resolve(out || path.join(ROOT, '_site'));
  if (out === ROOT || ROOT.startsWith(out + path.sep)) throw new Error('Refusing to use ' + out + ' as the output folder.');
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  for (const f of FILES) fs.copyFileSync(path.join(ROOT, f), path.join(out, f));
  for (const d of DIRS) fs.cpSync(path.join(ROOT, d), path.join(out, d), { recursive: true });
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  // every file the service worker precaches must exist in the output, or the install would fail on the real host
  const sw = fs.readFileSync(path.join(out, 'sw.js'), 'utf8'), list = /const ASSETS = \[([\s\S]*?)\];/.exec(sw);
  if (!list) throw new Error('Could not read ASSETS from sw.js');
  const missing = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((a) => a !== './' && !fs.existsSync(path.join(out, a)));
  if (missing.length) throw new Error('sw.js lists files that are not in the site: ' + missing.join(', '));
  const gal = JSON.parse(fs.readFileSync(path.join(out, 'gallery/index.json'), 'utf8'));
  const gm = (gal.items || []).map((i) => i.file).filter((f) => !fs.existsSync(path.join(out, f)));
  if (gm.length) throw new Error('gallery/index.json lists files that are not in the site: ' + gm.join(', '));
  let n = 0; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : n++; })(out);
  return { out, files: n, version: /const VERSION = '([^']+)'/.exec(sw)[1] };
}
module.exports = { build };
if (require.main === module) { try { const r = build(process.argv[2]); console.log(`Built ${r.files} files (version ${r.version}) into ${r.out}`); } catch (e) { console.error('build-site: ' + e.message); process.exit(1); } }
