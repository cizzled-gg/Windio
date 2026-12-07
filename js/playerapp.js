/* Feature Tracker — player.html: open a project folder (read-only) and play it. Nothing here can change the project. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const h = FT.h;
  const M = () => FT.model;
  const ui = FT.ui;
  const main = () => document.getElementById('main');
  const mount = (...n) => main().replaceChildren(...n);

  function landing() {
    mount(h('div', { class: 'home' },
      h('h1', {}, 'Feature Tracker Player'),
      h('p', { class: 'tag' }, 'Open a project folder and play it. This page only reads your project; it never changes it.'),
      FT.store.supported() ? null : h('div', { class: 'warn' }, 'This browser cannot open folders. Use Chrome or Edge on Windows 11.'),
      h('div', { class: 'big-actions' },
        h('button', { class: 'btn primary big', onClick: () => openFolder().catch(ui.error) }, 'Open project folder…'),
        h('a', { class: 'btn big', href: 'index.html' }, 'Open the editor')),
      h('p', { class: 'muted small' }, 'Tip: the project folder is the one that contains project.json.')));
  }

  async function openFolder() {
    const handle = await FT.store.pickFolder('read');
    if (!handle) return;
    await M().open(handle, { readOnly: true });
    overview();
    const probs = M().problems();
    if (probs.length) ui.toast(`Opened with ${probs.length} problem(s): ${probs[0]}`, 'error');
  }

  function playScope(kind, ids, startId) {
    const frameIds = M().framesIn(kind, ids);
    FT.player.open({ frameIds, startId, onClose: overview });
  }

  function overview() {
    const p = M().project();
    const counts = M().projectCounts();
    const blocks = M().listBlocks(false);
    const body = blocks.length ? blocks.map((b) => {
      const seqs = M().listSeqs(b.id, false);
      return h('section', { class: 'pl-block' },
        h('div', { class: 'pl-row' }, h('h3', {}, b.name), h('div', { class: 'grow' }),
          h('button', { class: 'btn small', onClick: () => playScope('block', [b.id]) }, '▶ Play block')),
        b.description ? h('p', { class: 'desc' }, b.description) : null,
        seqs.length ? seqs.map((s) => {
          const frames = M().listFrames(s.id, false);
          return h('div', { class: 'pl-seq' },
            h('div', { class: 'pl-row' }, h('b', {}, s.name), h('span', { class: 'grey' }, FT.plural(frames.length, 'frame')), h('div', { class: 'grow' }),
              h('button', { class: 'btn small', disabled: !frames.length, onClick: () => playScope('sequence', [s.id]) }, '▶ Play')),
            frames.length ? h('div', { class: 'pl-frames' }, frames.map((f, i) => h('button', { class: 'btn tiny', title: 'Play from this frame', onClick: () => playScope('sequence', [s.id], f.id) }, `${i + 1}. ${f.name}`))) : null);
        }) : h('p', { class: 'muted small' }, 'No sequences.'));
    }) : [h('div', { class: 'empty-big' }, h('p', {}, 'This project has no blocks yet.'))];
    mount(h('div', { class: 'page' },
      h('header', { class: 'page-h' },
        h('div', {}, h('h1', {}, p.title, h('span', { class: 'chip' }, p.type)), p.description ? h('p', { class: 'desc' }, p.description) : null,
          h('div', { class: 'grey' }, `${FT.plural(counts.blocks, 'block')} · ${FT.plural(counts.frames, 'frame')} · folder “${FT.store.rootName}” (read-only)`)),
        h('div', { class: 'tr' }, h('a', { class: 'btn', href: 'index.html' }, 'Open the editor'))),
      h('div', { class: 'toolbar' },
        h('button', { class: 'btn primary', disabled: !counts.frames, onClick: () => playScope('project', []) }, '▶ Play whole project'),
        h('button', { class: 'btn', onClick: () => openFolder().catch(ui.error) }, 'Open another project…'),
        h('button', { class: 'btn', onClick: () => { M().close(); landing(); } }, 'Close project')),
      body));
    document.title = p.title + ' — Feature Tracker Player';
  }

  FT.playerApp = {
    init() {
      window.addEventListener('unhandledrejection', (e) => ui.error(e.reason));
      landing();
    },
  };
})(globalThis);
