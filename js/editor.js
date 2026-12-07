/* Feature Tracker — editor: the frame editor (canvas + element tree + inspector + undo). Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const h = FT.h;
  const M = () => FT.model;
  const ui = FT.ui;

  const HEX = /^#[0-9a-f]{6}$/i;
  const normHex = (c) => {
    if (HEX.test(c || '')) return c;
    const m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c || '');
    return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}` : null;
  };
  const MIN = 8;

  FT.editor = {
    async open(frameId, { onExit, select: initialSelect }) {
      let frame = await M().getFrame(frameId);
      const main = document.getElementById('main');
      const prefs = (() => { try { return JSON.parse(localStorage.getItem('ft.prefs') || '{}') || {}; } catch (e) { return {}; } })();
      const savePrefs = () => { try { localStorage.setItem('ft.prefs', JSON.stringify({ snap: S.snap, zoom: S.zoom, tab: S.tab, onion: S.onion, penColor: pen.color, penWidth: pen.width })); } catch (e) { /* storage unavailable: preferences just won't persist */ } };
      let keyPaste = null;
      const pen = { on: false, mode: 'pen', target: null, hist: [], ring: null, strokes: [], color: /^#[0-9a-f]{6}$/i.test(prefs.penColor || '') ? prefs.penColor : '#222222', width: [2, 4, 8, 14, 24].includes(prefs.penWidth) ? prefs.penWidth : 4 };
      const S = { sel: null, multi: [], tl: new Set(), anchor: null, draft: [], tab: (prefs.tab && typeof prefs.tab === 'object') ? prefs.tab : {}, snap: prefs.snap !== false, pasteN: 0, hl: null, onion: { on: !!(prefs.onion && prefs.onion.on), op: FT.clamp(Number(prefs.onion && prefs.onion.op) || 0.3, 0.1, 0.7) }, undo: [], redo: [], zoom: ['fit', '0.5', '0.75', '1', '1.5'].includes(prefs.zoom) ? prefs.zoom : 'fit', scale: 1, open: { identity: true, layout: true, visual: true, controls: false, anims: false, notes: false, frame: true } };
      let nodes = {};

      /* ---------- model helpers ---------- */
      // Lookup tables, rebuilt whenever `ver` moves (every structural edit, undo/redo) or the frame object is replaced.
      // Without them select-all on thousands of elements was quadratic.
      let ver = 0, cache = { ver: -1, frame: null, idx: null, kids: null };
      const tables = () => {
        if (cache.ver !== ver || cache.frame !== frame) cache = { ver, frame, idx: new Map(frame.elements.map((e) => [e.id, e])), kids: null };
        return cache;
      };
      const byId = (id) => {
        let c = tables();
        let e = c.idx.get(id);
        if (!e && c.idx.size !== frame.elements.length) { ver++; c = tables(); e = c.idx.get(id); } // elements were added in the middle of an edit
        return e || null;
      };
      const kids = (pid) => {
        const c = tables();
        if (!c.kids) {
          c.kids = new Map();
          for (const e of frame.elements) { const k = e.parentId || null; const l = c.kids.get(k); if (l) l.push(e); else c.kids.set(k, [e]); }
        }
        return (c.kids.get(pid || null) || []).slice();
      };
      const abs = (el) => {
        let x = el.x, y = el.y, p = el.parentId && byId(el.parentId), guard = 0;
        while (p && guard++ < 50) { x += p.x; y += p.y; p = p.parentId && byId(p.parentId); }
        return { x, y };
      };
      const subtree = (id) => {
        const out = new Set([id]);
        let grew = true;
        while (grew) { grew = false; for (const e of frame.elements) if (e.parentId && out.has(e.parentId) && !out.has(e.id)) { out.add(e.id); grew = true; } }
        return out;
      };
      function* allActionLists() {
        for (const ev of frame.events) yield ev.actions;
        for (const t of frame.timers) yield t.actions;
        for (const el of frame.elements) for (const ev of el.controls.events) yield ev.actions;
      }
      const snapshot = () => JSON.stringify(frame);
      const selIds = () => S.multi.filter((id) => byId(id));
      /** An element is locked when it, or any ancestor, has locked:true. Locked elements cannot be picked on the canvas. */
      const isLocked = (el) => { let c = el, g = 0; while (c && g++ < 60) { if (c.locked === true) return true; c = c.parentId ? byId(c.parentId) : null; } return false; };
      const unlockedIds = (ids) => ids.filter((id) => { const e = byId(id); return e && !isLocked(e); });
      const syncLocks = () => { for (const el of frame.elements) if (nodes[el.id]) nodes[el.id].classList.toggle('ft-locked', isLocked(el)); };
      /** Selected elements whose ancestors are not also selected (they carry their children along). */
      const topLevel = (ids) => {
        const set = new Set(ids);
        return ids.filter((i) => { let p = byId(i).parentId, g = 0; while (p && g++ < 50) { if (set.has(p)) return false; const pe = byId(p); p = pe && pe.parentId; } return true; });
      };
      const uniqueName = (name) => {
        const used = new Set(frame.elements.map((e) => e.name));
        if (!used.has(name)) return name;
        let n = 2;
        while (used.has(`${name} ${n}`)) n++;
        return `${name} ${n}`;
      };

      /* ---------- DOM skeleton ---------- */
      // A fixed-size pill: only its text and colour change, so nothing around it ever moves.
      const statusEl = h('span', { class: 'ed-status', role: 'status', dataset: { state: 'saved' }, title: 'Whether your latest changes are written to the project folder' }, h('i', { class: 'dot' }), h('span', { class: 'st-text' }, 'Saved'));
      const setStatus = (state) => {
        statusEl.dataset.state = state;
        statusEl.querySelector('.st-text').textContent = state === 'saved' ? 'Saved' : state === 'failed' ? 'Save failed' : 'Unsaved';
      };
      const nameInput = h('input', { class: 'ed-name', value: frame.name, title: 'Frame name' });
      const undoBtn = h('button', { class: 'btn small', title: 'Undo (Ctrl+Z)', onClick: () => undo() }, '↶ Undo');
      const redoBtn = h('button', { class: 'btn small', title: 'Redo (Ctrl+Y)', onClick: () => redo() }, '↷ Redo');
      const fileInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
      const snapChk = h('input', { type: 'checkbox', checked: S.snap, onChange: () => { S.snap = snapChk.checked; savePrefs(); } });
      const snapLbl = h('label', { class: 'inline snap', title: 'Snap to other elements and canvas edges/centre while dragging (hold Alt to bypass)' }, snapChk, 'Snap');
      const onionChk = h('input', { type: 'checkbox', checked: S.onion.on, onChange: () => { S.onion.on = onionChk.checked; onionRange.hidden = !S.onion.on; savePrefs(); syncOnion(); } });
      const onionRange = h('input', { type: 'range', min: 0.1, max: 0.7, step: 0.05, value: S.onion.op, hidden: !S.onion.on, title: 'How strongly the previous frame shows through', 'aria-label': 'Onion skin strength', onInput: () => { S.onion.op = Number(onionRange.value); onionLayer.style.opacity = String(S.onion.op); }, onChange: () => savePrefs() });
      const onionLbl = h('label', { class: 'inline onion', title: 'Onion skin: show the PREVIOUS frame of this sequence faintly behind this one, so you can line things up and see what changed' }, onionChk, 'Onion skin', onionRange);
      const zoomSel = h('select', { class: 'small', title: 'Zoom', onChange: () => { S.zoom = zoomSel.value; savePrefs(); layout(); } },
        [['fit', 'Fit'], ['0.5', '50%'], ['0.75', '75%'], ['1', '100%'], ['1.5', '150%']].map(([v, l]) => h('option', { value: v, selected: S.zoom === v }, l)));
      const addBtns = Object.entries(FT.ELEMENT_TYPES).map(([t, d]) =>
        h('button', { class: 'btn small add', title: t === 'sketch' ? 'Pen: draw a freehand idea straight onto the canvas' : `Add ${d.label}`, onClick: () => (t === 'image' ? fileInput.click() : t === 'sketch' ? penToggle() : addElement(t)) }, h('span', { class: 'ic' }, d.icon), h('span', { class: 'lbl' }, d.label)));
      const SHAPE_SIZE = { line: [260, 16], vline: [16, 200], lineArrow: [240, 36], arrowRight: [180, 80], arrowLeft: [180, 80], arrowBoth: [200, 80], arrowUp: [80, 180], arrowDown: [80, 180], pill: [180, 56] };
      const addShape = (kind) => {
        const [w, h2] = SHAPE_SIZE[kind] || [120, 120];
        const visual = Object.assign({}, M().BASE_VISUAL, M().TYPE_DEFAULTS.shape.visual, { shape: kind });
        addElement('shape', { w, h: h2, visual });
      };
      const shapeBtn = h('button', { class: 'btn small add', title: 'Add a shape: arrows, lines, stars, speech bubbles…', onClick: (e) => ui.menu(e.currentTarget, FT.SHAPES.filter(([k]) => k !== 'rect' && k !== 'ellipse').map(([k, l]) => ({ label: l, onClick: () => addShape(k) }))) }, h('span', { class: 'ic' }, '➜'), h('span', { class: 'lbl' }, 'Arrows & shapes ▾'));
      const pasteBtn = h('button', { class: 'btn small', title: 'Paste (Ctrl+V)', onClick: () => pasteClip() }, 'Paste');
      const reuseBtn = h('button', { class: 'btn small', title: 'Reuse elements: look at another frame (it opens only for viewing) or browse everything built so far, by kind', onClick: () => FT.reuse.open({ frameId: frame.id, insert: (cb) => { FT.editor.clipboard = cb; S.pasteN = 0; select(null); pasteClip(); } }) }, 'Reuse…');
      const selBtns = {
        copy: h('button', { class: 'btn small', title: 'Copy (Ctrl+C)', onClick: () => copySel(false) }, 'Copy'),
        dup: h('button', { class: 'btn small', title: 'Duplicate (Ctrl+D)', onClick: () => duplicateSel() }, 'Duplicate'),
        front: h('button', { class: 'btn small', title: 'Bring to front', onClick: () => zOrder('front') }, 'To front'),
        back: h('button', { class: 'btn small', title: 'Send to back', onClick: () => zOrder('back') }, 'To back'),
        del: h('button', { class: 'btn small danger', title: 'Delete element (Del)', onClick: () => deleteSel() }, 'Delete'),
      };
      const penColorIn = h('input', { type: 'color', value: pen.color, 'aria-label': 'Pen colour', title: 'Pen colour', onInput: () => { pen.color = penColorIn.value; savePrefs(); } });
      const penWidthSel = h('select', { class: 'small', 'aria-label': 'Pen thickness', title: 'Pen thickness', onChange: () => { pen.width = Number(penWidthSel.value); savePrefs(); penWidthSel.blur(); } },
        [[2, 'Fine'], [4, 'Medium'], [8, 'Thick'], [14, 'Marker'], [24, 'Brush']].map(([v, l]) => h('option', { value: v, selected: pen.width === v }, l)));
      const penModeBtn = (m, label, title) => h('button', { class: 'btn small' + (m === 'pen' ? ' on' : ''), 'aria-pressed': String(m === 'pen'), title, onClick: () => penSetMode(m) }, label);
      const penBtnPen = penModeBtn('pen', '✎ Pen', 'Draw (P)'), penBtnErase = penModeBtn('erase', '⌫ Eraser', 'Rub out whole strokes by touching them (E)');
      const penHint = h('span', { class: 'muted' }, '');
      const penBar = h('div', { class: 'pen-bar', hidden: true, role: 'toolbar', 'aria-label': 'Pen' },
        penBtnPen, penBtnErase, penColorIn, penWidthSel,
        h('button', { class: 'btn small', title: 'Undo the last stroke or erase (Ctrl+Z)', onClick: () => penUndoStroke() }, 'Undo'),
        h('button', { class: 'btn small', title: 'Throw away everything done in this pen session', onClick: () => penCancel() }, 'Discard'),
        h('button', { class: 'btn small primary', title: 'Keep the drawing (Enter or Esc)', onClick: () => penCommit() }, 'Done'),
        penHint);
      const top = h('div', { class: 'ed-top' },
        h('button', { class: 'btn small', onClick: () => exit() }, '← Back'),
        nameInput, statusEl,
        h('div', { class: 'grp' }, addBtns, shapeBtn),
        h('div', { class: 'grp' }, undoBtn, redoBtn),
        h('div', { class: 'grp' }, Object.values(selBtns), pasteBtn, reuseBtn),
        h('div', { class: 'grow' }),
        snapLbl, onionLbl, zoomSel,
        h('button', { class: 'btn small', title: 'JSON editor panel at the bottom: the whole frame or just the selection as text (Ctrl+`)', onClick: () => jsonDock.toggle() }, '{ } JSON'),
        h('button', { class: 'btn small', title: 'Export this frame (or just the selected elements) as text an AI can read', onClick: () => { const ids = selIds(); FT.views.exportDialog(ids.length ? { kind: 'frame', ids: [frame.id], elementIds: ids } : { kind: 'frame', ids: [frame.id] }); } }, 'Export for AI'),
        h('button', { class: 'btn primary small', onClick: () => play() }, '▶ Play'),
        fileInput);

      const treeBox = h('div', { class: 'tree', role: 'listbox', 'aria-multiselectable': 'true', 'aria-label': 'Elements, front first. Up and Down arrows move, Space adds to the selection, L locks.' });
      const unlockAllBtn = h('button', { class: 'btn small', title: 'Unlock every locked element in this frame', onClick: () => { const ids = frame.elements.filter((e) => e.locked === true).map((e) => e.id); if (ids.length) setLocked(ids, false); } }, 'Unlock all');
      const treeBar = h('div', { class: 'tree-bar', hidden: true });
      const emptyHint = h('div', { class: 'ed-empty-hint', hidden: true, role: 'note' },
        h('b', {}, 'This frame is empty.'), h('span', {}, ' Add something with the buttons at the top — a Panel, Button, Text or an Image — or press '), h('b', {}, 'Reuse…'),
        h('span', {}, ' to copy from another frame. Press '), h('kbd', {}, '?'), h('span', {}, ' any time to see the keyboard shortcuts.'));
      const left = h('aside', { class: 'ed-left', 'aria-label': 'Elements' },
        h('div', { class: 'pane-h' }, 'Elements', h('span', { class: 'muted' }, 'front first')),
        treeBar,
        treeBox,
        h('div', { class: 'pane-f' }, h('button', { class: 'btn small', onClick: () => select(null) }, 'Frame settings'), unlockAllBtn));
      const stage = h('div');
      const selBox = h('div', { class: 'sel-box' }, h('div', { class: 'sel-tag' }), h('div', { class: 'rot-handle', title: 'Drag to rotate (Shift = 15° steps)' }),
        ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((d) => h('div', { class: 'sel-handle h-' + d, dataset: { h: d } })));
      const multiLayer = h('div', { class: 'multi-layer' });
      const marquee = h('div', { class: 'marquee' });
      const guideLayer = h('div', { class: 'guide-layer' });
      const onionLayer = h('div', { class: 'onion-layer', 'aria-hidden': 'true', hidden: true });
      const penSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      penSvg.setAttribute('class', 'pen-layer');
      const penCatch = h('div', { class: 'pen-catch', hidden: true });
      const zoomer = h('div', { class: 'ed-zoomer' }, stage, onionLayer, guideLayer, multiLayer, selBox, marquee, penSvg, penCatch);
      const sizer = h('div', { class: 'ed-sizer' }, zoomer);
      const center = h('div', { class: 'ed-center', role: 'region', 'aria-label': 'Canvas. Use the Elements list to select with the keyboard, then arrow keys to nudge.' }, h('div', { class: 'ed-pad' }, sizer), emptyHint);
      const inspBox = h('div', { class: 'insp-in' });
      const right = h('aside', { class: 'ed-right', 'aria-label': 'Properties of the selection' }, inspBox);
      const jsonDock = FT.jsondock.create({
        getFrame: () => frame,
        selectedElements: () => S.multi.map(byId).filter(Boolean),
        applyFrame: (obj, label) => applyFrameJson(obj, label),
      });
      const root = h('div', { class: 'ed' }, top, penBar, h('div', { class: 'ed-body' }, left, center, right), jsonDock.el);
      main.replaceChildren(root);
      let pop = null;
      const hidePop = () => { if (pop) { pop.remove(); pop = null; } };

      /* ---------- saving / undo ---------- */
      const flushSoon = FT.debounce(async () => {
        try { await M().flush(); setStatus('saved'); }
        catch (e) { setStatus('failed'); ui.error(e); }
      }, 450);
      function touch() {
        ver++;
        M().scheduleSave(frame);
        if (typeof jsonDock !== 'undefined') jsonDock.refresh();
        if (statusEl.dataset.state !== 'failed') setStatus('unsaved');
        flushSoon();
      }
      function updateUndoBtns() { undoBtn.disabled = !S.undo.length; redoBtn.disabled = !S.redo.length; }
      function pushUndo() {
        S.undo.push(snapshot());
        if (S.undo.length > 200) S.undo.shift();
        S.redo = [];
        updateUndoBtns();
      }
      function restore(json) {
        const next = JSON.parse(json);
        next.name = frame.name; // names live in the sequence index; keep them out of undo
        frame = next; ver++;
        S.multi = unlockedIds(S.multi);
        if (!S.sel || !byId(S.sel)) S.sel = S.multi[S.multi.length - 1] || null;
        touch();
        renderAll();
      }
      /** Replace the whole frame from edited JSON (used by the JSON panel): sanitised, identity kept, ONE undo step. */
      function applyFrameJson(obj, label) {
        const next = FT.model.sanitizeFrame(FT.clone(obj));
        next.id = frame.id; next.seqId = frame.seqId; next.blockId = frame.blockId; next.created = frame.created; next.name = frame.name;
        pushUndo(); frame = next; ver++;
        S.multi = unlockedIds(S.multi.filter((id) => byId(id)));
        S.sel = S.sel && byId(S.sel) ? S.sel : (S.multi[S.multi.length - 1] || null);
        touch(); renderAll();
      }
      function undo() { if (!S.undo.length) { FT.a11y.say('Nothing to undo'); return; } S.redo.push(snapshot()); restore(S.undo.pop()); updateUndoBtns(); FT.a11y.say('Undone'); }
      function redo() { if (!S.redo.length) { FT.a11y.say('Nothing to redo'); return; } S.undo.push(snapshot()); restore(S.redo.pop()); updateUndoBtns(); FT.a11y.say('Redone'); }
      /** One undoable edit. */
      function edit(label, fn, o) {
        pushUndo();
        ver++;
        fn();
        ver++;
        touch();
        const before = S.multi.length;
        dropLocked();
        refreshCanvas(); refreshTree(); updateOverlay();
        if (S.multi.length !== before) afterSelect(); else if (o && o.inspector) refreshInspector();
      }

      /* ---------- canvas ---------- */
      function layout() {
        const w = frame.canvas.w, hh = frame.canvas.h;
        let k = parseFloat(S.zoom);
        if (S.zoom === 'fit' || !k) {
          k = Math.min((center.clientWidth - 56) / w, (center.clientHeight - 56) / hh);
          k = FT.clamp(isFinite(k) && k > 0 ? k : 1, 0.1, 1.5);
        }
        S.scale = k;
        sizer.style.width = Math.round(w * k) + 'px';
        sizer.style.height = Math.round(hh * k) + 'px';
        zoomer.style.width = w + 'px'; zoomer.style.height = hh + 'px';
        zoomer.style.transform = `scale(${k})`;
        zoomer.style.setProperty('--inv', String(1 / k));
        penSvg.setAttribute('width', w); penSvg.setAttribute('height', hh);
      }
      function refreshCanvas() {
        nodes = FT.render.frame(frame, stage, { mode: 'edit' });
        layout();
        syncLocks();
        applyHl();
      }
      function applyNode(el) { if (nodes[el.id]) FT.render.applyStyle(nodes[el.id], el, { mode: 'edit' }); }
      function updateOverlay() {
        const ids = selIds();
        multiLayer.replaceChildren();
        if (ids.length > 1) {
          selBox.style.display = 'none';
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          ids.forEach((id) => {
            const e = byId(id), a = abs(e);
            x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + e.w); y1 = Math.max(y1, a.y + e.h);
            multiLayer.appendChild(h('div', { class: 'msel', style: { left: a.x + 'px', top: a.y + 'px', width: e.w + 'px', height: e.h + 'px' } }));
          });
          multiLayer.appendChild(h('div', { class: 'mgroup', style: { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' } }, h('span', { class: 'sel-tag' }, `${ids.length} selected`), h('div', { class: 'rot-handle', title: 'Drag to rotate the whole selection (Shift = 15° steps)' }),
            ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map((d) => h('div', { class: 'sel-handle h-' + d, dataset: { h: d } }))));
          return;
        }
        const el = ids.length === 1 ? byId(ids[0]) : null;
        selBox.style.display = el ? 'block' : 'none';
        if (!el) return;
        const a = abs(el);
        selBox.style.left = a.x + 'px'; selBox.style.top = a.y + 'px';
        selBox.style.width = el.w + 'px'; selBox.style.height = el.h + 'px';
        selBox.style.rotate = el.rotation ? el.rotation + 'deg' : '';
        selBox.firstChild.textContent = `${el.name}  ${Math.round(el.w)}×${Math.round(el.h)}`;
      }
      const toCanvas = (e) => { const r = zoomer.getBoundingClientRect(); return { x: (e.clientX - r.left) / S.scale, y: (e.clientY - r.top) / S.scale }; };

      /* hover highlight (glow only, never selects) */
      function setHl(id) {
        if (S.hl === id) return;
        S.hl = id;
        applyHl();
      }
      function applyHl() {
        stage.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl'));
        treeBox.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl'));
        if (!S.hl) return;
        if (nodes[S.hl]) nodes[S.hl].classList.add('hl');
        const row = treeBox.querySelector(`.row[data-id="${S.hl}"]`);
        if (row) row.classList.add('hl');
      }
      zoomer.addEventListener('mouseover', (e) => {
        const n = e.target.closest && e.target.closest('.ft-el');
        setHl(n ? n.dataset.id : null);
        if (n) { const row = treeBox.querySelector(`.row[data-id="${n.dataset.id}"]`); if (row) row.scrollIntoView({ block: 'nearest' }); }
      });
      zoomer.addEventListener('mouseleave', () => setHl(null));

      /* select / drag / resize */
      function afterSelect() {
        updateOverlay(); refreshTree(); refreshInspector(); jsonDock.refresh();
        if (!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.tree .row'))) {
          const n = S.multi.length;
          FT.a11y.say(n === 0 ? 'Nothing selected' : n === 1 ? `Selected ${byId(S.multi[0]).name}, ${(FT.ELEMENT_TYPES[byId(S.multi[0]).type] || {}).label || ''}` : `${n} elements selected`);
        }
        Object.values(selBtns).forEach((b) => { b.disabled = !S.multi.length; });
        pasteBtn.disabled = !FT.editor.clipboard;
      }
      /** select(id) replaces the selection, select(id,'toggle') adds/removes, select(null) clears. */
      function select(id, mode) {
        S.tl = new Set(); // tree-only (locked) selection is replaced
        S.draft = [];
        if (id == null) { S.multi = []; S.sel = null; }
        else if (mode === 'toggle') {
          if (S.multi.includes(id)) { S.multi = S.multi.filter((x) => x !== id); S.sel = S.multi[S.multi.length - 1] || null; }
          else { S.multi.push(id); S.sel = id; }
        } else { S.multi = [id]; S.sel = id; }
        dropLocked();
        afterSelect();
      }
      function dropLocked() {
        const keep = unlockedIds(S.multi);
        if (keep.length !== S.multi.length) { S.multi = keep; if (!keep.includes(S.sel)) S.sel = keep[keep.length - 1] || null; }
      }
      function setSelection(ids) {
        S.tl = new Set(); S.draft = [];
        S.multi = unlockedIds(ids); S.sel = S.multi[S.multi.length - 1] || null;
        afterSelect();
      }
      zoomer.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const ae = document.activeElement;
        if (ae && ae !== document.body && ae.blur && inspBox.contains(ae)) ae.blur(); // commit pending field edits first
        if (e.target.closest('.rot-handle')) return e.target.closest('.mgroup') ? startGroupRotate(e) : startRotate(e);
        const hd = e.target.closest('.sel-handle');
        if (hd) return hd.closest('.mgroup') ? startGroupResize(e, hd.dataset.h) : startResize(e, hd.dataset.h);
        const n = e.target.closest('.ft-el');
        if (!n) { startMarquee(e); return; }
        e.preventDefault();
        const id = n.dataset.id;
        if (e.shiftKey || e.ctrlKey || e.metaKey) { select(id, 'toggle'); return; }
        if (!S.multi.includes(id)) select(id);
        startDrag(e, id);
      });
      /** Rubber-band selection on empty canvas. Shift/Ctrl adds to the current selection. */
      function startMarquee(e) {
        const add = e.shiftKey || e.ctrlKey || e.metaKey;
        const base = add ? selIds() : [];
        const p0 = toCanvas(e);
        let moved = false;
        const move = (ev) => {
          const p = toCanvas(ev);
          if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
          moved = true;
          const r = { x0: Math.min(p0.x, p.x), y0: Math.min(p0.y, p.y), x1: Math.max(p0.x, p.x), y1: Math.max(p0.y, p.y) };
          marquee.style.display = 'block';
          Object.assign(marquee.style, { left: r.x0 + 'px', top: r.y0 + 'px', width: r.x1 - r.x0 + 'px', height: r.y1 - r.y0 + 'px' });
          const hit = frame.elements.filter((el) => {
            const a = abs(el);
            const inter = a.x < r.x1 && a.x + el.w > r.x0 && a.y < r.y1 && a.y + el.h > r.y0;
            const inside = a.x >= r.x0 && a.y >= r.y0 && a.x + el.w <= r.x1 && a.y + el.h <= r.y1;
            return el.type === 'panel' ? inside : inter; // panels only when fully enclosed, so you can marquee over them
          }).map((el) => el.id);
          setSelection([...new Set([...base, ...hit])]);
        };
        const up = () => {
          window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
          marquee.style.display = 'none';
          if (!moved && !add) select(null);
        };
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
      }
      function track(e, onMove, onEnd, onClick) {
        const sx = e.clientX, sy = e.clientY;
        let started = false;
        const move = (ev) => {
          const dx = (ev.clientX - sx) / S.scale, dy = (ev.clientY - sy) / S.scale;
          if (!started) {
            if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
            started = true; pushUndo();
          }
          onMove(dx, dy, ev);
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          if (started) onEnd(); else if (onClick) onClick();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      }
      function startDrag(e, id) {
        const ids = selIds();
        const moving = topLevel(ids).map((i) => byId(i));
        const orig = moving.map((el) => ({ el, x: el.x, y: el.y }));
        // Snap candidates: edges/centres of every element that is not part of the moving set, plus the canvas.
        const skip = new Set();
        moving.forEach((el) => subtree(el.id).forEach((i) => skip.add(i)));
        const boxes = moving.map((el) => ({ a: abs(el), w: el.w, h: el.h }));
        const bb = { x: Math.min(...boxes.map((b) => b.a.x)), y: Math.min(...boxes.map((b) => b.a.y)), x1: Math.max(...boxes.map((b) => b.a.x + b.w)), y1: Math.max(...boxes.map((b) => b.a.y + b.h)) };
        const xs = new Set([0, frame.canvas.w / 2, frame.canvas.w]), ys = new Set([0, frame.canvas.h / 2, frame.canvas.h]);
        frame.elements.forEach((o) => { if (skip.has(o.id)) return; const a = abs(o); xs.add(a.x).add(a.x + o.w / 2).add(a.x + o.w); ys.add(a.y).add(a.y + o.h / 2).add(a.y + o.h); });
        const pts = (lo, hi) => [lo, (lo + hi) / 2, hi];
        const nearest = (mine, cands, T) => { let best = null; for (const p of mine) for (const c of cands) { const d = c - p; if (Math.abs(d) <= T && (best === null || Math.abs(d) < Math.abs(best))) best = d; } return best; };
        track(e, (dx, dy, ev) => {
          let gx = [], gy = [];
          if (S.snap && !(ev && ev.altKey)) {
            const T = 6 / S.scale;
            const ax = nearest(pts(bb.x + dx, bb.x1 + dx), xs, T), ay = nearest(pts(bb.y + dy, bb.y1 + dy), ys, T);
            if (ax !== null) dx += ax;
            if (ay !== null) dy += ay;
            dx = Math.round(dx); dy = Math.round(dy);
            const mx = pts(bb.x + dx, bb.x1 + dx), my = pts(bb.y + dy, bb.y1 + dy);
            if (ax !== null) gx = [...xs].filter((c) => mx.some((p) => Math.abs(c - p) < 1));
            if (ay !== null) gy = [...ys].filter((c) => my.some((p) => Math.abs(c - p) < 1));
          }
          orig.forEach((o) => { o.el.x = Math.round(o.x + dx); o.el.y = Math.round(o.y + dy); applyNode(o.el); });
          drawGuides(gx, gy);
          updateOverlay();
        },
          () => { drawGuides([], []); moving.forEach((el) => reparent(el, moving.length > 1)); touch(); refreshCanvas(); refreshTree(); updateOverlay(); refreshInspector(); },
          () => { if (ids.length > 1) select(id); });
      }
      function drawGuides(gx, gy) {
        guideLayer.replaceChildren(
          ...gx.map((x) => h('div', { class: 'guide v', style: { left: x + 'px', height: frame.canvas.h + 'px' } })),
          ...gy.map((y) => h('div', { class: 'guide hz', style: { top: y + 'px', width: frame.canvas.w + 'px' } })));
      }
      function startResize(e, dir) {
        const el = byId(S.sel);
        if (!el) return;
        e.preventDefault(); e.stopPropagation();
        // Works in the element's own (rotated) axes and keeps the opposite edge/corner fixed in the world.
        const o = { x: el.x, y: el.y, w: el.w, h: el.h };
        const th = ((el.rotation || 0) * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th);
        const pa = el.parentId ? abs(byId(el.parentId)) : { x: 0, y: 0 };
        const sgnX = dir.includes('e') ? 1 : dir.includes('w') ? -1 : 0, sgnY = dir.includes('s') ? 1 : dir.includes('n') ? -1 : 0;
        const rot = (x, y) => ({ x: x * cs - y * sn, y: x * sn + y * cs });
        const c0 = { x: pa.x + o.x + o.w / 2, y: pa.y + o.y + o.h / 2 };
        const a0 = rot(-sgnX * o.w / 2, -sgnY * o.h / 2);
        const anchor = { x: c0.x + a0.x, y: c0.y + a0.y };
        track(e, (dx, dy) => {
          const lx = dx * cs + dy * sn, ly = -dx * sn + dy * cs;
          const w = sgnX ? Math.max(MIN, o.w + sgnX * lx) : o.w, hh = sgnY ? Math.max(MIN, o.h + sgnY * ly) : o.h;
          const an = rot(-sgnX * w / 2, -sgnY * hh / 2);
          const cx = anchor.x - an.x, cy = anchor.y - an.y;
          Object.assign(el, { x: Math.round(cx - w / 2 - pa.x), y: Math.round(cy - hh / 2 - pa.y), w: Math.round(w), h: Math.round(hh) });
          applyNode(el); updateOverlay();
        }, () => { touch(); refreshInspector(); refreshTree(); });
      }
      /** On-canvas rotation: drag the round handle above the selection. Shift snaps to 15°. */
      function startRotate(e) {
        const el = byId(S.sel);
        if (!el) return;
        e.preventDefault(); e.stopPropagation();
        const a = abs(el), c = { x: a.x + el.w / 2, y: a.y + el.h / 2 };
        track(e, (dx, dy, ev) => {
          const p = toCanvas(ev);
          let deg = (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI + 90;
          deg = ((((deg + 180) % 360) + 360) % 360) - 180;
          if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
          el.rotation = Math.round(deg);
          applyNode(el); updateOverlay();
        }, () => { touch(); refreshInspector(); });
      }
      /** Rotate a multi-selection around the centre of its box: every top-level element orbits the centre and turns by the same angle (children turn with their parent). */
      function startGroupRotate(e) {
        const roots = topLevel(selIds()).map((i) => byId(i));
        if (!roots.length) return;
        e.preventDefault(); e.stopPropagation();
        const items = roots.map((r) => { const a = abs(r); return { r, cx: a.x + r.w / 2, cy: a.y + r.h / 2, rot: r.rotation || 0, pa: r.parentId ? abs(byId(r.parentId)) : { x: 0, y: 0 } }; });
        const x0 = Math.min(...items.map((i) => i.cx - i.r.w / 2)), x1 = Math.max(...items.map((i) => i.cx + i.r.w / 2));
        const y0 = Math.min(...items.map((i) => i.cy - i.r.h / 2)), y1 = Math.max(...items.map((i) => i.cy + i.r.h / 2));
        const c = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
        const p0 = toCanvas(e), start = Math.atan2(p0.y - c.y, p0.x - c.x);
        track(e, (dx, dy, ev) => {
          const p = toCanvas(ev);
          let d = ((Math.atan2(p.y - c.y, p.x - c.x) - start) * 180) / Math.PI;
          if (ev.shiftKey) d = Math.round(d / 15) * 15;
          const rad = (d * Math.PI) / 180, cs = Math.cos(rad), sn = Math.sin(rad);
          items.forEach((it) => {
            const ox = it.cx - c.x, oy = it.cy - c.y;
            it.r.x = Math.round(c.x + ox * cs - oy * sn - it.r.w / 2 - it.pa.x);
            it.r.y = Math.round(c.y + ox * sn + oy * cs - it.r.h / 2 - it.pa.y);
            it.r.rotation = Math.round((((it.rot + d + 180) % 360) + 360) % 360) - 180;
            applyNode(it.r);
          });
          updateOverlay();
        }, () => { touch(); refreshInspector(); refreshTree(); });
      }
      /** Scale a multi-selection (and everything inside it) with the group box handles. */
      function startGroupResize(e, dir) {
        const roots = topLevel(selIds()).map((i) => byId(i));
        if (roots.length < 1) return;
        e.preventDefault(); e.stopPropagation();
        const items = roots.map((r) => {
          const inside = [...subtree(r.id)].filter((i) => i !== r.id).map((i) => byId(i));
          return { r, a: abs(r), x: r.x, y: r.y, w: r.w, h: r.h, inside: inside.map((d) => ({ d, x: d.x, y: d.y, w: d.w, h: d.h })) };
        });
        const B = { x0: Math.min(...items.map((i) => i.a.x)), y0: Math.min(...items.map((i) => i.a.y)), x1: Math.max(...items.map((i) => i.a.x + i.w)), y1: Math.max(...items.map((i) => i.a.y + i.h)) };
        track(e, (dx, dy) => {
          let { x0, y0, x1, y1 } = B;
          if (dir.includes('e')) x1 = Math.max(B.x0 + MIN, B.x1 + dx);
          if (dir.includes('w')) x0 = Math.min(B.x1 - MIN, B.x0 + dx);
          if (dir.includes('s')) y1 = Math.max(B.y0 + MIN, B.y1 + dy);
          if (dir.includes('n')) y0 = Math.min(B.y1 - MIN, B.y0 + dy);
          const sx = (x1 - x0) / (B.x1 - B.x0), sy = (y1 - y0) / (B.y1 - B.y0);
          items.forEach((it) => {
            const pa = it.r.parentId ? abs(byId(it.r.parentId)) : { x: 0, y: 0 };
            it.r.x = Math.round(x0 + (it.a.x - B.x0) * sx - pa.x); it.r.y = Math.round(y0 + (it.a.y - B.y0) * sy - pa.y);
            it.r.w = Math.max(MIN, Math.round(it.w * sx)); it.r.h = Math.max(MIN, Math.round(it.h * sy));
            it.inside.forEach((q) => { q.d.x = Math.round(q.x * sx); q.d.y = Math.round(q.y * sy); q.d.w = Math.max(MIN, Math.round(q.w * sx)); q.d.h = Math.max(MIN, Math.round(q.h * sy)); });
            applyNode(it.r); it.inside.forEach((q) => applyNode(q.d));
          });
          updateOverlay();
        }, () => { touch(); refreshInspector(); refreshTree(); });
      }
      /** After a drag: the deepest Panel that fully contains the element becomes its parent. */
      function reparent(el, quiet) {
        const a = abs(el);
        const bad = subtree(el.id);
        const cur = el.parentId ? byId(el.parentId) : null;
        if (cur && cur.type !== 'panel') return; // attached by hand to a non-panel element: stays attached until you detach it
        let best = null;
        for (const p of frame.elements) {
          if (p.type !== 'panel' || bad.has(p.id)) continue;
          const pa = abs(p);
          if (a.x >= pa.x && a.y >= pa.y && a.x + el.w <= pa.x + p.w && a.y + el.h <= pa.y + p.h && (!best || p.w * p.h < best.w * best.h)) best = p;
        }
        const np = best ? best.id : null;
        if ((el.parentId || null) === np) return;
        const pa = best ? abs(best) : { x: 0, y: 0 };
        el.parentId = np; el.x = Math.round(a.x - pa.x); el.y = Math.round(a.y - pa.y);
        frame.elements.splice(frame.elements.indexOf(el), 1);
        frame.elements.push(el);
        if (!quiet) ui.toast(best ? `Placed inside "${best.name}"` : 'Moved out to the frame', '');
      }

      /* ---------- element commands ---------- */
      function addElement(type, over, pos) {
        if (pen.on && type !== 'sketch') penCommit();
        let newId = null;
        edit('Add ' + type, () => {
          const el = M().newElement(type, over);
          el.name = M().nextName(frame, type);
          const sel = selIds().length === 1 ? byId(S.sel) : null;
          if (pos) { el.x = pos.x; el.y = pos.y; }
          else if (sel && sel.type === 'panel') {
            const n = kids(sel.id).length;
            el.parentId = sel.id;
            el.w = Math.min(el.w, Math.max(MIN, sel.w - 24)); el.h = Math.min(el.h, Math.max(MIN, sel.h - 24));
            el.x = Math.max(0, Math.min(12 + n * 14, sel.w - el.w)); el.y = Math.max(0, Math.min(12 + n * 14, sel.h - el.h));
          } else {
            const n = kids(null).length;
            el.x = 40 + ((n * 24) % 320); el.y = 40 + ((n * 24) % 220);
          }
          frame.elements.push(el);
          newId = el.id;
        });
        select(newId);
      }
      /** Add an image file (picked, pasted or dropped) as an Image element; `centre` = canvas point to centre it on. */
      async function addImageFile(f, centre) {
        try {
          const path = await M().importAsset(f);
          const url = await FT.store.assetUrl(path);
          const dim = await new Promise((res) => { const im = new Image(); im.onload = () => res([im.naturalWidth || 200, im.naturalHeight || 140]); im.onerror = () => res([200, 140]); im.src = url; });
          const k = Math.min(1, 420 / dim[0], 320 / dim[1]);
          const w = Math.max(8, Math.round(dim[0] * k)), h2 = Math.max(8, Math.round(dim[1] * k));
          addElement('image', { w, h: h2, visual: Object.assign({}, M().BASE_VISUAL, M().TYPE_DEFAULTS.image.visual, { image: path, fill: null, strokeWidth: 0 }) }, centre ? { x: Math.round(centre.x - w / 2), y: Math.round(centre.y - h2 / 2) } : null);
        } catch (e) { ui.error(e); }
      }
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files[0];
        fileInput.value = '';
        if (f) await addImageFile(f);
      });
      const imageFiles = (dt) => [...((dt && dt.files) || [])].filter((f) => /^image\//.test(f.type));
      // Paste (Ctrl+V with a screenshot or copied image) and drag-and-drop of image files onto the canvas
      const onPasteEvent = (e) => {
        if (/INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || '') || document.querySelector('.pl') || document.querySelector('.modal-back')) return;
        const imgs = imageFiles(e.clipboardData);
        if (!imgs.length) return;
        e.preventDefault();
        if (keyPaste && Date.now() - keyPaste.at < 300 && S.undo.length === keyPaste.len) { keyPaste = null; undo(); } // the Ctrl+V key already pasted a stale internal copy: take that back
        const c = { x: frame.canvas.w / 2, y: frame.canvas.h / 2 };
        imgs.slice(0, 10).forEach((f, i) => addImageFile(f, { x: c.x + i * 24, y: c.y + i * 24 }));
      };
      document.addEventListener('paste', onPasteEvent);
      const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
      center.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; center.classList.add('drop-file'); } });
      center.addEventListener('dragleave', (e) => { if (e.target === center) center.classList.remove('drop-file'); });
      center.addEventListener('drop', (e) => {
        center.classList.remove('drop-file');
        if (!hasFiles(e)) return;
        e.preventDefault();
        const imgs = imageFiles(e.dataTransfer);
        if (!imgs.length) { ui.toast('Only image files can be dropped onto the canvas.', 'error'); return; }
        const p = toCanvas(e);
        imgs.slice(0, 10).forEach((f, i) => addImageFile(f, { x: p.x + i * 24, y: p.y + i * 24 }));
      });

      /* ---------- pen: freehand sketch ---------- */
      function penRedraw() {
        penSvg.replaceChildren(...pen.strokes.map((s) => {
          const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
          p.setAttribute('d', FT.render.strokePath(s.p)); p.setAttribute('stroke', s.c); p.setAttribute('stroke-width', String(s.w));
          p.setAttribute('fill', 'none'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
          return p;
        }), penRing);
      }
      const penRing = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      penRing.setAttribute('fill', 'rgba(255,255,255,.35)'); penRing.setAttribute('stroke', '#666'); penRing.setAttribute('stroke-dasharray', '4 3'); penRing.setAttribute('pointer-events', 'none');
      const eraseRadius = () => 6 + pen.width;
      function penSetMode(m) {
        pen.mode = m;
        for (const [b, on] of [[penBtnPen, m === 'pen'], [penBtnErase, m === 'erase']]) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
        penCatch.classList.toggle('erase', m === 'erase');
        penHint.textContent = m === 'erase' ? 'Drag over a stroke to rub it out (whole strokes). Thickness sets the eraser size.' : (pen.target ? 'Editing an existing sketch: draw more, erase, then Done.' : 'Drag on the canvas to draw. Done keeps it as a Sketch element you can move, resize and describe.');
        penRing.setAttribute('display', 'none'); penRedraw();
      }
      function penToggle() { if (pen.on) penCommit(); else penStart(); }
      /** Local sketch coordinates -> canvas coordinates (handles the element's rotation and its parent offset). */
      function sketchToCanvas(el) {
        const v = el.visual, a = abs(el), sw = v.sketchW || el.w, sh = v.sketchH || el.h, kx = el.w / sw, ky = el.h / sh, th = ((el.rotation || 0) * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th);
        return (v.strokes || []).filter((s) => s && s.p && s.p.length >= 2).map((s) => {
          const p = [];
          for (let i = 0; i < s.p.length; i += 2) { const qx = s.p[i] * kx - el.w / 2, qy = s.p[i + 1] * ky - el.h / 2; p.push(Math.round((a.x + el.w / 2 + qx * cs - qy * sn) * 10) / 10, Math.round((a.y + el.h / 2 + qx * sn + qy * cs) * 10) / 10); }
          return { c: s.c, w: Math.max(0.5, Math.round(s.w * (kx + ky)) / 2), p };
        });
      }
      /** Start drawing; with a sketch's id, its strokes are loaded so you can add to them and erase parts of them. */
      function penStart(targetId) {
        pen.target = null; pen.hist = []; pen.strokes = [];
        let hide = null;
        if (targetId) {
          const el = byId(targetId);
          if (!el || el.type !== 'sketch') return;
          for (let p = el.parentId && byId(el.parentId), g = 0; p && g++ < 50; p = p.parentId && byId(p.parentId)) if (p.rotation) { ui.toast('Reset the rotation of the panel this sketch is attached to first.', 'error'); return; }
          pen.target = targetId; pen.strokes = sketchToCanvas(el); hide = targetId;
        }
        select(null); pen.on = true;
        penBar.hidden = false; penCatch.hidden = false; penSetMode('pen');
        if (hide) { const n = stage.querySelector(`.ft-el[data-id="${hide}"]`); if (n) n.style.visibility = 'hidden'; }
        FT.a11y.say(targetId ? 'Editing the sketch. Draw more or switch to the eraser. Press Enter when done.' : 'Pen on. Drag on the canvas to draw. Press Enter when done.');
      }
      function penOff() { const had = pen.target; pen.on = false; pen.target = null; pen.hist = []; pen.strokes = []; pen.mode = 'pen'; penBar.hidden = true; penCatch.hidden = true; penRedraw(); if (had) refreshCanvas(); }
      function penCancel() { penOff(); }
      function penPush() { pen.hist.push(pen.strokes.slice()); if (pen.hist.length > 200) pen.hist.shift(); }
      function penUndoStroke() { if (pen.hist.length) { pen.strokes = pen.hist.pop(); penRedraw(); } }
      function strokeHit(s, x, y, r) {
        const R = r + s.w / 2, p = s.p;
        if (p.length < 4) return Math.hypot(p[0] - x, p[1] - y) <= R;
        for (let i = 0; i + 3 < p.length; i += 2) {
          const ax = p[i], ay = p[i + 1], bx = p[i + 2], by = p[i + 3], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
          const t = l2 ? FT.clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1) : 0;
          if (Math.hypot(ax + t * dx - x, ay + t * dy - y) <= R) return true;
        }
        return false;
      }
      /** Remove every stroke the eraser touches at canvas point p. Returns true if anything went. */
      function eraseAt(p, firstOfGesture) {
        const r = eraseRadius(), keep = pen.strokes.filter((s) => !strokeHit(s, p.x, p.y, r));
        if (keep.length === pen.strokes.length) return false;
        if (firstOfGesture.v) { penPush(); firstOfGesture.v = false; }
        pen.strokes = keep; penRedraw(); return true;
      }
      function penCommit() {
        const st = pen.strokes.filter((s) => s.p.length >= 2), target = pen.target;
        penOff();
        if (target) return penCommitTarget(target, st);
        if (!st.length) return;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, wmax = 1;
        for (const s of st) { wmax = Math.max(wmax, s.w); for (let i = 0; i < s.p.length; i += 2) { x0 = Math.min(x0, s.p[i]); x1 = Math.max(x1, s.p[i]); y0 = Math.min(y0, s.p[i + 1]); y1 = Math.max(y1, s.p[i + 1]); } }
        const pad = wmax / 2 + 2;
        const bx = Math.floor(x0 - pad), by = Math.floor(y0 - pad), bw = Math.max(8, Math.ceil(x1 - x0 + 2 * pad)), bh = Math.max(8, Math.ceil(y1 - y0 + 2 * pad));
        const strokes = st.map((s) => ({ c: s.c, w: s.w, p: s.p.map((n, i) => Math.round((n - (i % 2 ? by : bx)) * 10) / 10) }));
        addElement('sketch', { w: bw, h: bh, visual: Object.assign({}, M().BASE_VISUAL, M().TYPE_DEFAULTS.sketch.visual, { strokes, sketchW: bw, sketchH: bh }) }, { x: bx, y: by });
        ui.toast('Sketch added — describe it in Notes so an AI (or a teammate) knows what you meant');
      }
      /** Write an edited sketch back into its element: the box is refitted to the strokes (keeping rotation and attached children in place), one undo step. */
      function penCommitTarget(id, st) {
        const el = byId(id); if (!el) return;
        if (!st.length) {
          if (kids(id).length) { edit('Erase sketch', () => { byId(id).visual.strokes = []; }); ui.toast('Everything was erased. The empty sketch was kept because other elements are attached to it.'); }
          else { edit('Delete empty sketch', () => { frame.elements = frame.elements.filter((e) => e.id !== id); }); select(null); ui.toast('Everything was erased, so the sketch was removed (Undo brings it back).'); }
          return;
        }
        const w0 = el.w, h0 = el.h, a = abs(el), off = { x: a.x - el.x, y: a.y - el.y }, th = ((el.rotation || 0) * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th), c0 = { x: a.x + w0 / 2, y: a.y + h0 / 2 };
        const U = (x, y) => [(x - c0.x) * cs + (y - c0.y) * sn, -(x - c0.x) * sn + (y - c0.y) * cs];
        const us = st.map((s) => { const q = []; for (let i = 0; i < s.p.length; i += 2) q.push(...U(s.p[i], s.p[i + 1])); return { c: s.c, w: s.w, q }; });
        let ux0 = Infinity, uy0 = Infinity, ux1 = -Infinity, uy1 = -Infinity, wmax = 1;
        for (const s of us) { wmax = Math.max(wmax, s.w); for (let i = 0; i < s.q.length; i += 2) { ux0 = Math.min(ux0, s.q[i]); ux1 = Math.max(ux1, s.q[i]); uy0 = Math.min(uy0, s.q[i + 1]); uy1 = Math.max(uy1, s.q[i + 1]); } }
        const pad = wmax / 2 + 2; ux0 -= pad; uy0 -= pad; ux1 += pad; uy1 += pad;
        const w = Math.max(8, Math.ceil(ux1 - ux0)), hh = Math.max(8, Math.ceil(uy1 - uy0)), cu = [ux0 + w / 2, uy0 + hh / 2];
        const c1 = { x: c0.x + cu[0] * cs - cu[1] * sn, y: c0.y + cu[0] * sn + cu[1] * cs };
        const strokes = us.map((s) => ({ c: s.c, w: s.w, p: s.q.map((n, i) => Math.round((n - (i % 2 ? uy0 : ux0)) * 10) / 10) }));
        edit('Edit sketch', () => {
          const e = byId(id), sx = -w0 / 2 - ux0, sy = -h0 / 2 - uy0;
          kids(id).forEach((k) => { k.x = Math.round((k.x + sx) * 10) / 10; k.y = Math.round((k.y + sy) * 10) / 10; });
          e.w = w; e.h = hh; e.x = Math.round((c1.x - w / 2 - off.x) * 10) / 10; e.y = Math.round((c1.y - hh / 2 - off.y) * 10) / 10;
          e.visual.strokes = strokes; e.visual.sketchW = w; e.visual.sketchH = hh;
        });
        select(id);
      }
      function ringAt(p) { penRing.setAttribute('cx', p.x); penRing.setAttribute('cy', p.y); penRing.setAttribute('r', eraseRadius()); penRing.setAttribute('display', ''); }
      penCatch.addEventListener('pointermove', (e) => { if (pen.mode === 'erase') ringAt(toCanvas(e)); });
      penCatch.addEventListener('pointerleave', () => penRing.setAttribute('display', 'none'));
      penCatch.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        penCatch.setPointerCapture(e.pointerId);
        const p0 = toCanvas(e);
        if (pen.mode === 'erase') {
          const first = { v: true }; eraseAt(p0, first);
          const mv = (ev) => { const p = toCanvas(ev); ringAt(p); eraseAt(p, first); };
          const up2 = () => { penCatch.removeEventListener('pointermove', mv); penCatch.removeEventListener('pointerup', up2); penCatch.removeEventListener('pointercancel', up2); };
          penCatch.addEventListener('pointermove', mv); penCatch.addEventListener('pointerup', up2); penCatch.addEventListener('pointercancel', up2);
          return;
        }
        penPush();
        const s = { c: pen.color, w: pen.width, p: [Math.round(p0.x * 10) / 10, Math.round(p0.y * 10) / 10] };
        pen.strokes.push(s); penRedraw();
        const move = (ev) => {
          const p = toCanvas(ev), n = s.p.length;
          if (Math.hypot(p.x - s.p[n - 2], p.y - s.p[n - 1]) < 1.5 / S.scale || s.p.length >= 5900) return;
          s.p.push(Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10); penRedraw();
        };
        const up = () => { penCatch.removeEventListener('pointermove', move); penCatch.removeEventListener('pointerup', up); penCatch.removeEventListener('pointercancel', up); };
        penCatch.addEventListener('pointermove', move); penCatch.addEventListener('pointerup', up); penCatch.addEventListener('pointercancel', up);
      });

      /* ---------- onion skin: the previous frame of the sequence, faint, behind this one ---------- */
      let onionFor = null;
      async function syncOnion() {
        onionLayer.hidden = !S.onion.on;
        onionLayer.style.opacity = String(S.onion.op);
        if (!S.onion.on) { onionFor = null; onionLayer.replaceChildren(); return; }
        const list = M().listFrames(frame.seqId, false);
        const i = list.findIndex((f) => f.id === frame.id);
        const prev = i > 0 ? list[i - 1] : null;
        if (!prev) { onionFor = null; onionLayer.replaceChildren(); return; }
        if (onionFor === prev.id && onionLayer.firstChild) return;
        onionFor = prev.id;
        try {
          const pf = await M().getFrame(prev.id);
          if (onionFor !== prev.id || !S.onion.on) return;
          const st = h('div');
          FT.render.frame(pf, st, { mode: 'thumb' });
          st.style.background = 'transparent'; st.style.backgroundImage = 'none';
          onionLayer.replaceChildren(st);
        } catch (e) { onionFor = null; }
      }
      /** Lock or unlock elements (one undo step). Locking removes them from the selection. */
      function setLocked(ids, on) {
        if (!ids.length) return;
        edit(on ? 'Lock' : 'Unlock', () => { ids.forEach((id) => { const e = byId(id); if (e) e.locked = on; }); }, { inspector: true });
      }
      function deleteSel() { deleteIds(selIds()); }
      function deleteIds(want) {
        const roots = topLevel(want.filter((i) => byId(i)));
        if (!roots.length) return;
        const ids = new Set();
        roots.forEach((r) => subtree(r).forEach((i) => ids.add(i)));
        edit('Delete', () => {
          frame.elements = frame.elements.filter((e) => !ids.has(e.id));
          for (const list of allActionLists()) for (const a of list) if (a.target && ids.has(a.target)) a.target = '';
        });
        select(null);
      }
      function duplicateSel() {
        const roots = topLevel(selIds());
        if (!roots.length) return;
        const all = [], newRoots = [];
        roots.forEach((rid) => {
          const src = byId(rid);
          const ids = subtree(rid);
          const part = frame.elements.filter((e) => ids.has(e.id)).sort((a, b) => (a.id === rid ? -1 : b.id === rid ? 1 : 0));
          const clones = M().reidClone(part);
          clones[0].x += 16; clones[0].y += 16; clones[0].name = src.name + ' copy';
          all.push(...clones); newRoots.push(clones[0].id);
        });
        edit('Duplicate', () => { frame.elements.push(...all); });
        setSelection(newRoots);
      }
      function zOrder(dir) {
        const roots = topLevel(selIds()).map((i) => byId(i));
        if (!roots.length) return;
        edit('Reorder', () => {
          const inOrder = frame.elements.filter((e) => roots.includes(e));
          if (dir === 'front') {
            frame.elements = frame.elements.filter((e) => !roots.includes(e)).concat(inOrder);
          } else {
            inOrder.slice().reverse().forEach((el) => {
              frame.elements.splice(frame.elements.indexOf(el), 1);
              const i = frame.elements.findIndex((e) => (e.parentId || null) === (el.parentId || null));
              if (i < 0) frame.elements.push(el); else frame.elements.splice(i, 0, el);
            });
          }
        });
        refreshTree();
      }

      /* ---------- copy / cut / paste (works across frames) ---------- */
      function copySel(cut) {
        const roots = topLevel(selIds());
        if (!roots.length) return;
        const ids = new Set();
        roots.forEach((r) => subtree(r).forEach((i) => ids.add(i)));
        const part = frame.elements.filter((e) => ids.has(e.id));
        FT.editor.clipboard = { from: frame.id, rootIds: roots.slice(), elements: FT.clone(part), abs: Object.fromEntries(roots.map((r) => [r, abs(byId(r))])) };
        S.pasteN = 0; S.lastPaste = null;
        pasteBtn.disabled = false;
        ui.toast(`${cut ? 'Cut' : 'Copied'} ${FT.plural(part.length, 'element')}`);
        if (cut) deleteSel();
      }
      function pasteClip() {
        const c = FT.editor.clipboard;
        if (!c) { ui.toast('Nothing copied yet'); return; }
        const rootSet = new Set(c.rootIds);
        const clones = M().reidClone(c.elements);
        const rootIdx = c.elements.map((e, i) => (rootSet.has(e.id) ? i : -1)).filter((i) => i >= 0);
        // Paste INTO a selected panel, except when that panel is what the previous paste just created (so Ctrl+V repeatedly cascades).
        const justPasted = S.lastPaste && selIds().every((id) => S.lastPaste.includes(id));
        const target = selIds().length === 1 && byId(S.sel).type === 'panel' && !justPasted ? byId(S.sel) : null;
        // First paste into a different frame lands exactly where the original was; pasting onto the source frame, or pasting again, cascades by 16px.
        const off = 16 * (S.pasteN + (c.from === frame.id ? 1 : 0));
        S.pasteN++;
        const newRoots = [];
        rootIdx.forEach((i) => {
          const el = clones[i], a = c.abs[c.elements[i].id];
          if (target) {
            el.parentId = target.id;
            el.x = Math.max(0, Math.min(Math.round(a.x - Math.min(...Object.values(c.abs).map((q) => q.x))) + 12 + off, Math.max(0, target.w - el.w)));
            el.y = Math.max(0, Math.min(Math.round(a.y - Math.min(...Object.values(c.abs).map((q) => q.y))) + 12 + off, Math.max(0, target.h - el.h)));
          } else { el.parentId = null; el.x = Math.round(a.x + off); el.y = Math.round(a.y + off); }
          newRoots.push(el.id);
        });
        // unique names; drop references that point at things that do not exist in this frame
        const taken = new Set(frame.elements.map((e) => e.name));
        clones.forEach((el) => { let n = el.name, k = 2; while (taken.has(n)) n = `${el.name} ${k++}`; el.name = n; taken.add(n); });
        const have = new Set([...frame.elements, ...clones].map((e) => e.id));
        const timers = new Set(frame.timers.map((t) => t.id));
        clones.forEach((el) => el.controls.events.forEach((ev) => ev.actions.forEach((a) => {
          if (a.target && !have.has(a.target)) a.target = '';
          if (a.timerId && !timers.has(a.timerId)) a.timerId = '';
        })));
        edit('Paste', () => { frame.elements.push(...clones); });
        S.lastPaste = newRoots.slice();
        setSelection(newRoots);
        ui.toast(`Pasted ${FT.plural(clones.length, 'element')}`);
      }

      /* ---------- align (multi-selection) ---------- */
      function align(mode) {
        const roots = topLevel(selIds()).map((i) => byId(i));
        if (roots.length < 2) return;
        const box = roots.map((e) => { const a = abs(e); return { e, x: a.x, y: a.y, w: e.w, h: e.h }; });
        const x0 = Math.min(...box.map((b) => b.x)), x1 = Math.max(...box.map((b) => b.x + b.w));
        const y0 = Math.min(...box.map((b) => b.y)), y1 = Math.max(...box.map((b) => b.y + b.h));
        edit('Align', () => {
          if (mode === 'distH' || mode === 'distV') {
            const horiz = mode === 'distH';
            const sorted = box.slice().sort((a, b) => (horiz ? a.x - b.x : a.y - b.y));
            const total = sorted.reduce((t, b) => t + (horiz ? b.w : b.h), 0);
            const gap = ((horiz ? x1 - x0 : y1 - y0) - total) / Math.max(1, sorted.length - 1);
            let cur = horiz ? x0 : y0;
            sorted.forEach((b) => { if (horiz) b.e.x = Math.round(b.e.x + (cur - b.x)); else b.e.y = Math.round(b.e.y + (cur - b.y)); cur += (horiz ? b.w : b.h) + gap; });
            return;
          }
          box.forEach((b) => {
            if (mode === 'left') b.e.x = Math.round(b.e.x + (x0 - b.x));
            if (mode === 'right') b.e.x = Math.round(b.e.x + (x1 - b.w - b.x));
            if (mode === 'hcenter') b.e.x = Math.round(b.e.x + ((x0 + x1) / 2 - b.w / 2 - b.x));
            if (mode === 'top') b.e.y = Math.round(b.e.y + (y0 - b.y));
            if (mode === 'bottom') b.e.y = Math.round(b.e.y + (y1 - b.h - b.y));
            if (mode === 'vcenter') b.e.y = Math.round(b.e.y + ((y0 + y1) / 2 - b.h / 2 - b.y));
          });
        }, { inspector: true });
      }

      /* ---------- left tree ---------- */
      function refreshTree() {
        const rows = [];
        const fa = document.activeElement, focusedRow = fa && fa.closest ? fa.closest('.tree .row') : null;
        const focusId = focusedRow ? focusedRow.dataset.id : null; // keep keyboard focus on the same row after the list is rebuilt
        const draw = (pid, depth) => {
          kids(pid).slice().reverse().forEach((el) => {
            const d = FT.ELEMENT_TYPES[el.type] || { icon: '?', label: el.type };
            const badges = [];
            if (el.visibleAtStart === false) badges.push(h('span', { class: 'bd', title: 'Hidden at start' }, '⊘'));
            if (el.controls.events.length) badges.push(h('span', { class: 'bd bd-ev', title: `${el.controls.events.length} control event(s)` }, '⚡'));
            if (el.controls.link) badges.push(h('span', { class: 'bd bd-ln', title: 'Hyperlink: ' + el.controls.link }, '🔗'));
            if (el.anims.length) badges.push(h('span', { class: 'bd bd-an', title: `${el.anims.length} animation(s)` }, '✦'));
            if (el.notes && el.notes.trim()) badges.push(h('span', { class: 'bd bd-nt', title: 'Has notes' }, '📝'));
            const own = el.locked === true, eff = isLocked(el);
            const picked = S.multi.includes(el.id) || S.tl.has(el.id);
            const spoken = [el.name || 'unnamed', d.label, el.parentId && byId(el.parentId) ? 'inside ' + byId(el.parentId).name : '', eff ? 'locked' : '', el.visibleAtStart === false ? 'hidden at start' : '',
              el.controls.events.length ? FT.plural(el.controls.events.length, 'control event') : '', el.controls.link ? 'has a hyperlink' : '', el.anims.length ? FT.plural(el.anims.length, 'animation') : '', el.notes && el.notes.trim() ? 'has notes' : ''].filter(Boolean).join(', ');
            rows.push(h('div', {
              role: 'option', 'aria-selected': picked ? 'true' : 'false', 'aria-label': spoken, tabindex: '-1',
              onFocus: () => setHl(el.id), onBlur: () => setHl(null), onKeydown: (e) => treeKey(el, e),
              class: 'row' + (S.multi.includes(el.id) ? ' sel' : '') + (S.tl.has(el.id) ? ' sel tsel' : '') + (eff ? ' locked' : ''), dataset: { id: el.id }, style: { paddingLeft: 8 + depth * 14 + 'px' }, draggable: !eff,
              onClick: (e) => treeClick(el, e),
              onDblclick: () => { if (eff) return; select(el.id); const i = inspBox.querySelector('[data-focus="name"]'); if (i) { i.focus(); i.select(); } },
              onMouseenter: (e) => { setHl(el.id); showPop(e.currentTarget, el); },
              onMouseleave: () => { setHl(null); hidePop(); },
            }, h('span', { class: 'ic' }, d.icon), h('span', { class: 'nm' }, el.name || '(unnamed)'), h('span', { class: 'bds' }, badges),
              h('button', { class: 'lk' + (eff ? ' on' : ''), tabindex: '-1', 'aria-label': own ? 'Unlock ' + el.name : eff ? el.name + ' is locked through its parent' : 'Lock ' + el.name, 'aria-pressed': eff ? 'true' : 'false', dataset: { lock: el.id }, title: own ? 'Locked: click to unlock' : eff ? 'Locked because a parent is locked (unlock the parent)' : 'Lock: cannot be selected or edited on the canvas', disabled: eff && !own, onClick: (e) => { e.stopPropagation(); setLocked([el.id], !own); } }, eff ? '🔒' : '🔓')));
            draw(el.id, depth + 1);
          });
        };
        draw(null, 0);
        treeBox.replaceChildren(...(rows.length ? rows : [h('div', { class: 'empty', role: 'presentation' }, 'No elements yet. Use the Add buttons above — or “Reuse…” to bring in something you already built.')]));
        emptyHint.hidden = frame.elements.length > 0;
        // roving tabindex: exactly one row is reachable with Tab (the current one, else the first)
        const all$ = [...treeBox.querySelectorAll('.row')];
        const cur$ = all$.find((r) => r.dataset.id === (focusId || S.sel)) || all$.find((r) => r.classList.contains('sel')) || all$[0];
        if (cur$) cur$.tabIndex = 0;
        if (focusId) { const again = all$.find((r) => r.dataset.id === focusId); if (again) again.focus({ preventScroll: true }); }
        const nLocked = frame.elements.filter((e) => e.locked === true).length;
        unlockAllBtn.disabled = !nLocked; unlockAllBtn.textContent = nLocked ? `Unlock all (${nLocked})` : 'Unlock all';
        applyHl();
        updateTreeBar();
      }
      /** Keyboard in the Elements list: arrows move (and select), Shift extends, Space toggles, Home/End, Enter/F2 rename, L lock. */
      function treeKey(el, e) {
        if (e.target !== e.currentTarget) return; // keys inside the row's own padlock button keep their normal meaning
        const rows = [...treeBox.querySelectorAll('.row')], i = rows.findIndex((r) => r.dataset.id === el.id);
        const go = (j) => {
          j = Math.max(0, Math.min(rows.length - 1, j)); const t = byId(rows[j].dataset.id); if (!t || j === i && !e.shiftKey) return;
          if (e.ctrlKey || e.metaKey) { rows[j].focus(); return; } // Ctrl+arrow: move without selecting
          treeClick(t, { shiftKey: e.shiftKey, ctrlKey: false, metaKey: false });
          const again = treeBox.querySelector(`.row[data-id="${t.id}"]`); if (again) { again.tabIndex = 0; again.focus(); again.scrollIntoView({ block: 'nearest' }); }
        };
        const k = e.key;
        if (k === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); go(i + 1); }
        else if (k === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); go(i - 1); }
        else if (k === 'Home') { e.preventDefault(); e.stopPropagation(); go(0); }
        else if (k === 'End') { e.preventDefault(); e.stopPropagation(); go(rows.length - 1); }
        else if (k === ' ') { e.preventDefault(); e.stopPropagation(); treeClick(el, { ctrlKey: true, shiftKey: false }); const again = treeBox.querySelector(`.row[data-id="${el.id}"]`); if (again) again.focus(); }
        else if (k === 'Enter' || k === 'F2') {
          e.preventDefault(); e.stopPropagation();
          if (isLocked(el)) { FT.a11y.say(el.name + ' is locked. Press L to unlock it.'); return; }
          select(el.id); const inp = inspBox.querySelector('[data-focus="name"]'); if (inp) { inp.focus(); inp.select(); }
        } else if ((k === 'l' || k === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault(); e.stopPropagation();
          const own = el.locked === true; setLocked([el.id], !own);
          FT.a11y.say(`${el.name} ${own ? 'unlocked' : 'locked'}`);
        }
      }
      /** Clicking rows: plain = select one (a locked row is picked in the list only); Ctrl = add/remove; Shift = range. */
      function treeClick(el, e) {
        const eff = isLocked(el);
        const order = () => [...treeBox.querySelectorAll('.row')].map((r) => r.dataset.id);
        if (e.shiftKey && S.anchor && byId(S.anchor)) {
          const o = order(), a = o.indexOf(S.anchor), b = o.indexOf(el.id);
          if (a >= 0 && b >= 0) {
            const ids = o.slice(Math.min(a, b), Math.max(a, b) + 1);
            setSelection(ids);
            S.tl = new Set(ids.filter((i) => { const x = byId(i); return x && isLocked(x); }));
            refreshTree(); return;
          }
        }
        if (e.ctrlKey || e.metaKey) {
          S.anchor = el.id;
          if (eff) { const keep = new Set(S.tl); if (keep.has(el.id)) keep.delete(el.id); else keep.add(el.id); const m = S.multi.slice(); setSelection(m); S.tl = keep; refreshTree(); }
          else { const keep = new Set(S.tl); select(el.id, 'toggle'); S.tl = keep; refreshTree(); }
          return;
        }
        S.anchor = el.id;
        if (!eff) { select(el.id); return; }
        setSelection([]); S.tl = new Set([el.id]); refreshTree(); // a locked row: picked in the list, so it can be unlocked
      }
      const treeIds = () => [...new Set([...S.multi, ...S.tl])].filter((i) => byId(i));
      function updateTreeBar() {
        const ids = treeIds();
        treeBar.hidden = !(ids.length >= 2 || S.tl.size > 0);
        if (treeBar.hidden) { treeBar.replaceChildren(); return; }
        const anyLocked = ids.some((i) => byId(i).locked === true), anyOpen = ids.some((i) => !isLocked(byId(i)));
        const b = (label, title, fn, cls) => h('button', { class: 'btn tiny ' + (cls || ''), title, onClick: fn }, label);
        treeBar.replaceChildren(
          h('span', { class: 'tb-n' }, `${ids.length} selected`),
          b('🔒 Lock', 'Lock all selected', () => setLocked(ids, true), anyOpen ? '' : 'dim'),
          b('🔓 Unlock', 'Unlock all selected', () => { setLocked(ids, false); setSelection(ids); }, anyLocked ? '' : 'dim'),
          b('⊘ Hide at start', 'Elements start hidden when the frame loads', () => edit('Hide at start', () => { ids.forEach((i) => { byId(i).visibleAtStart = false; }); }, { inspector: true })),
          b('Show at start', 'Elements are visible when the frame loads', () => edit('Show at start', () => { ids.forEach((i) => { byId(i).visibleAtStart = true; }); }, { inspector: true })),
          b('Attach to ▾', 'Put all selected inside another element', (e) => {
            const bad = new Set(); ids.forEach((i) => subtree(i).forEach((x) => bad.add(x)));
            const cands = frame.elements.filter((x) => !bad.has(x.id)).slice(0, 60);
            ui.menu(e.currentTarget, [{ label: 'Frame (detach)', onClick: () => moveInTree(topLevel(ids), null, 'root') }, '-', ...cands.map((x) => ({ label: x.name, onClick: () => moveInTree(topLevel(ids), x.id, 'inside') }))]);
          }),
          b('Delete', 'Delete all selected (and what is inside them)', () => deleteIds(ids), 'danger'),
          b('✕', 'Clear selection', () => select(null)));
      }
      /* ---------- tree drag & drop: reorder (z-order) and re-parent ---------- */
      let dragIds = null;
      const dropClasses = ['drop-above', 'drop-below', 'drop-in'];
      const clearDrop = () => { treeBox.querySelectorAll('.' + dropClasses.join(',.')).forEach((n) => n.classList.remove(...dropClasses)); treeBox.classList.remove('drop-root'); };
      /** Rows are listed front-first: "above" = in front of the target, "below" = behind it, "inside" = child of a panel. */
      function dropZone(row, ev) {
        const t = byId(row.dataset.id), r = row.getBoundingClientRect(), f = (ev.clientY - r.top) / r.height;
        if (f > 0.28 && f < 0.72) return 'inside'; // any element can hold others
        return f < 0.5 ? 'above' : 'below';
      }
      /** "Inside" chooser: attach elements to ANY other element (never itself or its own children), or back to the frame. */
      function insideRow(ids) {
        const bad = new Set(); ids.forEach((i) => subtree(i).forEach((x) => bad.add(x)));
        const cur = new Set(ids.map((i) => (byId(i).parentId || ''))); const same = cur.size === 1 ? [...cur][0] : '__mixed__';
        const opts = [['__mixed__', '— several —'], ['', 'Frame (not attached)'], ...frame.elements.filter((e) => !bad.has(e.id)).map((e) => [e.id, e.name + (e.parentId ? '  (inside ' + (byId(e.parentId) || {}).name + ')' : '')])];
        if (same !== '__mixed__') opts.shift();
        const sel = h('select', {}, opts.map(([v, l]) => h('option', { value: v, selected: v === same }, l)));
        sel.addEventListener('change', () => { if (sel.value === '__mixed__') return; moveInTree(ids, sel.value || null, sel.value ? 'inside' : 'root'); });
        return frow(ids.length > 1 ? 'Attach all to' : 'Attached to', sel);
      }
      function moveInTree(ids, targetId, zone) {
        const roots = frame.elements.filter((e) => ids.includes(e.id));
        const t = targetId ? byId(targetId) : null;
        if (!roots.length || (zone !== 'root' && !t)) return;
        edit('Move in list', () => {
          const place = (el, parent, a) => {
            const pa = parent ? abs(parent) : { x: 0, y: 0 };
            el.parentId = parent ? parent.id : null;
            let x = Math.round(a.x - pa.x), y = Math.round(a.y - pa.y);
            if (parent) { x = FT.clamp(x, 0, Math.max(0, parent.w - el.w)); y = FT.clamp(y, 0, Math.max(0, parent.h - el.h)); }
            el.x = x; el.y = y;
          };
          let anchor = t;
          roots.forEach((el) => {
            const a = abs(el);
            frame.elements.splice(frame.elements.indexOf(el), 1);
            if (zone === 'root') { place(el, null, a); frame.elements.push(el); }
            else if (zone === 'inside') { place(el, t, a); frame.elements.push(el); }
            else {
              place(el, t.parentId ? byId(t.parentId) : null, a);
              const ai = frame.elements.indexOf(anchor);
              frame.elements.splice(zone === 'above' ? ai + 1 : ai, 0, el);
              if (zone === 'above') anchor = el;
            }
          });
        }, { inspector: true });
      }
      treeBox.addEventListener('dragstart', (e) => {
        const row = e.target.closest && e.target.closest('.row');
        if (!row) return;
        const id = row.dataset.id;
        dragIds = S.multi.includes(id) && S.multi.length > 1 ? topLevel(selIds()) : [id];
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', id);
        hidePop();
      });
      treeBox.addEventListener('dragover', (e) => {
        if (!dragIds) return;
        const row = e.target.closest('.row');
        clearDrop();
        if (!row) { e.preventDefault(); treeBox.classList.add('drop-root'); return; }
        if (dragIds.some((d) => subtree(d).has(row.dataset.id))) return; // cannot drop onto itself or its own children
        e.preventDefault();
        row.classList.add({ above: 'drop-above', below: 'drop-below', inside: 'drop-in' }[dropZone(row, e)]);
      });
      treeBox.addEventListener('dragleave', (e) => { if (!treeBox.contains(e.relatedTarget)) clearDrop(); });
      treeBox.addEventListener('drop', (e) => {
        if (!dragIds) return;
        e.preventDefault();
        const ids = dragIds, row = e.target.closest('.row');
        dragIds = null; clearDrop();
        if (!row) return moveInTree(ids, null, 'root');
        if (ids.some((d) => subtree(d).has(row.dataset.id))) return;
        moveInTree(ids, row.dataset.id, dropZone(row, e));
      });
      treeBox.addEventListener('dragend', () => { dragIds = null; clearDrop(); });

      function showPop(row, el) {
        hidePop();
        const v = el.visual, ev = el.controls.events;
        const sw = (c) => h('span', { class: 'swatch', style: { background: c } });
        const lines = [
          h('b', {}, el.name), h('div', { class: 'muted' }, `${(FT.ELEMENT_TYPES[el.type] || {}).label} · ${el.w}×${el.h} at ${el.x}, ${el.y}${el.visibleAtStart === false ? ' · hidden at start' : ''}`),
          v.fill ? h('div', {}, sw(v.fill), ` fill ${v.fill}`) : null,
          v.strokeWidth > 0 ? h('div', {}, sw(v.stroke), ` border ${v.strokeWidth}px`) : null,
          v.text ? h('div', {}, `text: “${v.text.slice(0, 60)}”`) : null,
          ...ev.map((x) => h('div', { class: 'pe' }, `⚡ ${FT.triggerLabel(x.trigger)} → ${x.actions.map((a) => FT.ACTIONS[a.type]).join(', ') || 'nothing'}`)),
          ...el.anims.map((a) => h('div', { class: 'pe' }, `✦ step ${a.step}: ${(FT.ANIMS[a.kind] || {}).label}`)),
          el.controls.dynamicEdit ? h('div', { class: 'pe' }, 'DynamicEdit on') : null,
          el.notes ? h('div', { class: 'pn' }, `notes: ${el.notes.slice(0, 120)}`) : null,
        ];
        pop = h('div', { class: 'ft-pop' }, lines);
        document.body.appendChild(pop);
        const r = row.getBoundingClientRect();
        pop.style.left = r.right + 8 + 'px';
        pop.style.top = Math.min(r.top, window.innerHeight - pop.offsetHeight - 8) + 'px';
      }

      /* ---------- inspector field builders ---------- */
      const frow = (label, input, cls) => h('label', { class: 'frow ' + (cls || '') }, h('span', {}, label), input);
      // While a multi-selection inspector is built, `grp` says which element the shown values come from and who else receives edits.
      let grp = null;
      const tg = (obj) => {
        if (grp) {
          if (obj === grp.primary) return grp.all;
          if (obj === grp.primary.visual) return grp.all.map((e) => e.visual);
          if (obj === grp.primary.controls) return grp.all.map((e) => e.controls);
        }
        return [obj];
      };
      /**
       * Multi-edit safety: a field whose value already differs between the selected elements is greyed out; touching it asks
       * "Overwrite together?" first (one undo step reverts it). Fields that agree, and additive things, stay normal.
       */
      const mix = (row, T, key, label) => {
        if (!grp || T.length < 2) return row;
        const norm = (x) => JSON.stringify(x[key] == null ? '' : x[key]);
        if (new Set(T.map(norm)).size < 2) return row;
        row.classList.add('mixed');
        row.title = `“${label}” is different on the selected elements. Click to overwrite them together.`;
        const ask = async (e) => {
          if (!row.classList.contains('mixed')) return;
          e.preventDefault(); e.stopPropagation();
          if (row._asking) return; row._asking = true;
          const ok = await ui.confirm({ title: 'Overwrite together?', message: `“${label}” is set differently on the selected elements. Changing it will overwrite all ${T.length} with one value. You can still undo it in a single undo.`, ok: 'Overwrite together' });
          row._asking = false;
          if (ok) { row.classList.remove('mixed'); row.title = ''; const inp = row.querySelector('input:not([disabled]),select,textarea'); if (inp) inp.focus(); }
        };
        ['mousedown', 'click', 'keydown'].forEach((ev) => row.addEventListener(ev, (e) => { if (ev === 'keydown' && (e.key === 'Tab' || e.key === 'Shift')) return; ask(e); }, true));
        return row;
      };
      const fText = (obj, key, label, o) => {
        o = o || {}; const T = tg(obj);
        const i = h(o.area ? 'textarea' : 'input', { value: obj[key] == null ? '' : obj[key], placeholder: o.placeholder || '', rows: o.rows || 3, dataset: o.focus ? { focus: o.focus } : undefined });
        if (!o.area) i.type = 'text';
        i.addEventListener('change', () => edit(label, () => { T.forEach((x) => { x[key] = i.value; }); }, { inspector: o.refresh }));
        return mix(frow(label, i, o.area ? 'wide' : ''), T, key, label);
      };
      const fNum = (obj, key, label, o) => {
        o = o || {}; const T = tg(obj);
        const i = h('input', { type: 'number', value: obj[key], step: o.step || 1 });
        if (o.min != null) i.min = o.min;
        i.addEventListener('change', () => {
          let v = parseFloat(i.value);
          if (!isFinite(v)) v = obj[key];
          if (o.min != null) v = Math.max(o.min, v);
          if (o.max != null) v = Math.min(o.max, v);
          edit(label, () => { T.forEach((x) => { x[key] = v; }); }, { inspector: o.refresh });
          i.value = obj[key];
        });
        return mix(frow(label, i), T, key, label);
      };
      const fRange = (obj, key, label, min, max, step) => {
        const T = tg(obj);
        const out = h('span', { class: 'rv' }, String(obj[key]));
        const i = h('input', { type: 'range', min, max, step, value: obj[key] });
        i.addEventListener('input', () => { out.textContent = i.value; });
        i.addEventListener('change', () => edit(label, () => { T.forEach((x) => { x[key] = parseFloat(i.value); }); }));
        return mix(frow(label, h('span', { class: 'rng' }, i, out)), T, key, label);
      };
      const fCheck = (obj, key, label, o) => {
        const T = tg(obj);
        const i = h('input', { type: 'checkbox', checked: !!obj[key] });
        i.addEventListener('change', () => edit(label, () => { T.forEach((x) => { x[key] = i.checked; }); }, { inspector: o && o.refresh }));
        const row = h('label', { class: 'frow chk' }, i, h('span', {}, label));
        return o && o.noMix ? row : mix(row, T, key, label); // mass lock / show-hide are plain switches: never greyed
      };
      const fSelect = (obj, key, label, options, o) => {
        const T = tg(obj);
        const i = h('select', {}, options.map(([v, l]) => h('option', { value: v, selected: String(obj[key]) === String(v) }, l)));
        i.addEventListener('change', () => edit(label, () => { T.forEach((x) => { x[key] = i.value; }); }, { inspector: !o || o.refresh !== false }));
        return mix(frow(label, i), T, key, label);
      };
      const fColor = (obj, key, label, o) => {
        o = o || {}; const T = tg(obj);
        const none = o.none && !obj[key];
        const pick = h('input', { type: 'color', value: normHex(obj[key]) || '#000000', disabled: none });
        const hex = h('input', { type: 'text', class: 'hex', value: obj[key] || '', placeholder: 'none', disabled: none });
        const set = (v) => edit(label, () => { T.forEach((x) => { x[key] = v; }); }, { inspector: true });
        pick.addEventListener('change', () => set(pick.value));
        hex.addEventListener('change', () => { const n = normHex(hex.value.trim()); if (n) set(n); else { hex.value = obj[key] || ''; ui.toast('Use a hex colour like #3366ff', 'error'); } });
        const noneBox = o.none ? h('label', { class: 'nonebox' }, h('input', { type: 'checkbox', checked: none, onChange: (e) => set(e.target.checked ? null : (normHex(obj[key]) || '#cccccc')) }), 'none') : null;
        return mix(frow(label, h('span', { class: 'clr' }, pick, hex, noneBox)), T, key, label);
      };
      const optionsOf = (list) => list.map((x) => (Array.isArray(x) ? x : [x, x]));

      /* ---------- actions / events / timers editors ---------- */
      const elementChoices = () => [['', '— choose element —'], ...frame.elements.map((e) => [e.id, e.name])];
      const varNames = () => M().variables().map((v) => v.name);
      const ACTION_DEFAULTS = { setVar: { variable: '', op: 'set', value: '' }, playAnim: { target: '', kind: 'pulse' }, openUrl: { url: '' }, httpRequest: { method: 'GET', url: '', body: '' }, fileEdit: { operation: 'write', path: '', content: '' }, gotoStep: { step: 1 }, setText: { target: '', text: '' }, showFor: { target: '', seconds: 3 }, hideFor: { target: '', seconds: 3 } };

      function actionsEditor(actions) {
        const box = h('div', { class: 'actions' });
        actions.forEach((a, i) => {
          const typeSel = h('select', {}, Object.entries(FT.ACTIONS).map(([k, l]) => h('option', { value: k, selected: a.type === k }, l)));
          typeSel.addEventListener('change', () => edit('Change action', () => { a.type = typeSel.value; Object.assign(a, ACTION_DEFAULTS[a.type] && Object.assign({}, ACTION_DEFAULTS[a.type], pickKnown(a, ACTION_DEFAULTS[a.type]))); }, { inspector: true }));
          const params = [];
          switch (a.type) {
            case 'gotoFrame': {
              const fs = h('select', {}, [['', '— choose frame —'], ['__new__', '＋ New frame… (create it now)'], ...M().frameOptions().map((o) => [o.id, o.label])].map(([v, l]) => h('option', { value: v, selected: String(a.frameId || '') === v }, l)));
              fs.addEventListener('change', async () => {
                if (fs.value !== '__new__') { edit('Frame', () => { a.frameId = fs.value; }, { inspector: false }); return; }
                fs.value = a.frameId || '';
                const r = await ui.form({ title: 'New frame', intro: 'It is created at the end of this sequence, empty, so you can link to it now and build it later.', fields: [{ key: 'name', label: 'Frame name', required: true, placeholder: 'e.g. Checkout' }], ok: 'Create frame' });
                if (!r) return;
                try {
                  const nf = await M().addFrame(frame.seqId, { name: r.name.trim() });
                  edit('Go to new frame', () => { a.frameId = nf.id; }, { inspector: true });
                  ui.toast(`Created frame "${nf.name}" and linked it`);
                } catch (err) { ui.error(err); }
              });
              params.push(frow('Frame', fs)); break;
            }
            case 'gotoStep': params.push(fNum(a, 'step', 'Step', { min: 0 })); break;
            case 'show': case 'hide': case 'toggle': params.push(fSelect(a, 'target', 'Element', elementChoices(), { refresh: false })); break;
            case 'showFor': case 'hideFor': params.push(fSelect(a, 'target', 'Element', elementChoices(), { refresh: false }), fNum(a, 'seconds', 'For (seconds)', { min: 0, step: 0.5 })); break;
            case 'setText': params.push(fSelect(a, 'target', 'Element', elementChoices(), { refresh: false }), fText(a, 'text', 'Text')); break;
            case 'playAnim': params.push(fSelect(a, 'target', 'Element', elementChoices(), { refresh: false }), fSelect(a, 'kind', 'Animation', Object.entries(FT.ANIMS).map(([k, d]) => [k, `${d.label} (${d.group})`]), { refresh: false })); break;
            case 'setVar': {
              const names = varNames();
              if (a.variable && !names.includes(a.variable)) names.push(a.variable);
              params.push(fSelect(a, 'variable', 'Variable', [['', names.length ? '— choose variable —' : '— none declared: Project ▸ Variables —'], ...names.map((n) => [n, n])], { refresh: false }),
                fSelect(a, 'op', 'Operation', [['set', 'Set to'], ['add', 'Add (number)'], ['toggle', 'Toggle true/false']]));
              if (a.op !== 'toggle') params.push(fText(a, 'value', 'Value', { placeholder: 'text, number, true/false' }));
              break;
            }
            case 'openUrl': params.push(fText(a, 'url', 'URL')); break;
            case 'startTimer': case 'stopTimer': params.push(fSelect(a, 'timerId', 'Timer', [['', '— choose timer —'], ...frame.timers.map((t) => [t.id, t.name])], { refresh: false })); break;
            case 'httpRequest': params.push(fSelect(a, 'method', 'Method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => [m, m]), { refresh: false }), fText(a, 'url', 'URL'), fText(a, 'body', 'Body', { area: true, rows: 2 })); break;
            case 'fileEdit': params.push(fSelect(a, 'operation', 'Operation', ['read', 'write', 'append', 'delete', 'rename'].map((m) => [m, m]), { refresh: false }), fText(a, 'path', 'Path'), fText(a, 'content', 'Content', { area: true, rows: 2 })); break;
            default: break;
          }
          box.appendChild(h('div', { class: 'action' },
            h('div', { class: 'a-head' }, h('span', { class: 'a-n' }, String(i + 1)), typeSel,
              h('button', { class: 'btn tiny', title: 'Move up', disabled: i === 0, onClick: () => edit('Move action', () => { [actions[i - 1], actions[i]] = [actions[i], actions[i - 1]]; }, { inspector: true }) }, '↑'),
              h('button', { class: 'btn tiny', title: 'Move down', disabled: i === actions.length - 1, onClick: () => edit('Move action', () => { [actions[i + 1], actions[i]] = [actions[i], actions[i + 1]]; }, { inspector: true }) }, '↓'),
              h('button', { class: 'btn tiny danger', title: 'Remove', onClick: () => edit('Remove action', () => { actions.splice(i, 1); }, { inspector: true }) }, '✕')),
            params,
            fNum(a, 'delay', 'Wait first (seconds)', { min: 0, step: 0.5 }),
            whenRow(a),
            fText(a, 'condition', 'Only if…', { placeholder: 'free-text condition (the AI interprets it)' }),
            fText(a, 'note', 'Note', { placeholder: 'intent / details for the AI' })));
        });
        const add = h('select', { class: 'add-sel' }, h('option', { value: '' }, '＋ Add action…'), Object.entries(FT.ACTIONS).map(([k, l]) => h('option', { value: k }, l)));
        add.addEventListener('change', () => {
          if (!add.value) return;
          const type = add.value;
          edit('Add action', () => { actions.push(Object.assign({ id: FT.uid('ac'), type, condition: '', note: '' }, ACTION_DEFAULTS[type] ? FT.clone(ACTION_DEFAULTS[type]) : {})); }, { inspector: true });
        });
        box.appendChild(add);
        return box;
      }
      /** Structured, player-evaluated condition: "only if variable X <op> <value>". */
      function whenRow(a) {
        const w = a.when || { var: '', op: '=', value: '' };
        const names = varNames();
        if (w.var && !names.includes(w.var)) names.push(w.var);
        const sel = h('select', {}, [['', '— always —'], ...names.map((n) => [n, n])].map(([v, l]) => h('option', { value: v, selected: w.var === v }, l)));
        sel.addEventListener('change', () => edit('Condition', () => { if (!sel.value) delete a.when; else a.when = Object.assign({ op: '=', value: '' }, a.when, { var: sel.value }); }, { inspector: true }));
        const rows = [frow('Only if variable', sel)];
        if (a.when && a.when.var) {
          rows.push(fSelect(a.when, 'op', 'is', FT.VAR_OPS));
          if (a.when.op !== 'true' && a.when.op !== 'false') rows.push(fText(a.when, 'value', 'value'));
        }
        return h('div', { class: 'when' }, rows);
      }
      function pickKnown(a, defaults) { const o = {}; for (const k of Object.keys(defaults)) if (a[k] !== undefined) o[k] = a[k]; return o; }

      function eventsEditor(events, triggers) {
        const box = h('div', { class: 'events' });
        events.forEach((ev, i) => {
          const sel = triggers.length === 1
            ? h('b', {}, triggers[0][1])
            : h('select', {}, triggers.map(([v, l]) => h('option', { value: v, selected: ev.trigger === v }, l)));
          const keyRow = ev.trigger === 'onKeyPress' ? fText(ev, 'key', 'Key', { placeholder: 'Enter, Escape, a, ArrowLeft… (blank = any)' }) : null;
          if (sel.tagName === 'SELECT') sel.addEventListener('change', () => edit('Change trigger', () => { ev.trigger = sel.value; }, { inspector: true }));
          box.appendChild(h('div', { class: 'event' },
            h('div', { class: 'e-head' }, sel, h('button', { class: 'btn tiny danger', title: 'Remove event', onClick: () => edit('Remove event', () => { events.splice(i, 1); }, { inspector: true }) }, '✕')),
            keyRow, actionsEditor(ev.actions)));
        });
        box.appendChild(h('button', { class: 'btn small', onClick: () => edit('Add event', () => { events.push({ id: FT.uid('ev'), trigger: (triggers.find((t) => t[0] === 'onClick') || triggers[0])[0], actions: [] }); }, { inspector: true }) }, triggers.length === 1 ? '＋ Add on-load actions' : '＋ Add event'));
        return box;
      }
      function animsEditor(el) {
        const box = h('div', { class: 'anims' }, h('p', { class: 'muted small' }, 'Step 0 plays when the frame loads; step N plays when step N is reached (Next step button / action).'));
        el.anims.forEach((a, i) => {
          const kind = h('select', {}, ['entrance', 'exit', 'emphasis'].map((grp) =>
            h('optgroup', { label: grp }, Object.entries(FT.ANIMS).filter(([, d]) => d.group === grp).map(([k, d]) => h('option', { value: k, selected: a.kind === k }, d.label)))));
          kind.addEventListener('change', () => edit('Change animation', () => { a.kind = kind.value; }, { inspector: true }));
          box.appendChild(h('div', { class: 'anim' },
            h('div', { class: 'a-head' }, kind, h('button', { class: 'btn tiny danger', onClick: () => edit('Remove animation', () => { el.anims.splice(i, 1); }, { inspector: true }) }, '✕')),
            h('div', { class: 'trio' }, fNum(a, 'step', 'Step', { min: 0 }), fNum(a, 'duration', 'ms', { min: 50, step: 50 }), fNum(a, 'delay', 'Delay', { min: 0, step: 50 }))));
        });
        const add = h('select', { class: 'add-sel' }, h('option', { value: '' }, '＋ Add animation…'), Object.entries(FT.ANIMS).map(([k, d]) => h('option', { value: k }, `${d.label} (${d.group})`)));
        add.addEventListener('change', () => {
          if (!add.value) return;
          const kind = add.value;
          const group = FT.ANIMS[kind].group;
          edit('Add animation', () => {
            const step = group === 'entrance' && el.visibleAtStart !== false ? 1 : 0;
            el.anims.push({ id: FT.uid('an'), kind, step, duration: 500, delay: 0 });
            if (group === 'entrance' && step > 0) el.visibleAtStart = false;
          }, { inspector: true });
          if (group === 'entrance') ui.toast('Element now starts hidden and appears at step 1', '');
        });
        box.appendChild(add);
        return box;
      }
      function timersEditor() {
        const box = h('div', { class: 'timers' });
        frame.timers.forEach((t, i) => {
          box.appendChild(h('div', { class: 'timer' },
            h('div', { class: 'e-head' }, h('b', {}, 'Timer'), h('button', { class: 'btn tiny danger', onClick: () => edit('Remove timer', () => { frame.timers.splice(i, 1); for (const l of allActionLists()) for (const a of l) if (a.timerId === t.id) a.timerId = ''; }, { inspector: true }) }, '✕')),
            fText(t, 'name', 'Name', { refresh: true }), fNum(t, 'delayMs', 'Delay ms', { min: 0, step: 100 }),
            fCheck(t, 'repeat', 'Repeat'), fCheck(t, 'autoStart', 'Start when frame loads'),
            h('div', { class: 'sub' }, 'When it fires:'), actionsEditor(t.actions)));
        });
        box.appendChild(h('button', { class: 'btn small', onClick: () => edit('Add timer', () => { frame.timers.push({ id: FT.uid('tm'), name: `Timer ${frame.timers.length + 1}`, delayMs: 1000, repeat: false, autoStart: true, actions: [] }); }, { inspector: true }) }, '＋ Add timer'));
        return box;
      }

      /* ---------- inspector ---------- */
      /* ---------- inspector (tabs keep Controls one click away instead of far down a long scroll) ---------- */
      const tabbed = (scope, tabs) => {
        const cur = tabs.find((x) => x.key === S.tab[scope]) || tabs[0];
        const choose = (x, refocus) => { S.tab[scope] = x.key; savePrefs(); refreshInspector(); if (refocus) { const t = inspBox.querySelector('.itab.on'); if (t) t.focus(); } };
        const bar = h('div', { class: 'itabs', role: 'tablist', 'aria-label': 'Property groups (use the Left and Right arrow keys)' }, tabs.map((x, i) => h('button', {
          class: 'itab' + (x === cur ? ' on' : ''), role: 'tab', 'aria-selected': String(x === cur), tabindex: x === cur ? '0' : '-1', dataset: { tab: x.key },
          onClick: () => choose(x, false),
          onKeydown: (e) => {
            const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -99 : e.key === 'End' ? 99 : 0;
            if (!d) return;
            e.preventDefault(); e.stopPropagation();
            const j = d === -99 ? 0 : d === 99 ? tabs.length - 1 : (i + d + tabs.length) % tabs.length;
            choose(tabs[j], true);
          },
        }, x.title, x.count ? h('span', { class: 'cnt' }, String(x.count)) : null)));
        return h('div', { class: 'insp-tabbed' }, bar, h('div', { class: 'tab-body', role: 'tabpanel' }, cur.body));
      };

      function refreshInspector() {
        const st = right.scrollTop;
        const ids = selIds();
        const el = ids.length === 1 ? byId(ids[0]) : null;
        inspBox.replaceChildren(ids.length > 1 ? multiInspector(ids) : el ? elementInspector(el) : frameInspector());
        right.scrollTop = st;
      }
      function multiInspector(ids) {
        const all = ids.map((i) => byId(i));
        const primary = all.find((e) => e.id === S.sel) || all[0];
        const b = (label, mode, title) => h('button', { class: 'btn small', title, onClick: () => align(mode) }, label);
        grp = { primary, all };
        let parts, body, massCtl;
        try {
          parts = elementParts(primary, all);
          body = [
            h('p', { class: 'muted small pad' }, `Changes below apply to all ${all.length} selected elements (values shown are from “${primary.name}”).`),
            h('div', { class: 'sub' }, 'Align'),
            h('div', { class: 'alignrow' }, b('⇤', 'left', 'Align left'), b('⇔', 'hcenter', 'Align centres horizontally'), b('⇥', 'right', 'Align right'),
              b('⤒', 'top', 'Align top'), b('⇕', 'vcenter', 'Align centres vertically'), b('⤓', 'bottom', 'Align bottom')),
            h('div', { class: 'alignrow' }, h('button', { class: 'btn small', disabled: ids.length < 3, onClick: () => align('distH') }, 'Distribute ↔'),
              h('button', { class: 'btn small', disabled: ids.length < 3, onClick: () => align('distV') }, 'Distribute ↕')),
            insideRow(ids),
            h('div', { class: 'sub' }, 'Size & position (sets the same value on every element)'),
            fNum(primary, 'x', 'X'), fNum(primary, 'y', 'Y'), fNum(primary, 'w', 'Width', { min: MIN }), fNum(primary, 'h', 'Height', { min: MIN }), fNum(primary, 'rotation', 'Rotation °', { step: 5 }),
            fCheck(primary, 'visibleAtStart', 'Visible when frame loads', { refresh: false, noMix: true }),
            fCheck(primary, 'locked', 'Locked (Ctrl+L; unlock from the Elements list)', { refresh: false, noMix: true }),
            h('ul', { class: 'muted small pad' }, ids.slice(0, 40).map((id) => h('li', {}, byId(id).name)), ids.length > 40 ? h('li', {}, `…and ${ids.length - 40} more`) : null),
          ];
          // Mass controls are additive: they are appended to every element's own controls, nothing existing is touched.
          massCtl = [
            h('p', { class: 'muted small pad' }, `Build controls once, then add them to all ${all.length} selected elements. Each element keeps the controls it already has.`),
            fText(primary.controls, 'link', 'Hyperlink (URL)', { placeholder: 'https://…', refresh: false }),
            h('div', { class: 'sub' }, 'Events to add'),
            eventsEditor(S.draft, FT.TRIGGERS),
            h('button', { class: 'btn primary small', disabled: !S.draft.length, onClick: () => {
              const copy = (ev) => { const c = FT.clone(ev); c.id = FT.uid('ev'); (c.actions || []).forEach((a) => { a.id = FT.uid('ac'); }); return c; };
              const n = S.draft.length;
              edit('Add controls to all', () => { ids.forEach((id) => { const e = byId(id); if (e) S.draft.forEach((ev) => e.controls.events.push(copy(ev))); }); S.draft = []; }, { inspector: true });
              ui.toast(`Added ${FT.plural(n, 'event')} to ${all.length} elements`);
            } }, `＋ Add ${S.draft.length || ''} event${S.draft.length === 1 ? '' : 's'} to all ${all.length}`),
          ];
        } finally { grp = null; }
        return h('div', {},
          h('div', { class: 'pane-h' }, `${ids.length} elements selected`),
          tabbed('multi', [
            { key: 'layout', title: 'Layout', body },
            { key: 'style', title: 'Style', body: parts.visual },
            { key: 'controls', title: 'Controls', body: massCtl },
          ]));
      }
      function frameInspector() {
        return h('div', {},
          h('div', { class: 'pane-h' }, 'Frame settings'),
          tabbed('frame', [
            { key: 'frame', title: 'Frame', body: [
              fText(frame, 'description', 'Description', { area: true, rows: 2 }),
              fNum(frame.canvas, 'w', 'Width', { min: 100, refresh: false }), fNum(frame.canvas, 'h', 'Height', { min: 100 }),
              fColor(frame.canvas, 'bg', 'Background'),
              h('div', { class: 'frow' }, h('span', {}, 'Background image'), h('span', { class: 'clr' },
                h('button', { class: 'btn small', onClick: () => replaceImage(frame.canvas, 'bgImage', true) }, frame.canvas.bgImage ? 'Replace…' : 'Choose…'),
                frame.canvas.bgImage ? h('button', { class: 'btn small', onClick: () => edit('Remove background image', () => { frame.canvas.bgImage = null; }, { inspector: true }) }, 'Remove') : null)),
              frame.canvas.bgImage ? fSelect(frame.canvas, 'bgFit', 'Image fit', [['cover', 'Cover'], ['contain', 'Contain'], ['stretch', 'Stretch'], ['tile', 'Tile']], { refresh: false }) : null,
              fSelect(frame.transition, 'type', 'Slideshow transition', FT.TRANSITIONS, { refresh: false }),
              frame.transition.type !== 'none' ? fNum(frame.transition, 'ms', 'Transition ms', { min: 50, step: 50, refresh: false }) : null,
              fText(frame, 'notes', 'Notes', { area: true, rows: 4, placeholder: 'What is this frame for? Requirements the AI must know.' }),
              h('p', { class: 'muted small pad' }, 'Select an element on the canvas or in the list to edit it.')] },
            { key: 'events', title: 'Events', count: frame.events.length, body: [eventsEditor(frame.events, FT.FRAME_TRIGGERS)] },
            { key: 'timers', title: 'Timers', count: frame.timers.length, body: [timersEditor()] },
          ]));
      }
      /** Style + controls field lists for one element, or for the primary element of a multi-selection (`group` = everyone who receives edits). */
      function elementParts(el, group) {
        const v = el.visual;
        const t = group.every((e) => e.type === el.type) ? el.type : 'multi'; // mixed selection: only the fields every type shares
        const parent = el.parentId && byId(el.parentId);
        const hasText = ['shape', 'button', 'text', 'textbox', 'graphic'].includes(t) || t === 'panel' || t === 'multi';
        const visual = [];
        if (t === 'sketch') {
          const T = tg(v);
          visual.push(h('div', { class: 'hint-row muted' }, 'Freehand drawing. Resizing stretches it. Describe what it means in the Notes tab.'),
            h('div', { class: 'frow' }, h('span', {}, 'Edit drawing'), h('span', {}, h('button', { class: 'btn small primary', disabled: S.multi.length > 1, title: 'Add more strokes to this sketch', onClick: () => penStart(el.id) }, '✎ Draw more'), ' ', h('button', { class: 'btn small', disabled: S.multi.length > 1, title: 'Rub out parts of this sketch', onClick: () => { penStart(el.id); penSetMode('erase'); } }, '⌫ Eraser'))),
            h('div', { class: 'frow' }, h('span', {}, 'Recolour all strokes'), h('input', { type: 'color', value: (v.strokes && v.strokes[0] && /^#[0-9a-f]{6}$/i.test(v.strokes[0].c)) ? v.strokes[0].c : '#222222', 'aria-label': 'Recolour all strokes', onChange: (ev) => { const c = ev.target.value; edit('Recolour sketch', () => { T.forEach((x) => (x.strokes || []).forEach((s) => { s.c = c; })); }, { inspector: true }); } })));
        }
        visual.push(fSelect(v, 'fillType', 'Fill type', [['solid', 'Solid'], ['gradient', 'Gradient'], ['image', 'Image']]));
        if (v.fillType === 'gradient') visual.push(fColor(v, 'gradFrom', 'From'), fColor(v, 'gradTo', 'To'), fNum(v, 'gradAngle', 'Angle °', { step: 15 }));
        else if (v.fillType === 'image') {
          visual.push(
            h('div', { class: 'frow' }, h('span', {}, 'Fill image'), h('span', { class: 'clr' },
              h('button', { class: 'btn small', onClick: () => replaceImage(el, 'fillImage') }, v.fillImage ? 'Replace…' : 'Choose…'),
              v.fillImage ? h('button', { class: 'btn small', onClick: () => { const T = tg(v); edit('Remove fill image', () => { T.forEach((x) => { x.fillImage = null; }); }, { inspector: true }); } }, 'Remove') : null)),
            fSelect(v, 'fillFit', 'Image fit', [['cover', 'Cover'], ['contain', 'Contain'], ['stretch', 'Stretch'], ['tile', 'Tile']], { refresh: false }));
        } else visual.push(fColor(v, 'fill', 'Fill', { none: true }));
        visual.push(fRange(v, 'fillOpacity', 'Fill opacity (background only)', 0, 1, 0.05));
        visual.push(
          fColor(v, 'stroke', 'Border colour'), fNum(v, 'strokeWidth', 'Border width', { min: 0 }),
          fSelect(v, 'borderStyle', 'Border style', [['solid', 'Solid'], ['dashed', 'Dashed'], ['dotted', 'Dotted'], ['double', 'Double']], { refresh: false }),
          fCheck(v, 'borderTop', 'Border top'), fCheck(v, 'borderRight', 'Border right'), fCheck(v, 'borderBottom', 'Border bottom'), fCheck(v, 'borderLeft', 'Border left'));
        if (t === 'shape') visual.push(fSelect(v, 'shape', 'Shape', FT.SHAPES, { refresh: false }));
        if (t !== 'graphic' && (t !== 'shape' || v.shape === 'rect')) visual.push(fNum(v, 'radius', 'Corner radius', { min: 0 }));
        visual.push(fRange(v, 'opacity', 'Opacity', 0, 1, 0.05), fCheck(v, 'shadow', 'Shadow', { refresh: true }));
        if (v.shadow) visual.push(fNum(v, 'shadowX', 'Shadow X'), fNum(v, 'shadowY', 'Shadow Y'), fNum(v, 'shadowBlur', 'Shadow blur', { min: 0 }), fColor(v, 'shadowColor', 'Shadow colour'), fRange(v, 'shadowOpacity', 'Shadow alpha', 0, 1, 0.05));
        if (t === 'image') {
          visual.push(
            h('div', { class: 'frow' }, h('span', {}, 'Image'), h('span', { class: 'clr' },
              h('button', { class: 'btn small', onClick: () => replaceImage(el) }, v.image ? 'Replace…' : 'Choose…'),
              v.image ? h('button', { class: 'btn small', onClick: () => edit('Remove image', () => { v.image = null; }, { inspector: true }) }, 'Remove') : null)),
            fSelect(v, 'fit', 'Fit', [['contain', 'Contain'], ['cover', 'Cover'], ['fill', 'Stretch']], { refresh: false }));
        }
        if (t === 'graphic') {
          visual.push(fSelect(v, 'glyph', 'Glyph', FT.GLYPHS.includes(v.glyph) ? FT.GLYPHS.map((x) => [x, x]) : [[v.glyph, v.glyph], ...FT.GLYPHS.map((x) => [x, x])], { refresh: false }), fText(v, 'glyph', 'Custom glyph'));
        }
        if (hasText && t !== 'graphic') {
          visual.push(h('div', { class: 'sub' }, 'Text'));
          if (t === 'textbox') visual.push(fText(v, 'placeholder', 'Placeholder'), fText(v, 'text', 'Default text'), fCheck(v, 'multiline', 'Multi-line'));
          else visual.push(fText(v, 'text', 'Text', { area: true, rows: 2 }));
        }
        if (hasText || t === 'graphic') {
          visual.push(
            fSelect(v, 'fontFamily', 'Font', FT.FONTS.map((f) => [f, f]), { refresh: false }),
            fNum(v, 'fontSize', 'Font size', { min: 6 }),
            fNum(v, 'lineHeight', 'Line height', { min: 0.5, step: 0.05 }), fNum(v, 'letterSpacing', 'Letter spacing', { step: 0.5 }),
            fSelect(v, 'fontWeight', 'Weight', [['400', 'Normal'], ['600', 'Semi-bold'], ['700', 'Bold']], { refresh: false }),
            fCheck(v, 'italic', 'Italic'), fCheck(v, 'underline', 'Underline'),
            fColor(v, 'textColor', 'Text colour'),
            fSelect(v, 'align', 'Align', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']], { refresh: false }));
          if (t !== 'textbox') visual.push(fSelect(v, 'valign', 'Vertical', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], { refresh: false }));
        }
        if (hasText && t !== 'graphic') {
          visual.push(fCheck(v, 'textShadow', 'Text shadow', { refresh: true }));
          if (v.textShadow) visual.push(fNum(v, 'tsX', 'Text shadow X'), fNum(v, 'tsY', 'Text shadow Y'), fNum(v, 'tsBlur', 'Text shadow blur', { min: 0 }), fColor(v, 'tsColor', 'Text shadow colour'), fRange(v, 'tsOpacity', 'Text shadow alpha', 0, 1, 0.05));
        }
        visual.push(fSelect(v, 'cursor', 'Cursor (in play)', [['auto', 'Default'], ['pointer', 'Pointer (hand)'], ['text', 'Text'], ['grab', 'Grab'], ['not-allowed', 'Not allowed'], ['wait', 'Wait']], { refresh: false }));
        const controls = [fText(el.controls, 'link', 'Hyperlink (URL)', { placeholder: 'https://… opens when clicked in a slideshow', refresh: false }), eventsEditor(el.controls.events, FT.TRIGGERS.filter((tr) => tr[0] !== 'onKeyPress' || t === 'textbox'))];
        if (t === 'textbox') controls.push(h('div', { class: 'sub' }, 'Text box'), fCheck(el.controls, 'dynamicEdit', 'DynamicEdit (app inspects this text live)', { refresh: true }));
        if (t === 'textbox' && el.controls.dynamicEdit) controls.push(fText(el.controls, 'dynamicEditNote', 'Purpose', { area: true, rows: 2, placeholder: 'What should the app do with the live contents?' }));
        return { visual, controls, parent };
      }
      function elementInspector(el) {
        const { visual, controls, parent } = elementParts(el, [el]);
        const t = el.type;
        return h('div', {},
          h('div', { class: 'pane-h' }, el.name || '(unnamed)', h('span', { class: 'muted' }, (FT.ELEMENT_TYPES[t] || {}).label)),
          tabbed('el', [
            { key: 'layout', title: 'Layout', body: [
              fText(el, 'name', 'Name', { focus: 'name', refresh: false }),
              insideRow([el.id]),
              fCheck(el, 'visibleAtStart', 'Visible when frame loads', { refresh: false }),
              fCheck(el, 'locked', 'Locked (Ctrl+L; unlock from the Elements list)', { refresh: false }),
              fNum(el, 'x', 'X'), fNum(el, 'y', 'Y'), fNum(el, 'w', 'Width', { min: MIN }), fNum(el, 'h', 'Height', { min: MIN }), fNum(el, 'rotation', 'Rotation °', { step: 5 })] },
            { key: 'style', title: 'Style', body: visual },
            { key: 'controls', title: 'Controls', count: el.controls.events.length, body: controls },
            { key: 'anims', title: 'Anims', count: el.anims.length, body: [animsEditor(el)] },
            { key: 'notes', title: 'Notes', body: [fText(el, 'notes', 'Notes', { area: true, rows: 8, placeholder: 'Requirements for this element. The AI reads these.' })] },
          ]));
      }
      function replaceImage(el, key, raw) {
        key = key || 'image';
        const inp = h('input', { type: 'file', accept: 'image/*' });
        inp.addEventListener('change', async () => {
          if (!inp.files[0]) return;
          try { const path = await M().importAsset(inp.files[0]); const T = raw ? [el] : tg(el.visual); edit('Replace image', () => { T.forEach((x) => { x[key] = path; }); }, { inspector: true }); } catch (e) { ui.error(e); }
        });
        inp.click();
      }

      /* ---------- top bar & keyboard ---------- */
      nameInput.addEventListener('change', async () => {
        const n = nameInput.value.trim() || 'Untitled frame';
        nameInput.value = n;
        try { await M().renameFrame(frame.id, n); frame.name = n; touch(); } catch (e) { ui.error(e); }
      });
      async function play() {
        await M().flush();
        // Slideshow: the whole sequence, starting at this frame.
        const list = M().listFrames(frame.seqId, false).map((f) => f.id);
        FT.player.open({ frameIds: list.includes(frame.id) ? list : [frame.id], startId: frame.id });
      }
      const onKey = (e) => {
        if (document.querySelector('.pl') || document.querySelector('.modal-back')) return;
        const typing = /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || '');
        const mod = e.ctrlKey || e.metaKey;
        if (pen.on && !typing) {
          if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); penCommit(); return; }
          if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); penUndoStroke(); return; }
          if (!mod && e.key.toLowerCase() === 'e') { e.preventDefault(); penSetMode('erase'); return; }
          if (!mod && e.key.toLowerCase() === 'p') { e.preventDefault(); penSetMode('pen'); return; }
        }
        if (mod && e.key.toLowerCase() === 'z') { if (typing && e.target.tagName !== 'SELECT' && e.target.type !== 'checkbox' && e.target.type !== 'range' && e.target.type !== 'color') return; e.preventDefault(); (e.shiftKey ? redo : undo)(); }
        else if (mod && e.key === '`') { e.preventDefault(); jsonDock.toggle(); }
        else if (mod && e.key.toLowerCase() === 'y') { if (typing && e.target.classList && e.target.classList.contains('jd-text')) return; e.preventDefault(); redo(); }
        else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); M().flush().then(() => ui.toast('Saved')); }
        else if (typing) return;
        else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSel(); }
        else if (mod && e.key.toLowerCase() === 'c') { e.preventDefault(); copySel(false); }
        else if (mod && e.key.toLowerCase() === 'x') { e.preventDefault(); copySel(true); }
        else if (mod && e.key.toLowerCase() === 'v') { const b = S.undo.length; pasteClip(); keyPaste = S.undo.length > b ? { at: Date.now(), len: S.undo.length } : null; /* an image on the clipboard takes this back (see the paste event) */ }
        else if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelection(frame.elements.map((x) => x.id)); }
        else if (mod && e.key.toLowerCase() === 'l') { e.preventDefault(); if (e.shiftKey) { const ids = frame.elements.filter((x) => x.locked === true).map((x) => x.id); if (ids.length) setLocked(ids, false); } else setLocked(selIds(), true); }
        else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSel(); }
        else if (e.key === 'Escape') select(null);
        else if (e.key.startsWith('Arrow') && selIds().length) {
          e.preventDefault();
          const els = topLevel(selIds()).map((i) => byId(i)), d = e.shiftKey ? 10 : 1;
          edit('Nudge', () => els.forEach((el) => {
            if (e.key === 'ArrowLeft') el.x -= d; else if (e.key === 'ArrowRight') el.x += d;
            else if (e.key === 'ArrowUp') el.y -= d; else el.y += d;
          }));
          refreshInspector();
        }
      };
      document.addEventListener('keydown', onKey);
      const ro = new ResizeObserver(() => { if (S.zoom === 'fit') { layout(); } });
      ro.observe(center);
      async function exit() {
        if (pen.on) penCommit();
        document.removeEventListener('keydown', onKey); document.removeEventListener('paste', onPasteEvent);
        ro.disconnect(); hidePop();
        flushSoon.cancel();
        try { await M().flush(); } catch (e) { ui.error(e); }
        if (onExit) onExit();
      }

      function renderAll() {
        nameInput.value = frame.name;
        refreshCanvas(); refreshTree(); updateOverlay(); refreshInspector(); jsonDock.refresh(); syncOnion();
        Object.values(selBtns).forEach((b) => { b.disabled = !S.multi.length; });
        pasteBtn.disabled = !FT.editor.clipboard;
        updateUndoBtns();
      }
      FT.editor._current = { get frame() { return frame; }, select, setSelection, copySel, pasteClip, align, selIds, addElement, undo, redo, exit, edit, get S() { return S; } };
      renderAll();
      if (initialSelect && byId(initialSelect)) { select(initialSelect); renderAll(); }
    },
  };
})(globalThis);
