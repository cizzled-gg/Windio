/* Feature Tracker — standalone: export a scope as ONE self-contained slideshow HTML. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const M = () => FT.model;

  const SCRIPTS = ['core.js', 'ui.js', 'render.js', 'player.js'];

  const safeScript = (s) => s.replace(/<\/(script)/gi, '<\\/$1');
  const safeJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

  async function source(name) {
    const tag = [...document.scripts].find((s) => s.src && s.src.endsWith('/js/' + name));
    if (!tag) throw new Error('Cannot find ' + name);
    let res;
    try { res = await fetch(tag.src); } catch (e) { res = null; }
    if (!res || !res.ok) throw new Error('Cannot read app source. Start the app with run.bat (a local web server) to export a slideshow.');
    return res.text();
  }
  async function stylesheet() {
    const link = document.querySelector('link[rel=stylesheet][href*="styles.css"]');
    let res = null;
    try { res = await fetch(link.href); } catch (e) { res = null; }
    if (!res || !res.ok) throw new Error('Cannot read app source. Start the app with run.bat (a local web server) to export a slideshow.');
    return res.text();
  }

  /** Frames to include: the scope plus everything reachable through "Go to frame" actions. */
  async function collect(scope) {
    const order = M().framesIn(scope.kind, scope.ids || []);
    if (!order.length) throw new Error('Nothing to export: the selection has no frames.');
    const frames = {};
    const queue = order.slice();
    while (queue.length) {
      const id = queue.shift();
      if (frames[id] || !M().frameName(id)) continue;
      const fr = await M().getFrame(id);
      frames[id] = fr;
      const visit = (actions) => (actions || []).forEach((a) => { if (a.type === 'gotoFrame' && a.frameId && !frames[a.frameId]) queue.push(a.frameId); });
      (fr.events || []).forEach((e) => visit(e.actions));
      (fr.timers || []).forEach((t) => visit(t.actions));
      fr.elements.forEach((el) => ((el.controls && el.controls.events) || []).forEach((e) => visit(e.actions)));
    }
    return { order, frames };
  }

  async function build(scope) {
    await M().flush();
    const { order, frames } = await collect(scope);
    const labels = {}, names = {}, assets = {};
    for (const id of Object.keys(frames)) { labels[id] = M().frameLabel(id); names[id] = M().frameName(id); }
    for (const fr of Object.values(frames)) {
      if (fr.canvas && fr.canvas.bgImage && !assets[fr.canvas.bgImage]) { const blob = await FT.store.readBlob(fr.canvas.bgImage); if (blob) assets[fr.canvas.bgImage] = await toDataUrl(blob); }
      for (const el of fr.elements) {
        for (const p of [el.visual && el.visual.image, el.visual && el.visual.fillImage]) {
          if (p && !assets[p]) {
            const blob = await FT.store.readBlob(p);
            if (blob) assets[p] = await toDataUrl(blob);
          }
        }
      }
    }
    const [css, ...code] = await Promise.all([stylesheet(), ...SCRIPTS.map(source)]);
    const title = M().project().title;
    const bundle = { title, order, frames, labels, names, assets, variables: M().variables(), built: FT.now(), appVersion: FT.VERSION };
    const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${FT.esc(title)} — slideshow</title>
<style>${css}
.sa-land{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;gap:14px;text-align:center}
.sa-land h1{font-size:34px}.sa-land p{color:var(--muted);margin:0}
</style></head><body>
<div id="app"><main id="main"></main></div>
<script type="application/json" id="ft-bundle">${safeJson(bundle)}</script>
${code.map((c) => `<script>${safeScript(c)}</script>`).join('\n')}
<script>
(function () {
  var B = JSON.parse(document.getElementById('ft-bundle').textContent);
  FT.store = { assetUrl: function (p) { return B.assets[p] ? Promise.resolve(B.assets[p]) : Promise.reject(new Error('Missing asset')); } };
  FT.model = {
    flush: function () { return Promise.resolve(); },
    variables: function () { return B.variables || []; },
    getFrame: function (id) { return B.frames[id] ? Promise.resolve(B.frames[id]) : Promise.reject(new Error('Frame not in this export')); },
    frameName: function (id) { return B.names[id] || null; },
    frameLabel: function (id) { return B.labels[id] || null; }
  };
  FT.ui.toast = function () {}; FT.ui.error = function (e) { console.error(e); };
  var h = FT.h, main = document.getElementById('main');
  function landing() {
    main.replaceChildren(h('div', { class: 'sa-land' },
      h('h1', {}, B.title),
      h('p', {}, B.order.length + (B.order.length === 1 ? ' frame' : ' frames') + ' · planning slideshow (Feature Tracker ' + B.appVersion + ')'),
      h('button', { class: 'btn primary big', onClick: start }, '▶ Play slideshow')));
  }
  function start() { FT.player.open({ frameIds: B.order, onClose: landing }); }
  landing();
})();
</script></body></html>`;
    return { html, frames: order.length, bytes: html.length };
  }

  FT.standalone = { build };
})(globalThis);
