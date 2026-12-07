/* Feature Tracker — JSON dock: a VS Code–style panel at the bottom of the frame editor.
 * Shows the JSON of the whole frame or of the selected elements, validates while you type, and applies it as ONE undoable edit.
 * Browser only. Loaded before editor.js. */
(function (g) {
  'use strict';
  const FT = g.FT, h = FT.h;
  const PREF = 'ft.jsondock';
  const loadPref = () => { try { return Object.assign({ open: false, height: 280, scope: 'frame' }, JSON.parse(localStorage.getItem(PREF) || '{}')); } catch (e) { return { open: false, height: 280, scope: 'frame' }; } };
  const savePref = (p) => { try { localStorage.setItem(PREF, JSON.stringify(p)); } catch (e) { /* not remembered */ } };

  /** Line / column of a JSON.parse error (Chrome and Edge say "line L column C"; others give only a position). */
  function errorPlace(text, err) {
    const m = /line (\d+) column (\d+)/.exec(err.message);
    if (m) return { line: +m[1], col: +m[2] };
    const p = /position (\d+)/.exec(err.message);
    if (p) { const upto = text.slice(0, +p[1]); const line = upto.split('\n').length; return { line, col: upto.length - upto.lastIndexOf('\n') }; }
    return null;
  }

  FT.jsondock = {
    errorPlace,
    /**
     * api: { getFrame(), selectedElements(), applyFrame(obj, label), onClose?() }
     * Returns { el, refresh(), toggle(open), isOpen() }.
     */
    create(api) {
      const pref = loadPref();
      let dirty = false, lastText = '', scope = pref.scope === 'selection' ? 'selection' : 'frame', timer = null;

      const gutter = h('pre', { class: 'jd-gutter', 'aria-hidden': 'true' }, '1');
      const area = h('textarea', { class: 'jd-text', spellcheck: false, wrap: 'off', 'aria-label': 'JSON editor', autocomplete: 'off', autocapitalize: 'off' });
      const status = h('span', { class: 'jd-status', role: 'status' }, '');
      const tabF = h('button', { class: 'jd-tab', role: 'tab', onClick: () => setScope('frame') }, 'Frame');
      const tabS = h('button', { class: 'jd-tab', role: 'tab', onClick: () => setScope('selection') }, 'Selection');
      const applyBtn = h('button', { class: 'btn small primary', title: 'Apply to the frame as one undoable edit (Ctrl+Enter)', onClick: () => apply() }, 'Apply');
      const revertBtn = h('button', { class: 'btn small', title: 'Throw away typing and reload from the frame', onClick: () => { dirty = false; refresh(true); } }, 'Revert');
      const fmtBtn = h('button', { class: 'btn small', title: 'Re-indent', onClick: () => format() }, 'Format');
      const copyBtn = h('button', { class: 'btn small', title: 'Copy all text', onClick: async () => { try { await navigator.clipboard.writeText(area.value); FT.ui.toast('Copied'); } catch (e) { area.select(); document.execCommand && document.execCommand('copy'); } } }, 'Copy');
      const closeBtn = h('button', { class: 'jd-x', title: 'Close JSON panel (Ctrl+`)', 'aria-label': 'Close JSON panel', onClick: () => toggle(false) }, '×');
      const grip = h('div', { class: 'jd-grip', title: 'Drag to resize', role: 'separator', 'aria-orientation': 'horizontal' });
      const el = h('section', { class: 'json-dock', hidden: !pref.open, 'aria-label': 'JSON editor' },
        grip,
        h('div', { class: 'jd-head' },
          h('div', { class: 'jd-tabs', role: 'tablist' }, tabF, tabS),
          status, h('span', { class: 'grow' }), fmtBtn, copyBtn, revertBtn, applyBtn, closeBtn),
        h('div', { class: 'jd-body' }, gutter, area));
      el.style.height = pref.height + 'px';

      /* ---- text <-> data ---- */
      function current() {
        const f = api.getFrame();
        if (scope === 'frame') return f;
        return api.selectedElements();
      }
      const stringify = () => JSON.stringify(current(), null, 2);
      function paintGutter(errLine) {
        const n = area.value.split('\n').length;
        let s = '';
        for (let i = 1; i <= n; i++) s += (i === errLine ? '●' : '') + i + '\n';
        gutter.textContent = s;
        gutter.classList.toggle('err', !!errLine);
      }
      function setStatus(msg, kind) { status.textContent = msg; status.className = 'jd-status ' + (kind || ''); }
      function validate() {
        let data;
        try { data = JSON.parse(area.value); } catch (e) {
          const p = errorPlace(area.value, e);
          paintGutter(p && p.line);
          setStatus(`✖ ${e.message.replace(/^JSON\.parse: /, '').replace(/ in JSON at position.*$/, '')}${p ? ` (line ${p.line}, column ${p.col})` : ''}`, 'bad');
          applyBtn.disabled = true; return null;
        }
        paintGutter(0);
        if (scope === 'frame' && (data === null || typeof data !== 'object' || Array.isArray(data))) { setStatus('✖ The frame must be one JSON object { … }', 'bad'); applyBtn.disabled = true; return null; }
        if (scope === 'selection' && !Array.isArray(data)) { setStatus('✖ The selection must be a list of elements [ … ]', 'bad'); applyBtn.disabled = true; return null; }
        applyBtn.disabled = !dirty;
        setStatus(dirty ? '● Edited — Apply (Ctrl+Enter) or Revert' : '✔ In sync with the frame', dirty ? 'warn' : 'ok');
        return data;
      }
      function refresh(force) {
        if (el.hidden) return;
        tabF.classList.toggle('on', scope === 'frame'); tabF.setAttribute('aria-selected', String(scope === 'frame'));
        tabS.classList.toggle('on', scope === 'selection'); tabS.setAttribute('aria-selected', String(scope === 'selection'));
        const n = api.selectedElements().length;
        tabS.textContent = n ? `Selection (${n})` : 'Selection';
        if (dirty && !force) { validate(); return; }
        const t = stringify();
        if (t !== area.value) { const st = area.scrollTop, sl = area.scrollLeft; area.value = t; area.scrollTop = st; area.scrollLeft = sl; }
        lastText = t; dirty = false; validate();
      }
      const refreshSoon = () => { clearTimeout(timer); timer = setTimeout(() => refresh(false), 90); };
      function setScope(s) {
        if (dirty && !confirm_discard()) return;
        scope = s; pref.scope = s; savePref(pref); dirty = false; refresh(true);
      }
      const confirm_discard = () => g.confirm ? g.confirm('Discard the changes you typed in the JSON panel?') : true;
      function format() {
        try { area.value = JSON.stringify(JSON.parse(area.value), null, 2); dirty = area.value !== lastText; validate(); } catch (e) { validate(); }
      }
      function apply() {
        const data = validate();
        if (data === null) return;
        try {
          if (scope === 'frame') api.applyFrame(data, 'Edit frame JSON');
          else {
            const f = JSON.parse(JSON.stringify(api.getFrame()));
            const sel = new Set(api.selectedElements().map((e) => e.id));
            const byId = new Map(data.map((e) => [e && e.id, e]));
            const next = [];
            for (const e of f.elements) { if (!sel.has(e.id)) next.push(e); else if (byId.has(e.id)) next.push(byId.get(e.id)); /* else: removed from the list = deleted */ }
            for (const e of data) if (e && typeof e === 'object' && !f.elements.some((x) => x.id === e.id)) next.push(e); // new elements (ids are repaired by the sanitiser)
            f.elements = next;
            api.applyFrame(f, 'Edit selection JSON');
          }
          dirty = false; refresh(true);
          FT.ui.toast('JSON applied (Undo reverts it in one step)');
        } catch (e) { setStatus('✖ ' + e.message, 'bad'); FT.ui.error(e); }
      }

      /* ---- editing niceties ---- */
      area.addEventListener('input', () => { dirty = area.value !== lastText; validate(); });
      area.addEventListener('scroll', () => { gutter.scrollTop = area.scrollTop; });
      area.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); apply(); return; }
        if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) { // Tab types two spaces (Esc then Tab leaves the box, for keyboard users)
          if (e.shiftKey) return;
          e.preventDefault();
          const s = area.selectionStart, t = area.selectionEnd;
          area.setRangeText('  ', s, t, 'end'); area.dispatchEvent(new Event('input'));
        }
        if (e.key === 'Escape') { e.stopPropagation(); area.blur(); }
      });
      // drag to resize
      grip.addEventListener('pointerdown', (e) => {
        e.preventDefault(); grip.setPointerCapture(e.pointerId);
        const y0 = e.clientY, h0 = el.offsetHeight;
        const mv = (ev) => { el.style.height = FT.clamp(h0 + (y0 - ev.clientY), 120, Math.round(window.innerHeight * 0.8)) + 'px'; };
        const up = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); pref.height = el.offsetHeight; savePref(pref); };
        grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up);
      });

      function toggle(open) {
        const want = open === undefined ? el.hidden : !!open;
        el.hidden = !want; pref.open = want; savePref(pref);
        if (want) { dirty = false; refresh(true); area.focus(); } else if (api.onClose) api.onClose();
        window.dispatchEvent(new Event('resize')); // the canvas re-fits to the smaller space
      }
      return { el, refresh: refreshSoon, toggle, isOpen: () => !el.hidden, get dirty() { return dirty; }, get scope() { return scope; }, _area: area };
    },
  };
})(globalThis);
