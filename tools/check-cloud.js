#!/usr/bin/env node
/* Feature Tracker — smoke check for a deployed cloud/ Worker.
 *   node tools/check-cloud.js https://feature-tracker.<you>.workers.dev [--origin https://<you>.github.io] [--admin <ADMIN_TOKEN>]
 * Runs the 10 checks of docs/DEPLOY.md §6 and exits 1 if any fails. Needs Node 20+. No dependencies.
 * Side effects (small): one backup key, one share link (expires by itself) and one queued submission (removed if --admin is given).
 * Token can also come from the FT_ADMIN_TOKEN environment variable (keeps it out of your shell history). */
'use strict';
const crypto = require('crypto');

const bundle = (title, extra) => ({ format: 'feature-tracker-bundle', schema: 1, title, files: Object.assign({ 'project.json': { t: 'text', d: JSON.stringify({ format: 'feature-tracker', title, description: 'smoke check' }) } }, extra || {}) });

async function run(base, opts) {
  opts = opts || {};
  base = String(base).replace(/\/+$/, '');
  const out = [];
  const origin = opts.origin || '';
  const call = async (method, path, body, headers) => {
    const res = await fetch(base + path, { method, headers: Object.assign(body !== undefined ? { 'content-type': 'application/json' } : {}, headers || {}), body: body !== undefined ? JSON.stringify(body) : undefined });
    let data = null; try { data = await res.clone().json(); } catch (e) { /* not JSON */ }
    return { status: res.status, data, headers: res.headers };
  };
  const step = async (n, name, fn) => {
    try { const r = await fn(); out.push({ n, name, status: r && r.skip ? 'skip' : 'pass', note: (r && (r.skip || r.note)) || '' }); }
    catch (e) { out.push({ n, name, status: 'fail', note: e.message || String(e) }); }
  };
  const need = (cond, msg) => { if (!cond) throw new Error(msg); };
  const code = crypto.randomBytes(16).toString('hex'), hash = crypto.createHash('sha256').update(code).digest('hex'), title = 'smoke-' + code.slice(0, 6);
  let queuedId = null;

  await step(1, 'The Worker answers over HTTPS with JSON', async () => {
    need(/^https:\/\//.test(base) || /^http:\/\/(localhost|127\.0\.0\.1)/.test(base), 'Use the https:// address (http only works for localhost).');
    const r = await call('GET', '/gallery');
    need(r.status === 200, `GET /gallery returned ${r.status}. Is the address right and the Worker deployed?`);
    need(r.data && Array.isArray(r.data.items), 'GET /gallery did not return {items:[…]} — this is not the Feature Tracker Worker.');
  });
  await step(2, 'CORS: your site is allowed and preflight works', async () => {
    const r = await call('OPTIONS', '/backup/' + hash, undefined, origin ? { origin, 'access-control-request-method': 'PUT' } : {});
    need(r.status === 204, `OPTIONS returned ${r.status} (expected 204).`);
    const allow = r.headers.get('access-control-allow-origin');
    need(allow, 'No Access-Control-Allow-Origin header. Browsers would block the app.');
    if (origin) need(allow === origin || allow === '*', `ALLOWED_ORIGIN is “${allow}” but your site is “${origin}”. Fix [vars] ALLOWED_ORIGIN in wrangler.toml and deploy again.`);
    return { note: allow === '*' ? 'allows every site (“*”) — fine for testing; set ALLOWED_ORIGIN to your own address before sharing it' : 'allows ' + allow };
  });
  await step(3, 'Backup round trip (save, then read back)', async () => {
    const put = await call('PUT', '/backup/' + hash, bundle(title));
    need(put.status === 200, `PUT /backup returned ${put.status}: ${(put.data && put.data.error) || ''}`);
    const got = await call('GET', '/backup/' + hash);
    need(got.status === 200 && got.data && got.data.title === title, `GET /backup returned ${got.status} and ${got.data ? 'different data' : 'no data'}.`);
  });
  await step(4, 'A wrong code finds nothing (404)', async () => {
    const r = await call('GET', '/backup/' + crypto.createHash('sha256').update('not-' + code).digest('hex'));
    need(r.status === 404, `Expected 404, got ${r.status}.`);
  });
  await step(5, 'Share link round trip', async () => {
    const mk = await call('POST', '/share', bundle(title + '-share'));
    need(mk.status === 200 && mk.data && /^[a-z0-9]{10,24}$/.test(mk.data.id || ''), `POST /share returned ${mk.status}: ${(mk.data && mk.data.error) || ''}`);
    const rd = await call('GET', '/share/' + mk.data.id);
    need(rd.status === 200 && rd.data && rd.data.title === title + '-share', `GET /share/<id> returned ${rd.status}.`);
    return { note: `expires after ${mk.data.expiresInDays} days` };
  });
  await step(6, 'A hostile upload is refused (400)', async () => {
    const r = await call('POST', '/share', bundle('x', { '../evil.json': { t: 'text', d: '{}' } }));
    need(r.status === 400, `A path-escape bundle got ${r.status}, expected 400 — the validation is not running.`);
  });
  await step(7, 'A submission goes to the private queue, not the public gallery', async () => {
    const r = await call('POST', '/submit', { bundle: bundle(title + '-sub'), meta: { title: title + ' submission', description: 'smoke check — safe to delete' } });
    need(r.status === 200 && r.data && r.data.id, `POST /submit returned ${r.status}: ${(r.data && r.data.error) || ''}`);
    queuedId = r.data.id;
    const g = await call('GET', '/gallery');
    need(g.status === 200 && !g.data.items.some((i) => i && (i.id === queuedId)), 'The new submission is already in the public gallery!');
    const d = await call('GET', '/gallery/' + queuedId);
    need(d.status === 404, `The submission can be fetched publicly (${d.status}).`);
  });
  await step(8, 'A submission containing a key-like secret is refused', async () => {
    const r = await call('POST', '/submit', { bundle: bundle('leak', { 'blocks/b/block.json': { t: 'text', d: JSON.stringify({ note: 'sk-ant-api03-' + 'A'.repeat(24) }) } }), meta: { title: 'Leaky one' } });
    need(r.status === 400, `Expected 400, got ${r.status}.`);
  });
  await step(9, 'Admin calls are closed without the right token (401)', async () => {
    const a = await call('GET', '/admin/queue');
    const b = await call('GET', '/admin/queue', undefined, { authorization: 'Bearer definitely-wrong-' + code });
    need(a.status === 401 && b.status === 401, `Without/with a wrong token the queue answered ${a.status}/${b.status}. Run: wrangler secret put ADMIN_TOKEN`);
  });
  await step(10, 'Admin works with your token (lists, then removes the test submission)', async () => {
    if (!opts.admin) return { skip: 'skipped — pass --admin <token> (or set FT_ADMIN_TOKEN) to check this' };
    const H = { authorization: 'Bearer ' + opts.admin };
    const q = await call('GET', '/admin/queue', undefined, H);
    need(q.status === 200, `With your token the queue answered ${q.status}. Is the token the same one you set with wrangler secret put?`);
    need(q.data.items.some((i) => i.id === queuedId), 'The test submission is not in the queue listing.');
    const rj = await call('POST', '/admin/reject/' + queuedId, {}, H);
    need(rj.status === 200, `Reject returned ${rj.status}.`);
    const q2 = await call('GET', '/admin/queue', undefined, H);
    need(!q2.data.items.some((i) => i.id === queuedId), 'The test submission is still queued after reject.');
  });
  return out;
}

module.exports = { run };

if (require.main === module) {
  const argv = process.argv.slice(2), flag = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : ''; };
  const base = argv.find((a) => /^https?:\/\//.test(a));
  if (!base || argv.includes('--help')) { console.log('Usage: node tools/check-cloud.js https://<worker-address> [--origin https://<you>.github.io] [--admin <token>]'); process.exit(base ? 0 : 2); }
  run(base, { origin: flag('--origin'), admin: flag('--admin') || process.env.FT_ADMIN_TOKEN || '' }).then((rs) => {
    for (const r of rs) console.log(`${r.status === 'pass' ? ' ✔' : r.status === 'skip' ? ' –' : ' ✘'} ${String(r.n).padStart(2)}. ${r.name}${r.note ? '\n        ' + r.note : ''}`);
    const bad = rs.filter((r) => r.status === 'fail').length, skipped = rs.filter((r) => r.status === 'skip').length;
    console.log(`\n${rs.length - bad - skipped} passed, ${bad} failed, ${skipped} skipped.` + (bad ? '  See docs/DEPLOY.md §7 for what each failure means.' : ''));
    process.exit(bad ? 1 : 0);
  }).catch((e) => { console.error('Could not run the check:', e.message); process.exit(2); });
}
