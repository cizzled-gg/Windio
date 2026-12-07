/* A tiny stand-in for a Cloudflare KV namespace (get/put/delete/list + expirationTtl), for tests. */
module.exports = function fakeKV() {
  const m = new Map();
  return {
    m,
    async get(k) { const e = m.get(k); if (!e) return null; if (e.exp && e.exp < Date.now()) { m.delete(k); return null; } return e.v; },
    async put(k, v, o) { m.set(k, { v: String(v), exp: o && o.expirationTtl ? Date.now() + o.expirationTtl * 1000 : 0, meta: o && o.metadata }); },
    async delete(k) { m.delete(k); },
    async list(o) { return { keys: [...m.keys()].filter((k) => !o || !o.prefix || k.startsWith(o.prefix)).map((name) => ({ name })) }; },
  };
};
