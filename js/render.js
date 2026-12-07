/* Feature Tracker — render: the ONE renderer used by editor, thumbnails and player. Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const R = (FT.render = {});

  const CLIP = {
    triangle: 'polygon(50% 0, 100% 100%, 0 100%)',
    diamond: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)',
    hexagon: 'polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%)',
    // v0.7 — a Paint-like set. Everything scales with the element's width and height.
    rtriangle: 'polygon(0 0, 100% 100%, 0 100%)',
    trapezoid: 'polygon(20% 0, 80% 0, 100% 100%, 0 100%)',
    parallelogram: 'polygon(25% 0, 100% 0, 75% 100%, 0 100%)',
    pentagon: 'polygon(50% 0, 100% 38%, 82% 100%, 18% 100%, 0 38%)',
    octagon: 'polygon(30% 0, 70% 0, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0 70%, 0 30%)',
    star: 'polygon(50% 0, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%)',
    plus: 'polygon(35% 0, 65% 0, 65% 35%, 100% 35%, 100% 65%, 65% 65%, 65% 100%, 35% 100%, 35% 65%, 0 65%, 0 35%, 35% 35%)',
    cross: 'polygon(20% 0, 50% 30%, 80% 0, 100% 20%, 70% 50%, 100% 80%, 80% 100%, 50% 70%, 20% 100%, 0 80%, 30% 50%, 0 20%)',
    chevron: 'polygon(0 0, 70% 0, 100% 50%, 70% 100%, 0 100%, 30% 50%)',
    callout: 'polygon(0 0, 100% 0, 100% 75%, 40% 75%, 20% 100%, 25% 75%, 0 75%)',
    arrowRight: 'polygon(0 30%, 60% 30%, 60% 0, 100% 50%, 60% 100%, 60% 70%, 0 70%)',
    arrowLeft: 'polygon(100% 30%, 40% 30%, 40% 0, 0 50%, 40% 100%, 40% 70%, 100% 70%)',
    arrowUp: 'polygon(30% 100%, 30% 40%, 0 40%, 50% 0, 100% 40%, 70% 40%, 70% 100%)',
    arrowDown: 'polygon(30% 0, 70% 0, 70% 60%, 100% 60%, 50% 100%, 0 60%, 30% 60%)',
    arrowBoth: 'polygon(0 50%, 20% 0, 20% 30%, 80% 30%, 80% 0, 100% 50%, 80% 100%, 80% 70%, 20% 70%, 20% 100%)',
    lineArrow: 'polygon(0 42%, 88% 42%, 88% 15%, 100% 50%, 88% 85%, 88% 58%, 0 58%)',
    line: 'polygon(0 40%, 100% 40%, 100% 60%, 0 60%)',
    vline: 'polygon(40% 0, 60% 0, 60% 100%, 40% 100%)',
  };
  /** Turn a CLIP polygon into SVG points on a 0-100 box (used to draw an outline, because a clipped CSS border would be cut off). */
  const clipPoints = (poly) => poly.slice(8, -1).split(',').map((p) => p.trim().split(/\s+/).map((n) => parseFloat(n) || 0).join(' ')).join(' ');
  const SVGNS = 'http://www.w3.org/2000/svg';
  const JUSTIFY = { left: 'flex-start', center: 'center', right: 'flex-end' };
  const ALIGNV = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };

  const D = (x, d) => (x == null ? d : x); // older frames lack the newer visual fields: fall back to defaults
  const rgba = (hex, a) => {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : `rgba(20,30,60,${a})`;
  };

  function applyStyle(node, el, opts) {
    const v = el.visual;
    const mode = (opts && opts.mode) || 'edit';
    const s = node.style;
    s.left = el.x + 'px'; s.top = el.y + 'px'; s.width = el.w + 'px'; s.height = el.h + 'px';
    const ghost = mode === 'edit' && el.visibleAtStart === false;
    s.opacity = ghost ? Math.min(v.opacity == null ? 1 : v.opacity, 0.4) : (v.opacity == null ? 1 : v.opacity);
    node.classList.toggle('ghost', ghost);
    node.classList.toggle('ft-hidden', mode !== 'edit' && el.visibleAtStart === false);
    // Fill. When the fill is partly transparent it is painted on a layer behind the content, so text, children and borders stay opaque.
    const fo = Math.min(1, Math.max(0, D(v.fillOpacity, 1)));
    let tgt = node;
    if (fo < 1) {
      if (!node._bgl) { node._bgl = document.createElement('div'); node._bgl.className = 'ft-bgl'; node.insertBefore(node._bgl, node.firstChild); }
      tgt = node._bgl; tgt.style.opacity = String(fo);
      s.background = 'transparent'; s.backgroundImage = 'none'; node.dataset.fillsrc = '';
    } else if (node._bgl) {
      node._bgl.remove(); node._bgl = null; node.dataset.fillsrc = '';
    }
    const ts = tgt.style;
    if (v.fillType === 'image') {
      ts.background = 'transparent';
      const want = v.fillImage || '';
      if (tgt.dataset.fillsrc !== want) {
        tgt.dataset.fillsrc = want;
        ts.backgroundImage = 'none';
        if (want) FT.store.assetUrl(want).then((u) => { if (tgt.dataset.fillsrc === want) ts.backgroundImage = `url("${u}")`; }).catch(() => {});
      }
      const fit = D(v.fillFit, 'cover');
      ts.backgroundSize = fit === 'stretch' ? '100% 100%' : fit === 'tile' ? 'auto' : fit;
      ts.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
      ts.backgroundPosition = 'center';
    } else {
      ts.backgroundImage = ''; tgt.dataset.fillsrc = '';
      ts.backgroundSize = ''; ts.backgroundRepeat = ''; ts.backgroundPosition = '';
      ts.background = v.fillType === 'gradient'
        ? `linear-gradient(${D(v.gradAngle, 90)}deg, ${D(v.gradFrom, '#6c8cff')}, ${D(v.gradTo, '#b06cff')})`
        : (v.fill || 'transparent');
    }
    const poly = CLIP[v.shape] || null;
    if (v.strokeWidth > 0 && v.stroke && !poly) {
      const w = v.strokeWidth + 'px';
      s.borderStyle = D(v.borderStyle, 'solid'); s.borderColor = v.stroke;
      s.borderWidth = [D(v.borderTop, true), D(v.borderRight, true), D(v.borderBottom, true), D(v.borderLeft, true)].map((on) => (on ? w : '0')).join(' ');
    } else s.border = 'none';
    // Clipped shapes (arrows, stars…) get their outline from an SVG layer, because a CSS border would be cut off by the clip.
    if (poly && v.strokeWidth > 0 && v.stroke) {
      if (!node._outline) {
        const svg = document.createElementNS(SVGNS, 'svg');
        svg.setAttribute('class', 'ft-outline'); svg.setAttribute('viewBox', '0 0 100 100'); svg.setAttribute('preserveAspectRatio', 'none');
        const pg = document.createElementNS(SVGNS, 'polygon'); pg.setAttribute('fill', 'none'); pg.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(pg); node.appendChild(svg); node._outline = svg;
      }
      const pg = node._outline.firstChild;
      pg.setAttribute('points', clipPoints(poly)); pg.setAttribute('stroke', v.stroke);
      pg.setAttribute('stroke-width', String(v.strokeWidth * 2)); // half of a centred stroke is clipped away
      const bs = D(v.borderStyle, 'solid');
      pg.setAttribute('stroke-dasharray', bs === 'dashed' ? '10 6' : bs === 'dotted' ? '2 5' : '');
    } else if (node._outline) { node._outline.remove(); node._outline = null; }
    s.borderRadius = v.shape === 'ellipse' ? '50%' : v.shape === 'pill' ? '9999px' : (v.shape && v.shape !== 'rect' ? '0' : (v.radius || 0) + 'px');
    s.clipPath = poly || 'none';
    s.boxShadow = v.shadow
      ? `${D(v.shadowX, 0)}px ${D(v.shadowY, 6)}px ${D(v.shadowBlur, 18)}px ${rgba(D(v.shadowColor, '#141e3c'), D(v.shadowOpacity, 0.22))}`
      : 'none';
    s.rotate = el.rotation ? el.rotation + 'deg' : ''; // 'rotate' (not 'transform') so it composes with animations
    s.cursor = mode === 'play' && v.cursor && v.cursor !== 'auto' ? v.cursor : '';
    s.overflow = el.type === 'panel' ? 'hidden' : '';

    if (node._label) {
      const L = node._label;
      L.textContent = el.type === 'graphic' ? v.glyph : v.text;
      L.style.display = L.textContent ? '' : 'none';
      L.style.fontFamily = `'${v.fontFamily}', system-ui, sans-serif`;
      L.style.fontSize = v.fontSize + 'px';
      L.style.fontWeight = v.fontWeight;
      L.style.fontStyle = v.italic ? 'italic' : 'normal';
      L.style.textDecoration = v.underline ? 'underline' : 'none';
      L.style.color = v.textColor;
      L.style.textAlign = v.align;
      L.style.lineHeight = String(D(v.lineHeight, 1.25));
      L.style.letterSpacing = D(v.letterSpacing, 0) + 'px';
      L.style.textShadow = v.textShadow ? `${D(v.tsX, 1)}px ${D(v.tsY, 1)}px ${D(v.tsBlur, 2)}px ${rgba(D(v.tsColor, '#000000'), D(v.tsOpacity, 0.35))}` : 'none';
      s.justifyContent = JUSTIFY[v.align] || 'center';
      s.alignItems = ALIGNV[v.valign] || 'center';
      L.style.padding = el.type === 'graphic' ? '0' : '4px 8px';
    }
    if (node._input) {
      const I = node._input;
      I.placeholder = v.placeholder || '';
      if (mode !== 'play') I.value = v.text || '';
      I.style.fontFamily = `'${v.fontFamily}', system-ui, sans-serif`;
      I.style.fontSize = v.fontSize + 'px';
      I.style.fontWeight = v.fontWeight;
      I.style.letterSpacing = D(v.letterSpacing, 0) + 'px';
      I.style.color = v.textColor;
      I.style.textAlign = v.align === 'middle' ? 'left' : v.align;
    }
    if (node._sk) {
      const st = Array.isArray(v.strokes) ? v.strokes.filter((s) => s && Array.isArray(s.p) && s.p.length >= 2) : [];
      const key = st.length + ':' + (st.length ? st[st.length - 1].p.length + st[st.length - 1].c + st[st.length - 1].w : '') + ':' + v.sketchW + 'x' + v.sketchH;
      if (node._skKey !== key || node._skRef !== v.strokes) {
        node._skKey = key; node._skRef = v.strokes;
        node._sk.setAttribute('viewBox', `0 0 ${v.sketchW || el.w} ${v.sketchH || el.h}`);
        node._sk.replaceChildren(...st.map((s) => {
          const p = document.createElementNS(SVGNS, 'path');
          p.setAttribute('d', R.strokePath(s.p)); p.setAttribute('stroke', s.c); p.setAttribute('stroke-width', String(s.w));
          p.setAttribute('fill', 'none'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
          return p;
        }));
      }
    }
    if (node._img) {
      node._img.style.objectFit = v.fit || 'contain';
      node._img.alt = (opts && opts.mode === 'thumb') ? '' : (el.notes && el.notes.trim() ? el.notes.trim().slice(0, 120) : el.name || 'Image');
      const want = v.image || '';
      if (node._img.dataset.src !== want) {
        node._img.dataset.src = want;
        node._img.removeAttribute('src');
        node._img.style.visibility = want ? 'visible' : 'hidden';
        node.classList.toggle('empty-img', !want);
        if (want) FT.store.assetUrl(want).then((u) => { if (node._img.dataset.src === want) node._img.src = u; }).catch(() => { node.classList.add('empty-img'); });
      }
    }
  }

  function build(el, opts) {
    const node = document.createElement('div');
    node.className = 'ft-el ft-' + el.type;
    node.dataset.id = el.id;
    if (el.type === 'image') {
      node._img = document.createElement('img');
      node._img.draggable = false;
      node.appendChild(node._img);
    } else if (el.type === 'sketch') {
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'ft-sketch'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
      node._sk = svg; node.appendChild(svg);
    } else if (el.type === 'textbox') {
      node._input = document.createElement(el.visual.multiline ? 'textarea' : 'input');
      if (!el.visual.multiline) node._input.type = 'text';
      node.appendChild(node._input);
    } else {
      node._label = document.createElement('span');
      node._label.className = 'ft-label';
      node.appendChild(node._label);
    }
    applyStyle(node, el, opts);
    return node;
  }

  /** Render a frame into `stage`; returns {id: node}. opts.mode: 'edit' | 'play' | 'thumb' */
  R.frame = function (frame, stage, opts) {
    opts = opts || { mode: 'edit' };
    stage.replaceChildren();
    stage.classList.add('ft-stage');
    stage.classList.toggle('mode-edit', opts.mode === 'edit');
    stage.style.width = frame.canvas.w + 'px';
    stage.style.height = frame.canvas.h + 'px';
    stage.style.background = frame.canvas.bg || '#fff';
    const cv = frame.canvas, want = cv.bgImage || '';
    stage.dataset.bgsrc = want;
    if (want) {
      const fit = cv.bgFit || 'cover';
      stage.style.backgroundSize = fit === 'stretch' ? '100% 100%' : fit === 'tile' ? 'auto' : fit;
      stage.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
      stage.style.backgroundPosition = 'center';
      FT.store.assetUrl(want).then((u) => { if (stage.dataset.bgsrc === want) stage.style.backgroundImage = `url("${u}")`; }).catch(() => {});
    }
    const nodes = {};
    frame.elements.forEach((el) => { nodes[el.id] = build(el, opts); });
    frame.elements.forEach((el) => {
      (el.parentId && nodes[el.parentId] ? nodes[el.parentId] : stage).appendChild(nodes[el.id]);
    });
    return nodes;
  };
  R.applyStyle = applyStyle;
  /** SVG path for a flat [x0,y0,x1,y1…] list: a dot for one point, otherwise a smooth curve through the midpoints. */
  R.strokePath = function (p) {
    if (p.length < 4) return `M${p[0]} ${p[1]} l0.01 0`;
    let d = `M${p[0]} ${p[1]}`;
    for (let i = 2; i < p.length - 2; i += 2) d += ` Q${p[i]} ${p[i + 1]} ${(p[i] + p[i + 2]) / 2} ${(p[i + 1] + p[i + 3]) / 2}`;
    return d + ` L${p[p.length - 2]} ${p[p.length - 1]}`;
  };

  R.thumb = function (frame, width) {
    const k = width / frame.canvas.w;
    const wrap = FT.h('div', { class: 'thumb', style: { width: width + 'px', height: Math.round(frame.canvas.h * k) + 'px' } });
    const stage = FT.h('div', { style: { transform: `scale(${k})`, transformOrigin: '0 0' } });
    R.frame(frame, stage, { mode: 'thumb' });
    wrap.appendChild(stage);
    return wrap;
  };

  /* ---- animations ---- */
  const T = (x, y, o, sc) => ({ transform: `translate(${x}px,${y}px)${sc ? ` scale(${sc})` : ''}`, opacity: o });
  const NONE = { transform: 'none', opacity: 1 };
  const KF = {
    fadeIn: [{ opacity: 0 }, { opacity: 1 }],
    slideInLeft: [T(-90, 0, 0), NONE],
    slideInRight: [T(90, 0, 0), NONE],
    slideInTop: [T(0, -70, 0), NONE],
    slideInBottom: [T(0, 70, 0), NONE],
    zoomIn: [T(0, 0, 0, 0.5), NONE],
    fadeOut: [{ opacity: 1 }, { opacity: 0 }],
    slideOutLeft: [NONE, T(-90, 0, 0)],
    slideOutRight: [NONE, T(90, 0, 0)],
    zoomOut: [NONE, T(0, 0, 0, 0.5)],
    pulse: [{ transform: 'scale(1)' }, { transform: 'scale(1.12)' }, { transform: 'scale(1)' }],
    shake: [{ transform: 'translateX(0)' }, { transform: 'translateX(-10px)' }, { transform: 'translateX(10px)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }],
    spin: [{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }],
    bounce: [{ transform: 'translateY(0)' }, { transform: 'translateY(-20px)' }, { transform: 'translateY(0)' }, { transform: 'translateY(-8px)' }, { transform: 'translateY(0)' }],
    flash: [{ opacity: 1 }, { opacity: 0.15 }, { opacity: 1 }, { opacity: 0.15 }, { opacity: 1 }],
  };
  /** Returns a promise that resolves when the animation completes. */
  R.animate = function (node, kind, o) {
    const kf = KF[kind];
    if (!kf || !node.animate) return Promise.resolve();
    const a = node.animate(kf, { duration: Math.max(1, o.duration || 400), delay: o.delay || 0, easing: 'ease-out', fill: 'backwards' });
    return a.finished.catch(() => {});
  };
})(globalThis);
