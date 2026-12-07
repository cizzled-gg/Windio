/* Feature Tracker — ui: DOM helper, toast, modal, form, confirm, menu, reorder. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT;

  const h = (FT.h = function (tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k in el) { try { el[k] = v; } catch (e) { el.setAttribute(k, v); } }
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (k) => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) k.forEach(add);
      else el.appendChild(k.nodeType ? k : document.createTextNode(String(k)));
    };
    kids.forEach(add);
    return el;
  });

  const ui = (FT.ui = {});

  /* ---- toast ---- */
  ui.toast = (msg, kind) => {
    let host = document.getElementById('toasts');
    if (!host) { host = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(host); }
    const t = h('div', { class: 'toast ' + (kind || ''), role: kind === 'error' ? 'alert' : null }, msg);
    host.appendChild(t);
    setTimeout(() => t.classList.add('out'), kind === 'error' ? 6000 : 2600);
    setTimeout(() => t.remove(), kind === 'error' ? 6400 : 3000);
  };
  ui.error = (e) => { console.error(e); ui.toast((e && e.message) || String(e), 'error'); };

  /* ---- modal ---- */
  const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  let modalSeq = 0;
  ui.modal = ({ title, body, buttons, width, className, onReady }) =>
    new Promise((resolve) => {
      const opener = document.activeElement;
      const tid = 'modal-title-' + (++modalSeq);
      const back = h('div', { class: 'modal-back' });
      const box = h('div', { class: 'modal ' + (className || ''), style: width ? { width } : null, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': tid });
      const close = (v) => {
        document.removeEventListener('keydown', onKey, true); back.remove(); resolve(v);
        // give focus back to whatever opened the dialog, so keyboard users do not lose their place
        if (opener && opener !== document.body && opener.isConnected && opener.focus) { try { opener.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); close(undefined); return; }
        if (e.key !== 'Tab') return;
        // keep Tab inside the dialog
        const f = [...box.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
        if (!f.length) { e.preventDefault(); return; }
        const first = f[0], last = f[f.length - 1], at = document.activeElement;
        if (!box.contains(at)) { e.preventDefault(); first.focus(); }
        else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
      };
      document.addEventListener('keydown', onKey, true);
      box.append(
        h('header', {}, h('h2', { id: tid }, title || ''), h('button', { class: 'x', title: 'Close (Esc)', 'aria-label': 'Close', onClick: () => close(undefined) }, '×')),
        h('div', { class: 'modal-body' }, body),
        h('footer', {}, (buttons || []).map((b) =>
          h('button', { class: 'btn ' + (b.kind || '') + (b.kind === 'danger' ? '' : ''), onClick: () => { if (!b.validate || b.validate()) close(b.value); } }, b.label)))
      );
      back.appendChild(box);
      back.addEventListener('mousedown', (e) => { if (e.target === back) close(undefined); });
      document.body.appendChild(back);
      // First focus: a text field if there is one; otherwise the safe button (never a destructive one), so Enter confirms harmlessly.
      const first = box.querySelector('.modal-body input,.modal-body textarea,.modal-body select');
      const foot = [...box.querySelectorAll('footer .btn')];
      const safe = foot.find((b) => b.classList.contains('primary')) || foot.find((b) => !b.classList.contains('danger')) || foot[0];
      const target = first || safe;
      if (target) { target.focus(); if (first && first.select) first.select(); }
      if (onReady) onReady(close);
    });

  ui.confirm = async ({ title, message, ok, danger }) => {
    const r = await ui.modal({
      title: title || 'Please confirm', body: h('p', { class: 'confirm-msg' }, message),
      buttons: [{ label: 'Cancel', value: false }, { label: ok || 'OK', kind: danger ? 'danger' : 'primary', value: true }],
    });
    return r === true;
  };

  ui.form = ({ title, intro, fields, ok }) => {
    const inputs = {};
    const rows = fields.map((fd) => {
      let input;
      if (fd.type === 'textarea') input = h('textarea', { rows: fd.rows || 3, value: fd.value || '', placeholder: fd.placeholder || '' });
      else if (fd.type === 'select') input = h('select', {}, fd.options.map((o) => h('option', { value: o, selected: o === fd.value }, o)));
      else input = h('input', { type: 'text', value: fd.value || '', placeholder: fd.placeholder || '' });
      inputs[fd.key] = input;
      return h('label', { class: 'field' }, h('span', {}, fd.label), input);
    });
    const body = h('div', { class: 'form' }, intro ? h('p', { class: 'muted' }, intro) : null, rows);
    const validate = () => {
      for (const fd of fields) if (fd.required && !inputs[fd.key].value.trim()) { inputs[fd.key].focus(); ui.toast(`${fd.label} is required`, 'error'); return false; }
      return true;
    };
    body.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); body.closest('.modal').querySelector('.btn.primary').click(); }
    });
    return ui.modal({
      title, body,
      buttons: [{ label: 'Cancel', value: null }, { label: ok || 'Save', kind: 'primary', value: 'ok', validate }],
    }).then((r) => {
      if (r !== 'ok') return null;
      const out = {};
      for (const fd of fields) out[fd.key] = inputs[fd.key].value;
      return out;
    });
  };

  /* ---- popup menu ---- */
  let openMenu = null;
  ui.closeMenu = (refocus) => {
    if (!openMenu) return;
    const a = openMenu._anchor; openMenu.remove(); openMenu = null;
    if (a && a.setAttribute) a.setAttribute('aria-expanded', 'false');
    if (refocus && a && a.isConnected && a.focus) a.focus({ preventScroll: true });
  };
  ui.menu = (anchor, items, opts) => {
    ui.closeMenu();
    const m = h('div', { class: 'menu', role: 'menu' });
    items.forEach((it) => {
      if (!it) return;
      if (it === '-') return m.appendChild(h('div', { class: 'sep', role: 'separator' }));
      m.appendChild(h('button', {
        class: 'mi ' + (it.danger ? 'danger' : ''), disabled: !!it.disabled, role: 'menuitem', tabindex: '-1',
        onClick: () => { ui.closeMenu(); it.onClick && it.onClick(); },
      }, it.label, it.hint ? h('span', { class: 'hint' }, it.hint) : null));
    });
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    const mw = m.offsetWidth, mh = m.offsetHeight;
    let left = (opts && opts.alignRight) ? r.right - mw : r.left;
    left = FT.clamp(left, 4, window.innerWidth - mw - 4);
    let top = r.bottom + 4;
    if (top + mh > window.innerHeight - 4) top = Math.max(4, r.top - mh - 4);
    m.style.left = left + 'px'; m.style.top = top + 'px';
    openMenu = m;
    if (anchor.setAttribute) { anchor.setAttribute('aria-haspopup', 'menu'); anchor.setAttribute('aria-expanded', 'true'); }
    m._anchor = anchor;
    // keyboard: ↑ ↓ Home End move, Enter/Space choose, Esc closes and returns to the button, Tab closes
    const items$ = () => [...m.querySelectorAll('.mi:not(:disabled)')];
    m.addEventListener('keydown', (e) => {
      const list = items$(); if (!list.length) return;
      const i = list.indexOf(document.activeElement);
      let to = null;
      if (e.key === 'ArrowDown') to = list[(i + 1) % list.length];
      else if (e.key === 'ArrowUp') to = list[(i - 1 + list.length) % list.length];
      else if (e.key === 'Home') to = list[0];
      else if (e.key === 'End') to = list[list.length - 1];
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ui.closeMenu(true); return; }
      else if (e.key === 'Tab') { ui.closeMenu(true); return; }
      if (to) { e.preventDefault(); e.stopPropagation(); to.focus(); }
    });
    const firstItem = items$()[0];
    if (firstItem) firstItem.focus({ preventScroll: true });
    setTimeout(() => {
      const off = (e) => { if (!m.contains(e.target)) { ui.closeMenu(); document.removeEventListener('mousedown', off, true); } };
      document.addEventListener('mousedown', off, true);
    }, 0);
  };

  /* ---- reorder dialog ---- */
  ui.reorder = ({ title, items }) => {
    let list = items.slice();
    const box = h('div', { class: 'reorder' });
    const draw = () => {
      box.replaceChildren(...list.map((it, i) => h('div', { class: 'ro-row' },
        h('span', { class: 'ro-n' }, String(i + 1)),
        h('span', { class: 'ro-l' }, it.label),
        h('button', { class: 'btn small', disabled: i === 0, onClick: () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); } }, '↑'),
        h('button', { class: 'btn small', disabled: i === list.length - 1, onClick: () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); } }, '↓'))));
    };
    draw();
    return ui.modal({ title, body: box, buttons: [{ label: 'Cancel', value: null }, { label: 'Save order', kind: 'primary', value: 'ok' }] })
      .then((r) => (r === 'ok' ? list.map((x) => x.id) : null));
  };

  /* ---- misc ---- */
  ui.download = (filename, text, mime) => {
    const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: mime || 'text/markdown' })), download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  ui.copy = async (text) => {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; }
  };
})(globalThis);
