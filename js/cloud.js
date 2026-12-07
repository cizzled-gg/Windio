/* Feature Tracker — optional cloud client. Talks to cloud/worker.js (Cloudflare Worker + KV). Nothing here runs unless an endpoint is set.
 * No accounts: backup is found by the hash of a secret code you keep; shares are unlisted links; public submissions are reviewed. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT, h = FT.h, ui = FT.ui, M = () => FT.model;
  const KEY = 'ft.cloud';
  let defaultEndpoint = ''; // from config.json on the host (so visitors of a hosted copy need not type the address)
  const load = () => { let c; try { c = Object.assign({ endpoint: '', code: '' }, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { c = { endpoint: '', code: '' }; } if (!c.endpoint && defaultEndpoint) c.endpoint = defaultEndpoint; return c; };
  const save = (c) => { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (e) { /* not remembered */ } };
  const clean = (u) => String(u || '').trim().replace(/\/+$/, '');
  const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789';

  const C = (FT.cloud = {
    get cfg() { return load(); },
    async loadDefaults() { try { const r = await fetch('config.json', { cache: 'no-cache' }); if (r.ok) { const j = await r.json(); if (j && /^https?:\/\//i.test(j.cloudEndpoint || '')) defaultEndpoint = clean(j.cloudEndpoint); } } catch (e) { /* no config: cloud stays off */ } },
    configured: () => /^https?:\/\//i.test(load().endpoint),
    set(c) { const n = Object.assign(load(), c); n.endpoint = clean(n.endpoint); n.code = String(n.code || '').trim(); save(n); return n; },
    /** A random secret code, 20 letters/digits (about 100 bits) written in groups of five. */
    newCode() { const a = new Uint8Array(20); crypto.getRandomValues(a); return [...a].map((x) => ALPHA[x % ALPHA.length]).join('').replace(/(.{5})(?=.)/g, '$1-'); },
    async hash(code) {
      const norm = String(code).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (norm.length < 12) throw new Error('The backup code is too short (use “Make a code”).');
      const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('feature-tracker:' + norm));
      return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
    },
    async call(path, opts) {
      const c = load(); if (!C.configured()) throw new Error('No cloud address is set yet (File ▸ Cloud backup & sharing).');
      let r;
      try { r = await fetch(c.endpoint + path, Object.assign({ credentials: 'omit' }, opts)); } catch (e) { throw new Error('Could not reach the cloud address (offline, wrong address, or it blocks this page).'); }
      let body = null; const text = await r.text();
      try { body = JSON.parse(text); } catch (e) { /* not JSON */ }
      if (!r.ok) throw new Error((body && body.error) || `The cloud answered ${r.status}.`);
      return body;
    },
    async currentBundle() {
      if (!M().isOpen()) throw new Error('Open a project first.');
      await M().flush(); await FT.store.idle();
      return FT.bundle.pack(FT.store.getRoot());
    },
    async backup() { const c = load(); const b = await C.currentBundle(); const r = await C.call('/backup/' + (await C.hash(c.code)), { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return r; },
    async restore() { const c = load(); const b = await C.call('/backup/' + (await C.hash(c.code))); return FT.web.openBundle(b, { source: null }); },
    async share() {
      const b = await C.currentBundle();
      const r = await C.call('/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      const base = location.origin + location.pathname.replace(/[^/]*$/, '') + 'index.html';
      return { id: r.id, days: r.expiresInDays, link: `${base}?open=${encodeURIComponent(load().endpoint + '/share/' + r.id)}` };
    },
    async submit(meta) { const b = await C.currentBundle(); return C.call('/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bundle: b, meta }) }); },
    async gallery() { const r = await C.call('/gallery'); return (r.items || []).map((x) => ({ id: x.id, title: x.title, description: x.description, tags: x.tags, author: x.author, url: load().endpoint + '/gallery/' + x.id })); },

    /* ---------- the dialog ---------- */
    dialog() {
      const c = load(), open = M().isOpen();
      const ep = h('input', { type: 'text', value: c.endpoint, placeholder: 'https://feature-tracker.<you>.workers.dev', 'aria-label': 'Cloud address' });
      const code = h('input', { type: 'text', value: c.code, placeholder: 'your secret backup code', 'aria-label': 'Backup code', autocomplete: 'off', spellcheck: false });
      const out = h('div', { class: 'cloud-out', role: 'status' });
      const say = (n) => out.replaceChildren(n);
      const run = (label, fn) => async () => {
        C.set({ endpoint: ep.value, code: code.value });
        say(h('span', { class: 'muted' }, label + '…'));
        try { say(await fn()); } catch (e) { say(h('span', { class: 'warn' }, e.message)); }
      };
      const mk = (label, title, fn, kind) => h('button', { class: 'btn' + (kind ? ' ' + kind : ''), title, disabled: !open && label !== 'Get my backup', onClick: run(label, fn) }, label);
      let closeDlg = () => {};
      ui.modal({
        title: 'Cloud backup & sharing (optional)', width: 640, onReady: (c) => { closeDlg = c; },
        body: h('div', { class: 'form cloud' },
          h('p', { class: 'muted' }, 'Everything works without this. If you run the small free Cloudflare Worker from the cloud/ folder, you can keep an off-site backup, send people a link, and suggest projects for the public gallery. There are no accounts: your backup is found by a secret code that only you know.'),
          h('label', {}, h('span', {}, 'Cloud address'), ep),
          h('label', {}, h('span', {}, 'Backup code'), h('span', { class: 'row' }, code, h('button', { class: 'btn small', onClick: () => { code.value = C.newCode(); } }, 'Make a code'))),
          h('p', { class: 'small muted' }, 'Write the code down somewhere safe. Anyone with it can read your backup; nobody (including the server owner) can recover it for you.'),
          h('div', { class: 'cloud-actions' },
            mk('Back up now', 'Upload this project to your backup', async () => { const r = await C.backup(); return h('span', {}, '✔ Backed up at ' + new Date(r.at).toLocaleTimeString()); }, 'primary'),
            mk('Get my backup', 'Download the project saved under this code and open it as a browser project', async () => { await C.restore(); closeDlg(null); return h('span', {}, '✔ Restored as a new browser project.'); }),
            mk('Make a share link', 'An unlisted link anyone can open; works for 90 days', async () => {
              const r = await C.share(); const inp = h('input', { type: 'text', readonly: true, value: r.link, 'aria-label': 'Share link' }); setTimeout(() => inp.select(), 0);
              return h('div', {}, h('div', {}, `✔ Link ready (valid ${r.days} days). Whoever opens it gets their own copy; your project is not changed.`), inp,
                h('button', { class: 'btn small', onClick: async () => { try { await navigator.clipboard.writeText(r.link); ui.toast('Link copied'); } catch (e) { inp.select(); } } }, 'Copy'));
            }),
            mk('Suggest for the public gallery…', 'Send a copy to the review queue', async () => {
              const m = await ui.form({ title: 'Suggest for the public gallery', intro: 'A copy goes to a review queue. It becomes public only after someone approves it. Do not include passwords, keys or personal data.', fields: [
                { key: 'title', label: 'Title', value: M().project().title, required: true }, { key: 'description', label: 'One-line description', value: '' }, { key: 'tags', label: 'Tags (comma separated)', value: '' }, { key: 'author', label: 'Name to show (optional)', value: '' }], ok: 'Send for review' });
              if (!m) return h('span', { class: 'muted' }, 'Cancelled.');
              const r = await C.submit({ title: m.title, description: m.description, tags: String(m.tags).split(',').map((t) => t.trim()).filter(Boolean), author: m.author });
              return h('span', {}, '✔ ' + r.message);
            })),
          out),
        buttons: [{ label: 'Close', kind: 'primary', value: null }],
      });
    },
  });
})(globalThis);
