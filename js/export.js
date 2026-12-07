/* Feature Tracker — export: turn frames/sequences/blocks into an AI-readable prompt. DOM-free. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const M = () => FT.model;

  const AI_GUIDE = `# How to read this export
This document is a UI/behaviour specification made in "Feature Tracker". Build the described real application from it.
* Hierarchy: Block (feature area) > Sequence (a flow) > Frame (one visual state of a page) > Elements.
* A **frame** is one screen state. Several frames in a sequence are the successive states the user sees. A frame may also be a partial state of a page.
* Element coordinates are pixels on the frame canvas; child elements are positioned relative to their parent Panel. Panels contain elements.
* "Step N" works like PowerPoint: step 0 happens when the frame appears; later steps happen when a "Next step"/"Go to step" action fires. Entrance animations reveal elements that start hidden.
* "When <event> on <element>" lists actions in order. Action **conditions** and **notes** are free text written by the designer: they carry the if/else logic and intent. Follow them; ask when they are ambiguous.
* An element's **Notes** are requirements. A text box with **DynamicEdit** means the app must inspect its live contents for the purpose written in its note.
* The visual styling is a sketch: reproduce layout, hierarchy and behaviour faithfully; polish styling sensibly unless a note says otherwise.
* HTTP request / File edit actions describe real integrations to implement.
* **Variables** are project-wide state listed under "Variables". "Set variable" changes them; "only if variable …" is a precise condition the designer expects to hold; \`{{name}}\` inside text shows the variable's current value. Free-text conditions are still yours to interpret.
* "On key press" at frame level means any key (or the named key) pressed while that frame is shown; "On key typed in this text box" only fires inside that box. "Go back" returns to the previously shown frame.
* **Timing**: "When this frame appears" runs as soon as the frame is shown. An action may have "wait N seconds first". "Show/Hide … for N seconds" shows or hides an element temporarily, then restores it (like PowerPoint timings).
* Any element can be attached to any other (a child is positioned relative to its parent and moves with it). A **hyperlink** on an element means clicking it opens that address. Fills may be partly transparent (fill opacity) and may be an image; shapes include arrows, lines, stars, speech bubbles and polygons.
* A **Sketch** element is a freehand drawing — a hand-drawn idea that text cannot show. Its **Notes** say what it means; treat them as the requirement and ask the designer if there are none.`;

  const f = (n) => (Math.round(n * 10) / 10).toString();

  function describeAction(a, frame) {
    const el = (id) => {
      const e = frame.elements.find((x) => x.id === id);
      return e ? `"${e.name}"` : '(missing element)';
    };
    let s;
    switch (a.type) {
      case 'gotoFrame': s = `Go to frame ${a.frameId ? '"' + (M().frameLabel(a.frameId) || '(missing frame)') + '"' : '(none chosen)'}`; break;
      case 'nextStep': s = 'Go to the next step of this frame'; break;
      case 'gotoStep': s = `Go to step ${a.step != null ? a.step : '?'} of this frame`; break;
      case 'show': s = `Show ${el(a.target)}`; break;
      case 'hide': s = `Hide ${el(a.target)}`; break;
      case 'showFor': s = `Show ${el(a.target)} for ${a.seconds != null ? a.seconds : 3} seconds, then hide it again`; break;
      case 'hideFor': s = `Hide ${el(a.target)} for ${a.seconds != null ? a.seconds : 3} seconds, then show it again`; break;
      case 'toggle': s = `Toggle visibility of ${el(a.target)}`; break;
      case 'setText': s = `Set text of ${el(a.target)} to "${a.text || ''}"`; break;
      case 'startTimer': { const t = frame.timers.find((x) => x.id === a.timerId); s = `Start timer ${t ? '"' + t.name + '"' : '(missing timer)'}`; break; }
      case 'stopTimer': { const t = frame.timers.find((x) => x.id === a.timerId); s = `Stop timer ${t ? '"' + t.name + '"' : '(missing timer)'}`; break; }
      case 'goBack': s = 'Go back to the previously shown frame'; break;
      case 'playAnim': s = `Play the "${(FT.ANIMS[a.kind] || { label: a.kind }).label}" animation on ${el(a.target)}`; break;
      case 'setVar': s = a.op === 'add' ? `Add ${a.value} to variable "${a.variable}"` : a.op === 'toggle' ? `Toggle variable "${a.variable}"` : `Set variable "${a.variable}" to ${a.value === '' ? '""' : a.value}`; break;
      case 'openUrl': s = `Open URL ${a.url || '(url not set)'}`; break;
      case 'httpRequest': s = `HTTP ${a.method || 'GET'} ${a.url || '(url not set)'}${a.body ? ' with body: ' + a.body : ''}`; break;
      case 'fileEdit': s = `File ${a.operation || 'edit'}: ${a.path || '(path not set)'}${a.content ? ' — content: ' + a.content : ''}`; break;
      default: s = 'Custom action';
    }
    if (a.delay > 0) s = `After ${a.delay} seconds: ${s}`;
    if (a.when && a.when.var) s += ` — only if ${FT.whenText(a.when)}`;
    if (a.condition) s += ` — only if: ${a.condition}`;
    if (a.note) s += ` — note: ${a.note}`;
    return s;
  }

  function visualSummary(el) {
    const v = el.visual;
    const bits = [];
    if (el.type === 'image') bits.push(v.image ? `image ${v.image}` : 'image placeholder');
    else if (v.fill) bits.push(`fill ${v.fill}`);
    if (v.fillType === 'image') bits.push(`image fill ${v.fillImage || '(none chosen)'} (${v.fillFit || 'cover'})`);
    if (v.fillType === 'gradient') bits.push(`gradient fill ${v.gradFrom} → ${v.gradTo} at ${v.gradAngle}°`);
    if (v.strokeWidth > 0) bits.push(`border ${v.strokeWidth}px ${v.borderStyle && v.borderStyle !== 'solid' ? v.borderStyle + ' ' : ''}${v.stroke}`);
    if (v.shape && v.shape !== 'rect') bits.push(`shape ${v.shape}`);
    if (v.radius > 0 && (!v.shape || v.shape === 'rect')) bits.push(`radius ${v.radius}`);
    if (v.opacity != null && v.opacity < 1) bits.push(`opacity ${v.opacity}`);
    if (v.shadow) bits.push(`shadow ${v.shadowX || 0}px ${v.shadowY == null ? 6 : v.shadowY}px blur ${v.shadowBlur == null ? 18 : v.shadowBlur}px ${v.shadowColor || ''} @${v.shadowOpacity == null ? 0.22 : v.shadowOpacity}`);
    if (v.cursor && v.cursor !== 'auto') bits.push(`cursor ${v.cursor}`);
    if (v.strokeWidth > 0) {
      const off = [['top', v.borderTop], ['right', v.borderRight], ['bottom', v.borderBottom], ['left', v.borderLeft]].filter(([, on]) => on === false).map(([n]) => n);
      if (off.length) bits.push(`border only on ${['top', 'right', 'bottom', 'left'].filter((n) => !off.includes(n)).join('+') || 'no side'}`);
    }
    if (v.textShadow) bits.push(`text shadow ${v.tsX}px ${v.tsY}px blur ${v.tsBlur}px ${v.tsColor} @${v.tsOpacity}`);
    if (el.type === 'graphic') bits.push(`glyph ${v.glyph}`);
    if (el.type === 'sketch') bits.push(`freehand sketch of ${(v.strokes || []).length} stroke(s) — a hand-drawn idea, see the notes`);
    if (['text', 'button', 'textbox', 'shape', 'panel'].includes(el.type) && (v.text || el.type === 'textbox')) {
      if (v.text) bits.push(`text "${v.text.replace(/\n/g, ' ⏎ ')}"`);
      if (el.type === 'textbox' && v.placeholder) bits.push(`placeholder "${v.placeholder}"`);
      bits.push(`${v.fontFamily} ${v.fontSize}px${v.fontWeight !== '400' ? ' bold' : ''}${v.italic ? ' italic' : ''} ${v.textColor}${v.lineHeight && v.lineHeight !== 1.25 ? ' line-height ' + v.lineHeight : ''}${v.letterSpacing ? ' letter-spacing ' + v.letterSpacing + 'px' : ''}`);
    }
    return bits.join(', ');
  }

  function elementTree(frame, parentId, depth, out) {
    for (const el of frame.elements.filter((e) => (e.parentId || null) === parentId)) {
      const pad = '  '.repeat(depth);
      const meta = `${FT.ELEMENT_TYPES[el.type] ? FT.ELEMENT_TYPES[el.type].label : el.type} at (${f(el.x)}, ${f(el.y)}) size ${f(el.w)}×${f(el.h)}${el.rotation ? ', rotated ' + el.rotation + '°' : ''}${el.visibleAtStart === false ? ', hidden at start' : ''}${el.locked ? ', locked in the editor' : ''}`;
      out.push(`${pad}- **${el.name}** — ${meta}`);
      const vs = visualSummary(el);
      if (vs) out.push(`${pad}  - look: ${vs}`);
      if (el.controls && el.controls.dynamicEdit) out.push(`${pad}  - DynamicEdit: yes${el.controls.dynamicEditNote ? ' — ' + el.controls.dynamicEditNote : ''}`);
      if (el.notes) out.push(`${pad}  - notes: ${el.notes.replace(/\n/g, ' ⏎ ')}`);
      elementTree(frame, el.id, depth + 1, out);
    }
  }

  function frameMarkdown(full, opts, level) {
    let frame = full;
    const only = opts.onlyElements && opts.onlyElements.length ? new Set(opts.onlyElements) : null;
    if (only) {
      const keep = new Set();
      let grew = true;
      for (const e of full.elements) if (only.has(e.id)) keep.add(e.id);
      while (grew) { grew = false; for (const e of full.elements) if (e.parentId && keep.has(e.parentId) && !keep.has(e.id)) { keep.add(e.id); grew = true; } }
      const els = full.elements.filter((e) => keep.has(e.id)).map((e) => (e.parentId && keep.has(e.parentId) ? e : Object.assign({}, e, { parentId: null })));
      frame = Object.assign({}, full, { elements: els, events: [], timers: [], notes: '' });
    }
    const hh = '#'.repeat(Math.min(level, 6));
    const out = [];
    out.push(`${hh} Frame: ${frame.name}`);
    if (frame.description) out.push(frame.description);
    out.push(`Canvas ${frame.canvas.w}×${frame.canvas.h}, background ${frame.canvas.bg}${frame.canvas.bgImage ? `, background image ${frame.canvas.bgImage} (${frame.canvas.bgFit || 'cover'})` : ''}. ${FT.plural(frame.elements.length, 'element')}${only ? ' (a selection from this frame; x/y of top-level items are relative to their original parent)' : ''}.`);
    if (frame.notes) out.push(`Frame notes: ${frame.notes}`);
    if (frame.elements.length) {
      out.push('', '**Elements**');
      elementTree(frame, null, 0, out);
    }
    const behaviour = [];
    for (const ev of frame.events || []) {
      if (!ev.actions.length) continue;
      behaviour.push(ev.trigger === 'onKeyPress' ? `- On key press${ev.key ? ' "' + ev.key + '"' : ' (any key)'} anywhere in this frame:` : `- When the frame loads:`);
      ev.actions.forEach((a, i) => behaviour.push(`  ${i + 1}. ${describeAction(a, full)}`));
    }
    for (const el of frame.elements) {
      if (el.controls && el.controls.link) behaviour.push(`- Clicking "${el.name}" is a hyperlink: it opens ${el.controls.link}`);
      for (const ev of (el.controls && el.controls.events) || []) {
        behaviour.push(`- ${FT.triggerLabel(ev.trigger)}${ev.trigger === 'onKeyPress' && ev.key ? ' "' + ev.key + '"' : ''} on "${el.name}":`);
        if (!ev.actions.length) behaviour.push('  (no actions)');
        ev.actions.forEach((a, i) => behaviour.push(`  ${i + 1}. ${describeAction(a, full)}`));
      }
    }
    if (behaviour.length) out.push('', '**Behaviour**', ...behaviour);
    if ((frame.timers || []).length) {
      out.push('', '**Timers**');
      for (const t of frame.timers) {
        out.push(`- "${t.name}": ${t.repeat ? 'every' : 'after'} ${t.delayMs} ms${t.autoStart ? ', starts automatically when the frame loads' : ', started by an action'}`);
        t.actions.forEach((a, i) => out.push(`  ${i + 1}. ${describeAction(a, full)}`));
      }
    }
    const steps = {};
    for (const el of frame.elements) for (const a of el.anims || []) (steps[a.step || 0] = steps[a.step || 0] || []).push([el, a]);
    const stepKeys = Object.keys(steps).map(Number).sort((a, b) => a - b);
    if (stepKeys.length) {
      out.push('', '**Animations by step**');
      for (const k of stepKeys) {
        out.push(`- Step ${k}${k === 0 ? ' (on load)' : ''}:`);
        steps[k].forEach(([el, a]) => out.push(`  - "${el.name}": ${(FT.ANIMS[a.kind] || { label: a.kind }).label}, ${a.duration} ms${a.delay ? ', delay ' + a.delay + ' ms' : ''}`));
      }
    }
    if (opts.includeJson) out.push('', '<details><summary>Exact frame data (JSON)</summary>', '', '```json', JSON.stringify(stripFrame(frame)), '```', '', '</details>');
    return out.join('\n');
  }
  function stripFrame(fr) {
    const { seqId, blockId, created, updated, ...rest } = fr; // eslint-disable-line no-unused-vars
    return rest;
  }

  /** scope: {kind:'project'|'block'|'sequence'|'frame', ids:[...]} */
  async function build(scope, opts) {
    opts = Object.assign({ includeJson: false, includeGuide: true }, opts || {});
    const p = M().project();
    const out = [];
    out.push(`# ${p.title}`);
    out.push(`Project type: ${p.type}.${p.description ? ' ' + p.description : ''}`);
    if (opts.includeGuide) out.push('', AI_GUIDE);
    const vars = M().variables ? M().variables() : [];
    if (vars.length) {
      out.push('', '## Variables', 'Project-wide state (name = initial value):');
      vars.forEach((v) => out.push(`- **${v.name}** = ${v.initial === '' ? '""' : v.initial}${v.note ? ' — ' + v.note : ''}`));
    }
    if (scope.elementIds && scope.elementIds.length) opts = Object.assign({}, opts, { onlyElements: scope.elementIds });
    const frameIds = M().framesIn(scope.kind, scope.ids || []);
    // Group by block/sequence preserving order.
    let lastB = null, lastS = null, count = 0;
    for (const id of frameIds) {
      let fr;
      try { fr = await M().getFrame(id); } catch (e) { out.push('', `> Frame ${id} could not be read: ${e.message}`); continue; }
      const loc = { b: M().getBlock(fr.blockId), s: M().getSeq(fr.seqId) };
      if (!loc.b || !loc.s) continue;
      if (loc.b.id !== lastB) {
        out.push('', `## Block: ${loc.b.name}`);
        if (loc.b.description) out.push(loc.b.description);
        lastB = loc.b.id; lastS = null;
      }
      if (loc.s.id !== lastS) {
        out.push('', `### Sequence: ${loc.s.name}`);
        if (loc.s.description) out.push(loc.s.description);
        lastS = loc.s.id;
      }
      out.push('', frameMarkdown(fr, opts, 4));
      count++;
    }
    if (!count) out.push('', '_No frames in this selection._');
    return { text: out.join('\n') + '\n', frames: count };
  }

  FT.exporter = { AI_GUIDE, build, describeAction };
})(globalThis);
