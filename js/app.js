/* Feature Tracker — app: menu bar, routing, new/open project flows. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const h = FT.h;
  const M = () => FT.model;
  const ui = FT.ui;

  const app = (FT.app = { state: { view: 'home', params: {} } });

  app.go = function (view, params) {
    ui.closeMenu();
    app.state = { view, params: params || {} };
    const fn = FT.views[view];
    document.title = (M().isOpen() ? M().project().title + ' — ' : '') + 'Feature Tracker';
    updateMenu();
    Promise.resolve(fn(params || {})).catch(ui.error);
  };

  async function afterOpen(handle) {
    if (!FT.memfs.isMem(handle)) FT.store.addRecent(handle, M().project().title);
    FT.web.leave(); // a folder project is open now, not a browser workspace
    app.go('project');
    const probs = M().problems();
    if (probs.length) ui.toast(`Opened with ${probs.length} problem(s): ${probs[0]}`, 'error');
  }

  /** Open a folder; if another live window has it, ask before taking it over. Returns false if the user backed out. */
  async function openGuarded(handle) {
    try { await M().open(handle); return true; } catch (e) {
      if (e.code !== 'LOCKED') throw e;
      const secs = Math.max(1, Math.round((Date.now() - (Number(e.lock.beat) || 0)) / 1000));
      const ok = await ui.confirm({
        title: 'Project is open in another window',
        message: `“${handle.name}” looks open in another window or tab (active ${secs} s ago). Using it in two places can overwrite changes. If you take it over, the other window stops saving. Take it over?`,
        ok: 'Take it over', danger: true,
      });
      if (!ok) return false;
      await M().open(handle, { force: true });
      return true;
    }
  }
  app.openProject = async function () {
    if (FT.web.limited()) return FT.web.pickFile();
    if (M().isOpen()) await M().flush();
    const pf = await FT.store.getProjectsFolder();
    if (pf) return openFromProjectsFolder(pf);
    return app.openElsewhere();
  };
  /** The classic way: pick any folder (the picker starts where the last project was). */
  app.openElsewhere = async function () {
    if (M().isOpen()) await M().flush();
    const last = (await FT.store.getRecents())[0];
    const handle = await FT.store.pickFolder('readwrite', { startIn: last && last.handle });
    if (!handle) return;
    if (!(await openGuarded(handle))) return;
    await afterOpen(handle);
  };
  /** Lists the projects inside the Projects folder (no system picker) and opens the chosen one. */
  async function openFromProjectsFolder(pf) {
    if (!(await FT.store.ensurePermission(pf))) { ui.toast(`Permission to “${pf.name}” was denied.`, 'error'); return; }
    let list;
    try { list = await FT.store.listProjectsIn(pf); } catch (e) { ui.toast(`Cannot read “${pf.name}”: ${e.message}`, 'error'); return app.chooseProjectsFolder(); }
    let pick = null;
    const r = await ui.modal({
      title: `Open a project from “${pf.name}”`, width: 560,
      onReady: (close) => { pick = close; },
      body: h('div', {},
        list.length ? h('div', { class: 'pf-list' }, list.map((p) => h('button', { class: 'pf-item', onClick: () => pick({ open: p.handle }) },
          h('b', {}, p.title), h('span', { class: 'grey' }, p.name === p.title ? '' : `  folder: ${p.name}`))))
          : h('p', { class: 'muted' }, 'No projects in this folder yet. Use “New Project…” to make one here, or browse for a project somewhere else.'),
        h('p', { class: 'small muted' }, 'Projects folder: ' + pf.name)),
      buttons: [{ label: 'Cancel', value: null }, { label: 'Change projects folder…', value: 'change' }, { label: 'Browse elsewhere…', kind: 'primary', value: 'browse' }],
    });
    if (!r) return;
    if (r === 'change') return app.chooseProjectsFolder();
    if (r === 'browse') return app.openElsewhere();
    if (!(await openGuarded(r.open))) return;
    await afterOpen(r.open);
  }
  /** Choose (or change) the default folder that holds every project. */
  app.chooseProjectsFolder = async function () {
    const cur = await FT.store.getProjectsFolder();
    const h0 = await FT.store.pickFolder('readwrite', { id: 'ft-projects-root', startIn: cur || undefined });
    if (!h0) return null;
    const ok = await FT.store.setProjectsFolder(h0);
    await FT.store.requestPersistence();
    ui.toast(ok ? `Projects folder: ${h0.name}` : `Projects folder: ${h0.name} (this browser cannot remember it after you close the tab)`, ok ? '' : 'error');
    if (app.state.view === 'home') app.go('home');
    return h0;
  };
  app.clearProjectsFolder = async function () {
    await FT.store.setProjectsFolder(null);
    ui.toast('No default projects folder any more. Nothing was deleted.');
    if (app.state.view === 'home') app.go('home');
  };
  /** Home-screen helper: let the person grant access to the saved folder again (needs a click). */
  app.regrant = async function (handle) {
    if (!(await FT.store.ensurePermission(handle))) ui.toast('Permission was denied.', 'error');
    app.go('home');
  };
  /** Open an already-held folder handle (e.g. from the Projects folder list). */
  app.openHandle = async function (handle) {
    if (!(await FT.store.ensurePermission(handle))) { ui.toast('Permission to the folder was denied.', 'error'); return; }
    if (!(await openGuarded(handle))) return;
    await afterOpen(handle);
  };
  app.openRecent = async function (rec) {
    try {
      if (!(await FT.store.ensurePermission(rec.handle))) { ui.toast('Permission to the folder was denied.', 'error'); return; }
      if (!(await openGuarded(rec.handle))) return;
      await afterOpen(rec.handle);
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || /not found|could not be found|not a Feature Tracker project/i.test(e.message || ''))) {
        if (await ui.confirm({ title: 'Folder not found', message: `“${rec.title || rec.name}” was moved, renamed or deleted (or its project.json is gone), so it cannot be opened from the list. Remove it from Recent projects? Nothing on disk is touched.`, ok: 'Remove from list' })) { await FT.store.removeRecent(rec.key); app.go('home'); }
      } else ui.error(e);
    }
  };
  const projectInfoForm = (title) => ui.form({
    title: 'New project',
    fields: [
      { key: 'title', label: 'Title', value: title || '', required: true },
      { key: 'description', label: 'Description', type: 'textarea', value: '' },
      { key: 'type', label: 'Project type', type: 'select', options: FT.PROJECT_TYPES, value: FT.PROJECT_TYPES[0] },
    ],
    ok: 'Create project',
  });
  /** New project: inside the default Projects folder when one is set (no picker, a folder named after the title), otherwise pick a folder. */
  app.newProject = async function () {
    if (FT.web.limited()) return FT.web.newWorkspace();
    if (M().isOpen()) await M().flush();
    const pf = await FT.store.getProjectsFolder();
    if (!pf) return app.newProjectElsewhere();
    if (!(await FT.store.ensurePermission(pf))) { ui.toast(`Permission to “${pf.name}” was denied.`, 'error'); return; }
    const info = await projectInfoForm('');
    if (!info) return;
    const handle = await FT.store.makeProjectFolder(pf, info.title);
    await M().create(handle, info);
    await afterOpen(handle);
  };
  app.newProjectElsewhere = async function () {
    if (M().isOpen()) await M().flush();
    const handle = await FT.store.pickFolder();
    if (!handle) return;
    const entries = await FT.store.listRoot(handle);
    if (entries.some((e) => e.name === 'project.json')) {
      if (!(await ui.confirm({ title: 'Project already here', message: `“${handle.name}” already contains a Feature Tracker project. Open it instead?`, ok: 'Open it' }))) return;
      if (!(await openGuarded(handle))) return;
      return afterOpen(handle);
    }
    if (entries.length) {
      const ok = await ui.confirm({
        title: 'Folder is not empty',
        message: `“${handle.name}” already has ${FT.plural(entries.length, 'item')}. The new project will use this folder and add its own files (project.json, blocks/, assets/, exports/). Your existing files are left untouched. Use this folder anyway?`,
        ok: 'Use this folder', danger: true,
      });
      if (!ok) return;
    }
    const info = await projectInfoForm(handle.name);
    if (!info) return;
    await M().create(handle, info);
    await afterOpen(handle);
  };
  app.editProjectInfo = async function () {
    const p = M().project();
    const r = await ui.form({
      title: 'Project info',
      fields: [
        { key: 'title', label: 'Title', value: p.title, required: true },
        { key: 'description', label: 'Description', type: 'textarea', value: p.description },
        { key: 'type', label: 'Project type', type: 'select', options: FT.PROJECT_TYPES, value: p.type },
      ],
    });
    if (!r) return;
    await M().updateProject({ title: r.title.trim(), description: r.description, type: r.type });
    app.go('project');
  };
  app.closeProject = async function () {
    if (!(await FT.web.confirmLeave())) return;
    if (M().isOpen()) { await M().flush(); M().close(); }
    FT.web.leave();
    app.go('home');
  };

  /* ---------- menu bar ---------- */
  const fileBtn = h('button', { class: 'mb', onClick: (e) => openFileMenu(e.currentTarget) }, 'File');
  const viewBtn = h('button', { class: 'mb', title: 'Project menu', onClick: (e) => openViewMenu(e.currentTarget) }, 'Project');
  // Lite mode: switches off shadows, gradients, blur and transitions in the app's own interface (not in your designs).
  const liteGet = () => { try { return localStorage.getItem('ft.lite') === '1'; } catch (e) { return false; } };
  const liteApply = (on) => { if (on) document.documentElement.dataset.lite = '1'; else delete document.documentElement.dataset.lite; };
  const liteSet = (on) => { try { localStorage.setItem('ft.lite', on ? '1' : '0'); } catch (e) { /* not persisted */ } liteApply(on); };
  liteApply(liteGet());
  const optsBtn = h('button', { class: 'mb', onClick: (e) => ui.menu(e.currentTarget, [
    { label: (liteGet() ? '✓ ' : '') + 'Lite mode (faster, plainer look)', onClick: () => { liteSet(!liteGet()); ui.toast(liteGet() ? 'Lite mode on' : 'Lite mode off'); } },
    ...FT.a11y.menuItems(),
    ...(FT.pwa.menuItems().length ? ['-', ...FT.pwa.menuItems()] : []),
    '-',
    { label: 'Run self-test…', onClick: () => window.open('selftest.html', '_blank') },
  ]) }, 'View');
  const crumb = h('span', { class: 'mb-title' }, 'Feature Tracker');
  const guard = (fn) => async () => { try { await fn(); } catch (e) { ui.error(e); } };

  async function openFileMenu(anchor) {
    const open = M().isOpen();
    const recents = (await FT.store.getRecents()).slice(0, 5);
    const pf = await FT.store.getProjectsFolder();
    const auto = (await FT.store.getSetting('autoOpen', true)) !== false;
    ui.menu(anchor, [
      { label: 'New Project…', hint: '', onClick: guard(app.newProject) },
      { label: 'Open Project…', hint: 'Ctrl+O', onClick: guard(app.openProject) },
      FT.web.limited() ? null : { label: 'Open project file (.ftproj)…', onClick: guard(FT.web.pickFile) },
      FT.web.limited() ? null : { label: 'New project in the browser (no folder)…', onClick: guard(() => FT.web.newWorkspace()) },
      pf ? { label: 'New project in another folder…', onClick: guard(app.newProjectElsewhere) } : null,
      pf ? { label: 'Open from another folder…', onClick: guard(app.openElsewhere) } : null,
      '-',
      { label: pf ? `Projects folder: ${pf.name} — change…` : 'Set a default projects folder…', onClick: guard(app.chooseProjectsFolder) },
      pf ? { label: 'Stop using a default projects folder', onClick: guard(app.clearProjectsFolder) } : null,
      { label: (auto ? '✓ ' : '') + 'Reopen the last project when the app starts', onClick: guard(async () => { await FT.store.setSetting('autoOpen', !auto); ui.toast(!auto ? 'Will reopen your last project at start' : 'Will start on the home screen'); }) },
      recents.length ? '-' : null,
      ...recents.map((r) => ({ label: 'Recent: ' + (r.title || r.name), onClick: () => app.openRecent(r) })),
      '-',
      { label: FT.web.active ? 'Save to file…' : 'Save a copy as a file (.ftproj)…', disabled: !open, onClick: guard(() => FT.web.saveToFile(FT.web.active && FT.web.canPickSave() && !!FT.web.fileHandle ? false : false)) },
      FT.web.active && FT.web.canPickSave() ? { label: 'Save to a different file…', disabled: !open, onClick: guard(() => FT.web.saveToFile(true)) } : null,
      FT.web.active && FT.store.supported() ? { label: 'Turn into a folder project…', onClick: guard(FT.web.saveAsFolder) } : null,
      { label: 'Fork this project (make my own copy)…', disabled: !open, onClick: guard(FT.web.fork) },
      { label: 'Cloud backup & sharing…', onClick: guard(() => FT.cloud.dialog()) },
      '-',
      { label: 'Project info…', disabled: !open, onClick: guard(app.editProjectInfo) },
      { label: 'Close project', disabled: !open, onClick: guard(app.closeProject) },
    ]);
  }
  function openViewMenu(anchor) {
    const open = M().isOpen();
    ui.menu(anchor, [
      { label: 'Project home', disabled: !open, onClick: () => app.go('project') },
      { label: 'Search…', disabled: !open, onClick: guard(() => FT.views.searchDialog()) },
      { label: 'Variables…', disabled: !open, onClick: guard(() => FT.views.variablesDialog()) },
      { label: 'Play whole project', disabled: !open, onClick: () => FT.views.play('project', []) },
      { label: 'Export whole project for AI…', disabled: !open, onClick: () => FT.views.exportDialog({ kind: 'project', ids: [] }) },
    ]);
  }
  function updateMenu() {
    FT.web.updateBadge();
    viewBtn.disabled = !M().isOpen();
    crumb.textContent = M().isOpen() ? M().project().title : 'Feature Tracker';
  }

  app.init = function () {
    const root = document.getElementById('app');
    FT.a11y.init();
    root.prepend(h('header', { class: 'menubar', role: 'banner' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, '◧'), fileBtn, viewBtn, optsBtn, h('span', { class: 'grow' }), ...FT.pwa.badge, FT.web.badge, crumb));
    document.addEventListener('keydown', (e) => {
      if (document.querySelector('.modal-back, .pl') || FT.editor._current && document.querySelector('.ed')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); guard(app.openProject)(); }
    });
    window.addEventListener('beforeunload', (e) => {
      if (!M().isOpen()) return;
      M().flush();
      if (FT.store.status.pending > 0) { e.preventDefault(); e.returnValue = ''; }
    });
    window.addEventListener('unhandledrejection', (e) => ui.error(e.reason));
    FT.model.onLockLost = () => {
      if (document.querySelector('.lock-banner')) return;
      root.prepend(h('div', { class: 'lock-banner' }, h('b', {}, 'Another window took over this project. '), 'This window no longer saves anything — close it or reload to continue. ',
        h('button', { class: 'btn small', onClick: () => location.reload() }, 'Reload')));
    };
    FT.web.init();
    FT.pwa.init();
    FT.cloud.loadDefaults();
    app.go('home');
    FT.store.requestPersistence();
    app.autoOpen();
  };
  /** At start: reopen the last project if the browser still has permission to its folder (no prompt, no picker). Never forces a locked project. */
  let autoTried = false;
  app.autoOpen = async function () {
    if (autoTried) return; autoTried = true;
    try {
      if ((await FT.store.getSetting('autoOpen', true)) === false || M().isOpen()) return;
      const last = (await FT.store.getRecents())[0];
      if (!last || (await FT.store.permissionState(last.handle)) !== 'granted') return;
      try { await M().open(last.handle); } catch (e) { return; } // locked by another window / folder gone: just stay on the home screen
      await afterOpen(last.handle);
    } catch (e) { /* start-up convenience only */ }
  };
})(globalThis);
