/* Run: node test/cloud-check.test.js — tools/check-cloud.js against the real worker code behind a local server (fake KV). */
const http = require('http'), assert = require('assert'), fakeKV = require('./fake-kv'), { run } = require('../tools/check-cloud.js');
let n = 0; const ok = (m) => { n++; console.log('  ok  ' + m); };
async function serve(env) {
  const W = await import('../cloud/worker.js');
  const srv = http.createServer(async (q, r) => {
    const chunks = []; for await (const c of q) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const res = await W.default.fetch(new Request('http://x' + q.url, { method: q.method, headers: q.headers, body: ['GET', 'HEAD'].includes(q.method) ? undefined : body }), env);
    r.writeHead(res.status, Object.fromEntries(res.headers)); r.end(Buffer.from(await res.arrayBuffer()));
  });
  await new Promise((res) => srv.listen(0, '127.0.0.1', res));
  return { url: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
}
(async () => {
  let s = await serve({ FT_KV: fakeKV(), ADMIN_TOKEN: 'tok-123', ALLOWED_ORIGIN: 'https://me.github.io' });
  let r = await run(s.url, { origin: 'https://me.github.io', admin: 'tok-123' });
  assert.strictEqual(r.length, 10); assert(r.every((x) => x.status === 'pass'), JSON.stringify(r.filter((x) => x.status !== 'pass')));
  ok('a correctly configured worker passes all 10 checks (including admin)');
  r = await run(s.url, { origin: 'https://me.github.io' });
  assert.strictEqual(r.filter((x) => x.status === 'skip').length, 1); assert.strictEqual(r[9].status, 'skip'); assert.strictEqual(r.filter((x) => x.status === 'fail').length, 0);
  ok('without a token, only check 10 is skipped');
  r = await run(s.url, { origin: 'https://other.example', admin: 'tok-123' });
  assert.strictEqual(r[1].status, 'fail'); assert(/ALLOWED_ORIGIN/.test(r[1].note));
  ok('wrong ALLOWED_ORIGIN is caught by check 2 with a fix hint');
  r = await run(s.url, { origin: 'https://me.github.io', admin: 'wrong' });
  assert.strictEqual(r[9].status, 'fail'); assert(/wrangler secret put/.test(r[9].note) || /token/.test(r[9].note));
  ok('wrong admin token is caught by check 10');
  s.close();
  s = await serve({ FT_KV: fakeKV() });   // ADMIN_TOKEN never set
  r = await run(s.url, { admin: 'anything' });
  assert.strictEqual(r[8].status, 'pass', 'admin is closed when no token is configured'); assert.strictEqual(r[9].status, 'fail');
  ok('no ADMIN_TOKEN configured: admin stays closed (9 passes) and check 10 explains why it fails');
  s.close();
  r = await run('http://127.0.0.1:9', {});
  assert(r.every((x) => x.status === 'fail') || r.filter((x) => x.status === 'fail').length >= 8);
  r = await run('http://insecure.example', {});
  assert.strictEqual(r[0].status, 'fail');
  ok('unreachable or non-https addresses fail with a message instead of crashing');
  console.log(n + ' cloud-check tests passed');
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
