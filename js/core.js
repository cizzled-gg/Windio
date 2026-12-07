/* Feature Tracker — core: namespace, helpers, enums. DOM-free. */
(function (g) {
  'use strict';
  const FT = (g.FT = g.FT || {});
  FT.VERSION = '0.9.0';
  FT.FORMAT = 'feature-tracker';
  FT.SCHEMA = 1;

  let counter = 0;
  FT.uid = (prefix) =>
    `${prefix}_${Date.now().toString(36)}${(counter++ % 1296).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  FT.clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
  FT.now = () => new Date().toISOString();
  FT.clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  FT.esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  FT.slug = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'untitled';
  FT.debounce = (fn, ms) => {
    let t = null;
    const d = (...a) => {
      clearTimeout(t);
      t = setTimeout(() => { t = null; fn(...a); }, ms);
    };
    d.flush = (...a) => { if (t) { clearTimeout(t); t = null; fn(...a); } };
    d.cancel = () => { clearTimeout(t); t = null; };
    d.pending = () => t !== null;
    return d;
  };
  FT.plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;

  FT.PROJECT_TYPES = ['Application', 'Website', 'Web app', 'Desktop app', 'Mobile app', 'Game', 'Other'];

  FT.ELEMENT_TYPES = {
    panel: { label: 'Panel', icon: '▭', container: true },
    shape: { label: 'Shape', icon: '◆' },
    button: { label: 'Button', icon: '⏺' },
    text: { label: 'Text', icon: 'T' },
    textbox: { label: 'Text box', icon: '⌶' },
    image: { label: 'Image', icon: '▣' },
    graphic: { label: 'Graphic', icon: '★' },
    sketch: { label: 'Sketch', icon: '✎' },
  };

  FT.TRIGGERS = [
    ['onFrameLoad', 'When this frame appears'],
    ['onClick', 'On click'],
    ['onDoubleClick', 'On double click'],
    ['onPress', 'On mouse press'],
    ['onRelease', 'On mouse release'],
    ['onHover', 'On hover start'],
    ['onHoverEnd', 'On hover end'],
    ['onFocus', 'On focus'],
    ['onBlur', 'On blur'],
    ['onChange', 'On text change'],
    ['onSubmit', 'On Enter / submit'],
    ['onRightClick', 'On right click'],
    ['onLongPress', 'On long press (hold 0.6 s)'],
    ['onKeyPress', 'On key typed in this text box'],
  ];
  /** Frame-level triggers (the frame itself, not an element). onKeyPress listens on the whole frame while it is shown. */
  FT.FRAME_TRIGGERS = [['onLoad', 'When the frame loads'], ['onKeyPress', 'On key press (anywhere in the frame)']];
  FT.triggerLabel = (t) => (FT.TRIGGERS.find((x) => x[0] === t) || [t, t])[1];

  FT.ACTIONS = {
    gotoFrame: 'Go to frame',
    nextStep: 'Next step',
    gotoStep: 'Go to step',
    show: 'Show element',
    hide: 'Hide element',
    showFor: 'Show element for N seconds, then hide',
    hideFor: 'Hide element for N seconds, then show',
    toggle: 'Toggle element',
    setText: 'Set text',
    startTimer: 'Start timer',
    stopTimer: 'Stop timer',
    httpRequest: 'HTTP request',
    fileEdit: 'File edit',
    goBack: 'Go back (previous frame)',
    playAnim: 'Play animation on element',
    setVar: 'Set variable',
    openUrl: 'Open URL',
    custom: 'Custom (describe in note)',
  };

  /* ---- variables & structured conditions (evaluated by the player; free-text conditions are not) ---- */
  FT.VAR_OPS = [['=', 'is equal to'], ['≠', 'is not equal to'], ['>', 'is greater than'], ['<', 'is less than'], ['true', 'is true'], ['false', 'is false']];
  FT.parseValue = (s) => {
    if (typeof s !== 'string') return s;
    const t = s.trim();
    if (/^(true|yes)$/i.test(t)) return true;
    if (/^(false|no)$/i.test(t)) return false;
    if (t !== '' && !isNaN(Number(t))) return Number(t);
    return s;
  };
  FT.evalWhen = (w, vars) => {
    if (!w || !w.var) return true;
    const cur = vars[w.var], v = FT.parseValue(w.value);
    switch (w.op) {
      case '=': return String(cur) === String(v);
      case '≠': return String(cur) !== String(v);
      case '>': return Number(cur) > Number(v);
      case '<': return Number(cur) < Number(v);
      case 'true': return cur === true;
      case 'false': return cur === false || cur === undefined;
      default: return true;
    }
  };
  FT.whenText = (w) => {
    const op = (FT.VAR_OPS.find((o) => o[0] === w.op) || ['', w.op])[1];
    return `variable "${w.var}" ${op}${w.op === 'true' || w.op === 'false' ? '' : ' ' + (w.value === '' || w.value == null ? '""' : w.value)}`;
  };

  FT.ANIMS = {
    fadeIn: { label: 'Fade in', group: 'entrance' },
    slideInLeft: { label: 'Slide in from left', group: 'entrance' },
    slideInRight: { label: 'Slide in from right', group: 'entrance' },
    slideInTop: { label: 'Slide in from top', group: 'entrance' },
    slideInBottom: { label: 'Slide in from bottom', group: 'entrance' },
    zoomIn: { label: 'Zoom in', group: 'entrance' },
    fadeOut: { label: 'Fade out', group: 'exit' },
    slideOutLeft: { label: 'Slide out to left', group: 'exit' },
    slideOutRight: { label: 'Slide out to right', group: 'exit' },
    zoomOut: { label: 'Zoom out', group: 'exit' },
    pulse: { label: 'Pulse', group: 'emphasis' },
    shake: { label: 'Shake', group: 'emphasis' },
    spin: { label: 'Spin', group: 'emphasis' },
    bounce: { label: 'Bounce', group: 'emphasis' },
    flash: { label: 'Flash', group: 'emphasis' },
  };

  FT.SHAPES = [
    ['rect', 'Rectangle'],
    ['ellipse', 'Ellipse'],
    ['pill', 'Pill (rounded ends)'],
    ['triangle', 'Triangle'],
    ['rtriangle', 'Right triangle'],
    ['diamond', 'Diamond'],
    ['trapezoid', 'Trapezoid'],
    ['parallelogram', 'Parallelogram'],
    ['pentagon', 'Pentagon'],
    ['hexagon', 'Hexagon'],
    ['octagon', 'Octagon'],
    ['star', 'Star'],
    ['plus', 'Plus'],
    ['cross', 'Cross (X)'],
    ['chevron', 'Chevron'],
    ['callout', 'Speech bubble'],
    ['arrowRight', 'Arrow →'],
    ['arrowLeft', 'Arrow ←'],
    ['arrowUp', 'Arrow ↑'],
    ['arrowDown', 'Arrow ↓'],
    ['arrowBoth', 'Arrow ↔'],
    ['lineArrow', 'Line with arrow head'],
    ['line', 'Line (horizontal)'],
    ['vline', 'Line (vertical)'],
  ];
  /** How a frame comes onto the screen in a slideshow (like PowerPoint's Transitions). */
  FT.TRANSITIONS = [['none', 'None (cut)'], ['fade', 'Fade'], ['slideLeft', 'Slide in from the right'], ['slideRight', 'Slide in from the left'], ['slideUp', 'Slide in from the bottom'], ['slideDown', 'Slide in from the top'], ['zoom', 'Zoom in'], ['flip', 'Flip']];
  FT.FONTS = ['Segoe UI', 'Arial', 'Georgia', 'Consolas', 'Times New Roman', 'Verdana', 'Trebuchet MS'];
  FT.GLYPHS = ['★', '♥', '✔', '✖', '⚙', '☰', '⌂', '✉', '☎', '⚑', '➜', '＋', '？', '！', '☁', '♪', '🔍', '🔒', '👤', '🛒'];
})(globalThis);
