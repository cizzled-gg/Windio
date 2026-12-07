/* Run: node test/site.test.js — tools/build-site.js and tools/bump-version.js. */
const assert = require('assert'), fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'); let n = 0; const ok = (m) => { n++; console.log('  ok  ' + m); };
const { build } = require('../tools/build-site.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ft-site-'));
const r = build(path.join(tmp, 'site'));
assert(r.files > 40); assert.strictEqual(r.version, require('../package.json').version);
for (const f of ['index.html', 'sw.js', 'manifest.webmanifest', 'config.json', 'js/app.js', 'gallery/index.json', 'icons/icon-512.png', '.nojekyll']) assert(fs.existsSync(path.join(r.out, f)), f);
for (const f of ['test', 'cloud', 'tools', 'docs', 'package.json', 'HANDOFF.md', 'node_modules']) assert(!fs.existsSync(path.join(r.out, f)), f + ' must not be published');
ok('build-site copies the app (and only the app), checks sw.js and the gallery are complete');
assert.throws(() => build(ROOT), /Refusing/);
ok('build-site refuses to wipe the project folder');
// bump-version on a scratch copy
const cp = path.join(tmp, 'copy'); fs.mkdirSync(path.join(cp, 'js'), { recursive: true }); fs.mkdirSync(path.join(cp, 'tools'));
for (const f of ['package.json', 'js/core.js', 'sw.js', 'tools/bump-version.js']) fs.copyFileSync(path.join(ROOT, f), path.join(cp, f));
execFileSync(process.execPath, [path.join(cp, 'tools/bump-version.js'), '9.8.7'], { encoding: 'utf8' });
assert.strictEqual(JSON.parse(fs.readFileSync(path.join(cp, 'package.json'), 'utf8')).version, '9.8.7');
assert(/FT\.VERSION = '9\.8\.7'/.test(fs.readFileSync(path.join(cp, 'js/core.js'), 'utf8'))); assert(/const VERSION = '9\.8\.7'/.test(fs.readFileSync(path.join(cp, 'sw.js'), 'utf8')));
assert.throws(() => execFileSync(process.execPath, [path.join(cp, 'tools/bump-version.js'), 'banana'], { stdio: 'pipe' }));
ok('bump-version sets package.json, core.js and sw.js together and rejects bad input');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(n + ' site tooling checks passed');
