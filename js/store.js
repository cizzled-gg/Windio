/* Feature Tracker — store: File System Access wrapper. DOM-free (needs only the handle API). */
(function (g) {
  'use strict';
  const FT = g.FT;

  FT.store = (function () {
    let root = null;
    let chain = Promise.resolve();
    const urlCache = new Map();
    const status = { pending: 0, error: null, listeners: [] };
    let frozen = null; // when set, every ordinary write is refused with this message (another window took the project over)

    const writeListeners = []; // called after every ordinary (non-lock) write: the web workspace uses it to know there are unsaved changes
    const emit = () => status.listeners.forEach((fn) => { try { fn(status); } catch (e) { /* ignore */ } });
    const enqueue = (fn, raw) => {
      if (frozen && !raw) { const e = new Error(frozen); status.error = e; emit(); return Promise.reject(e); }
      status.pending++; emit();
      const p = chain.then(fn);
      chain = p.then(() => {}, () => {});
      return p.then(
        (v) => { status.pending--; status.error = null; emit(); return v; },
        (e) => { status.pending--; status.error = e; emit(); throw e; }
      );
    };

    const split = (path) => String(path).split('/').filter(Boolean);
    const isMissing = (e) => e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError');

    async function dirAt(parts, create) {
      let d = root;
      for (const p of parts) d = await d.getDirectoryHandle(p, { create: !!create });
      return d;
    }

    async function readFile(path) {
      const parts = split(path);
      const name = parts.pop();
      try {
        const d = await dirAt(parts, false);
        const fh = await d.getFileHandle(name);
        return await fh.getFile();
      } catch (e) {
        if (isMissing(e)) return null;
        throw e;
      }
    }
    async function readText(path) {
      const f = await readFile(path);
      return f ? await f.text() : null;
    }
    async function readJSON(path) {
      const t = await readText(path);
      if (t == null) return null;
      try { return JSON.parse(t); } catch (e) { throw new Error(`Corrupt JSON in ${path}: ${e.message}`); }
    }

    function writeData(path, data, raw) {
      return enqueue(async () => {
        const parts = split(path);
        const name = parts.pop();
        const d = await dirAt(parts, true);
        const fh = await d.getFileHandle(name, { create: true });
        const w = await fh.createWritable();
        try { await w.write(data); } finally { await w.close(); }
        if (!raw) writeListeners.forEach((fn) => { try { fn(path); } catch (e) { /* ignore */ } });
      }, raw);
    }
    const writeText = (path, text) => writeData(path, text);
    const writeJSON = (path, obj) => writeData(path, JSON.stringify(obj, null, 1));
    const writeBlob = (path, blob) => { urlCache.delete(path); return writeData(path, blob); };

    function remove(path, recursive, raw) {
      return enqueue(async () => {
        const parts = split(path);
        const name = parts.pop();
        try {
          const d = await dirAt(parts, false);
          await d.removeEntry(name, { recursive: !!recursive });
        } catch (e) {
          if (!isMissing(e)) throw e;
        }
      }, raw);
    }

    async function list(path) {
      const out = [];
      let d;
      try { d = await dirAt(split(path || ''), false); } catch (e) { if (isMissing(e)) return out; throw e; }
      for await (const [name, handle] of d.entries()) out.push({ name, kind: handle.kind });
      return out;
    }

    /** Read an asset as a File/Blob (null if missing). */
    const readBlob = (path) => readFile(path);

    /** List a folder handle that is not (yet) the project root, e.g. to warn about non-empty folders. */
    async function listRoot(handle) {
      const out = [];
      for await (const [name, h] of handle.entries()) out.push({ name, kind: h.kind });
      return out;
    }

    async function assetUrl(path) {
      if (urlCache.has(path)) return urlCache.get(path);
      const f = await readFile(path);
      if (!f) throw new Error('Missing asset ' + path);
      const u = URL.createObjectURL(f);
      urlCache.set(path, u);
      return u;
    }

    /* ---- folder picking & permission ---- */
    const supported = () => typeof g.showDirectoryPicker === 'function';
    /** Open the system folder picker. `startIn` (a folder handle) makes it open there; Chrome/Edge also remember the last place per `id`. */
    async function pickFolder(mode, opts) {
      if (!supported()) throw new Error('This browser cannot open folders. Use Chrome or Edge.');
      const o = { mode: mode || 'readwrite', id: (opts && opts.id) || 'ft-project' };
      if (opts && opts.startIn) o.startIn = opts.startIn;
      try { return await g.showDirectoryPicker(o); }
      catch (e) {
        if (e && e.name === 'AbortError') return null;
        if (o.startIn) { delete o.startIn; try { return await g.showDirectoryPicker(o); } catch (e2) { if (e2 && e2.name === 'AbortError') return null; throw e2; } }
        throw e;
      }
    }
    /** 'granted' | 'prompt' | 'denied' without asking. */
    async function permissionState(handle) {
      try { return handle.queryPermission ? await handle.queryPermission({ mode: 'readwrite' }) : 'granted'; } catch (e) { return 'denied'; }
    }
    async function ensurePermission(handle) {
      if (!handle.queryPermission) return true;
      const opts = { mode: 'readwrite' };
      if ((await handle.queryPermission(opts)) === 'granted') return true;
      return (await handle.requestPermission(opts)) === 'granted';
    }
    /** Ask the browser not to evict this site's saved data (recent projects, settings) when disk space is low. Best effort. */
    async function requestPersistence() {
      try { if (g.navigator && navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (e) { /* ignore */ }
      return false;
    }

    /* ---- remembered things (IndexedDB; optional): recent projects + settings such as the default projects folder ---- */
    /** Test seam: the tests replace this to keep stand-in folders in storage (real folder handles are what the browser stores normally). */
    const codec = { enc: (h) => h, dec: async (h) => h };
    let idbFail = null;
    function idb() {
      return new Promise((res, rej) => {
        if (!g.indexedDB) return rej(new Error('no idb'));
        const r = g.indexedDB.open('feature-tracker', 3);
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('recent')) db.createObjectStore('recent', { keyPath: 'key' });
          if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
          if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'key' });
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.onblocked = () => rej(new Error('IndexedDB blocked'));
      }).catch((e) => { idbFail = e; throw e; });
    }
    const tx = (db, mode, fn, store) =>
      new Promise((res, rej) => {
        const t = db.transaction(store || 'recent', mode);
        const out = fn(t.objectStore(store || 'recent'));
        t.oncomplete = () => res(out && out.result);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error || new Error('aborted'));
      });
    /** True when this browser/profile cannot remember anything (private window, blocked storage…) — the UI says so instead of silently forgetting. */
    const canRemember = async () => { try { (await idb()).close(); return true; } catch (e) { return false; } };
    async function getRecents() {
      try {
        const db = await idb();
        const all = (await tx(db, 'readonly', (s) => s.getAll())) || [];
        db.close();
        for (const r of all) r.handle = await codec.dec(r.handle);
        return all.sort((a, b) => b.opened - a.opened);
      } catch (e) { return []; }
    }
    async function addRecent(handle, title) {
      try {
        const db = await idb();
        const all = (await tx(db, 'readonly', (s) => s.getAll())) || [];
        let key = null;
        for (const r of all) {
          try { if (await (await codec.dec(r.handle)).isSameEntry(handle)) { key = r.key; break; } } catch (e) { /* ignore */ }
        }
        key = key || FT.uid('rp');
        await tx(db, 'readwrite', (s) => s.put({ key, handle: codec.enc(handle), name: handle.name, title, opened: Date.now() }));
        const rest = all.filter((r) => r.key !== key).sort((a, b) => b.opened - a.opened).slice(11);
        for (const r of rest) await tx(db, 'readwrite', (s) => s.delete(r.key));
        db.close();
      } catch (e) { /* recents are best-effort */ }
    }
    async function removeRecent(key) {
      try { const db = await idb(); await tx(db, 'readwrite', (s) => s.delete(key)); db.close(); } catch (e) { /* ignore */ }
    }
    const memSettings = {}; // fallback when IndexedDB is unavailable: lasts until the page is closed
    async function getSetting(key, dflt) {
      try {
        const db = await idb();
        const r = await tx(db, 'readonly', (s) => s.get(key), 'settings'); db.close();
        return r ? await codec.dec(r.value) : (key in memSettings ? memSettings[key] : dflt);
      } catch (e) { return key in memSettings ? memSettings[key] : dflt; }
    }
    async function setSetting(key, value) {
      memSettings[key] = value;
      try {
        const db = await idb();
        if (value === undefined || value === null) await tx(db, 'readwrite', (s) => s.delete(key), 'settings');
        else await tx(db, 'readwrite', (s) => s.put({ key, value: codec.enc(value) }), 'settings');
        db.close(); return true;
      } catch (e) { return false; }
    }

    /* ---- browser-cache snapshots of a web workspace (a whole project as one bundle string) ---- */
    async function putSnapshot(key, text, title, extra) {
      try { const db = await idb(); await tx(db, 'readwrite', (s) => s.put(Object.assign({ key, text, title, time: Date.now() }, extra || {})), 'snapshots');
        const all = (await tx(db, 'readonly', (s) => s.getAll(), 'snapshots')) || []; // keep the 8 newest
        for (const old of all.sort((a, b) => b.time - a.time).slice(8)) await tx(db, 'readwrite', (s) => s.delete(old.key), 'snapshots'); db.close(); return true; } catch (e) { return false; }
    }
    async function getSnapshots() {
      try { const db = await idb(); const all = (await tx(db, 'readonly', (s) => s.getAll(), 'snapshots')) || []; db.close(); return all.sort((a, b) => b.time - a.time); } catch (e) { return []; }
    }
    async function removeSnapshot(key) { try { const db = await idb(); await tx(db, 'readwrite', (s) => s.delete(key), 'snapshots'); db.close(); } catch (e) { /* ignore */ } }

    /* ---- the default "Projects folder": every project is a sub-folder of it ---- */
    const getProjectsFolder = () => getSetting('projectsFolder', null);
    const setProjectsFolder = (h) => setSetting('projectsFolder', h || null);
    /** Sub-folders of `dir` that hold a project.json, newest first. Each: {handle, name, title, mtime}. */
    async function listProjectsIn(dir) {
      const out = [];
      for await (const [name, h] of dir.entries()) {
        if (h.kind !== 'directory' || name.startsWith('.')) continue;
        try {
          const f = await (await h.getFileHandle('project.json')).getFile();
          let title = name;
          try { const j = JSON.parse(await f.text()); if (j && j.title) title = j.title; } catch (e) { /* damaged project.json: still listed so it can be opened and diagnosed */ }
          out.push({ handle: h, name, title, mtime: f.lastModified });
        } catch (e) { /* not a project */ }
      }
      return out.sort((a, b) => b.mtime - a.mtime);
    }
    /** Create (or reuse an empty) sub-folder of `dir` named after `title`; adds -2, -3… when the name is taken. */
    async function makeProjectFolder(dir, title) {
      const base = (FT.slug(title) || 'project'), taken = new Set();
      for await (const [name] of dir.entries()) taken.add(name.toLowerCase());
      let name = base, i = 2;
      while (taken.has(name.toLowerCase())) name = `${base}-${i++}`;
      return dir.getDirectoryHandle(name, { create: true });
    }

    return {
      setRoot(h) { root = h; urlCache.forEach((u) => URL.revokeObjectURL(u)); urlCache.clear(); },
      getRoot: () => root,
      get rootName() { return root ? root.name : ''; },
      supported, pickFolder, ensurePermission, permissionState, requestPersistence, canRemember,
      getSetting, setSetting, getProjectsFolder, setProjectsFolder, listProjectsIn, makeProjectFolder,
      readText, readJSON, writeText, writeJSON, writeBlob, remove, list, listRoot, assetUrl, readBlob,
      /** Lock-file helpers: they bypass the "frozen" check so a window that lost the project can still release/inspect its lock. */
      writeRawJSON: (path, obj) => writeData(path, JSON.stringify(obj), true),
      removeRaw: (path) => remove(path, false, true),
      freeze(message) { frozen = message || 'Saving is disabled in this window.'; },
      unfreeze() { frozen = null; },
      get frozen() { return frozen; },
      idle: () => chain,
      status,
      onStatus(fn) { status.listeners.push(fn); },
      getRecents, addRecent, removeRecent, _codec: codec,
      putSnapshot, getSnapshots, removeSnapshot,
      onWrite(fn) { writeListeners.push(fn); },
    };
  })();
})(globalThis);
