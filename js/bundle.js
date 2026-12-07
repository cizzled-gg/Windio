/* Feature Tracker — bundle: a whole project folder as ONE JSON file (.ftproj). Used for sharing, the browser workspace, cloud backup and the gallery.
 * Everything inside a bundle is untrusted input: paths are whitelisted, sizes are capped, and project data is re-sanitised when opened. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const FORMAT = 'feature-tracker-bundle';
  const LIMITS = { files: 4000, bytes: 60 * 1024 * 1024 };
  const TEXT = /\.(json|txt|md)$/i;
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon' };

  const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return g.btoa(s); };
  const fromB64 = (b) => { const s = g.atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };

  /** Which paths a bundle may contain: project.json, blocks/**.json, assets/<file>. Never lock files, exports or anything with .. */
  function safePath(p) {
    if (typeof p !== 'string' || p.length > 300 || /[\\\0]/.test(p) || p.startsWith('/') || p.split('/').some((s) => s === '' || s === '.' || s === '..')) return false;
    return p === 'project.json' || (/^blocks\//.test(p) && /\.json$/i.test(p)) || (/^assets\/[^/]+$/.test(p) && /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(p));
  }

  async function walk(dir, prefix, out) {
    for await (const [name, h] of dir.entries()) {
      const path = prefix + name;
      if (h.kind === 'directory') { if (!/^(exports|\.)/.test(name) || prefix) await walk(h, path + '/', out); continue; }
      if (safePath(path)) out.push([path, h]);
    }
  }
  /** Folder handle -> bundle object. */
  async function pack(dir, meta) {
    const found = []; await walk(dir, '', found);
    const files = {}; let bytes = 0;
    for (const [path, fh] of found) {
      const f = await fh.getFile();
      if (TEXT.test(path)) { const t = await f.text(); files[path] = { t: 'text', d: t }; bytes += t.length; }
      else { const u = new Uint8Array(await f.arrayBuffer()); files[path] = { t: 'b64', d: toB64(u) }; bytes += u.length; }
      if (bytes > LIMITS.bytes || Object.keys(files).length > LIMITS.files) throw new Error('This project is too big to put in one file (over 60 MB or 4000 files).');
    }
    if (!files['project.json']) throw new Error('Not a Feature Tracker project (no project.json).');
    let title = '';
    try { title = JSON.parse(files['project.json'].d).title || ''; } catch (e) { /* damaged project.json is still bundled */ }
    return Object.assign({ format: FORMAT, schema: 1, appVersion: FT.VERSION, created: new Date().toISOString(), title, files }, meta || {});
  }
  /** Check an untrusted bundle. Returns a list of problems (empty = fine). */
  function validate(b) {
    const bad = [];
    if (!b || typeof b !== 'object' || b.format !== FORMAT) return ['This is not a Feature Tracker project file.'];
    if (!b.files || typeof b.files !== 'object' || Array.isArray(b.files)) return ['The file list is missing.'];
    const names = Object.keys(b.files);
    if (names.length > LIMITS.files) bad.push('Too many files.');
    if (!b.files['project.json']) bad.push('project.json is missing.');
    let bytes = 0;
    for (const n of names) {
      const f = b.files[n];
      if (!safePath(n)) { bad.push('Unsafe or unexpected path: ' + String(n).slice(0, 60)); continue; }
      if (!f || (f.t !== 'text' && f.t !== 'b64') || typeof f.d !== 'string') { bad.push('Broken entry: ' + n); continue; }
      bytes += f.d.length;
    }
    if (bytes > LIMITS.bytes * 1.4) bad.push('Too big.');
    if (b.files['project.json'] && b.files['project.json'].t === 'text') {
      try { const p = JSON.parse(b.files['project.json'].d); if (!p || p.format !== FT.FORMAT) bad.push('project.json is not a Feature Tracker project.'); } catch (e) { bad.push('project.json is not valid JSON.'); }
    }
    return bad;
  }
  /** Bundle object -> files written into an (empty) folder handle. `patchProject(p)` may edit project.json first (used for forks). */
  async function unpack(b, dir, patchProject) {
    const bad = validate(b);
    if (bad.length) throw new Error(bad[0]);
    for (const [path, f] of Object.entries(b.files)) {
      let data;
      if (f.t === 'text') {
        data = f.d;
        if (path === 'project.json' && patchProject) { const p = JSON.parse(data); patchProject(p); data = JSON.stringify(p, null, 1); }
        JSON.parse(path.endsWith('.json') ? data : '0'); // a damaged JSON file is rejected here, not discovered later
      } else data = fromB64(f.d);
      const parts = path.split('/'), name = parts.pop();
      let d = dir; for (const s of parts) d = await d.getDirectoryHandle(s, { create: true });
      const w = await (await d.getFileHandle(name, { create: true })).createWritable();
      try { await w.write(data instanceof Uint8Array ? new Blob([data], { type: MIME[(name.split('.').pop() || '').toLowerCase()] || '' }) : data); } finally { await w.close(); }
    }
    return Object.keys(b.files).length;
  }
  FT.bundle = { FORMAT, LIMITS, pack, unpack, validate, safePath, toB64, fromB64, stringify: (b) => JSON.stringify(b) };
})(globalThis);
