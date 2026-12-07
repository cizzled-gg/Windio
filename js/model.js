/* Feature Tracker — model: project/block/sequence/frame operations. DOM-free. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const S = FT.store;

  const paths = {
    project: 'project.json',
    block: (b) => `blocks/${b}/block.json`,
    blockDir: (b) => `blocks/${b}`,
    seq: (b, s) => `blocks/${b}/sequences/${s}/sequence.json`,
    frame: (b, s, f) => `blocks/${b}/sequences/${s}/frames/${f}.json`,
  };

  /* ---------- factories ---------- */
  const BASE_VISUAL = {
    fill: '#ffffff', stroke: '#98a2b3', strokeWidth: 0, radius: 0, shape: 'rect', opacity: 1, shadow: false,
    text: '', fontFamily: 'Segoe UI', fontSize: 16, fontWeight: '400', italic: false, underline: false,
    textColor: '#1d2330', align: 'center', valign: 'middle', placeholder: '', multiline: false,
    image: null, fit: 'contain', glyph: '★',
    // v0.4
    fillOpacity: 1, fillType: 'solid', gradFrom: '#6c8cff', gradTo: '#b06cff', gradAngle: 90,
    borderStyle: 'solid',
    shadowX: 0, shadowY: 6, shadowBlur: 18, shadowColor: '#141e3c', shadowOpacity: 0.22,
    lineHeight: 1.25, letterSpacing: 0, cursor: 'auto',
    // v0.5
    borderTop: true, borderRight: true, borderBottom: true, borderLeft: true,
    textShadow: false, tsX: 1, tsY: 1, tsBlur: 2, tsColor: '#000000', tsOpacity: 0.35,
    fillImage: null, fillFit: 'cover',
  };
  const TYPE_DEFAULTS = {
    panel: { w: 360, h: 260, visual: { fill: '#ffffff', stroke: '#c4cad6', strokeWidth: 1, radius: 12, shadow: true } },
    shape: { w: 120, h: 120, visual: { fill: '#6c8cff', stroke: '#3b57c4', textColor: '#ffffff' } },
    button: { w: 140, h: 44, visual: { fill: '#4f6df5', radius: 8, text: 'Button', textColor: '#ffffff', fontWeight: '600' } },
    text: { w: 200, h: 32, visual: { fill: null, text: 'Text', align: 'left', fontSize: 18 } },
    textbox: { w: 240, h: 40, visual: { fill: '#ffffff', stroke: '#98a2b3', strokeWidth: 1, radius: 6, placeholder: 'Type here…', align: 'left', fontSize: 15 } },
    image: { w: 200, h: 140, visual: { fill: '#eef1f6', stroke: '#c4cad6', strokeWidth: 1 } },
    graphic: { w: 64, h: 64, visual: { fill: null, glyph: '★', fontSize: 48, textColor: '#f5a524' } },
    // freehand drawing: strokes are [{c: colour, w: width, p: [x0,y0,x1,y1,…]}] inside a sketchW × sketchH box that scales with the element
    sketch: { w: 200, h: 200, visual: { fill: null, strokes: [], sketchW: 200, sketchH: 200 } },
  };

  function newElement(type, over) {
    const d = TYPE_DEFAULTS[type] || TYPE_DEFAULTS.shape;
    const el = {
      id: FT.uid('el'), type, name: '', parentId: null,
      x: 40, y: 40, w: d.w, h: d.h, rotation: 0, visibleAtStart: true, locked: false,
      visual: Object.assign({}, BASE_VISUAL, d.visual),
      controls: { events: [], dynamicEdit: false, dynamicEditNote: '', link: '' },
      anims: [], notes: '',
    };
    return over ? Object.assign(el, over) : el;
  }
  function newFrame(info) {
    const now = FT.now();
    return Object.assign({
      id: FT.uid('fr'), seqId: null, blockId: null, name: 'Untitled frame', description: '',
      created: now, updated: now,
      canvas: { w: 1280, h: 720, bg: '#ffffff', bgImage: null, bgFit: 'cover' },
      elements: [], events: [], timers: [], notes: '', transition: { type: 'none', ms: 450 },
    }, info || {});
  }
  function nextName(frame, type) {
    const label = (FT.ELEMENT_TYPES[type] || { label: 'Element' }).label;
    const used = new Set(frame.elements.map((e) => e.name));
    let n = 1;
    while (used.has(`${label} ${n}`)) n++;
    return `${label} ${n}`;
  }
  function collectIds(o, set) {
    if (Array.isArray(o)) o.forEach((x) => collectIds(x, set));
    else if (o && typeof o === 'object') {
      if (typeof o.id === 'string') set.add(o.id);
      Object.values(o).forEach((x) => collectIds(x, set));
    }
    return set;
  }
  /** Deep-clone `obj` giving every nested object with an `id` a fresh id; references to those ids are rewritten. */
  /** Keys whose string value is a reference to an id (everything else, e.g. names and texts, is never touched). */
  const REF_KEYS = new Set(['id', 'parentId', 'frameId', 'target', 'timerId']);
  function reidClone(obj) {
    const map = new Map();
    for (const old of collectIds(obj, new Set())) map.set(old, FT.uid((String(old).split('_')[0] || 'id').replace(/[^a-z0-9]/gi, '') || 'id'));
    const walk = (v, key) => {
      if (typeof v === 'string') return REF_KEYS.has(key) && map.has(v) ? map.get(v) : v;
      if (Array.isArray(v)) return v.map((x) => walk(x, key));
      if (v && typeof v === 'object') {
        const o = {};
        for (const [k, x] of Object.entries(v)) if (k !== '__proto__') o[k] = walk(x, k);
        return o;
      }
      return v;
    };
    return walk(obj, '');
  }
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const plain = (o) => { const c = {}; if (o && typeof o === 'object' && !Array.isArray(o)) for (const k of Object.keys(o)) if (k !== '__proto__') c[k] = o[k]; return c; };
  /**
   * Make a frame loaded from a file or a package safe to use: every element is an object with a unique id, a known type, finite
   * numbers, array fields and a parent that exists (no cycles). Damaged pieces are repaired or dropped, never thrown on.
   */
  /** Freehand strokes from a file are untrusted: limit counts and sizes, keep only finite numbers and plain colours. */
  const MAX_STROKES = 600, MAX_NUMS = 6000;
  function cleanSketch(v, el) {
    const fin = (n) => typeof n === 'number' && Number.isFinite(n);
    const strokes = [];
    for (const s of (Array.isArray(v.strokes) ? v.strokes : []).slice(0, MAX_STROKES)) {
      if (!s || typeof s !== 'object' || !Array.isArray(s.p)) continue;
      const p = s.p.filter(fin).slice(0, MAX_NUMS); if (p.length % 2) p.pop();
      if (p.length < 2) continue;
      strokes.push({ c: typeof s.c === 'string' && /^#[0-9a-f]{3,8}$/i.test(s.c) ? s.c : '#222222', w: Math.min(80, Math.max(0.5, fin(s.w) ? s.w : 4)), p });
    }
    v.strokes = strokes;
    v.sketchW = Math.max(1, fin(v.sketchW) ? v.sketchW : el.w || 200); v.sketchH = Math.max(1, fin(v.sketchH) ? v.sketchH : el.h || 200);
    return v;
  }
  function sanitizeFrame(f) {
    if (!f || typeof f !== 'object' || Array.isArray(f)) throw new Error('The frame data is damaged (not an object).');
    const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
    const objs = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)) : []);
    const actions = (v) => objs(v).map((a) => { a.id = typeof a.id === 'string' && a.id ? a.id : FT.uid('ac'); if (a.delay != null) a.delay = Math.min(86400, Math.max(0, num(Number(a.delay), 0))); if (a.seconds != null) a.seconds = Math.min(86400, Math.max(0, num(Number(a.seconds), 0))); return a; });
    const evs = (v) => objs(v).map((e) => { e.id = typeof e.id === 'string' && e.id ? e.id : FT.uid('ev'); e.actions = actions(e.actions); return e; });
    delete f.__proto__; // own "__proto__" data key from hostile JSON
    f.name = typeof f.name === 'string' ? f.name : 'Untitled';
    f.description = typeof f.description === 'string' ? f.description : '';
    f.notes = typeof f.notes === 'string' ? f.notes : '';
    const cv = plain(f.canvas);
    f.canvas = { w: Math.max(1, num(cv.w, 1280)), h: Math.max(1, num(cv.h, 720)), bg: typeof cv.bg === 'string' ? cv.bg : '#ffffff', bgImage: typeof cv.bgImage === 'string' && cv.bgImage ? cv.bgImage : null, bgFit: ['cover', 'contain', 'stretch', 'tile'].includes(cv.bgFit) ? cv.bgFit : 'cover' };
    const tr = plain(f.transition);
    f.transition = { type: FT.TRANSITIONS.some((t) => t[0] === tr.type) ? tr.type : 'none', ms: Math.min(5000, Math.max(50, num(Number(tr.ms), 450))) };
    f.events = evs(f.events);
    f.timers = objs(f.timers).map((t) => { t.id = typeof t.id === 'string' && t.id ? t.id : FT.uid('tm'); t.actions = actions(t.actions); return t; });
    const seen = new Set();
    f.elements = objs(f.elements);
    for (const el of f.elements) {
      if (typeof el.id !== 'string' || !el.id || seen.has(el.id)) el.id = FT.uid('el');
      seen.add(el.id);
      if (typeof el.type !== 'string' || !own(FT.ELEMENT_TYPES, el.type)) el.type = 'shape';
      el.name = typeof el.name === 'string' ? el.name : '';
      el.x = num(el.x, 0); el.y = num(el.y, 0); el.w = Math.max(1, num(el.w, 100)); el.h = Math.max(1, num(el.h, 60));
      el.rotation = num(el.rotation, 0);
      el.visibleAtStart = el.visibleAtStart !== false;
      el.locked = el.locked === true;
      el.notes = typeof el.notes === 'string' ? el.notes : '';
      el.visual = Object.assign({}, BASE_VISUAL, plain(el.visual));
      if (el.type === 'sketch') el.visual = cleanSketch(el.visual, el);
      const c = plain(el.controls);
      c.events = evs(c.events); c.dynamicEdit = !!c.dynamicEdit; c.dynamicEditNote = typeof c.dynamicEditNote === 'string' ? c.dynamicEditNote : ''; c.link = typeof c.link === 'string' ? c.link : '';
      el.controls = c;
      el.anims = objs(el.anims).map((a) => { a.id = typeof a.id === 'string' && a.id ? a.id : FT.uid('an'); return a; });
    }
    const byId = new Map(f.elements.map((e) => [e.id, e]));
    for (const el of f.elements) {
      if (el.parentId != null && (typeof el.parentId !== 'string' || el.parentId === el.id || !byId.has(el.parentId))) el.parentId = null;
      if (el.parentId == null) el.parentId = null;
    }
    for (const el of f.elements) { // break parent cycles
      const path = new Set([el.id]);
      let cur = el;
      while (cur.parentId) {
        if (path.has(cur.parentId)) { cur.parentId = null; break; }
        path.add(cur.parentId); cur = byId.get(cur.parentId);
      }
    }
    return f;
  }

  /* ---------- project state ---------- */
  let P = null;
  const need = () => { if (!P) throw new Error('No project open'); return P; };
  const stamp = (o) => { o.updated = FT.now(); return o; };

  /* ---------- one window per project ----------
   * A small heartbeat file (.ft-lock.json) says which window has the project open. A second window opening it is asked first;
   * a window that has been taken over stops saving, so two windows can never silently overwrite each other. */
  const LOCK_FILE = '.ft-lock.json';
  const lockConfig = { beat: 4000, ttl: 12000 }; // milliseconds; tests shorten them
  const SESSION = (() => {
    try { const k = 'ft.session'; let v = g.sessionStorage.getItem(k); if (!v) { v = FT.uid('ss'); g.sessionStorage.setItem(k, v); } return v; } catch (e) { return FT.uid('ss'); }
  })();
  let beatTimer = null, lockRoot = null;
  const readLock = async () => { try { return await S.readJSON(LOCK_FILE); } catch (e) { return null; } };
  const lockBody = (since) => ({ session: SESSION, since: since || FT.now(), beat: Date.now(), app: 'Feature Tracker ' + FT.VERSION });
  function stopBeat() { if (beatTimer) clearTimeout(beatTimer); beatTimer = null; }
  function startBeat(since) {
    stopBeat();
    const arm = () => { beatTimer = setTimeout(tick, lockConfig.beat); if (beatTimer && beatTimer.unref) beatTimer.unref(); };
    const tick = async () => {
      beatTimer = null;
      if (!P || S.getRoot() !== lockRoot) return;
      try {
        const cur = await readLock();
        if (cur && cur.session !== SESSION) {
          S.freeze('Another window has taken over this project, so this window no longer saves. Close this window (or reload it) to continue.');
          P.lost = true;
          if (typeof FT.model.onLockLost === 'function') FT.model.onLockLost(cur);
          return;
        }
        await S.writeRawJSON(LOCK_FILE, lockBody(since));
      } catch (e) { /* a missed beat is harmless; the next one retries */ }
      if (P && S.getRoot() === lockRoot) arm();
    };
    arm();
  }
  /** Claim the project for this window; throws code 'LOCKED' if another live window holds it (unless force). */
  async function claim(handle, force) {
    const lk = await readLock();
    if (lk && lk.session !== SESSION && !force && Date.now() - (Number(lk.beat) || 0) < lockConfig.ttl) {
      S.setRoot(null);
      const e = new Error('This project is already open in another window.');
      e.code = 'LOCKED'; e.lock = lk;
      throw e;
    }
    const since = FT.now();
    await S.writeRawJSON(LOCK_FILE, lockBody(since));
    lockRoot = handle;
    return since;
  }

  /**
   * Open a project folder. opts.readOnly: never lock and never write (used by player.html).
   * opts.force: take the project over from another window. Throws an error with code 'LOCKED' (and .lock) if another live window has it.
   */
  async function open(handle, opts) {
    opts = opts || {};
    stopBeat(); S.unfreeze();
    S.setRoot(handle);
    let meta;
    try { meta = await S.readJSON(paths.project); } catch (e) { S.setRoot(null); throw e; }
    if (!meta || meta.format !== FT.FORMAT) {
      S.setRoot(null);
      throw new Error('That folder is not a Feature Tracker project (no valid project.json).');
    }
    const since = opts.readOnly ? null : await claim(handle, opts.force);
    meta.blocks = meta.blocks || [];
    meta.variables = meta.variables || [];
    const p = { meta, blocks: {}, seqs: {}, frames: {}, frameLoc: {}, savers: {}, failed: new Map(), writes: new Set(), problems: [] };
    for (const be of meta.blocks) {
      let b = null;
      try { b = await S.readJSON(paths.block(be.id)); } catch (e) { p.problems.push(e.message); }
      if (!b) { p.problems.push(`Block ${be.id} could not be read`); continue; }
      b.sequences = b.sequences || [];
      p.blocks[b.id] = b;
      for (const se of b.sequences) {
        let s = null;
        try { s = await S.readJSON(paths.seq(b.id, se.id)); } catch (e) { p.problems.push(e.message); }
        if (!s) { p.problems.push(`Sequence ${se.id} could not be read`); continue; }
        s.frames = s.frames || [];
        s.blockId = b.id;
        p.seqs[s.id] = s;
        s.frames.forEach((fe) => { p.frameLoc[fe.id] = { blockId: b.id, seqId: s.id }; });
      }
    }
    P = p;
    p.readOnly = !!opts.readOnly;
    if (!opts.readOnly) startBeat(since);
    return p;
  }

  async function create(handle, info) {
    stopBeat(); S.unfreeze();
    S.setRoot(handle);
    const now = FT.now();
    const meta = {
      format: FT.FORMAT, schema: FT.SCHEMA, appVersion: FT.VERSION, id: FT.uid('pj'),
      title: (info.title || '').trim() || 'Untitled project', description: info.description || '',
      type: info.type || 'Application', created: now, updated: now, blocks: [], variables: [],
    };
    await S.writeJSON(paths.project, meta);
    const since = await claim(handle, true); // a brand-new project cannot be open elsewhere
    P = { meta, blocks: {}, seqs: {}, frames: {}, frameLoc: {}, savers: {}, failed: new Map(), writes: new Set(), problems: [] };
    startBeat(since);
    return P;
  }

  function close() {
    stopBeat();
    const lost = P && P.lost, ro = P && P.readOnly, root = S.getRoot();
    P = null;
    lockRoot = null;
    // Release our lock after any in-flight write has landed. It must use the captured handle: the store's root is cleared right below.
    // (A window that lost the project must not delete the new owner's lock.)
    if (root && !lost && !ro) S.idle().then(() => root.removeEntry(LOCK_FILE)).catch(() => {});
    S.setRoot(null);
    S.unfreeze();
  }

  const saveMeta = () => S.writeJSON(paths.project, stamp(need().meta));
  const saveBlock = (id) => S.writeJSON(paths.block(id), stamp(need().blocks[id]));
  const saveSeq = (id) => { const s = need().seqs[id]; return S.writeJSON(paths.seq(s.blockId, id), stamp(s)); };

  /* ---------- queries ---------- */
  const project = () => need().meta;
  /** Project-wide variables: [{id,name,initial,note}]. Used by Set-variable actions, "only if variable" conditions and {{name}} in text. */
  const variables = () => need().meta.variables || [];
  async function setVariables(list) {
    const seen = new Set();
    need().meta.variables = list.map((v) => ({ id: v.id || FT.uid('vr'), name: String(v.name || '').trim(), initial: String(v.initial == null ? '' : v.initial), note: v.note || '' }))
      .filter((v) => v.name && !seen.has(v.name) && seen.add(v.name));
    await saveMeta();
  }
  const getBlock = (id) => need().blocks[id] || null;
  const getSeq = (id) => need().seqs[id] || null;
  const isOpen = () => !!P;
  const problems = () => (P ? P.problems : []);

  function listBlocks(forgotten) {
    const p = need();
    return p.meta.blocks.filter((e) => p.blocks[e.id] && !!e.forgotten === !!forgotten).map((e) => p.blocks[e.id]);
  }
  function listSeqs(blockId, forgotten) {
    const p = need();
    const b = p.blocks[blockId];
    if (!b) return [];
    return b.sequences.filter((e) => p.seqs[e.id] && !!e.forgotten === !!forgotten).map((e) => p.seqs[e.id]);
  }
  function listFrames(seqId, forgotten) {
    const s = need().seqs[seqId];
    return s ? s.frames.filter((e) => !!e.forgotten === !!forgotten) : [];
  }
  function seqCounts(seqId) {
    const s = need().seqs[seqId];
    const fr = s ? s.frames : [];
    const forgotten = fr.filter((f) => f.forgotten).length;
    return { frames: fr.length - forgotten, forgottenFrames: forgotten };
  }
  function blockCounts(blockId) {
    const p = need();
    const b = p.blocks[blockId];
    const out = { seqs: 0, forgottenSeqs: 0, frames: 0, forgottenFrames: 0 };
    if (!b) return out;
    for (const se of b.sequences) {
      const s = p.seqs[se.id];
      if (!s) continue;
      const c = seqCounts(s.id);
      out.forgottenFrames += c.forgottenFrames;
      if (se.forgotten) out.forgottenSeqs++;
      else { out.seqs++; out.frames += c.frames; }
    }
    return out;
  }
  function projectCounts() {
    const out = { blocks: 0, forgottenBlocks: 0, frames: 0 };
    for (const e of need().meta.blocks) {
      if (e.forgotten) out.forgottenBlocks++;
      else { out.blocks++; out.frames += blockCounts(e.id).frames; }
    }
    return out;
  }
  function frameName(id) {
    const loc = need().frameLoc[id];
    if (!loc) return null;
    const e = need().seqs[loc.seqId].frames.find((f) => f.id === id);
    return e ? e.name : null;
  }
  function frameLabel(id) {
    const loc = need().frameLoc[id];
    if (!loc) return null;
    return `${need().blocks[loc.blockId].name} › ${need().seqs[loc.seqId].name} › ${frameName(id)}`;
  }
  function frameOptions() {
    const out = [];
    for (const b of listBlocks(false)) for (const s of listSeqs(b.id, false)) for (const f of listFrames(s.id, false))
      out.push({ id: f.id, label: `${b.name} › ${s.name} › ${f.name}` });
    return out;
  }
  /**
   * Which frames, sequences and blocks does no "Go to frame" control ever lead to? (Back-navigation and the first frame of the project don't count.)
   * A sequence/block counts as reached when a frame OUTSIDE it links to a frame INSIDE it. Returns {frames, seqs, blocks} (Sets of ids).
   */
  async function unreachable() {
    const p = need();
    const target = new Map(); // frameId -> Set(source frame ids)
    const frames = [];
    for (const b of listBlocks(false)) for (const s of listSeqs(b.id, false)) for (const fe of listFrames(s.id, false)) frames.push({ id: fe.id, seqId: s.id, blockId: b.id });
    for (const fr of frames) {
      let f;
      try { f = await getFrame(fr.id); } catch (e) { continue; }
      eachAction(f, (a) => { if (a && a.type === 'gotoFrame' && a.frameId && a.frameId !== fr.id) { if (!target.has(a.frameId)) target.set(a.frameId, new Set()); target.get(a.frameId).add(fr.id); } });
    }
    const out = { frames: new Set(), seqs: new Set(), blocks: new Set() };
    const start = frames[0] && frames[0].id;
    const where = new Map(frames.map((f) => [f.id, f]));
    for (const fr of frames) if (fr.id !== start && !target.has(fr.id)) out.frames.add(fr.id);
    const reached = (inside) => frames.some((fr) => inside(fr) && start !== fr.id && [...(target.get(fr.id) || [])].some((src) => where.has(src) && !inside(where.get(src))));
    for (const b of listBlocks(false)) {
      const bf = frames.filter((f) => f.blockId === b.id);
      if (bf.length && !bf.some((f) => f.id === start) && !reached((f) => f.blockId === b.id)) out.blocks.add(b.id);
      for (const s of listSeqs(b.id, false)) {
        const sf = bf.filter((f) => f.seqId === s.id);
        if (sf.length && !sf.some((f) => f.id === start) && !reached((f) => f.seqId === s.id)) out.seqs.add(s.id);
      }
    }
    return out;
  }
  /** Ordered, non-forgotten frame ids for a scope. */
  function framesIn(kind, ids) {
    const out = [];
    const addSeq = (sid) => listFrames(sid, false).forEach((f) => out.push(f.id));
    const addBlock = (bid) => listSeqs(bid, false).forEach((s) => addSeq(s.id));
    if (kind === 'project') listBlocks(false).forEach((b) => addBlock(b.id));
    else if (kind === 'block') ids.forEach(addBlock);
    else if (kind === 'sequence') ids.forEach(addSeq);
    else if (kind === 'frame') ids.forEach((id) => out.push(id));
    return out;
  }

  /* ---------- project / block / sequence mutations ---------- */
  async function updateProject(patch) {
    Object.assign(need().meta, patch);
    await saveMeta();
  }

  async function addBlock(info) {
    const p = need();
    const now = FT.now();
    const b = { id: FT.uid('bk'), name: (info.name || '').trim() || 'Untitled block', description: info.description || '', created: now, updated: now, sequences: [] };
    p.blocks[b.id] = b;
    p.meta.blocks.push({ id: b.id, forgotten: false });
    await saveBlock(b.id);
    await saveMeta();
    return b;
  }
  async function updateBlock(id, patch) {
    Object.assign(need().blocks[id], patch);
    await saveBlock(id);
  }
  async function addSeq(blockId, info) {
    const p = need();
    const now = FT.now();
    const s = { id: FT.uid('sq'), blockId, name: (info.name || '').trim() || 'Untitled sequence', description: info.description || '', created: now, updated: now, frames: [] };
    p.seqs[s.id] = s;
    p.blocks[blockId].sequences.push({ id: s.id, forgotten: false });
    await saveSeq(s.id);
    await saveBlock(blockId);
    return s;
  }
  async function updateSeq(id, patch) {
    Object.assign(need().seqs[id], patch);
    await saveSeq(id);
  }

  function indexOf(kind, id) {
    const p = need();
    if (kind === 'block') return { list: p.meta.blocks, save: saveMeta };
    if (kind === 'seq') { const bid = p.seqs[id].blockId; return { list: p.blocks[bid].sequences, save: () => saveBlock(bid) }; }
    const loc = p.frameLoc[id];
    return { list: p.seqs[loc.seqId].frames, save: () => saveSeq(loc.seqId) };
  }
  async function setForgotten(kind, id, flag) {
    const { list, save } = indexOf(kind, id);
    const e = list.find((x) => x.id === id);
    if (!e) throw new Error('Entry not found');
    e.forgotten = !!flag;
    if (flag) e.forgottenAt = FT.now(); else delete e.forgottenAt;
    await save();
  }
  async function reorder(kind, parentId, ids) {
    const p = need();
    let list, save;
    if (kind === 'block') { list = p.meta.blocks; save = saveMeta; }
    else if (kind === 'seq') { list = p.blocks[parentId].sequences; save = () => saveBlock(parentId); }
    else { list = p.seqs[parentId].frames; save = () => saveSeq(parentId); }
    const byId = new Map(list.map((e) => [e.id, e]));
    const active = ids.map((id) => byId.get(id)).filter(Boolean);
    const rest = list.filter((e) => !ids.includes(e.id));
    const next = active.concat(rest);
    list.splice(0, list.length, ...next);
    await save();
  }
  async function deleteBlock(id) {
    const p = need();
    const b = p.blocks[id];
    if (!b) return;
    if (b.sequences.length) throw new Error('A block can only be deleted when it is empty. Forget it instead.');
    await S.remove(paths.blockDir(id), true);
    delete p.blocks[id];
    p.meta.blocks = p.meta.blocks.filter((e) => e.id !== id);
    await saveMeta();
  }

  /* ---------- frames ---------- */
  async function addFrame(seqId, info) {
    const p = need();
    const s = p.seqs[seqId];
    const f = newFrame(Object.assign({ seqId, blockId: s.blockId }, info || {}));
    p.frames[f.id] = f;
    p.frameLoc[f.id] = { blockId: s.blockId, seqId };
    await S.writeJSON(paths.frame(s.blockId, seqId, f.id), f);
    s.frames.push({ id: f.id, name: f.name, forgotten: false });
    await saveSeq(seqId);
    return f;
  }
  async function getFrame(id) {
    const p = need();
    if (p.frames[id]) return p.frames[id];
    const loc = p.frameLoc[id];
    if (!loc) throw new Error('Unknown frame ' + id);
    const f = await S.readJSON(paths.frame(loc.blockId, loc.seqId, id));
    if (!f) throw new Error('Frame file missing for ' + id);
    // Repairs damaged/hand-edited files and fills in visual fields that files from older versions lack.
    sanitizeFrame(f);
    p.frames[id] = f;
    return f;
  }
  function frameWrite(f) {
    stamp(f);
    return S.writeJSON(paths.frame(f.blockId, f.seqId, f.id), f);
  }
  /** Debounced autosave (used by the editor). */
  function scheduleSave(f) {
    const p = need();
    p.frames[f.id] = f;
    if (!p.savers[f.id]) {
      p.savers[f.id] = FT.debounce((fr) => {
        const w = frameWrite(p.frames[fr.id] || fr).then(() => p.failed.delete(fr.id), (e) => { p.failed.set(fr.id, e); console.error(e); }).then(() => p.writes.delete(w));
        p.writes.add(w);
      }, 300);
    }
    p.savers[f.id](f);
  }
  /** Write every pending frame edit. Rejects if a frame still cannot be written (disk full, permission lost…), so callers can tell the user. */
  async function flush() {
    if (!P) return;
    const p = P;
    for (const id of Object.keys(p.savers)) p.savers[id].flush(p.frames[id]);
    await Promise.all([...p.writes]);
    await S.idle();
    for (const id of [...p.failed.keys()]) { // a write failed earlier: try once more with the latest data before reporting
      if (!p.frames[id]) { p.failed.delete(id); continue; }
      await frameWrite(p.frames[id]); // throws if it still fails
      p.failed.delete(id);
    }
  }
  async function renameFrame(id, name) {
    const p = need();
    const f = await getFrame(id);
    f.name = name;
    const loc = p.frameLoc[id];
    p.seqs[loc.seqId].frames.find((e) => e.id === id).name = name;
    scheduleSave(f);
    await saveSeq(loc.seqId);
  }
  async function updateFrameMeta(id, patch) {
    const f = await getFrame(id);
    if (patch.name != null && patch.name !== f.name) await renameFrame(id, patch.name);
    if (patch.description != null) f.description = patch.description;
    scheduleSave(f);
    await flush();
    return f;
  }
  async function deleteFrame(id) {
    const p = need();
    const loc = p.frameLoc[id];
    if (!loc) return;
    if (p.savers[id]) { p.savers[id].cancel(); delete p.savers[id]; }
    await S.remove(paths.frame(loc.blockId, loc.seqId, id));
    const s = p.seqs[loc.seqId];
    s.frames = s.frames.filter((e) => e.id !== id);
    delete p.frames[id];
    delete p.frameLoc[id];
    await saveSeq(loc.seqId);
  }
  async function duplicateFrame(id) {
    const p = need();
    const src = await getFrame(id);
    const loc = p.frameLoc[id];
    const copy = reidClone(src);
    copy.id = FT.uid('fr');
    copy.name = src.name + ' copy';
    copy.created = copy.updated = FT.now();
    p.frames[copy.id] = copy;
    p.frameLoc[copy.id] = loc;
    await S.writeJSON(paths.frame(loc.blockId, loc.seqId, copy.id), copy);
    const s = p.seqs[loc.seqId];
    const at = s.frames.findIndex((e) => e.id === id);
    s.frames.splice(at + 1, 0, { id: copy.id, name: copy.name, forgotten: false });
    await saveSeq(loc.seqId);
    return copy;
  }

  /**
   * Move a frame to another sequence (possibly in another block). The frame id never changes, so every
   * "Go to frame" link keeps working. Order of operations is crash-safe: new file first, old file last.
   */
  async function moveFrame(id, toSeqId) {
    const p = need();
    const loc = p.frameLoc[id];
    if (!loc) throw new Error('Unknown frame');
    if (loc.seqId === toSeqId) return;
    const to = p.seqs[toSeqId];
    if (!to) throw new Error('Target sequence not found');
    const f = await getFrame(id);
    await flush(); // pending autosave must hit the OLD location before we relocate
    const from = p.seqs[loc.seqId];
    const entry = from.frames.find((e) => e.id === id);
    const oldPath = paths.frame(loc.blockId, loc.seqId, id);
    f.seqId = toSeqId; f.blockId = to.blockId;
    await S.writeJSON(paths.frame(to.blockId, toSeqId, id), stamp(f));
    to.frames.push(Object.assign({}, entry, { id, name: f.name }));
    from.frames = from.frames.filter((e) => e.id !== id);
    p.frameLoc[id] = { blockId: to.blockId, seqId: toSeqId };
    await saveSeq(toSeqId);
    await saveSeq(loc.seqId);
    await S.remove(oldPath);
  }
  /**
   * Move a whole sequence (with all its frames, forgotten ones included) to another block. Ids never change.
   * Crash-safe order: load everything, write new files, switch the indexes, delete the old folder last.
   */
  async function moveSeq(seqId, toBlockId) {
    const p = need();
    const s = p.seqs[seqId];
    if (!s) throw new Error('Unknown sequence');
    const fromId = s.blockId;
    if (fromId === toBlockId) return;
    const tb = p.blocks[toBlockId], fb = p.blocks[fromId];
    if (!tb) throw new Error('Target block not found');
    await flush();
    const frames = [];
    for (const fe of s.frames) frames.push(await getFrame(fe.id)); // fail before touching disk if any frame is unreadable
    const entry = fb.sequences.find((e) => e.id === seqId);
    for (const f of frames) { f.blockId = toBlockId; await S.writeJSON(paths.frame(toBlockId, seqId, f.id), stamp(f)); }
    s.blockId = toBlockId;
    await S.writeJSON(paths.seq(toBlockId, seqId), stamp(s));
    tb.sequences.push(Object.assign({}, entry));
    fb.sequences = fb.sequences.filter((e) => e.id !== seqId);
    s.frames.forEach((fe) => { p.frameLoc[fe.id] = { blockId: toBlockId, seqId }; });
    await saveBlock(toBlockId);
    await saveBlock(fromId);
    await S.remove(`blocks/${fromId}/sequences/${seqId}`, true);
  }
  /** Sequences a frame can be moved to: every non-forgotten sequence of every non-forgotten block. */
  function sequenceOptions() {
    const out = [];
    for (const b of listBlocks(false)) for (const s of listSeqs(b.id, false)) out.push({ id: s.id, label: `${b.name} › ${s.name}` });
    return out;
  }


  /* ---------- frame packages (copy frames between projects) ---------- */
  const PKG_FORMAT = 'feature-tracker-frames';
  const blobToDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  function dataUrlToBlob(u) {
    const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(u || '');
    if (!m) throw new Error('Bad embedded image in package');
    if (!m[3]) throw new Error('Empty image in package');
    const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: m[1] || 'application/octet-stream' });
  }
  const frameAssetPaths = (f) => { const out = new Set(); if (f.canvas && f.canvas.bgImage) out.add(f.canvas.bgImage); for (const el of f.elements) for (const k of ['image', 'fillImage']) if (el.visual && el.visual[k]) out.add(el.visual[k]); return out; };
  /** Everything needed to recreate these frames elsewhere, as one JSON-able object (images embedded). */
  async function buildFramePackage(ids) {
    need();
    await flush();
    const frames = [], assets = {};
    for (const id of ids) {
      const f = await getFrame(id);
      frames.push(JSON.parse(JSON.stringify(f)));
      for (const path of frameAssetPaths(f)) {
        if (assets[path]) continue;
        const blob = await S.readBlob(path);
        if (blob) assets[path] = await blobToDataUrl(blob);
      }
    }
    return { format: PKG_FORMAT, version: 1, exported: FT.now(), fromProject: need().meta.title, variables: variables(), frames, assets };
  }
  /**
   * Add the frames of a package to a sequence. Every frame/element/action gets a fresh id. "Go to frame" links that point to
   * another frame in the package follow it to its new id, links to frames that exist in this project are kept, the rest are cleared.
   */
  async function importFramePackage(seqId, pkg, opts) {
    const keepAssets = !!(opts && opts.keepAssets); // copying inside this project: images stay where they are
    const p = need();
    const s = p.seqs[seqId];
    if (!s) throw new Error('Target sequence not found');
    if (!pkg || pkg.format !== PKG_FORMAT || !Array.isArray(pkg.frames)) throw new Error('That file is not a Feature Tracker frame package.');
    const assetMap = {};
    const blobs = Object.entries(plain(pkg.assets)).map(([old, url]) => [old, dataUrlToBlob(url)]); // validate every image before writing anything
    for (const [old, blob] of blobs) assetMap[old] = await importAsset(Object.assign(blob, { name: old }));
    const idMap = {}, made = [];
    pkg.frames.forEach((src, i) => { if (!src || typeof src !== 'object' || Array.isArray(src)) throw new Error(`The package contains a damaged frame (#${i + 1}).`); });
    for (const src of pkg.frames) {
      const f = reidClone(sanitizeFrame(JSON.parse(JSON.stringify(src))));
      idMap[src.id] = f.id;
      made.push(f);
    }
    let cleared = 0, relinked = 0;
    const fix = (a) => {
      if (!a || !a.frameId) return;
      if (idMap[a.frameId]) { a.frameId = idMap[a.frameId]; relinked++; }
      else if (!p.frameLoc[a.frameId]) { a.frameId = ''; cleared++; }
    };
    const added = [];
    for (const f of made) {
      f.seqId = seqId; f.blockId = s.blockId; f.created = f.updated = FT.now();
      f.elements = f.elements || []; f.timers = f.timers || []; f.events = f.events || [];
      f.canvas = Object.assign({ w: 1280, h: 720, bg: '#ffffff' }, f.canvas);
      if (f.canvas.bgImage) f.canvas.bgImage = assetMap[f.canvas.bgImage] || (keepAssets ? f.canvas.bgImage : null);
      f.elements.forEach((el) => {
        el.visual = Object.assign({}, BASE_VISUAL, el.visual);
        if (el.rotation == null) el.rotation = 0;
        for (const k of ['image', 'fillImage']) if (el.visual[k]) el.visual[k] = assetMap[el.visual[k]] || (keepAssets ? el.visual[k] : null);
        for (const ev of (el.controls && el.controls.events) || []) (ev.actions || []).forEach(fix);
      });
      f.events.forEach((ev) => (ev.actions || []).forEach(fix));
      f.timers.forEach((t) => (t.actions || []).forEach(fix));
      p.frames[f.id] = f;
      p.frameLoc[f.id] = { blockId: s.blockId, seqId };
      await S.writeJSON(paths.frame(s.blockId, seqId, f.id), f);
      s.frames.push({ id: f.id, name: f.name, forgotten: false });
      added.push(f.id);
    }
    await saveSeq(seqId);
    let varsAdded = 0;
    const have = new Set(variables().map((v) => v.name));
    const extra = (pkg.variables || []).filter((v) => v && v.name && !have.has(v.name));
    if (extra.length) { await setVariables(variables().concat(extra.map((v) => ({ name: v.name, initial: v.initial == null ? '' : v.initial, note: v.note || '' })))); varsAdded = extra.length; }
    return { added, cleared, relinked, varsAdded, idMap };
  }
  const eachAction = (f, fn) => {
    for (const el of f.elements || []) for (const ev of (el.controls && el.controls.events) || []) (ev.actions || []).forEach(fn);
    (f.events || []).forEach((ev) => (ev.actions || []).forEach(fn));
    (f.timers || []).forEach((t) => (t.actions || []).forEach(fn));
  };
  /** Copy a sequence (its visible frames) into the same block, or into another block. Links between the copied frames follow the copies. */
  async function duplicateSeq(seqId, toBlockId, opts) {
    const p = need();
    const s = p.seqs[seqId];
    if (!s) throw new Error('Sequence not found');
    await flush();
    const frames = [];
    for (const fe of s.frames) if (!fe.forgotten) frames.push(JSON.parse(JSON.stringify(await getFrame(fe.id))));
    const ns = await addSeq(toBlockId || s.blockId, { name: (opts && opts.name) || s.name + ' copy', description: s.description });
    const r = await importFramePackage(ns.id, { format: PKG_FORMAT, version: 1, frames, assets: {}, variables: [] }, { keepAssets: true });
    return Object.assign({ seq: ns }, r);
  }
  /** Copy a block with all its visible sequences and frames. Links between frames of the block follow the copies. */
  async function duplicateBlock(blockId) {
    const p = need();
    const b = p.blocks[blockId];
    if (!b) throw new Error('Block not found');
    const nb = await addBlock({ name: b.name + ' copy', description: b.description });
    const idMap = {}, made = [];
    for (const se of b.sequences) {
      if (se.forgotten) continue;
      const r = await duplicateSeq(se.id, nb.id, { name: p.seqs[se.id].name });
      Object.assign(idMap, r.idMap); made.push(...r.added);
    }
    for (const id of made) {
      const f = await getFrame(id);
      let changed = false;
      eachAction(f, (a) => { if (a && a.frameId && idMap[a.frameId]) { a.frameId = idMap[a.frameId]; changed = true; } });
      if (changed) { const loc = p.frameLoc[id]; await S.writeJSON(paths.frame(loc.blockId, loc.seqId, id), f); }
    }
    return { block: nb, frames: made.length };
  }

  /* ---------- project-wide search ---------- */
  /** Search names/descriptions (fast) and, with deep:true, the inside of every frame: text, element names, notes, action notes. */
  async function search(query, o) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const deep = !!(o && o.deep);
    const p = need();
    const out = [];
    const hit = (s) => typeof s === 'string' && s.toLowerCase().includes(q);
    const snip = (s) => { const i = s.toLowerCase().indexOf(q); const a = Math.max(0, i - 25); return (a ? '…' : '') + s.slice(a, i + q.length + 45).replace(/\s+/g, ' ') + (i + q.length + 45 < s.length ? '…' : ''); };
    for (const be of p.meta.blocks) {
      const b = p.blocks[be.id];
      if (!b) continue;
      const bf = !!be.forgotten;
      if (hit(b.name) || hit(b.description)) out.push({ kind: 'block', blockId: b.id, title: b.name, where: 'Block', text: hit(b.name) ? '' : snip(b.description), forgotten: bf });
      for (const se of b.sequences) {
        const sq = p.seqs[se.id];
        if (!sq) continue;
        const sf = bf || !!se.forgotten;
        if (hit(sq.name) || hit(sq.description)) out.push({ kind: 'seq', blockId: b.id, seqId: sq.id, title: sq.name, where: b.name, text: hit(sq.name) ? '' : snip(sq.description), forgotten: sf });
        for (const fe of sq.frames) {
          const ff = sf || !!fe.forgotten;
          const loc = `${b.name} › ${sq.name}`;
          let fr = null;
          if (deep) { try { fr = await getFrame(fe.id); } catch (e) { fr = null; } }
          const base = { blockId: b.id, seqId: sq.id, frameId: fe.id, forgotten: ff };
          if (hit(fe.name) || (fr && hit(fr.description))) out.push(Object.assign({ kind: 'frame', title: fe.name, where: loc, text: fr && !hit(fe.name) ? snip(fr.description) : '' }, base));
          if (!fr) continue;
          if (hit(fr.notes)) out.push(Object.assign({ kind: 'note', title: fe.name, where: loc, text: 'Frame notes: ' + snip(fr.notes) }, base));
          for (const el of fr.elements) {
            const fields = [['name', el.name], ['text', el.visual && el.visual.text], ['placeholder', el.visual && el.visual.placeholder], ['notes', el.notes]];
            for (const ev of (el.controls && el.controls.events) || []) for (const a of ev.actions || []) fields.push(['action note', a.note], ['action text', a.text]);
            const m = fields.find(([, v]) => hit(v));
            if (m) out.push(Object.assign({ kind: 'element', elementId: el.id, title: el.name, where: `${loc} › ${fe.name}`, text: `${m[0]}: ${snip(m[1])}` }, base));
          }
          for (const t of fr.timers) if (hit(t.name)) out.push(Object.assign({ kind: 'note', title: fe.name, where: loc, text: 'Timer: ' + t.name }, base));
        }
      }
    }
    return out;
  }

  /* ---------- assets & exports ---------- */
  async function importAsset(file) {
    const ext = ((file.name || '').split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'png';
    const path = `assets/${FT.uid('im')}.${ext}`;
    await S.writeBlob(path, file);
    return path;
  }
  async function saveExport(name, text) {
    const path = `exports/${FT.slug(name)}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.md`;
    await S.writeText(path, text);
    return path;
  }

  FT.model = {
    paths, BASE_VISUAL, TYPE_DEFAULTS, newElement, newFrame, nextName, reidClone,
    open, create, close, isOpen, problems, project, variables, setVariables, getBlock, getSeq,
    listBlocks, listSeqs, listFrames, seqCounts, blockCounts, projectCounts,
    frameName, frameLabel, frameOptions, framesIn,
    updateProject, addBlock, updateBlock, addSeq, updateSeq, setForgotten, reorder, deleteBlock,
    addFrame, getFrame, scheduleSave, flush, renameFrame, updateFrameMeta, deleteFrame, unreachable, duplicateFrame, duplicateSeq, duplicateBlock, moveFrame, moveSeq, sequenceOptions,
    lockConfig, sanitizeFrame, importAsset, saveExport, buildFramePackage, importFramePackage, search,
  };
})(globalThis);
