/* Feature Tracker — workspace: "web mode". Projects that live in the browser (an in-memory folder) and travel as ONE .ftproj file.
 * Works in any browser; on Chrome/Edge it can also save silently to a file you picked. Browser only. Loaded after app.js. */
(function (g) {
  'use strict';
  const FT = g.FT, h = FT.h, ui = FT.ui, M = () => FT.model;

  const W = (FT.web = { active: false, dirty: false, fileHandle: null, fileName: '', root: null, savedAt: null, source: null });
  const canPickSave = () => typeof g.showSaveFilePicker === 'function';
  const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
  W.canPickSave = canPickSave;
  W.limited = () => !FT.store.supported(); // Firefox, Android, …: no folder access at all

  /* ---------- entering and leaving ---------- */
  async function enter(mem, o) {
    Object.assign(W, { active: true, dirty: !!(o && o.dirty), root: mem, fileHandle: (o && o.fileHandle) || null, fileName: (o && o.fileName) || '', savedAt: null, source: (o && o.source) || null });
    FT.app.go('project');
    if (o && o.toast) ui.toast(o.toast);
  }
  W.leave = () => Object.assign(W, { active: false, dirty: false, fileHandle: null, fileName: '', root: null, source: null });

  /** Before the project is closed or replaced: offer to save when this is a web workspace with unsaved changes. true = go ahead. */
  W.confirmLeave = async function () {
    if (!W.active || !W.dirty) return true;
    const r = await ui.modal({
      title: 'Save before leaving?', width: 480,
      body: h('p', {}, W.fileHandle ? `You have changes that are not in “${W.fileName}” yet.` : 'This project exists only in this browser. If you leave without saving a file, you can lose it (browsers sometimes clear their cache).'),
      buttons: [{ label: 'Stay', value: 'stay' }, { label: 'Leave without saving', kind: 'danger', value: 'leave' }, { label: 'Save to file, then leave', kind: 'primary', value: 'save' }],
    });
    if (r === 'save') return !!(await W.saveToFile());
    return r === 'leave';
  };

  W.newWorkspace = async function (info) {
    const i = info || await ui.form({
      title: 'New project (kept in this browser)', fields: [
        { key: 'title', label: 'Title', value: '', required: true }, { key: 'description', label: 'Description', type: 'textarea', value: '' },
        { key: 'type', label: 'Project type', type: 'select', options: FT.PROJECT_TYPES, value: FT.PROJECT_TYPES[0] }], ok: 'Create project' });
    if (!i) return;
    if (!(await W.confirmLeave())) return;
    if (M().isOpen()) { await M().flush(); M().close(); }
    const mem = FT.memfs.create(FT.slug(i.title));
    await M().create(mem, i);
    await enter(mem, { dirty: true, toast: 'Created. Use File ▸ Save to file to keep a copy you can open anywhere.' });
  };

  /** Open a parsed bundle as a fresh workspace. opts.fork → new identity + forkedFrom metadata. */
  W.openBundle = async function (b, opts) {
    const o = opts || {};
    const bad = FT.bundle.validate(b);
    if (bad.length) throw new Error('Cannot open this file: ' + bad[0]);
    if (!(await W.confirmLeave())) return false;
    if (M().isOpen()) { await M().flush(); M().close(); }
    const mem = FT.memfs.create(FT.slug(b.title || 'project'));
    const from = { title: b.title || '', source: o.source || null, at: FT.now() };
    await FT.bundle.unpack(b, mem, o.fork ? (p) => { p.id = FT.uid('pj'); p.forkedFrom = from; } : null);
    await M().open(mem, { force: true });
    await enter(mem, { source: o.source, fileHandle: o.fileHandle, fileName: o.fileName, dirty: !!o.fork,
      toast: o.fork ? `This is your own copy of “${b.title}”. Changes never touch the original.` : undefined });
    return true;
  };
  const parse = (text) => { try { return JSON.parse(text); } catch (e) { throw new Error('That file is not a Feature Tracker project (it is not valid JSON).'); } };
  W.openFile = async function (file, handle) {
    if (!file) return;
    if (file.size > FT.bundle.LIMITS.bytes * 1.5) throw new Error('That file is too big to be a project.');
    return W.openBundle(parse(await file.text()), { fileHandle: handle || null, fileName: file.name });
  };
  W.pickFile = async function () {
    if (typeof g.showOpenFilePicker === 'function') {
      try { const [fh] = await g.showOpenFilePicker({ types: [{ description: 'Feature Tracker project', accept: { 'application/json': ['.ftproj', '.json'] } }] }); return W.openFile(await fh.getFile(), fh); }
      catch (e) { if (e && e.name === 'AbortError') return; throw e; }
    }
    const f = await new Promise((res) => { const i = h('input', { type: 'file', accept: '.ftproj,.json,application/json', hidden: true }); i.addEventListener('change', () => res(i.files[0] || null)); i.addEventListener('cancel', () => res(null)); document.body.appendChild(i); i.click(); setTimeout(() => i.remove(), 60000); });
    return W.openFile(f);
  };
  W.openUrl = async function (url, opts) {
    let r;
    try { r = await fetch(url, { credentials: 'omit' }); } catch (e) { throw new Error('Could not download the project (offline, or the address blocks it): ' + url); }
    if (!r.ok) throw new Error(`Could not download the project (${r.status}).`);
    const text = await r.text();
    if (text.length > FT.bundle.LIMITS.bytes * 1.5) throw new Error('That download is too big to be a project.');
    return W.openBundle(parse(text), Object.assign({ source: url }, opts || {}));
  };

  /* ---------- saving ---------- */
  async function currentBundle() { await M().flush(); await FT.store.idle(); return FT.bundle.pack(FT.store.getRoot(), W.source ? { source: W.source } : null); }
  /** Save the workspace as a .ftproj file. Chrome/Edge: a save dialog once, then silent re-saves. Others: a download with a name you choose. */
  W.saveToFile = async function (asNew) {
    if (!M().isOpen()) return false;
    const b = await currentBundle(); const text = JSON.stringify(b);
    const base = FT.slug(M().project().title);
    try {
      if (canPickSave()) {
        if (!W.fileHandle || asNew) { W.fileHandle = await g.showSaveFilePicker({ suggestedName: `${base}.ftproj`, types: [{ description: 'Feature Tracker project', accept: { 'application/json': ['.ftproj'] } }] }); W.fileName = W.fileHandle.name; }
        const w = await W.fileHandle.createWritable(); try { await w.write(text); } finally { await w.close(); }
      } else {
        const r = await ui.form({ title: 'Save a copy to your device', fields: [{ key: 'name', label: 'File name', value: `${base}-${stamp()}`, required: true }], ok: 'Download',
          intro: 'Your browser cannot save over a file, so each save downloads a new file. Give it a name you will recognise; open it again with “Open project file”.' });
        if (!r) return false;
        const name = r.name.replace(/[\\/:*?"<>|]+/g, '-').replace(/\.ftproj$/i, '') + '.ftproj';
        const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'application/json' })), download: name });
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
        W.fileName = name;
      }
    } catch (e) { if (e && e.name === 'AbortError') return false; throw e; }
    W.dirty = false; W.savedAt = Date.now(); snapshotNow(true);
    ui.toast(`Saved “${W.fileName}”`); FT.a11y.say('Saved to file');
    updateBadge();
    return true;
  };
  /** Turn the workspace into a normal folder project (Chrome/Edge). */
  W.saveAsFolder = async function () {
    if (!FT.store.supported()) throw new Error('This browser cannot write folders. Use “Save to file” instead.');
    const b = await currentBundle();
    const pf = await FT.store.getProjectsFolder();
    let dir;
    if (pf && await FT.store.ensurePermission(pf)) dir = await FT.store.makeProjectFolder(pf, b.title || 'project');
    else { dir = await FT.store.pickFolder(); if (!dir) return false; const n = await FT.store.listRoot(dir); if (n.length && !(await ui.confirm({ title: 'Folder is not empty', message: `“${dir.name}” has ${FT.plural(n.length, 'item')}. The project files will be added next to them.`, ok: 'Use it' }))) return false; }
    await FT.bundle.unpack(b, dir);
    await M().flush(); M().close(); W.leave();
    await FT.app.openHandle(dir);
    return true;
  };
  /** A copy of the open project under a new name: a folder project when folders work, otherwise a new workspace. */
  W.fork = async function () {
    const p = M().project();
    const r = await ui.form({ title: 'Fork this project', fields: [{ key: 'title', label: 'Name of your copy', value: p.title + ' (copy)', required: true }], ok: 'Make my copy',
      intro: 'Like a GitHub fork: you get your own independent copy that remembers where it came from. Changes to it never touch the original.' });
    if (!r) return;
    const b = await currentBundle(); b.title = r.title.trim();
    const patch = (pj) => { pj.id = FT.uid('pj'); pj.title = r.title.trim(); pj.forkedFrom = { title: p.title, id: p.id, at: FT.now() }; };
    if (W.active || !FT.store.supported()) {
      if (M().isOpen()) { await M().flush(); M().close(); }
      const mem = FT.memfs.create(FT.slug(r.title)); await FT.bundle.unpack(b, mem, patch); await M().open(mem, { force: true });
      return enter(mem, { dirty: true, toast: 'Forked. Save to file to keep it.' });
    }
    const pf = await FT.store.getProjectsFolder();
    let dir;
    if (pf && await FT.store.ensurePermission(pf)) dir = await FT.store.makeProjectFolder(pf, r.title); else { dir = await FT.store.pickFolder(); if (!dir) return; }
    await FT.bundle.unpack(b, dir, patch);
    await M().flush(); M().close();
    await FT.app.openHandle(dir);
    ui.toast('Forked. You are now in your copy.');
  };

  /* ---------- keeping a copy in this browser's cache + silent re-save ---------- */
  let snapT = null, fileT = null;
  async function snapshotNow(clean) {
    if (!W.active || !M().isOpen()) return;
    try { const b = await FT.bundle.pack(FT.store.getRoot()); await FT.store.putSnapshot('ws:' + M().project().id, JSON.stringify(b), b.title, { clean: !!clean, file: W.fileName || '' }); } catch (e) { /* best effort */ }
  }
  FT.store.onWrite(() => {
    if (!W.active) return;
    W.dirty = true; updateBadge();
    clearTimeout(snapT); snapT = setTimeout(() => snapshotNow(false), 2500);
    if (W.fileHandle && canPickSave()) { clearTimeout(fileT); fileT = setTimeout(async () => { try { await W.saveToFile(); } catch (e) { /* permission may have lapsed: the unsaved-changes badge stays on */ } }, 6000); }
  });
  W.restoreSnapshot = async function (snap) { return W.openBundle(parse(snap.text), { fileName: snap.file || '' }); };

  /* ---------- small status badge in the top bar ---------- */
  const badge = h('button', { class: 'mb web-badge', hidden: true, title: 'Click to save this project to a file', onClick: () => W.saveToFile().catch(ui.error) });
  function updateBadge() {
    badge.hidden = !(W.active && M().isOpen());
    badge.textContent = W.dirty ? '● Not saved to a file' : `✔ Saved${W.fileName ? ' · ' + W.fileName : ''}`;
    badge.classList.toggle('dirty', W.dirty);
  }
  W.badge = badge; W.updateBadge = updateBadge;
  W.banner = () => (!W.active ? null : h('div', { class: 'web-banner' }, h('b', {}, 'Working in your browser. '),
    W.limited() ? 'This browser cannot open folders, so the project lives in the browser and is kept in its cache as you work. Browsers can clear that cache — use “Save to file” (the badge in the top bar) to keep a .ftproj file, and open it here again anytime or send it to someone. ' : 'Changes are kept in this browser; “Save to file” writes a .ftproj file (silently after the first time). ',
    canPickSave() ? '' : 'Firefox and Android cannot overwrite a file, so every save downloads a new file — you choose its name each time.',
    ' ', h('button', { class: 'btn small primary', onClick: () => W.saveToFile().catch(ui.error) }, 'Save to file')));

  /* ---------- gallery (static list on the hosted page, plus the optional cloud list) ---------- */
  W.galleryItems = async function () {
    const items = [];
    try { const r = await fetch('gallery/index.json', { cache: 'no-cache' }); if (r.ok) { const j = await r.json(); for (const it of (j.items || [])) if (it && typeof it.title === 'string' && typeof it.file === 'string' && !/^[a-z]+:/i.test(it.file) && !it.file.includes('..')) items.push({ id: String(it.id || it.file), title: it.title.slice(0, 80), description: String(it.description || '').slice(0, 300), tags: (it.tags || []).slice(0, 6).map(String), url: it.file, author: String(it.author || '').slice(0, 40), where: 'built-in' }); } } catch (e) { /* not hosted / offline */ }
    if (FT.cloud && FT.cloud.configured()) { try { items.push(...(await FT.cloud.gallery()).map((x) => Object.assign({ where: 'community' }, x))); } catch (e) { /* cloud optional */ } }
    return items;
  };
  W.openGalleryItem = (it, fork) => W.openUrl(it.url, { fork: fork !== false, source: it.url });

  /* ---------- start-up: ?open=<url>, drag-and-drop of .ftproj files, leaving the page ---------- */
  W.init = function () {
    window.addEventListener('dragover', (e) => { if ([...((e.dataTransfer && e.dataTransfer.types) || [])].includes('Files') && !document.querySelector('.ed')) e.preventDefault(); });
    window.addEventListener('drop', async (e) => {
      if (document.querySelector('.ed') || !e.dataTransfer || !e.dataTransfer.files.length) return;
      const f = [...e.dataTransfer.files].find((x) => /\.(ftproj|json)$/i.test(x.name));
      if (!f) return;
      e.preventDefault();
      try { await W.openFile(f); } catch (err) { ui.error(err); }
    });
    window.addEventListener('beforeunload', (e) => { if (W.active && W.dirty) { e.preventDefault(); e.returnValue = ''; } });
    if (new URLSearchParams(location.search).get('new') === '1') setTimeout(() => FT.app.newProject().catch(ui.error), 300);
    const q = new URLSearchParams(location.search).get('open');
    if (q) {
      FT.app.autoOpen = async () => {}; // a link was opened: do not reopen the last folder project on top of it
      W.openUrl(q, { fork: true }).catch(ui.error);
    }
  };
})(globalThis);
