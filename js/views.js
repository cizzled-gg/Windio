/* Feature Tracker — views: home, project, block, sequence pages + export dialog. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const h = FT.h;
  const M = () => FT.model;
  const ui = FT.ui;
  const go = (v, p) => FT.app.go(v, p);

  const mount = (...nodes) => document.getElementById('main').replaceChildren(...nodes);
  const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { ui.error(e); } };

  function crumbs(list) {
    return h('nav', { class: 'crumbs' }, list.flatMap((c, i) => [
      i ? h('span', { class: 'sep' }, '›') : null,
      c.go ? h('a', { href: '#', onClick: (e) => { e.preventDefault(); c.go(); } }, c.label) : h('span', {}, c.label),
    ]));
  }
  const grey = (parts) => {
    const t = parts.filter(Boolean).join(' · ');
    return t ? h('div', { class: 'grey' }, t) : null;
  };

  /* ---------- lazy thumbnails ---------- */
  const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      io.unobserve(en.target);
      const id = en.target.dataset.frame;
      M().getFrame(id).then((fr) => { en.target.replaceChildren(FT.render.thumb(fr, 248)); }).catch(() => { en.target.textContent = 'unreadable'; });
    }
  }, { rootMargin: '200px' }) : null;

  /* ---------- generic pieces ---------- */
  function selection() {
    const set = new Set();
    return {
      set,
      box: (id) => h('input', { type: 'checkbox', class: 'pick', title: 'Select for export', 'aria-label': 'Select for export', onClick: (e) => e.stopPropagation(), onChange: (e) => { if (e.target.checked) set.add(id); else set.delete(id); } }),
    };
  }
  /* "Nothing leads here" warnings: cards register a slot, one lookup fills them all. */
  const warnSlots = [];
  let warnTimer = null;
  const WARN_TEXT = {
    frame: 'No control leads to this frame (no “Go to frame” points here)',
    seq: 'No control leads into this sequence from outside it',
    block: 'No control leads into this block from outside it',
  };
  function queueWarnings() {
    clearTimeout(warnTimer);
    warnTimer = setTimeout(async () => {
      const slots = warnSlots.splice(0).filter((s) => s.el.isConnected);
      if (!slots.length) return;
      let u; try { u = await M().unreachable(); } catch (e) { return; }
      for (const { el, kind, id } of slots) {
        const hit = (kind === 'frame' ? u.frames : kind === 'seq' ? u.seqs : u.blocks).has(id);
        el.hidden = !hit;
        if (hit) { el.textContent = '⚠ Nothing leads here'; el.title = WARN_TEXT[kind] + '. The first frame of the project is exempt.'; }
      }
    }, 30);
  }
  /** Make a clickable box usable from the keyboard: Tab reaches it, Enter / Space opens it (keys on buttons inside it keep their own meaning). */
  const openable = (fn, label) => ({
    tabindex: '0', role: 'group', 'aria-label': label + '. Press Enter to open.', onClick: fn,
    onKeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fn(); } },
  });
  function card({ pickBox, title, desc, lines, menu, onOpen, extra, cls, warn }) {
    const warnEl = warn ? h('div', { class: 'card-warn', hidden: true, dataset: { warn: warn.kind + ':' + warn.id } }) : null;
    if (warnEl) { warnSlots.push({ el: warnEl, kind: warn.kind, id: warn.id }); queueWarnings(); }
    const dots = h('button', { class: 'dots', title: 'More actions for ' + title, 'aria-label': 'More actions for ' + title, onClick: (e) => { e.stopPropagation(); ui.menu(e.currentTarget, menu, { alignRight: true }); } }, '⋮');
    return h('div', Object.assign({ class: 'card ' + (cls || '') }, openable(onOpen, title)),
      extra || null,
      h('div', { class: 'card-top' }, pickBox || null, h('h3', {}, title), dots),
      desc ? h('p', { class: 'desc' }, desc) : null,
      lines, warnEl);
  }
  function forgottenList(title, items, restore, extraBtn) {
    if (!items.length) return null;
    const d = h('details', { class: 'forgotten' }, h('summary', {}, `${title} (${items.length})`),
      items.map((it) => h('div', { class: 'f-row' }, h('span', { class: 'f-name' }, it.name), h('span', { class: 'grey' }, it.sub || ''),
        h('button', { class: 'btn small', onClick: guard(() => restore(it)) }, 'Restore'),
        extraBtn ? extraBtn(it) : null)));
    return d;
  }
  async function infoForm(title, o, extraFields) {
    return ui.form({ title, fields: [{ key: 'name', label: 'Name', value: o.name || '', required: true }, { key: 'description', label: 'Description', type: 'textarea', value: o.description || '' }, ...(extraFields || [])] });
  }

  /** Make the cards of `grid` drag-reorderable. ids[i] is the id of the i-th card; onOrder(newIds) is called after a drop. */
  function sortable(grid, ids, onOrder) {
    const cards = [...grid.children].filter((c) => c.classList.contains('card'));
    if (cards.length < 2 || cards.length !== ids.length) return grid;
    let from = null;
    const clear = () => cards.forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    cards.forEach((c, i) => {
      c.draggable = true;
      c.title = c.title || 'Drag to reorder';
      c.addEventListener('dragstart', (e) => { from = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ids[i]); c.classList.add('dragging'); });
      c.addEventListener('dragend', () => { from = null; c.classList.remove('dragging'); clear(); });
      c.addEventListener('dragover', (e) => {
        if (from == null) return;
        e.preventDefault();
        const r = c.getBoundingClientRect();
        c._after = e.clientX - r.left > r.width / 2;
        clear();
        if (i !== from) c.classList.add(c._after ? 'drop-after' : 'drop-before');
      });
      c.addEventListener('drop', (e) => {
        if (from == null) return;
        e.preventDefault();
        const f = from; from = null; clear();
        if (i === f) return;
        const order = ids.slice();
        const [m] = order.splice(f, 1);
        const to = order.indexOf(ids[i]);
        order.splice(c._after ? to + 1 : to, 0, m);
        if (order.join() !== ids.join()) onOrder(order);
      });
    });
    return grid;
  }
  function pickFile(accept) {
    return new Promise((resolve) => {
      const inp = h('input', { type: 'file', accept, hidden: true });
      inp.addEventListener('change', () => resolve(inp.files[0] || null));
      inp.addEventListener('cancel', () => resolve(null));
      document.body.appendChild(inp); inp.click(); setTimeout(() => inp.remove(), 60000);
    });
  }

  /* ---------- HOME ---------- */
  async function home() {
    const recents = await FT.store.getRecents();
    const pf = await FT.store.getProjectsFolder();
    const remember = await FT.store.canRemember();
    const last = recents[0];
    const recentRow = (r) => h('div', Object.assign({ class: 'recent' }, openable(() => FT.app.openRecent(r), r.title || r.name)),
      h('div', {}, h('b', {}, r.title || r.name), h('div', { class: 'grey' }, `Folder: ${r.name}`)),
      h('button', { class: 'btn tiny', title: 'Remove from list', 'aria-label': 'Remove ' + (r.title || r.name) + ' from the list', onClick: async (e) => { e.stopPropagation(); await FT.store.removeRecent(r.key); go('home'); } }, '✕'));
    const list = recents.length ? h('div', { class: 'recents' }, h('h3', {}, 'Recent projects'), recents.map(recentRow)) : null;

    // Projects folder panel
    let pfPanel;
    if (!pf) {
      pfPanel = h('div', { class: 'pf-panel' },
        h('div', {}, h('b', {}, 'Keep all your projects in one place'), h('div', { class: 'grey' }, 'Pick a folder once. New projects go inside it automatically and Open lists them — no folder picker each time.')),
        h('button', { class: 'btn', onClick: guard(() => FT.app.chooseProjectsFolder()) }, 'Set projects folder…'));
    } else {
      const state = await FT.store.permissionState(pf);
      let inner;
      if (state !== 'granted') {
        inner = h('div', { class: 'grey' }, 'Your browser asks once per visit before it lets this page into the folder again. ',
          h('button', { class: 'btn small primary', onClick: guard(() => FT.app.regrant(pf)) }, 'Allow access'));
      } else {
        let projs = [];
        try { projs = await FT.store.listProjectsIn(pf); } catch (e) { inner = h('div', { class: 'warn' }, `Cannot read this folder (${e.message}). It may have been moved or deleted.`); }
        if (!inner) inner = projs.length
          ? h('div', { class: 'recents' }, projs.map((p) => h('div', Object.assign({ class: 'recent' }, openable(async () => { try { if (M().isOpen()) await M().flush(); await FT.app.openHandle(p.handle); } catch (e) { ui.error(e); } }, p.title)),
            h('div', {}, h('b', {}, p.title), h('div', { class: 'grey' }, `Folder: ${p.name}`)))))
          : h('div', { class: 'grey' }, 'No projects in it yet — “New Project…” creates one here.');
      }
      pfPanel = h('div', { class: 'pf-panel col' },
        h('div', { class: 'pf-head' }, h('div', {}, h('b', {}, 'Projects folder: '), pf.name),
          h('span', {}, h('button', { class: 'btn small', onClick: guard(() => FT.app.chooseProjectsFolder()) }, 'Change…'), ' ',
            h('button', { class: 'btn small', onClick: guard(() => FT.app.clearProjectsFolder()) }, 'Stop using'))),
        inner);
    }
    // Work kept in this browser's cache (web mode) and the public ideas gallery
    const snaps = (await FT.store.getSnapshots()).slice(0, 4);
    const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 90 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
    const snapPanel = snaps.length ? h('div', { class: 'recents' }, h('h3', {}, 'Kept in this browser'), snaps.map((s) => h('div', { class: 'recent' },
      h('div', {}, h('b', {}, s.title || 'Untitled'), h('div', { class: 'grey' }, `${s.clean ? 'Saved' + (s.file ? ' as ' + s.file : ' to a file') : 'Not saved to a file yet'} · ${ago(s.time)}`)),
      h('span', {}, h('button', { class: 'btn small primary', onClick: guard(() => FT.web.restoreSnapshot(s)) }, 'Open'), ' ',
        h('button', { class: 'btn small', title: 'Remove this browser copy', onClick: guard(async () => { await FT.store.removeSnapshot(s.key); go('home'); }) }, 'Remove'))))) : null;
    const galleryBox = h('div', { class: 'gallery' }, h('p', { class: 'muted' }, 'Loading ideas…'));
    const galleryPanel = h('div', { class: 'recents' }, h('h3', {}, 'Ideas gallery'),
      h('p', { class: 'small muted' }, 'Ready-made flows people shared as starting points. “Open a copy” gives you your own editable copy (a fork); the original is never changed.'), galleryBox);
    FT.web.galleryItems().then((items) => {
      galleryBox.replaceChildren(...(items.length ? items.map((it) => h('div', { class: 'g-card' }, h('b', {}, it.title), h('div', { class: 'grey' }, it.description || ''),
        h('div', { class: 'tags' }, (it.tags || []).map((t) => h('span', { class: 'chip' }, t))),
        h('div', { class: 'g-actions' }, h('button', { class: 'btn small primary', onClick: guard(() => FT.web.openGalleryItem(it, true)) }, 'Open a copy'),
          h('span', { class: 'grey' }, it.where === 'community' ? 'community' : 'built in')))) : [h('p', { class: 'muted' }, 'No gallery here yet (it appears when this page is hosted with a gallery folder, or when a cloud endpoint is set in File ▸ Cloud backup & sharing).')]));
    }).catch(() => galleryBox.replaceChildren(h('p', { class: 'muted' }, 'The gallery could not be loaded.')));
    if (FT.app.state.view !== 'home') return; // the person already moved on (e.g. the last project reopened itself) while this was loading
    mount(h('div', { class: 'home' },
      h('h1', {}, 'Feature Tracker'),
      h('p', { class: 'tag' }, 'Plan every screen and interaction of an app visually, then turn it into a prompt for AI.'),
      FT.web.limited() ? h('div', { class: 'web-banner' }, h('b', {}, 'Browser mode. '), 'This browser (Firefox, Android…) cannot open folders, so your projects live in the browser and travel as one .ftproj file. Use “Save to file” to keep a copy — a new file is downloaded each time, and you choose its name. Open it again here, or send it to someone: they just open this page and drop the file in. For folders on disk, use Chrome or Edge.') : null,
      location.protocol === 'file:' ? h('div', { class: 'warn' }, 'You opened this page straight from a file. Edge/Chrome may then forget your recent projects between visits. Start Feature Tracker with run.bat (it opens http://127.0.0.1:8765) so they are remembered reliably.') : null,
      remember ? null : h('div', { class: 'warn' }, 'This browser window cannot remember folders (private/incognito window or blocked site data), so recent projects and the projects folder will be forgotten when you close it. Use a normal Chrome/Edge window.'),
      last ? h('button', { class: 'btn primary big continue', onClick: guard(() => FT.app.openRecent(last)) }, '▶ Continue: ', last.title || last.name) : null,
      h('div', { class: 'big-actions' },
        h('button', { class: 'btn big' + (last ? '' : ' primary'), onClick: guard(() => FT.app.newProject()) }, 'New Project…'),
        h('button', { class: 'btn big', onClick: guard(() => FT.app.openProject()) }, FT.web.limited() ? 'Open project file…' : 'Open Project…'),
        FT.web.limited() ? null : h('button', { class: 'btn big', title: 'Open a single-file project (.ftproj) in the browser — you can also drop the file anywhere on this page', onClick: guard(() => FT.web.pickFile()) }, 'Open project file…')),
      snapPanel, galleryPanel,
      pfPanel,
      list));
  }

  /* ---------- PROJECT ---------- */
  async function project() {
    const p = M().project();
    const sel = selection();
    const blocks = M().listBlocks(false);
    const counts = M().projectCounts();
    const grid = h('div', { class: 'grid' }, blocks.length ? blocks.map((b) => {
      const c = M().blockCounts(b.id);
      return card({
        warn: { kind: 'block', id: b.id }, pickBox: sel.box(b.id), title: b.name, desc: b.description, onOpen: () => go('block', { blockId: b.id }),
        lines: [h('div', { class: 'stats' }, `${FT.plural(c.seqs, 'sequence')} · ${FT.plural(c.frames, 'frame')}`),
          grey([c.forgottenSeqs && `${FT.plural(c.forgottenSeqs, 'forgotten sequence')}`, c.forgottenFrames && `${FT.plural(c.forgottenFrames, 'forgotten frame')}`])],
        menu: [
          { label: 'Duplicate', onClick: guard(async () => { const r = await M().duplicateBlock(b.id); ui.toast(`Copied block (${FT.plural(r.frames, 'frame')})`); go('project'); }) },
          { label: 'Edit…', onClick: guard(async () => { const r = await infoForm('Edit block', b); if (r) { await M().updateBlock(b.id, { name: r.name.trim(), description: r.description }); go('project'); } }) },
          { label: 'Export for AI…', onClick: () => exportDialog({ kind: 'block', ids: [b.id] }) },
          { label: 'Play block', onClick: () => play('block', [b.id]) },
          '-',
          { label: 'Forget', onClick: guard(async () => { await M().setForgotten('block', b.id, true); go('project'); }) },
          b.sequences.length === 0 ? { label: 'Delete (empty)', danger: true, onClick: guard(async () => { if (await ui.confirm({ title: 'Delete block', message: `Delete the empty block “${b.name}”? This cannot be undone.`, ok: 'Delete', danger: true })) { await M().deleteBlock(b.id); go('project'); } }) } : null,
        ],
      });
    }) : h('div', { class: 'empty-big' }, h('p', {}, 'No blocks yet.'), h('p', { class: 'muted' }, 'A block is a feature area of your app, e.g. “Login”, “Checkout”. Click “＋ New block” above to add your first one.')));
    if (blocks.length) sortable(grid, blocks.map((b) => b.id), guard(async (order) => { await M().reorder('block', null, order); go('project'); }));
    const forgotten = M().listBlocks(true).map((b) => { const c = M().blockCounts(b.id); return { id: b.id, name: b.name, sub: FT.plural(c.seqs + c.forgottenSeqs, 'sequence') }; });
    mount(h('div', { class: 'page' },
      FT.web.banner(),
      crumbs([{ label: 'Projects', go: () => FT.app.closeProject() }, { label: p.title }]),
      h('header', { class: 'page-h' },
        h('div', {}, h('h1', {}, p.title, h('span', { class: 'chip' }, p.type)), p.description ? h('p', { class: 'desc' }, p.description) : null,
          h('div', { class: 'grey' }, `${FT.plural(counts.blocks, 'block')} · ${FT.plural(counts.frames, 'frame')} · folder “${FT.store.rootName}”`)),
        h('div', { class: 'tr' }, h('button', { class: 'btn', disabled: blocks.length < 2, onClick: guard(async () => { const o = await ui.reorder({ title: 'Order blocks', items: blocks.map((b) => ({ id: b.id, label: b.name })) }); if (o) { await M().reorder('block', null, o); go('project'); } }) }, '⇅ Order blocks'))),
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn primary', onClick: guard(async () => { const r = await infoForm('New block', {}); if (r) { await M().addBlock(r); go('project'); } }) }, '＋ New block'),
        h('button', { class: 'btn', onClick: guard(() => FT.app.editProjectInfo()) }, 'Project info…'),
        h('button', { class: 'btn', onClick: guard(() => variablesDialog()) }, 'Variables…'),
        h('button', { class: 'btn', onClick: guard(() => searchDialog()) }, '🔍 Search…'),
        h('div', { class: 'grow' }),
        h('button', { class: 'btn', onClick: () => play('project', []) }, '▶ Play project'),
        h('button', { class: 'btn', onClick: () => exportDialog(sel.set.size ? { kind: 'block', ids: [...sel.set] } : { kind: 'project', ids: [] }) }, 'Export for AI…')),
      M().problems().length ? h('div', { class: 'warn' }, `${M().problems().length} problem(s) found while opening: ${M().problems().slice(0, 2).join('; ')}`) : null,
      grid,
      forgottenList('Forgotten blocks', forgotten, async (it) => { await M().setForgotten('block', it.id, false); go('project'); })));
  }

  /* ---------- BLOCK ---------- */
  async function block({ blockId }) {
    const b = M().getBlock(blockId);
    if (!b) return go('project');
    const p = M().project();
    const sel = selection();
    const seqs = M().listSeqs(blockId, false);
    const c = M().blockCounts(blockId);
    const grid = h('div', { class: 'grid' }, seqs.length ? seqs.map((s) => {
      const sc = M().seqCounts(s.id);
      return card({
        warn: { kind: 'seq', id: s.id }, pickBox: sel.box(s.id), title: s.name, desc: s.description, onOpen: () => go('sequence', { seqId: s.id }),
        lines: [h('div', { class: 'stats' }, FT.plural(sc.frames, 'frame')), grey([sc.forgottenFrames && FT.plural(sc.forgottenFrames, 'forgotten frame')])],
        menu: [
          { label: 'Duplicate', onClick: guard(async () => { const r = await M().duplicateSeq(s.id); ui.toast(`Copied sequence (${FT.plural(r.added.length, 'frame')})`); go('block', { blockId }); }) },
          { label: 'Edit…', onClick: guard(async () => { const r = await infoForm('Edit sequence', s); if (r) { await M().updateSeq(s.id, { name: r.name.trim(), description: r.description }); go('block', { blockId }); } }) },
          { label: 'Export for AI…', onClick: () => exportDialog({ kind: 'sequence', ids: [s.id] }) },
          { label: 'Play sequence', onClick: () => play('sequence', [s.id]) },
          { label: sel.set.has(s.id) && sel.set.size > 1 ? `Move ${sel.set.size} ticked sequences…` : 'Move to another block…', onClick: guard(async () => {
            const ids = sel.set.has(s.id) && sel.set.size > 1 ? seqs.map((x) => x.id).filter((x) => sel.set.has(x)) : [s.id];
            const to = await pickBlock(blockId, ids.length);
            if (!to) return;
            for (const id of ids) await M().moveSeq(id, to.id);
            ui.toast(`Moved ${FT.plural(ids.length, 'sequence')} to “${to.label}”`);
            go('block', { blockId });
          }) },
          '-',
          { label: 'Forget', onClick: guard(async () => { await M().setForgotten('seq', s.id, true); go('block', { blockId }); }) },
        ],
      });
    }) : h('div', { class: 'empty-big' }, h('p', {}, 'No sequences yet.'), h('p', { class: 'muted' }, 'A sequence is one flow, e.g. “Sign in with password”. Click “＋ New sequence” above to add one.')));
    if (seqs.length) sortable(grid, seqs.map((s) => s.id), guard(async (order) => { await M().reorder('seq', blockId, order); go('block', { blockId }); }));
    const forgotten = M().listSeqs(blockId, true).map((s) => { const sc = M().seqCounts(s.id); return { id: s.id, name: s.name, sub: FT.plural(sc.frames + sc.forgottenFrames, 'frame') }; });
    mount(h('div', { class: 'page' },
      crumbs([{ label: 'Projects', go: () => FT.app.closeProject() }, { label: p.title, go: () => go('project') }, { label: b.name }]),
      h('header', { class: 'page-h' },
        h('div', {}, h('h1', {}, b.name), b.description ? h('p', { class: 'desc' }, b.description) : null,
          h('div', { class: 'grey' }, `${FT.plural(c.seqs, 'sequence')} · ${FT.plural(c.frames, 'frame')}`)),
        h('div', { class: 'tr' }, h('button', { class: 'btn', disabled: seqs.length < 2, onClick: guard(async () => { const o = await ui.reorder({ title: 'Order sequences', items: seqs.map((s) => ({ id: s.id, label: s.name })) }); if (o) { await M().reorder('seq', blockId, o); go('block', { blockId }); } }) }, '⇅ Order sequences'))),
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn primary', onClick: guard(async () => { const r = await infoForm('New sequence', {}); if (r) { await M().addSeq(blockId, r); go('block', { blockId }); } }) }, '＋ New sequence'),
        h('div', { class: 'grow' }),
        h('button', { class: 'btn', onClick: () => play('block', [blockId]) }, '▶ Play block'),
        h('button', { class: 'btn', onClick: () => exportDialog(sel.set.size ? { kind: 'sequence', ids: [...sel.set] } : { kind: 'block', ids: [blockId] }) }, 'Export for AI…')),
      grid,
      forgottenList('Forgotten sequences in this block', forgotten, async (it) => { await M().setForgotten('seq', it.id, false); go('block', { blockId }); })));
  }

  /** Edit the project-wide variables. */
  async function variablesDialog() {
    const rows = M().variables().map((v) => Object.assign({}, v));
    const box = h('div', { class: 'vars' });
    const draw = () => box.replaceChildren(
      h('p', { class: 'muted small' }, 'Project-wide state for Play and for the AI. Used by “Set variable” actions, “Only if variable…” conditions, and {{name}} placeholders inside text. Values can be text, numbers or true/false.'),
      rows.length ? h('div', { class: 'var-row head' }, h('span', {}, 'Name'), h('span', {}, 'Initial value'), h('span', {}, 'Note for the AI'), h('span', {})) : h('p', { class: 'muted' }, 'No variables yet.'),
      ...rows.map((r, i) => h('div', { class: 'var-row' },
        h('input', { type: 'text', value: r.name, placeholder: 'e.g. loggedIn', onInput: (e) => { r.name = e.target.value; } }),
        h('input', { type: 'text', value: r.initial, placeholder: 'false', onInput: (e) => { r.initial = e.target.value; } }),
        h('input', { type: 'text', value: r.note || '', placeholder: 'what it means', onInput: (e) => { r.note = e.target.value; } }),
        h('button', { class: 'btn tiny danger', title: 'Remove', onClick: () => { rows.splice(i, 1); draw(); } }, '✕'))),
      h('button', { class: 'btn small', onClick: () => { rows.push({ name: '', initial: '', note: '' }); draw(); const ins = box.querySelectorAll('.var-row:last-of-type input'); if (ins[0]) ins[0].focus(); } }, '＋ Add variable'));
    draw();
    const validate = () => {
      const names = rows.map((r) => r.name.trim()).filter(Boolean);
      if (new Set(names).size !== names.length) { ui.toast('Variable names must be unique', 'error'); return false; }
      if (names.some((n) => /[{}]/.test(n))) { ui.toast('Names cannot contain { or }', 'error'); return false; }
      return true;
    };
    const r = await ui.modal({ title: 'Variables', body: box, width: '680px', buttons: [{ label: 'Cancel', value: null }, { label: 'Save', kind: 'primary', value: 'ok', validate }] });
    if (r !== 'ok') return;
    await M().setVariables(rows);
    ui.toast('Variables saved');
  }

  /** Project-wide search. Names and descriptions as you type; tick "inside frames" to also search texts, notes and element names. */
  async function searchDialog() {
    const input = h('input', { type: 'search', class: 'search-in', placeholder: 'Search blocks, sequences, frames, element texts, notes…', autofocus: true });
    const deepChk = h('input', { type: 'checkbox', checked: true });
    const list = h('div', { class: 'search-list' });
    const info = h('div', { class: 'grey' }, 'Type to search.');
    let token = 0, modalClose = null;
    const KIND = { block: 'Block', seq: 'Sequence', frame: 'Frame', element: 'Element', note: 'Note' };
    const openHit = (r) => {
      if (modalClose) modalClose();
      if (r.kind === 'block') return go('block', { blockId: r.blockId });
      if (r.kind === 'seq') return go('sequence', { seqId: r.seqId });
      FT.editor.open(r.frameId, { onExit: () => go('sequence', { seqId: r.seqId }), select: r.elementId || null });
    };
    const run = async () => {
      const my = ++token;
      const q = input.value.trim();
      if (!q) { list.replaceChildren(); info.textContent = 'Type to search.'; return; }
      info.textContent = 'Searching…';
      const res = await M().search(q, { deep: deepChk.checked });
      if (my !== token) return;
      info.textContent = res.length ? `${FT.plural(res.length, 'match', 'matches')}${res.length > 100 ? ' — showing the first 100' : ''}` : 'No matches.';
      list.replaceChildren(...res.slice(0, 100).map((r) => h('div', Object.assign({ class: 'hit' + (r.forgotten ? ' forgot' : '') }, openable(() => openHit(r), 'Search result')),
        h('span', { class: 'kind' }, KIND[r.kind]),
        h('div', {}, h('b', {}, r.title), r.forgotten ? h('span', { class: 'chip' }, 'forgotten') : null, h('div', { class: 'grey' }, [r.where, r.text].filter(Boolean).join(' — '))))));
    };
    let timer = null;
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => run().catch(ui.error), 160); });
    deepChk.addEventListener('change', () => run().catch(ui.error));
    const body = h('div', { class: 'search' }, input, h('label', { class: 'inline' }, deepChk, 'Also search inside frames (text, notes, element names)'), info, list);
    const done = ui.modal({ title: 'Search project', body, width: '720px', buttons: [{ label: 'Close', value: true }] });
    setTimeout(() => input.focus(), 30);
    modalClose = () => { const b = document.querySelector('.modal-back button'); if (b) b.click(); };
    return done;
  }

  /** Generic "pick one of these" dialog. options: [{id,label}]. Resolves the chosen option or null. */
  async function pickOption({ title, hint, options, emptyMsg }) {
    if (!options.length) { ui.toast(emptyMsg, 'error'); return null; }
    const seen = new Map();
    const labelled = options.map((o) => { const n = (seen.get(o.label) || 0) + 1; seen.set(o.label, n); return Object.assign({}, o, { label: n > 1 ? `${o.label} (${n})` : o.label }); });
    const select = h('select', { class: 'move-select', size: Math.min(8, labelled.length + 1) }, labelled.map((o, i) => h('option', { value: o.id, selected: i === 0 }, o.label)));
    const r = await ui.modal({
      title, body: h('div', {}, h('p', { class: 'move-hint' }, hint), select),
      buttons: [{ label: 'Cancel', value: null }, { label: 'Move', kind: 'primary', value: 'ok' }],
    });
    if (r !== 'ok') return null;
    return labelled.find((o) => o.id === select.value) || null;
  }
  const pickSequence = (currentSeqId, count) => pickOption({
    title: count > 1 ? `Move ${count} frames` : 'Move frame', hint: 'Pick the sequence to move to. “Go to frame” links keep working.',
    options: M().sequenceOptions().filter((o) => o.id !== currentSeqId), emptyMsg: 'There is no other sequence to move to. Create one first.',
  });
  const pickBlock = (currentBlockId, count) => pickOption({
    title: count > 1 ? `Move ${count} sequences` : 'Move sequence', hint: 'Pick the block to move to. The sequence keeps all its frames (including forgotten ones).',
    options: M().listBlocks(false).filter((b) => b.id !== currentBlockId).map((b) => ({ id: b.id, label: b.name })), emptyMsg: 'There is no other block to move to. Create one first.',
  });

  /* ---------- SEQUENCE ---------- */
  async function sequence({ seqId }) {
    const s = M().getSeq(seqId);
    if (!s) return go('project');
    const b = M().getBlock(s.blockId);
    const p = M().project();
    const sel = selection();
    const frames = M().listFrames(seqId, false);
    const sc = M().seqCounts(seqId);
    const reload = () => go('sequence', { seqId });
    const open = (id, selectId) => FT.editor.open(id, { onExit: reload, select: selectId || null });
    const grid = h('div', { class: 'grid frames' }, frames.length ? frames.map((f, i) => {
      const thumb = h('div', { class: 'thumb-slot', dataset: { frame: f.id }, style: { height: '140px' } }, 'loading…');
      if (io) io.observe(thumb);
      return card({
        warn: { kind: 'frame', id: f.id }, cls: 'frame-card', pickBox: sel.box(f.id), title: `${i + 1}. ${f.name}`, onOpen: () => open(f.id), extra: thumb,
        menu: [
          { label: 'Open editor', onClick: () => open(f.id) },
          { label: 'Rename / describe…', onClick: guard(async () => { const fr = await M().getFrame(f.id); const r = await infoForm('Edit frame', fr); if (r) { await M().updateFrameMeta(f.id, { name: r.name.trim(), description: r.description }); reload(); } }) },
          { label: 'Duplicate', onClick: guard(async () => { await M().duplicateFrame(f.id); reload(); }) },
          { label: sel.set.has(f.id) && sel.set.size > 1 ? `Move ${sel.set.size} ticked frames…` : 'Move to another sequence…', onClick: guard(async () => {
            const ids = sel.set.has(f.id) && sel.set.size > 1 ? frames.map((x) => x.id).filter((x) => sel.set.has(x)) : [f.id];
            const to = await pickSequence(seqId, ids.length);
            if (!to) return;
            for (const id of ids) await M().moveFrame(id, to.id);
            ui.toast(`Moved ${FT.plural(ids.length, 'frame')} to ${to.label}`);
            reload();
          }) },
          { label: 'Play from here', onClick: () => play('sequence', [seqId], f.id) },
          { label: 'Export for AI…', onClick: () => exportDialog({ kind: 'frame', ids: [f.id] }) },
          '-',
          { label: 'Forget', onClick: guard(async () => { await M().setForgotten('frame', f.id, true); reload(); }) },
          { label: 'Delete…', danger: true, onClick: guard(async () => { if (await ui.confirm({ title: 'Delete frame', message: `Permanently delete “${f.name}”? This cannot be undone. (Forget hides it instead.)`, ok: 'Delete', danger: true })) { await M().deleteFrame(f.id); reload(); } }) },
        ],
      });
    }) : h('div', { class: 'empty-big' }, h('p', {}, 'No frames yet.'), h('p', { class: 'muted' }, 'A frame is one visual state of a page. Click “＋ New frame” above to add the first one, then open it to place elements.')));
    if (frames.length) sortable(grid, frames.map((f) => f.id), guard(async (order) => { await M().reorder('frame', seqId, order); reload(); }));
    const forgotten = M().listFrames(seqId, true).map((f) => ({ id: f.id, name: f.name }));
    const savePackage = guard(async () => {
      const ids = sel.set.size ? frames.map((x) => x.id).filter((x) => sel.set.has(x)) : frames.map((x) => x.id);
      if (!ids.length) { ui.toast('This sequence has no frames to save.', 'error'); return; }
      const pkg = await M().buildFramePackage(ids);
      ui.download(FT.slug(`${s.name}-${ids.length}-frames`) + '.ftframes.json', JSON.stringify(pkg), 'application/json');
      ui.toast(`Saved ${FT.plural(ids.length, 'frame')} as a package`);
    });
    const loadPackage = guard(async () => {
      const file = await pickFile('.json,application/json');
      if (!file) return;
      let pkg;
      try { pkg = JSON.parse(await file.text()); } catch (e) { throw new Error('That file is not valid JSON.'); }
      const r = await M().importFramePackage(seqId, pkg);
      const bits = [`Imported ${FT.plural(r.added.length, 'frame')}`];
      if (r.cleared) bits.push(`${FT.plural(r.cleared, 'link')} to frames outside the package cleared`);
      if (r.varsAdded) bits.push(`${FT.plural(r.varsAdded, 'variable')} added`);
      ui.toast(bits.join(' · '));
      reload();
    });
    /* Cards / Flow map */
    const flowBox = h('div', { class: 'flow-box', hidden: true });
    let flowLoaded = false;
    const getMode = () => { try { return localStorage.getItem('ft.seqview') === 'flow' ? 'flow' : 'cards'; } catch (e) { return 'cards'; } };
    const cardsBtn = h('button', { class: 'btn', role: 'tab', onClick: () => setMode('cards') }, '▦ Cards');
    const flowBtn = h('button', { class: 'btn', role: 'tab', title: 'See how the frames connect: every "Go to frame" action drawn as an arrow', onClick: () => setMode('flow') }, '⇢ Flow map');
    async function setMode(m) {
      try { localStorage.setItem('ft.seqview', m); } catch (e) { /* not remembered */ }
      cardsBtn.classList.toggle('on', m === 'cards'); flowBtn.classList.toggle('on', m === 'flow');
      cardsBtn.setAttribute('aria-selected', String(m === 'cards')); flowBtn.setAttribute('aria-selected', String(m === 'flow'));
      grid.hidden = m === 'flow'; flowBox.hidden = m === 'cards';
      if (m === 'flow') {
        flowBox.replaceChildren(h('p', { class: 'muted' }, 'Drawing the map…'));
        try { flowBox.replaceChildren(await flowMap(seqId, frames, (id, el) => open(id, el))); } catch (e) { flowBox.replaceChildren(h('p', { class: 'muted' }, 'Could not draw the map: ' + e.message)); }
      }
    }
    mount(h('div', { class: 'page' },
      crumbs([{ label: 'Projects', go: () => FT.app.closeProject() }, { label: p.title, go: () => go('project') }, { label: b.name, go: () => go('block', { blockId: b.id }) }, { label: s.name }]),
      h('header', { class: 'page-h' },
        h('div', {}, h('h1', {}, s.name), s.description ? h('p', { class: 'desc' }, s.description) : null, h('div', { class: 'grey' }, FT.plural(sc.frames, 'frame'))),
        h('div', { class: 'tr' }, h('button', { class: 'btn', disabled: frames.length < 2, onClick: guard(async () => { const o = await ui.reorder({ title: 'Order frames', items: frames.map((f) => ({ id: f.id, label: f.name })) }); if (o) { await M().reorder('frame', seqId, o); reload(); } }) }, '⇅ Order frames'))),
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn primary', onClick: guard(async () => { const r = await infoForm('New frame', {}); if (r) { const f = await M().addFrame(seqId, { name: r.name.trim() || 'Untitled frame', description: r.description }); open(f.id); } }) }, '＋ New frame'),
        h('button', { class: 'btn', title: 'Save the ticked frames (or all frames) as a file you can import into any project', onClick: savePackage }, 'Save frames as package…'),
        h('button', { class: 'btn', title: 'Add frames from a package file made in this or another project', onClick: loadPackage }, 'Import frames…'),
        h('button', { class: 'btn', onClick: guard(() => searchDialog()) }, '🔍 Search…'),
        h('div', { class: 'grow' }),
        h('div', { class: 'seg', role: 'tablist', 'aria-label': 'View' }, cardsBtn, flowBtn),
        h('button', { class: 'btn', onClick: () => play('sequence', [seqId]) }, '▶ Play sequence'),
        h('button', { class: 'btn', onClick: () => exportDialog(sel.set.size ? { kind: 'frame', ids: [...sel.set] } : { kind: 'sequence', ids: [seqId] }) }, 'Export for AI…')),
      grid, flowBox,
      forgottenList('Forgotten frames in this sequence', forgotten, async (it) => { await M().setForgotten('frame', it.id, false); reload(); },
        (it) => h('button', { class: 'btn small danger', onClick: guard(async () => { if (await ui.confirm({ title: 'Delete frame', message: `Permanently delete “${it.name}”?`, ok: 'Delete', danger: true })) { await M().deleteFrame(it.id); reload(); } }) }, 'Delete'))));
    if (getMode() === 'flow') setMode('flow');
  }

  /* ---------- flow map ---------- */
  async function flowMap(seqId, frames, openFrame) {
    const loaded = {};
    for (const f of frames) { try { loaded[f.id] = await M().getFrame(f.id); } catch (e) { /* unreadable frame: drawn without links */ } }
    const graph = FT.flow.build(frames, loaded, (id) => M().frameLabel(id) || '');
    const seq = M().getSeq(seqId);
    let custom = FT.flow.cleanPos(seq.flowPos, graph.nodes.map((n) => n.id));
    let L = FT.flow.layout(graph, { pos: custom });
    const NS = 'http://www.w3.org/2000/svg';
    const sv = (tag, attrs, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v)); kids.forEach((c) => n.append(c)); return n; };
    const svg = sv('svg', { class: 'flow-svg', role: 'group', 'aria-label': 'Flow map of this sequence. Drag a box to move it, or focus it and press Alt plus an arrow key. Click an arrow to open the control that causes it. The list below says the same in words.' });
    svg.append(sv('defs', {}, sv('marker', { id: 'fl-arr', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, sv('path', { d: 'M0 0 L10 5 L0 10 z', class: 'fl-head' }))));
    const edgeLayer = sv('g', { class: 'fl-edges' }), nodeLayer = sv('g', { class: 'fl-nodes' });
    svg.append(edgeLayer, nodeLayer);
    const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
    const nm = new Map(graph.nodes.map((n) => [n.id, n.name]));
    const resize = () => { svg.setAttribute('width', L.width); svg.setAttribute('height', L.height); svg.setAttribute('viewBox', `0 0 ${L.width} ${L.height}`); };
    /** What clicking an arrow does: open the frame it starts in with the causing element selected. */
    const followEdge = (e) => { if (loaded[e.from]) openFrame(e.from, e.fromEl || null); };
    function drawEdges() {
      edgeLayer.replaceChildren();
      const lanes = new Map();
      graph.edges.forEach((e) => {
        const a = L.pos.get(e.from), b = L.pos.get(e.to);
        if (!a || !b) return;
        const back = b.x <= a.x;
        let d, lx, ly;
        if (!back) {
          const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2, mx = (x1 + x2) / 2;
          d = `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`; lx = mx; ly = (y1 + y2) / 2 - 4;
        } else { // a link that goes back or sideways loops under the boxes
          const k = (lanes.get(e.from) || 0) + 1; lanes.set(e.from, k);
          const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2, y2 = b.y + b.h, dy = Math.max(y1, y2) + 16 + k * 12;
          d = `M${x1} ${y1} C${x1} ${dy} ${x2} ${dy} ${x2} ${y2}`; lx = (x1 + x2) / 2; ly = dy - 2;
        }
        const what = e.kind === 'goto' ? (e.fromEl ? `Open ${nm.get(e.from)} with the control selected: ${e.label}` : `Open ${nm.get(e.from)}: ${e.label}`) : '';
        const grp = sv('g', { class: 'fl-edge-g ' + e.kind + (e.kind === 'goto' && loaded[e.from] ? ' act' : '') });
        grp.append(sv('path', { d, class: 'fl-edge ' + e.kind, 'marker-end': 'url(#fl-arr)' }));
        if (e.kind === 'goto') {
          const t = sv('text', { x: lx, y: ly, class: 'fl-lbl', 'text-anchor': 'middle' }); t.textContent = clip(e.label, 28);
          const hit = sv('path', { d, class: 'fl-hit' });
          grp.append(t, hit);
          if (loaded[e.from]) {
            Object.assign(grp.dataset, { from: e.from, to: e.to });
            grp.setAttribute('tabindex', '0'); grp.setAttribute('role', 'link'); grp.setAttribute('aria-label', `${nm.get(e.from)} to ${nm.get(e.to)}. ${what}`);
            grp.append(sv('title', {}, what));
            grp.addEventListener('click', (ev) => { ev.stopPropagation(); followEdge(e); });
            grp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); followEdge(e); } });
          }
        }
        edgeLayer.append(grp);
      });
    }
    const save = async () => { try { await M().updateSeq(seqId, { flowPos: custom }); } catch (e) { FT.ui.error(e); } };
    const placeNode = (id, g) => { const p = L.pos.get(id); g.setAttribute('transform', `translate(${p.x},${p.y})`); };
    const moveTo = (id, g, x, y) => {
      x = Math.round(FT.clamp(x, 0, 6000)); y = Math.round(FT.clamp(y, 0, 6000));
      custom[id] = { x, y };
      const L2 = FT.flow.layout(graph, { pos: custom }); L.pos = L2.pos; L.width = L2.width; L.height = L2.height; resize();
      placeNode(id, g); drawEdges();
    };
    graph.nodes.forEach((n) => {
      const p = L.pos.get(n.id);
      const canOpen = !n.external && !n.missing;
      const gEl = sv('g', { class: 'fl-node' + (n.external ? ' ext' : '') + (n.missing ? ' miss' : ''), tabindex: 0, role: canOpen ? 'link' : 'img', 'aria-label': `${n.index ? n.index + '. ' : ''}${n.name}${n.external ? ' (in another sequence)' : n.missing ? ' (missing frame)' : ''}${canOpen ? '. Press Enter to open. Alt plus arrow keys move the box.' : ''}` });
      gEl.dataset.id = n.id; placeNode(n.id, gEl);
      gEl.append(sv('rect', { width: p.w, height: p.h, rx: 10 }));
      const t1 = sv('text', { x: 12, y: 26, class: 'fl-t' }); t1.textContent = clip(`${n.index ? n.index + '. ' : ''}${n.name}`, 24);
      const t2 = sv('text', { x: 12, y: 46, class: 'fl-s' }); t2.textContent = n.external ? 'in another sequence' : n.missing ? 'missing — link is broken' : 'drag to move · click to open';
      gEl.append(t1, t2);
      // drag with the mouse/finger; a press that barely moves is a click
      gEl.addEventListener('pointerdown', (ev) => {
        if (ev.button > 0) return;
        const start = { x: ev.clientX, y: ev.clientY }, from = { ...L.pos.get(n.id) }, k = svg.getBoundingClientRect().width / (L.width || 1) || 1;
        let moved = false;
        gEl.setPointerCapture && gEl.setPointerCapture(ev.pointerId);
        const mv = (e2) => {
          const dx = (e2.clientX - start.x) / k, dy = (e2.clientY - start.y) / k;
          if (!moved && Math.hypot(dx, dy) < 4) return;
          if (!moved) { moved = true; gEl.classList.add('drag'); }
          moveTo(n.id, gEl, from.x + dx, from.y + dy);
        };
        const up = () => {
          gEl.removeEventListener('pointermove', mv); gEl.removeEventListener('pointerup', up); gEl.removeEventListener('pointercancel', up);
          gEl.classList.remove('drag');
          if (moved) { gEl.dataset.justDragged = '1'; setTimeout(() => delete gEl.dataset.justDragged, 0); save(); showReset(); }
        };
        gEl.addEventListener('pointermove', mv); gEl.addEventListener('pointerup', up); gEl.addEventListener('pointercancel', up);
      });
      if (canOpen) gEl.addEventListener('click', () => { if (!gEl.dataset.justDragged) openFrame(n.id, null); });
      gEl.addEventListener('keydown', (ev) => {
        if (ev.altKey && ev.key.startsWith('Arrow')) {
          ev.preventDefault(); const q = L.pos.get(n.id), st = ev.shiftKey ? 40 : 10;
          moveTo(n.id, gEl, q.x + (ev.key === 'ArrowRight' ? st : ev.key === 'ArrowLeft' ? -st : 0), q.y + (ev.key === 'ArrowDown' ? st : ev.key === 'ArrowUp' ? -st : 0));
          clearTimeout(gEl._sv); gEl._sv = setTimeout(() => { save(); showReset(); }, 400);
          FT.a11y.say(`Moved ${n.name}`);
        } else if (canOpen && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openFrame(n.id, null); }
      });
      nodeLayer.append(gEl);
    });
    resize(); drawEdges();
    const reset = h('button', { class: 'btn small fl-reset', hidden: !Object.keys(custom).length, title: 'Put the boxes back where they were laid out automatically', onClick: async () => {
      custom = {}; L = FT.flow.layout(graph, { pos: custom }); resize();
      nodeLayer.querySelectorAll('.fl-node').forEach((g) => placeNode(g.dataset.id, g)); drawEdges(); reset.hidden = true; FT.a11y.say('Layout reset');
      await save();
    } }, '↺ Reset layout');
    function showReset() { reset.hidden = !Object.keys(custom).length; }
    const gotos = graph.edges.filter((e) => e.kind === 'goto');
    const list = h('details', { class: 'flow-list' }, h('summary', {}, `${FT.plural(gotos.length, 'link')} between frames (as text)`),
      gotos.length ? h('ul', {}, gotos.map((e) => h('li', {}, `${nm.get(e.from)} → ${nm.get(e.to)}  (${e.label})`))) : h('p', { class: 'muted' }, 'No “Go to frame” actions yet. Frames just play in order. Add a Go-to-frame action to a button to see an arrow here.'));
    return h('div', {}, h('div', { class: 'flow-tools' }, reset),
      h('div', { class: 'flow-scroll' }, svg),
      h('p', { class: 'muted small' }, 'Solid arrows are “Go to frame” actions (labelled with what triggers them): click one to open that frame with the control that causes it selected. Dashed arrows show the plain order the slideshow follows. Drag a box to arrange the map (kept with the sequence); click a box to open its frame.'), list);
  }

  /* ---------- play & export ---------- */
  function play(kind, ids, startId) {
    const frameIds = M().framesIn(kind, ids);
    FT.player.open({ frameIds, startId });
  }

  async function downloadSlideshow(scope) {
    const r = await FT.standalone.build(scope);
    ui.download(FT.slug(M().project().title + '-' + scope.kind) + '-slideshow.html', r.html, 'text/html');
    ui.toast(`Slideshow saved: ${FT.plural(r.frames, 'frame')}, ${Math.round(r.bytes / 1024)} KB`);
  }

  async function exportDialog(scope) {
    const opts = { includeJson: false, includeGuide: true };
    const ta = h('textarea', { class: 'export-text', readOnly: true, spellcheck: false });
    const info = h('div', { class: 'grey' });
    let text = '';
    const name = () => M().project().title + '-' + scope.kind;
    async function refresh() {
      await M().flush();
      const r = await FT.exporter.build(scope, opts);
      text = r.text; ta.value = text;
      info.textContent = `${FT.plural(r.frames, 'frame')} · ${text.length.toLocaleString()} characters (~${Math.round(text.length / 4).toLocaleString()} tokens)`;
    }
    const cb = (key, label) => h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: opts[key], onChange: (e) => { opts[key] = e.target.checked; refresh().catch(ui.error); } }), label);
    const body = h('div', { class: 'export' },
      h('div', { class: 'toolbar' }, cb('includeGuide', 'Include reading guide for the AI'), cb('includeJson', 'Include exact JSON for each frame')),
      ta, info,
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn primary', onClick: async () => ui.toast((await ui.copy(text)) ? 'Copied to clipboard' : 'Copy failed — select the text and copy manually', '') }, 'Copy'),
        h('button', { class: 'btn', onClick: guard(async () => { const path = await M().saveExport(name(), text); ui.toast('Saved to ' + path); }) }, 'Save in project folder'),
        h('button', { class: 'btn', onClick: () => ui.download(FT.slug(name()) + '.md', text) }, 'Download .md'),
        h('div', { class: 'grow' }),
        h('button', { class: 'btn', title: 'One self-contained HTML file that plays this selection', onClick: guard(() => downloadSlideshow(scope)) }, 'Download slideshow (.html)')));
    const done = ui.modal({ title: 'Export for AI', body, width: '820px', buttons: [{ label: 'Close', value: true }] });
    await refresh().catch(ui.error);
    return done;
  }

  FT.views = { home, project, block, sequence, exportDialog, play, downloadSlideshow, variablesDialog, searchDialog };
})(globalThis);
