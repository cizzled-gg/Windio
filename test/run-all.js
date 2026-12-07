#!/usr/bin/env node
/* Feature Tracker — run the whole test suite.
 *   npm test                      everything (about 12–15 min on a 2-core machine)
 *   npm run test:fast             only the quick Node tests (no browser, ~10 s)
 *   node test/run-all.js --jobs 2 run two browser tests at the same time (faster on 4+ cores)
 *   node test/run-all.js --match ui1   only files whose name contains "ui1"
 *   node test/run-all.js --list        show what would run
 *   --bail  stop at the first failure      --timeout 300  seconds allowed per file      --only node|ui
 * Every file is an ordinary script (`node test/<name>.test.js`) that exits 1 on failure, so you can also run one on its own.
 * A file counts as a "browser test" when it uses Playwright; those need Chromium: `npx playwright install --with-deps chromium`. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), { spawn, spawnSync } = require('child_process');
const DIR = __dirname, ROOT = path.join(DIR, '..');
const argv = process.argv.slice(2), has = (f) => argv.includes(f), val = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

const all = fs.readdirSync(DIR).filter((f) => (/\.test\.js$/.test(f) || f === 'selftest.run.js') && !f.startsWith('_'))
  .map((f) => ({ file: f, kind: /require\(['"]playwright['"]\)/.test(fs.readFileSync(path.join(DIR, f), 'utf8')) ? 'ui' : 'node' }));
const nat = (a, b) => a.file.localeCompare(b.file, undefined, { numeric: true });
const only = val('--only', ''), match = val('--match', '');
let todo = all.filter((t) => (!only || t.kind === only) && (!match || t.file.includes(match))).sort((a, b) => (a.kind === b.kind ? nat(a, b) : a.kind === 'node' ? -1 : 1));

if (has('--list')) { for (const t of todo) console.log(`${t.kind.padEnd(4)} ${t.file}`); process.exit(0); }
if (!todo.length) { console.error('No test files match.'); process.exit(2); }
if (has('--help') || has('-h')) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 11).join('\n')); process.exit(0); }

const timeoutS = Number(val('--timeout', '300')), jobs = Math.max(1, Number(val('--jobs', '1')) || 1), bail = has('--bail');
const plain = !process.stdout.isTTY || !!process.env.CI;

if (todo.some((t) => t.kind === 'ui')) {
  const r = spawnSync(process.execPath, ['-e', "require('playwright').chromium.launch().then(b=>b.close()).catch(e=>{console.error(e.message.split('\\n')[0]);process.exit(1)})"], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) {
    console.error('The browser tests need Playwright and Chromium, and they are not ready here:\n  ' + ((r.stderr || r.stdout || '').trim().split('\n')[0] || 'unknown error') +
      '\n\nFix:  npm install && npx playwright install --with-deps chromium\n(or run just the quick tests: npm run test:fast)');
    process.exit(2);
  }
}

const results = [];
function runOne(t) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let out = '', killed = false;
    const p = spawn(process.execPath, [path.join(DIR, t.file)], { cwd: ROOT, env: Object.assign({}, process.env, { FORCE_COLOR: '0' }) });
    const timer = setTimeout(() => { killed = true; p.kill('SIGKILL'); }, timeoutS * 1000);
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => {
      clearTimeout(timer);
      const secs = (Date.now() - t0) / 1000, lines = out.split('\n').map((l) => l.trimEnd()).filter(Boolean);
      const r = { file: t.file, kind: t.kind, ok: code === 0 && !killed, secs, code, killed, summary: (lines.filter((l) => /\b(passed|checks?|scenarios?)\b/i.test(l) && !/^\s+(ok|at)\b/.test(l)).slice(-1)[0] || lines.slice(-1)[0] || '').trim(), tail: lines.slice(-40).join('\n') };
      results.push(r);
      console.log(`${r.ok ? ' PASS' : ' FAIL'}  ${t.file.padEnd(24)} ${secs.toFixed(1).padStart(6)}s  ${r.ok ? r.summary.slice(0, 90) : killed ? `timed out after ${timeoutS}s` : `exit code ${code}`}`);
      if (!r.ok) console.log(r.tail.split('\n').map((l) => '        │ ' + l).join('\n'));
      resolve(r);
    });
  });
}
(async () => {
  const t0 = Date.now(); console.log(`Running ${todo.length} test files (${todo.filter((t) => t.kind === 'node').length} quick Node, ${todo.filter((t) => t.kind === 'ui').length} browser), ${jobs} at a time…\n`);
  const queue = todo.slice(); let stop = false;
  const worker = async () => { while (queue.length && !stop) { const t = queue.shift(); const r = await runOne(t); if (!r.ok && bail) stop = true; } };
  // quick Node tests first (one at a time keeps the output readable), then the browser tests
  const nodes = queue.filter((t) => t.kind === 'node'); queue.splice(0, queue.length, ...queue.filter((t) => t.kind !== 'node'));
  for (const t of nodes) { if (stop) break; const r = await runOne(t); if (!r.ok && bail) stop = true; }
  await Promise.all(Array.from({ length: Math.min(jobs, queue.length || 1) }, worker));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} files passed in ${((Date.now() - t0) / 60000).toFixed(1)} min on ${os.cpus().length} CPU(s).`);
  if (failed.length) console.log('FAILED: ' + failed.map((f) => f.file).join(', ') + '\nRe-run one with:  node test/' + failed[0].file);
  try { fs.writeFileSync(path.join(DIR, '.last-run.json'), JSON.stringify({ at: new Date().toISOString(), node: process.version, results: results.map(({ tail, ...r }) => r) }, null, 1)); } catch (e) { /* read-only checkout: no report file */ }
  process.exit(failed.length || stop ? 1 : 0);
})();
