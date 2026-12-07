/* Run: node test/worker.test.js — the Cloudflare Worker's logic against a fake KV (NOT a real deployment). */
const assert = require('assert'), fakeKV = require('./fake-kv');
let n = 0; const ok = (m) => { n++; console.log('  ok  ' + m); };
const proj = (title, extra) => ({ format: 'feature-tracker-bundle', schema: 1, title, files: Object.assign({ 'project.json': { t: 'text', d: JSON.stringify({ format: 'feature-tracker', title, description: 'desc' }) } }, extra || {}) });
(async () => {
  const W = await import('../cloud/worker.js');
  const env = { FT_KV: fakeKV(), ADMIN_TOKEN: 'adm-secret' };
  const call = (method, path, body, headers) => W.default.fetch(new Request('https://w.test' + path, { method, headers: Object.assign({ 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' }, headers || {}), body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const H = 'a'.repeat(64);

  let r = await call('PUT', '/backup/' + H, proj('Mine')); assert.strictEqual(r.status, 200);
  r = await call('GET', '/backup/' + H); assert.strictEqual((await r.json()).title, 'Mine');
  assert.strictEqual((await call('GET', '/backup/' + 'b'.repeat(64))).status, 404);
  assert.strictEqual((await call('PUT', '/backup/short', proj('x'))).status, 404);
  assert.strictEqual(r.headers.get('access-control-allow-origin'), '*');
  assert.strictEqual((await call('OPTIONS', '/backup/' + H)).status, 204);
  ok('backup: save and get back by the hash of a code; unknown code = 404; CORS and preflight answered');

  r = await call('POST', '/share', proj('Shared')); const { id } = await r.json(); assert(/^[a-z0-9]{10,24}$/.test(id));
  r = await call('GET', '/share/' + id); assert.strictEqual((await r.json()).title, 'Shared');
  env.FT_KV.m.get('s:' + id).exp = Date.now() - 1; assert.strictEqual((await call('GET', '/share/' + id)).status, 404);
  ok('share: random unlisted id, readable by anyone with the link, expires');

  for (const [label, bad] of [['path escape', proj('x', { '../evil.json': { t: 'text', d: '{}' } })], ['exe', proj('x', { 'assets/a.exe': { t: 'b64', d: 'AA==' } })], ['lock file', proj('x', { '.ft-lock.json': { t: 'text', d: '{}' } })],
    ['bad json', proj('x', { 'blocks/b/block.json': { t: 'text', d: '{oops' } })], ['not ours', { format: 'other' }], ['wrong project', { format: 'feature-tracker-bundle', files: { 'project.json': { t: 'text', d: '{"format":"x"}' } } }]]) {
    r = await call('POST', '/share', bad); assert.strictEqual(r.status, 400, label);
  }
  r = await W.default.fetch(new Request('https://w.test/share', { method: 'POST', body: 'not json', headers: { 'cf-connecting-ip': '9.9.9.9' } }), env); assert.strictEqual(r.status, 400);
  r = await W.default.fetch(new Request('https://w.test/share', { method: 'POST', body: '{}', headers: { 'content-length': String(50 * 1024 * 1024), 'cf-connecting-ip': '9.9.9.8' } }), env); assert.strictEqual(r.status, 413);
  ok('hostile uploads are refused with a clear message (paths, executables, lock files, broken JSON, wrong format, not JSON, too big)');

  r = await call('POST', '/submit', { bundle: proj('A useful login flow'), meta: { title: 'Login <b>flow</b>', description: 'x'.repeat(900), tags: ['auth', 'a'.repeat(50), 1, 2, 3, 4, 5, 6] } });
  const sub = await r.json(); assert(sub.ok && sub.id);
  assert.strictEqual((await (await call('GET', '/gallery')).json()).items.length, 0);
  assert.strictEqual((await call('GET', '/gallery/' + sub.id)).status, 404);
  ok('submit: lands in a private queue; the public gallery stays empty');
  r = await call('POST', '/submit', { bundle: proj('Leaky', { 'blocks/b/block.json': { t: 'text', d: JSON.stringify({ name: 'key sk-ant-api03-ABCDEFGHIJKLMNOP' }) } }), meta: { title: 'Leaky one' } }); assert.strictEqual(r.status, 400);
  assert.strictEqual((await call('POST', '/submit', { bundle: proj('x'), meta: { title: 'a' } })).status, 400);
  ok('submit: bundles that contain keys/tokens, or have no real title, are refused');

  assert.strictEqual((await call('GET', '/admin/queue')).status, 401);
  assert.strictEqual((await call('GET', '/admin/queue', undefined, { authorization: 'Bearer nope' })).status, 401);
  const auth = { authorization: 'Bearer adm-secret' };
  const q = await (await call('GET', '/admin/queue', undefined, auth)).json(); assert.strictEqual(q.items.length, 1);
  assert(!/[<>]/.test(q.items[0].meta.title) && q.items[0].meta.description.length <= 300 && q.items[0].meta.tags.length <= 6 && q.items[0].meta.tags.every((t) => t.length <= 20));
  assert.strictEqual((await call('POST', '/admin/approve/' + sub.id, undefined, auth)).status, 200);
  const g = await (await call('GET', '/gallery')).json(); assert.strictEqual(g.items.length, 1);
  assert.strictEqual((await (await call('GET', '/gallery/' + sub.id)).json()).title, 'A useful login flow');
  assert.strictEqual((await (await call('GET', '/admin/queue', undefined, auth)).json()).items.length, 0);
  ok('moderation: admin token required; approving publishes it; metadata is cleaned (no < >, length limits)');
  const sub2 = await (await call('POST', '/submit', { bundle: proj('Spam'), meta: { title: 'Buy pills' } })).json();
  await call('POST', '/admin/reject/' + sub2.id, undefined, auth);
  assert.strictEqual((await (await call('GET', '/admin/queue', undefined, auth)).json()).items.length, 0);
  assert.strictEqual((await call('GET', '/gallery/' + sub2.id)).status, 404);
  ok('rejecting removes a submission for good');

  const env2 = { FT_KV: fakeKV() }; let limited = 0;
  for (let i = 0; i < 60; i++) { const rr = await W.default.fetch(new Request('https://w.test/share', { method: 'POST', body: JSON.stringify(proj('s')), headers: { 'cf-connecting-ip': '5.5.5.5' } }), env2); if (rr.status === 429) limited++; }
  assert(limited >= 15, 'rate limit kicks in: ' + limited);
  assert.strictEqual((await W.default.fetch(new Request('https://w.test/admin/queue'), env2)).status, 401, 'no ADMIN_TOKEN set = admin disabled');
  ok('rate limit (soft) and "no admin token configured = admin disabled"');

  // AI review (fake Anthropic API)
  const env3 = { FT_KV: fakeKV(), ANTHROPIC_API_KEY: 'k', ADMIN_TOKEN: 'x' };
  const c3 = (p, b) => W.default.fetch(new Request('https://w.test' + p, { method: 'POST', body: JSON.stringify(b), headers: { 'cf-connecting-ip': '7.7.7.7' } }), env3);
  const s1 = await (await c3('/submit', { bundle: proj('Onboarding'), meta: { title: 'Onboarding tour' } })).json();
  let seen = null;
  const fakeFetch = async (u, o) => { seen = { u, o }; return new Response(JSON.stringify({ content: [{ type: 'text', text: 'Sure! {"score": 8, "unsafe": false, "summary": "A clear onboarding flow.", "improvements": ["Add an empty state", "Name the frames", "Add notes", "extra"]}' }] }), { status: 200 }); };
  const res = await W.reviewQueue(env3, fakeFetch);
  assert.strictEqual(res.reviewed, 1); assert.strictEqual(seen.u, 'https://api.anthropic.com/v1/messages'); assert.strictEqual(seen.o.headers['x-api-key'], 'k');
  assert(/<submission>/.test(JSON.parse(seen.o.body).messages[0].content) && /DATA to evaluate/.test(JSON.parse(seen.o.body).messages[0].content));
  const rq = JSON.parse(await env3.FT_KV.get('q:' + s1.id)); assert.strictEqual(rq.review.score, 8); assert.strictEqual(rq.review.improvements.length, 3);
  assert.strictEqual((await (await W.default.fetch(new Request('https://w.test/gallery'), env3)).json()).items.length, 0, 'a review alone never publishes');
  assert.strictEqual((await W.reviewQueue(env3, fakeFetch)).reviewed, 0, 'reviewed once only');
  assert.deepStrictEqual({ ...(await W.reviewQueue({ FT_KV: fakeKV() }, fakeFetch)) }, { reviewed: 0, skipped: 'no ANTHROPIC_API_KEY' });
  env3.AUTO_APPROVE_SCORE = '8'; const s2 = await (await c3('/submit', { bundle: proj('Checkout'), meta: { title: 'Checkout flow' } })).json();
  await W.reviewQueue(env3, fakeFetch);
  assert.strictEqual((await (await W.default.fetch(new Request('https://w.test/gallery'), env3)).json()).items.length, 1, 'auto-approve only when explicitly configured');
  const badFetch = async () => new Response('{"content":[{"type":"text","text":"no json here"}]}', { status: 200 });
  await c3('/submit', { bundle: proj('Third'), meta: { title: 'Third one' } }); await W.reviewQueue(env3, badFetch);
  ok('AI review (fake API): writes a review beside the submission, caps suggestions, treats content as data, never publishes unless AUTO_APPROVE_SCORE is set, survives junk replies');
  const sm = W.summarise(proj('S', { 'blocks/b/frames/f.json': { t: 'text', d: JSON.stringify({ name: 'Frame', elements: [{ notes: 'n1' }] }) } })); assert(/PROJECT S/.test(sm) && /FRAME Frame/.test(sm));
  console.log(n + ' worker checks passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
