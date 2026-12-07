/* Feature Tracker — flow map: turns a sequence into a graph (frames = boxes, "Go to frame" actions = arrows). DOM-free. */
(function (g) {
  'use strict';
  const FT = g.FT;

  /** Every "Go to frame" in a frame, with what triggers it. */
  function links(frame) {
    const out = [];
    const trig = (t) => FT.triggerLabel(t);
    for (const el of frame.elements || []) {
      for (const ev of (el.controls && el.controls.events) || []) {
        for (const a of ev.actions || []) if (a && a.type === 'gotoFrame' && a.frameId) out.push({ to: a.frameId, label: `${trig(ev.trigger)} · ${el.name || el.type}`, fromEl: el.id });
      }
    }
    for (const ev of frame.events || []) for (const a of ev.actions || []) if (a && a.type === 'gotoFrame' && a.frameId) out.push({ to: a.frameId, label: `frame: ${ev.trigger}` });
    for (const t of frame.timers || []) for (const a of t.actions || []) if (a && a.type === 'gotoFrame' && a.frameId) out.push({ to: a.frameId, label: `timer ${t.name || ''}`.trim() });
    return out;
  }

  /**
   * frames: ordered [{id, name}] of the sequence; loaded: {id: frame JSON}; nameOf(id) -> name or '' for frames elsewhere.
   * Returns {nodes:[{id,name,col,row,external,missing}], edges:[{from,to,label,kind}], cols, rows}
   * kind 'goto' = a real link; 'next' = the slideshow simply continues to the next frame of the sequence.
   */
  function build(frames, loaded, nameOf) {
    const inSeq = new Map(frames.map((f, i) => [f.id, i]));
    const edges = [], ext = new Map();
    frames.forEach((f, i) => {
      const fr = loaded[f.id];
      const seen = new Set();
      for (const l of fr ? links(fr) : []) {
        const key = l.to + '|' + l.label;
        if (seen.has(key)) continue; seen.add(key);
        if (!inSeq.has(l.to)) { const nm = nameOf ? nameOf(l.to) : ''; ext.set(l.to, { id: l.to, name: nm || '(missing frame)', external: !!nm, missing: !nm }); }
        edges.push({ from: f.id, to: l.to, label: l.label, kind: 'goto', fromEl: l.fromEl || null });
      }
      if (i < frames.length - 1) edges.push({ from: f.id, to: frames[i + 1].id, label: 'next in order', kind: 'next' });
    });
    // columns = distance from the first frame (links and "next" both count); anything not reached follows in order
    const col = new Map();
    if (frames.length) {
      col.set(frames[0].id, 0);
      const q = [frames[0].id];
      while (q.length) {
        const a = q.shift();
        for (const e of edges) if (e.from === a && inSeq.has(e.to) && !col.has(e.to)) { col.set(e.to, col.get(a) + 1); q.push(e.to); }
      }
      let c = Math.max(0, ...col.values());
      for (const f of frames) if (!col.has(f.id)) col.set(f.id, ++c);
    }
    const nodes = frames.map((f) => ({ id: f.id, name: f.name, col: col.get(f.id), row: 0, external: false, missing: false, index: inSeq.get(f.id) + 1 }));
    const extCol = Math.max(-1, ...nodes.map((n) => n.col)) + 1;
    for (const e of ext.values()) nodes.push(Object.assign({ col: extCol, row: 0 }, e));
    const rowsUsed = new Map();
    for (const n of nodes) { n.row = rowsUsed.get(n.col) || 0; rowsUsed.set(n.col, n.row + 1); }
    return { nodes, edges, cols: Math.max(0, ...nodes.map((n) => n.col)) + 1, rows: Math.max(1, ...rowsUsed.values()) };
  }

  /** Geometry for drawing; also used by tests. */
  function layout(graph, o) {
    const W = (o && o.w) || 190, H = (o && o.h) || 64, GX = (o && o.gx) || 90, GY = (o && o.gy) || 34, PAD = 24, custom = (o && o.pos) || {};
    const pos = new Map();
    let width = PAD * 2 + graph.cols * W + (graph.cols - 1) * GX, height = PAD * 2 + graph.rows * H + (graph.rows - 1) * GY;
    for (const n of graph.nodes) {
      const c = custom[n.id];
      const p = c && Number.isFinite(c.x) && Number.isFinite(c.y) ? { x: c.x, y: c.y, w: W, h: H } : { x: PAD + n.col * (W + GX), y: PAD + n.row * (H + GY), w: W, h: H };
      pos.set(n.id, p);
      width = Math.max(width, p.x + W + PAD); height = Math.max(height, p.y + H + PAD + 40); // room for looping arrows underneath
    }
    return { pos, width, height };
  }

  /** Saved box positions come from a file: keep only known frames and sane numbers. */
  function cleanPos(raw, ids) {
    const out = {}, ok = new Set(ids);
    if (raw && typeof raw === 'object') for (const [id, v] of Object.entries(raw)) {
      if (ok.has(id) && v && Number.isFinite(v.x) && Number.isFinite(v.y)) out[id] = { x: Math.round(FT.clamp(v.x, 0, 6000)), y: Math.round(FT.clamp(v.y, 0, 6000)) };
    }
    return out;
  }

  FT.flow = { links, build, layout, cleanPos };
})(globalThis);
