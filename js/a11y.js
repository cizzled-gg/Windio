/* Feature Tracker — accessibility helpers: display preferences (text size, high contrast, reduced motion), screen-reader announcements,
 * automatic labels for icon-only buttons, the keyboard-shortcuts dialog. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT, h = FT.h;
  const KEY = 'ft.a11y';
  const TEXT = [['normal', 'Normal'], ['large', 'Large (125%)'], ['xlarge', 'Extra large (150%)']];
  const defaults = { text: 'normal', contrast: false, motion: false, theme: 'system' };
  const THEMES = [['system', 'Match my system'], ['light', 'Light'], ['dark', 'Dark']];

  const load = () => { try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { return Object.assign({}, defaults); } };
  let prefs = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* not persisted */ } };
  const apply = () => {
    const r = document.documentElement;
    if (prefs.text !== 'normal') r.dataset.text = prefs.text; else delete r.dataset.text;
    if (prefs.contrast) r.dataset.contrast = 'high'; else delete r.dataset.contrast;
    if (prefs.motion) r.dataset.motion = 'reduce'; else delete r.dataset.motion;
    if (prefs.theme === 'light' || prefs.theme === 'dark') r.dataset.theme = prefs.theme; else delete r.dataset.theme;
  };

  const A = (FT.a11y = {
    TEXT,
    get prefs() { return Object.assign({}, prefs); },
    set(key, value) { prefs[key] = value; save(); apply(); },
    /** Polite screen-reader announcement (nothing visible changes). */
    say(msg) {
      let live = document.getElementById('ft-live');
      if (!live) { live = h('div', { id: 'ft-live', class: 'sr-only', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }); document.body.appendChild(live); }
      live.textContent = '';
      clearTimeout(A._t);
      A._t = setTimeout(() => { live.textContent = String(msg); }, 30); // a short gap makes repeated identical messages be read again
    },
    /** Menu entries for the View menu. */
    menuItems() {
      const next = () => { const i = TEXT.findIndex((t) => t[0] === prefs.text); return TEXT[(i + 1) % TEXT.length]; };
      return [
        { label: `Text size: ${(TEXT.find((t) => t[0] === prefs.text) || TEXT[0])[1]} — click to change`, onClick: () => { const n = next(); A.set('text', n[0]); FT.ui.toast('Text size: ' + n[1]); A.say('Text size ' + n[1]); } },
        { label: `Theme: ${(THEMES.find((t) => t[0] === prefs.theme) || THEMES[0])[1]} — click to change`, onClick: () => { const i = THEMES.findIndex((t) => t[0] === prefs.theme); const n = THEMES[(i + 1) % THEMES.length]; A.set('theme', n[0]); FT.ui.toast('Theme: ' + n[1]); A.say('Theme ' + n[1]); } },
        { label: (prefs.contrast ? '✓ ' : '') + 'High contrast', onClick: () => { A.set('contrast', !prefs.contrast); FT.ui.toast(prefs.contrast ? 'High contrast on' : 'High contrast off'); } },
        { label: (prefs.motion ? '✓ ' : '') + 'Reduce motion in the app', onClick: () => { A.set('motion', !prefs.motion); FT.ui.toast(prefs.motion ? 'Reduced motion on' : 'Reduced motion off'); } },
        { label: 'Keyboard shortcuts…', hint: '?', onClick: () => A.shortcuts() },
      ];
    },
    SHORTCUTS: [
      ['Everywhere', [['?  or  F1', 'Show this list'], ['Esc', 'Close a dialog, menu or the slideshow'], ['Tab / Shift+Tab', 'Move between buttons and fields'], ['Ctrl+O', 'Open a project (on the home screens)']]],
      ['Editor', [
        ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+S', 'Save now'], ['Ctrl+A', 'Select every unlocked element'], ['Ctrl+C / X / V', 'Copy / cut / paste (works between frames)'],
        ['Ctrl+D', 'Duplicate'], ['Del', 'Delete the selection'], ['Arrow keys', 'Nudge 1 px  (Shift = 10 px)'], ['Ctrl+L / Ctrl+Shift+L', 'Lock / unlock everything'], ['Esc', 'Clear the selection']]],
      ['Elements list (Tab into it)', [
        ['↑ / ↓', 'Move to the previous / next element and select it'], ['Shift+↑ / ↓', 'Extend the selection'], ['Space', 'Add / remove the focused element from the selection'],
        ['Home / End', 'First / last element'], ['Enter or F2', 'Edit the name of the focused element'], ['L', 'Lock / unlock the focused element']]],
      ['Slideshow', [['→ or Space', 'Next step, then next frame'], ['←', 'Previous frame'], ['PageUp / PageDown', 'Previous / next frame'], ['Tab, Enter', 'Reach and use elements that have controls or links'], ['Esc', 'Stop']]],
    ],
    shortcuts() {
      return FT.ui.modal({
        title: 'Keyboard shortcuts', width: 560,
        body: h('div', { class: 'kbd-help' }, A.SHORTCUTS.map(([sec, rows]) => h('section', {}, h('h3', {}, sec),
          h('dl', {}, rows.map(([k, d]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, d)]))))),
        buttons: [{ label: 'Close', kind: 'primary', value: null }],
      });
    },
    init() {
      apply();
      // Skip link for keyboard users.
      if (!document.querySelector('.skip-link')) {
        const sk = h('a', { class: 'skip-link', href: '#main' }, 'Skip to content');
        sk.addEventListener('click', (e) => { e.preventDefault(); const m = document.getElementById('main'); if (m) { m.tabIndex = -1; m.focus(); } });
        document.body.prepend(sk);
      }
      // Icon-only buttons (✕, ↑, ⋮ …) get their tooltip as the accessible name.
      const label = (root) => {
        const list = root.nodeType === 1 ? [root, ...root.querySelectorAll('button[title],[role=button][title],a[title]')] : [];
        for (const n of list) {
          if (!n.matches || !n.matches('button[title],[role=button][title],a[title]') || n.hasAttribute('aria-label')) continue;
          if (!/[A-Za-z]{3}/.test(n.textContent || '')) n.setAttribute('aria-label', n.getAttribute('title'));
        }
      };
      label(document.body);
      new MutationObserver((muts) => { for (const m of muts) m.addedNodes.forEach((n) => { if (n.nodeType === 1) label(n); }); }).observe(document.body, { childList: true, subtree: true });
      // "?" / F1 opens the shortcut list (not while typing, and not while a dialog is already open)
      document.addEventListener('keydown', (e) => {
        const typing = /INPUT|TEXTAREA|SELECT/.test((e.target || {}).tagName || '') || (e.target && e.target.isContentEditable);
        if (document.querySelector('.modal-back') || document.querySelector('.pl')) return;
        if (e.key === 'F1' || (e.key === '?' && !typing && !e.ctrlKey && !e.metaKey)) { e.preventDefault(); A.shortcuts(); }
      });
    },
  });
})(globalThis);
