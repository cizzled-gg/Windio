/* Feature Tracker — reuse dialog: bring elements into the frame you are editing, from (a) any other frame, opened only for looking, or
 * (b) the history of everything already built in this project, grouped by kind. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT, h = FT.h;
  const M = () => FT.model;

  const CATS = [
    ['all', 'All'], ['image', 'Images'], ['button', 'Buttons'], ['text', 'Text'], ['shape', 'Shapes'], ['panel', 'Panels'], ['graphic', 'Icons'],
  ];
  const catOf = (el) => {
    if (el.type === 'image' || (el.visual && el.visual.fillType === 'image')) return 'image';
    if (el.type === 'textbox') return 'text';
    return CATS.some(([k]) => k === el.type) ? el.type : 'shape';
  };

  /** All elements of `frame` under (and including) the given roots, as a plain list. */
  function subtreeOf(frame, rootIds) {
    const kids = new Map();
    for (const e of frame.elements) { if (!kids.has(e.parentId || null)) kids.set(e.parentId || null, []); kids.get(e.parentId || null).push(e); }
    const out = [], seen = new Set();
    const walk = (e) => { if (seen.has(e.id)) return; seen.add(e.id); out.push(e); (kids.get(e.id) || []).forEach(walk); };
    rootIds.forEach((id) => { const e = frame.elements.find((x) => x.id === id); if (e) walk(e); });
    return out;
  }
  const absPos = (frame, el) => {
    let x = 0, y = 0, c = el, n = 0;
    while (c && n++ < 60) { x += c.x; y += c.y; c = c.parentId ? frame.elements.find((e) => e.id === c.parentId) : null; }
    return { x, y };
  };
  /** A clipboard object in the editor's own format, so inserting is exactly a paste. */
  function clipboardFrom(frame, rootIds, spread) {
    const roots = rootIds.filter((id) => frame.elements.some((e) => e.id === id));
    const elements = FT.clone(subtreeOf(frame, roots));
    const abs = {};
    roots.forEach((id, i) => { const a = absPos(frame, frame.elements.find((e) => e.id === id)); abs[id] = spread ? { x: 40 + i * 28, y: 40 + i * 28 } : a; });
    return { from: '__reuse__', rootIds: roots, elements, abs };
  }
  /** Signature that ignores position, id and name, so the same button used on ten frames is listed once. */
  const sigOf = (el, kidsSig) => JSON.stringify([el.type, el.w, el.h, el.visual, (el.controls && el.controls.events || []).length, kidsSig || '']);

  function miniFrame(items) {
    const root = items[0];
    return {
      id: 'mini', name: '', canvas: { w: Math.max(1, root.w), h: Math.max(1, root.h), bg: 'transparent' }, events: [], timers: [], notes: '',
      elements: items.map((e, i) => Object.assign({}, FT.clone(e), i === 0 ? { x: 0, y: 0, parentId: null, rotation: 0, visibleAtStart: true } : { visibleAtStart: true })),
    };
  }
  function thumbBox(items, box) {
    const mf = miniFrame(items);
    const k = Math.min(box.w / mf.canvas.w, box.h / mf.canvas.h, 1);
    const w = Math.max(8, Math.round(mf.canvas.w * k));
    const t = FT.render.thumb(mf, w);
    t.style.background = 'transparent';
    return h('div', { class: 'ru-thumb', style: { width: box.w + 'px', height: box.h + 'px' } }, t);
  }

  /**
   * open({ frameId, insert(clipboard) }) — `insert` receives a clipboard-format object and puts it into the frame being edited.
   */
  FT.reuse = {
    async open({ frameId, insert }) {
      let tab = 'frame';
      const body = h('div', { class: 'ru' });
      const tabs = h('div', { class: 'ru-tabs' });
      const picked = new Map(); // key -> { rootId, items?, frame? }
      const status = h('span', { class: 'muted small' }, 'Nothing picked yet.');
      const updateBtn = () => { status.textContent = picked.size ? `${picked.size} picked` : 'Nothing picked yet.'; };

      /* ---- tab 1: another frame, opened only to look at ---- */
      const frameTab = async () => {
        const sel = (opts, val) => h('select', {}, opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));
        const allFrames = M().frameOptions().filter((o) => o.id !== frameId);
        const fsel = sel([['', allFrames.length ? '— choose a frame —' : 'No other frames yet'], ...allFrames.map((o) => [o.id, o.label])], '');
        const stageWrap = h('div', { class: 'ru-stage' }, h('p', { class: 'muted pad' }, 'Choose a frame to look at. Click elements in the picture (or tick them in the list) to pick them.'));
        const list = h('div', { class: 'ru-list' });
        let cur = null, nodes = {};
        const flip = (id) => {
          const key = 'f:' + id;
          if (picked.has(key)) picked.delete(key); else picked.set(key, { frame: cur, rootId: id });
          paint(); updateBtn();
        };
        const paint = () => {
          for (const [id, n] of Object.entries(nodes)) n.classList.toggle('ru-pick', picked.has('f:' + id));
          list.querySelectorAll('input[type=checkbox]').forEach((c) => { c.checked = picked.has('f:' + c.dataset.id); });
        };
        const show = async (id) => {
          picked.clear(); updateBtn();
          if (!id) return;
          try { cur = await M().getFrame(id); } catch (e) { stageWrap.textContent = 'Cannot open that frame: ' + e.message; return; }
          const stage = h('div');
          nodes = FT.render.frame(cur, stage, { mode: 'edit' });
          const k = Math.min(560 / cur.canvas.w, 340 / cur.canvas.h, 1);
          const holder = h('div', { class: 'ru-holder', style: { width: Math.round(cur.canvas.w * k) + 'px', height: Math.round(cur.canvas.h * k) + 'px' } }, stage);
          stage.style.transform = `scale(${k})`; stage.style.transformOrigin = '0 0';
          stage.addEventListener('click', (e) => { const n = e.target.closest('.ft-el'); if (n && n.dataset.id) flip(n.dataset.id); });
          for (const n of Object.values(nodes)) n.style.pointerEvents = 'auto';
          stageWrap.replaceChildren(holder);
          list.replaceChildren(...cur.elements.map((el) => h('label', { class: 'ru-row', style: { paddingLeft: 6 + depth(cur, el) * 14 + 'px' } },
            h('input', { type: 'checkbox', dataset: { id: el.id }, onChange: () => flip(el.id) }), h('span', {}, `${(FT.ELEMENT_TYPES[el.type] || {}).icon || ''} ${el.name}`))));
          paint();
        };
        fsel.addEventListener('change', () => show(fsel.value));
        return h('div', {}, h('div', { class: 'ru-bar' }, h('span', {}, 'Look at frame:'), fsel, h('span', { class: 'muted small' }, 'It is only opened for viewing; nothing in it changes.')),
          h('div', { class: 'ru-cols' }, stageWrap, list));
      };
      const depth = (f, el) => { let d = 0, c = el; while (c && c.parentId && d < 20) { c = f.elements.find((e) => e.id === c.parentId); d++; } return d; };

      /* ---- tab 2: history of everything in the project ---- */
      let history = null;
      const historyTab = async () => {
        const grid = h('div', { class: 'ru-grid' });
        const bar = h('div', { class: 'ru-bar' });
        let cat = 'all';
        const pills = h('div', { class: 'ru-pills' });
        const draw = () => {
          pills.replaceChildren(...CATS.map(([k, l]) => {
            const n = k === 'all' ? history.length : history.filter((x) => x.cat === k).length;
            return h('button', { class: 'ru-pill' + (cat === k ? ' on' : ''), disabled: !n && k !== 'all', onClick: () => { cat = k; draw(); } }, `${l} ${n}`);
          }));
          const items = history.filter((x) => cat === 'all' || x.cat === cat);
          grid.replaceChildren(...(items.length ? items.map((it) => {
            const card = h('div', { class: 'ru-card' + (picked.has('h:' + it.sig) ? ' ru-pick' : ''), title: `${it.name} — used ${it.count}× (first seen in “${it.where}”)`, onClick: () => {
              const key = 'h:' + it.sig; if (picked.has(key)) picked.delete(key); else picked.set(key, { items: it.items, rootId: it.items[0].id, hist: true });
              card.classList.toggle('ru-pick', picked.has(key)); updateBtn();
            } }, thumbBox(it.items, { w: 150, h: 96 }), h('div', { class: 'ru-cap' }, it.name, it.count > 1 ? h('b', {}, ` ×${it.count}`) : null));
            return card;
          }) : [h('p', { class: 'muted pad' }, 'Nothing here yet. Elements you build in any frame of this project will show up here.')]));
        };
        if (!history) {
          const all = M().frameOptions();
          const found = new Map();
          bar.textContent = `Scanning ${all.length} frames…`;
          body.querySelector('.ru-pane').replaceChildren(bar);
          for (let i = 0; i < all.length; i++) {
            let f; try { f = await M().getFrame(all[i].id); } catch (e) { continue; }
            // every element is listed (a button inside a panel too), together with whatever is attached to it
            for (const e of f.elements) {
              const sub = subtreeOf(f, [e.id]);
              const key = sigOf(e, sub.slice(1).map((s) => sigOf(s)).join('|'));
              if (found.has(key)) { found.get(key).count++; continue; }
              const items = FT.clone(sub);
              found.set(key, { sig: key, cat: catOf(e), name: e.name, where: all[i].label, count: 1, items });
            }
          }
          history = [...found.values()].sort((a, b) => b.count - a.count);
        }
        bar.replaceChildren(h('span', { class: 'muted small' }, 'Everything you have built in this project, grouped by kind. Click to pick, then copy into this frame.'));
        draw();
        return h('div', {}, bar, pills, grid);
      };

      const render = async () => {
        tabs.replaceChildren(...[['frame', 'From another frame'], ['history', 'History']].map(([k, l]) => h('button', { class: 'ru-tab' + (tab === k ? ' on' : ''), onClick: () => { tab = k; picked.clear(); updateBtn(); render(); } }, l)));
        const pane = h('div', { class: 'ru-pane' }, h('p', { class: 'muted pad' }, 'Loading…'));
        body.replaceChildren(tabs, pane);
        const content = tab === 'frame' ? await frameTab() : await historyTab();
        pane.replaceChildren(content);
      };
      const doInsert = () => {
        if (!picked.size) return null;
        const byFrame = new Map(); const hist = [];
        for (const v of picked.values()) { if (v.hist) hist.push(v); else { if (!byFrame.has(v.frame)) byFrame.set(v.frame, []); byFrame.get(v.frame).push(v.rootId); } }
        // merge everything picked into one clipboard
        const parts = [];
        for (const [fr, ids] of byFrame) parts.push(clipboardFrom(fr, topOnly(fr, ids), false));
        if (hist.length) {
          const elements = [], abs = {}, rootIds = [];
          hist.forEach((v, i) => { const copy = FT.clone(v.items); elements.push(...copy); rootIds.push(copy[0].id); abs[copy[0].id] = { x: 40 + i * 28, y: 40 + i * 28 }; });
          parts.push({ from: '__reuse__', rootIds, elements, abs });
        }
        const out = { from: '__reuse__', rootIds: [], elements: [], abs: {} };
        parts.forEach((p) => { out.rootIds.push(...p.rootIds); out.elements.push(...p.elements); Object.assign(out.abs, p.abs); });
        return out;
      };
      const topOnly = (fr, ids) => ids.filter((id) => { // drop picks whose parent is also picked, so nothing is copied twice
        let c = fr.elements.find((e) => e.id === id), n = 0;
        while (c && c.parentId && n++ < 60) { if (ids.includes(c.parentId)) return false; c = fr.elements.find((e) => e.id === c.parentId); }
        return true;
      });
      const done = FT.ui.modal({
        title: 'Reuse elements', width: 880, className: 'ru-modal',
        body: h('div', {}, body, h('div', { class: 'ru-foot' }, status)),
        buttons: [
          { label: 'Close', value: null },
          { label: 'Copy picked into this frame', kind: 'primary', value: 'copy', validate: () => { if (picked.size) return true; FT.ui.toast('Pick at least one element first', 'error'); return false; } },
        ],
      });
      render();
      const r = await done;
      if (r === 'copy') { const cb = doInsert(); if (cb) insert(cb); }
    },
  };
})(globalThis);
