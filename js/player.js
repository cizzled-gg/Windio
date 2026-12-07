/* Feature Tracker — player: runs frames as a simulation (slideshow). Browser only. */
(function (g) {
  'use strict';
  const FT = g.FT;
  const h = FT.h;

  /**
   * FT.player.open({ frameIds:[...], startId?, onClose? })
   * Full-screen overlay with a Stop button. Events/actions/steps/timers run; conditions are logged, not evaluated.
   */
  FT.player = {
    async open({ frameIds, startId, onClose }) {
      if (!frameIds || !frameIds.length) { FT.ui.toast('Nothing to play: no frames.', 'error'); return; }
      await FT.model.flush();
      const prefGet = () => { try { return localStorage.getItem('ft.pl.clickAdv') !== '0'; } catch (e) { return true; } };
      const S = { clickAdv: prefGet(), list: frameIds.slice(), frameId: null, frame: null, nodes: {}, step: 0, maxStep: 0, timers: [], gen: 0, vars: {}, history: [] };
      (FT.model.variables ? FT.model.variables() : []).forEach((v) => { S.vars[v.name] = FT.parseValue(v.initial); });

      const stage = h('div', { class: 'pl-stage' });
      const scaler = h('div', { class: 'pl-scaler' }, stage);
      const area = h('div', { class: 'pl-area' }, scaler);
      const logBox = h('div', { class: 'pl-log-lines' });
      const logPane = h('aside', { class: 'pl-log', hidden: true }, h('h3', {}, 'Event log'), logBox);
      const opener = document.activeElement;
      const title = h('span', { class: 'pl-title', role: 'status', 'aria-live': 'polite' });
      const stepLbl = h('span', { class: 'pl-step' });
      const nextBtn = h('button', { class: 'btn small', onClick: () => advance() }, 'Next step ▶');
      const advChk = h('input', { type: 'checkbox', checked: S.clickAdv, onChange: () => { S.clickAdv = advChk.checked; try { localStorage.setItem('ft.pl.clickAdv', S.clickAdv ? '1' : '0'); } catch (e) { /* private mode */ } } });
      const advLbl = h('label', { class: 'inline pl-adv', title: 'Slideshow: clicking empty parts of the frame goes to the next step or frame (Space and → always do)' }, advChk, 'Click to advance');
      const hint = h('div', { class: 'pl-hint', hidden: true, role: 'status' });
      area.appendChild(hint);
      const bar = h('div', { class: 'pl-bar' },
        h('button', { class: 'btn danger', onClick: () => stop() }, '■ Stop'),
        title, stepLbl, advLbl, nextBtn,
        h('button', { class: 'btn small', title: 'Restart this frame', onClick: () => enter(S.frameId) }, '↺ Restart'),
        h('button', { class: 'btn small', title: 'Previous frame (PageUp)', onClick: () => hop(-1) }, '⏮'),
        h('button', { class: 'btn small', title: 'Next frame (PageDown)', onClick: () => hop(1) }, '⏭'),
        h('button', { class: 'btn small', onClick: () => { logPane.hidden = !logPane.hidden; fit(); } }, 'Log'));
      const overlay = h('div', { class: 'pl', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Slideshow. Arrow keys move between steps and frames, Escape stops.' }, bar, h('div', { class: 'pl-body' }, area, logPane));
      document.body.appendChild(overlay);

      const log = (msg, kind) => {
        logBox.appendChild(h('div', { class: 'pl-line' + (kind ? ' k-' + kind : '') }, msg));
        while (logBox.childElementCount > 500) logBox.firstElementChild.remove(); // keep long runs (fast timers) cheap
        logBox.scrollTop = logBox.scrollHeight;
      };
      function fit() {
        if (!S.frame) return;
        const r = area.getBoundingClientRect();
        const k = Math.min((r.width - 24) / S.frame.canvas.w, (r.height - 24) / S.frame.canvas.h);
        scaler.style.transform = `translate(-50%,-50%) scale(${k > 0 ? k : 1})`;
      }
      const ro = new ResizeObserver(fit);
      ro.observe(area);

      function clearTimers() { S.timers.forEach((t) => (t.repeat ? clearInterval(t.id) : clearTimeout(t.id))); S.timers = []; }
      function stop() {
        S.gen++; clearTimers(); ro.disconnect(); clearTimeout(hintTimer);
        document.removeEventListener('keydown', onKey, true);
        overlay.remove();
        if (opener && opener !== document.body && opener.isConnected && opener.focus) { try { opener.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
        if (onClose) onClose();
      }
      const elByName = (id) => (S.frame.elements.find((e) => e.id === id) || {}).name || id;
      const setVisible = (id, vis) => {
        const n = S.nodes[id];
        if (n) n.classList.toggle('ft-hidden', !vis);
      };
      const isVisible = (id) => S.nodes[id] && !S.nodes[id].classList.contains('ft-hidden');

      /* ---- steps & animation ---- */
      async function playStep(n) {
        const jobs = [];
        for (const el of S.frame.elements) {
          for (const a of el.anims || []) {
            if ((a.step || 0) !== n) continue;
            const node = S.nodes[el.id];
            const grp = (FT.ANIMS[a.kind] || {}).group;
            if (grp === 'entrance') setVisible(el.id, true);
            log(`Step ${n}: ${(FT.ANIMS[a.kind] || { label: a.kind }).label} → "${el.name}"`, 'anim');
            const p = FT.render.animate(node, a.kind, a);
            jobs.push(grp === 'exit' ? p.then(() => setVisible(el.id, false)) : p);
          }
        }
        await Promise.all(jobs);
      }
      function updateBar() {
        stepLbl.textContent = S.maxStep ? `Step ${S.step} / ${S.maxStep}` : 'No steps';
        nextBtn.disabled = S.step >= S.maxStep;
        const i = S.list.indexOf(S.frameId);
        title.textContent = (FT.model.frameLabel(S.frameId) || S.frame.name) + (S.list.length > 1 && i >= 0 ? `   (${i + 1}/${S.list.length})` : '');
      }
      async function goStep(n) {
        n = Math.min(Math.max(0, n), S.maxStep);
        if (n <= S.step && n !== 0) { log(`Already at or past step ${n}`, 'warn'); return; }
        const gen = S.gen;
        while (S.step < n && gen === S.gen) { S.step++; updateBar(); log(`→ Step ${S.step}`, 'step'); await playStep(S.step); }
      }
      const advance = () => (S.step < S.maxStep ? goStep(S.step + 1) : log('No further steps in this frame', 'warn'));
      /** Slideshow forward: the next step if the frame has one, otherwise the next frame. */
      function forward() {
        if (S.step < S.maxStep) return goStep(S.step + 1);
        const i = S.list.indexOf(S.frameId);
        if (i >= 0 && i < S.list.length - 1) return enter(S.list[i + 1]);
        showHint('End of the slideshow', true);
        log('End of the slideshow', 'nav');
      }
      let hintTimer = null;
      function showHint(text, brief) {
        clearTimeout(hintTimer);
        hint.textContent = text; hint.hidden = false; hint.classList.remove('fade'); void hint.offsetWidth;
        if (brief) { hint.classList.add('fade'); hintTimer = setTimeout(() => { hint.hidden = true; }, 2600); }
      }
      stage.addEventListener('click', (e) => {
        if (!S.clickAdv || e.defaultPrevented) return;
        if (e.target.closest && e.target.closest('input,textarea,select')) return;
        // An element that reacts to clicks, presses or long presses keeps them for itself.
        for (let n = e.target; n && n !== stage; n = n.parentElement) if (n._consumes) return;
        forward();
      });

      /* ---- variables in text: {{name}} ---- */
      const tplRe = /\{\{\s*([^{}]+?)\s*\}\}/g;
      function refreshVars() {
        for (const el of S.frame.elements) {
          const n = S.nodes[el.id];
          if (n && n._tpl != null && n._label) {
            n._label.textContent = n._tpl.replace(tplRe, (m, k) => (S.vars[k] == null ? '' : String(S.vars[k])));
            n._label.style.display = n._label.textContent ? '' : 'none';
          }
        }
      }

      /* ---- actions ---- */
      async function run(actions, src) {
        const gen = S.gen;
        for (const a of actions) {
          if (gen !== S.gen) return;
          if (a.when && a.when.var && !FT.evalWhen(a.when, S.vars)) { log(`${src}: skipped (only if ${FT.whenText(a.when)}; it is ${JSON.stringify(S.vars[a.when.var])})`, 'warn'); continue; }
          if (a.delay > 0 && !a._due) {
            log(`${src}: "${FT.ACTIONS[a.type] || a.type}" will run in ${a.delay} s`, 'timer');
            const entry = { tid: null, repeat: false, id: setTimeout(() => { S.timers = S.timers.filter((x) => x !== entry); if (gen === S.gen) run([Object.assign({}, a, { _due: true })], src + ' (delayed)'); }, a.delay * 1000) };
            S.timers.push(entry);
            continue;
          }
          const cond = a.condition ? `  [condition not simulated: ${a.condition}]` : '';
          const tgt = a.target ? elByName(a.target) : '';
          switch (a.type) {
            case 'gotoFrame':
              log(`${src}: go to frame "${FT.model.frameName(a.frameId) || '(none)'}"${cond}`, 'nav');
              if (a.frameId && FT.model.frameName(a.frameId)) { if (S.frameId) S.history.push(S.frameId); await enter(a.frameId); return; }
              log('Frame not set or missing', 'warn');
              break;
            case 'nextStep': log(`${src}: next step${cond}`); await advance(); break;
            case 'gotoStep': log(`${src}: go to step ${a.step}${cond}`); await goStep(Number(a.step) || 0); break;
            case 'show': log(`${src}: show "${tgt}"${cond}`); setVisible(a.target, true); break;
            case 'hide': log(`${src}: hide "${tgt}"${cond}`); setVisible(a.target, false); break;
            case 'toggle': log(`${src}: toggle "${tgt}"${cond}`); setVisible(a.target, !isVisible(a.target)); break;
            case 'showFor': case 'hideFor': {
              const on = a.type === 'showFor', secs = a.seconds != null ? Number(a.seconds) || 0 : 3;
              if (!S.nodes[a.target]) { log(`${src}: ${on ? 'show' : 'hide'} for ${secs} s — element not set`, 'warn'); break; }
              log(`${src}: ${on ? 'show' : 'hide'} "${tgt}" for ${secs} s${cond}`);
              setVisible(a.target, on);
              const entry = { tid: null, repeat: false, id: setTimeout(() => { S.timers = S.timers.filter((x) => x !== entry); if (gen === S.gen) { setVisible(a.target, !on); log(`"${tgt}" ${on ? 'hidden' : 'shown'} again after ${secs} s`); } }, Math.max(0, secs) * 1000) };
              S.timers.push(entry);
              break;
            }
            case 'setText': {
              log(`${src}: set text of "${tgt}" = "${a.text || ''}"${cond}`);
              const n = S.nodes[a.target];
              if (n && n._input) n._input.value = a.text || '';
              else if (n && n._label) { n._tpl = /\{\{/.test(a.text || '') ? a.text : null; n._label.textContent = a.text || ''; n._label.style.display = ''; refreshVars(); }
              break;
            }
            case 'goBack': {
              const prev = S.history.pop();
              log(`${src}: go back${cond}`, 'nav');
              if (prev && FT.model.frameName(prev)) { await enter(prev); return; }
              log('No previous frame', 'warn');
              break;
            }
            case 'playAnim': {
              const node = S.nodes[a.target];
              if (!node) { log(`${src}: play animation — element not set`, 'warn'); break; }
              const grp = (FT.ANIMS[a.kind] || {}).group;
              if (grp === 'entrance') setVisible(a.target, true);
              log(`${src}: play ${(FT.ANIMS[a.kind] || { label: a.kind }).label} on "${tgt}"${cond}`, 'anim');
              const p = FT.render.animate(node, a.kind, { duration: 500 });
              await (grp === 'exit' ? p.then(() => setVisible(a.target, false)) : p);
              break;
            }
            case 'setVar': {
              const k = a.variable;
              if (!k) { log(`${src}: set variable — no variable chosen`, 'warn'); break; }
              const cur = S.vars[k], val = FT.parseValue(a.value);
              if (a.op === 'add') S.vars[k] = (Number(cur) || 0) + (Number(val) || 0);
              else if (a.op === 'toggle') S.vars[k] = cur !== true;
              else S.vars[k] = val;
              log(`${src}: variable "${k}" = ${JSON.stringify(S.vars[k])}${cond}`, 'var');
              refreshVars();
              break;
            }
            case 'openUrl': log(`${src}: open URL ${a.url || '(no url)'} (simulated)${cond}`, 'sim'); break;
            case 'startTimer': startTimer(a.timerId, src + cond); break;
            case 'stopTimer': {
              const t = S.timers.find((x) => x.tid === a.timerId);
              if (t) { (t.repeat ? clearInterval : clearTimeout)(t.id); S.timers = S.timers.filter((x) => x !== t); }
              log(`${src}: stop timer${cond}`);
              break;
            }
            case 'httpRequest': log(`${src}: HTTP ${a.method || 'GET'} ${a.url || '(no url)'} (simulated, not sent)${cond}`, 'sim'); break;
            case 'fileEdit': log(`${src}: file ${a.operation || 'edit'} ${a.path || '(no path)'} (simulated)${cond}`, 'sim'); break;
            default: log(`${src}: custom action${a.note ? ' — ' + a.note : ''}${cond}`, 'sim');
          }
        }
      }
      function startTimer(tid, why) {
        const t = S.frame.timers.find((x) => x.id === tid);
        if (!t) { log('Timer missing', 'warn'); return; }
        if (S.timers.find((x) => x.tid === tid)) return;
        log(`Timer "${t.name}" started (${t.repeat ? 'every' : 'after'} ${t.delayMs} ms)${why ? ' — ' + why : ''}`, 'timer');
        const fire = () => { log(`Timer "${t.name}" fired`, 'timer'); run(t.actions, `Timer "${t.name}"`); };
        const entry = { tid, repeat: !!t.repeat, id: t.repeat ? setInterval(fire, Math.max(50, t.delayMs)) : setTimeout(() => { S.timers = S.timers.filter((x) => x !== entry); fire(); }, Math.max(0, t.delayMs)) };
        S.timers.push(entry);
      }

      /* ---- entering a frame ---- */
      // Loop guard: frames that send each other on load would otherwise spin forever in microtasks and freeze the tab.
      const burst = { n: 0, t: null };
      /** Animate the stage as a new frame arrives (skipped for people who asked their system for reduced motion). */
      function transition(t) {
        if (!t || t.type === 'none' || !stage.animate) return;
        try { if (g.matchMedia && g.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch (e) { /* ignore */ }
        const D = { duration: Math.max(50, t.ms || 450), easing: 'ease-out' };
        const F = {
          fade: [{ opacity: 0 }, { opacity: 1 }],
          slideLeft: [{ transform: 'translateX(14%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          slideRight: [{ transform: 'translateX(-14%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          slideUp: [{ transform: 'translateY(14%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          slideDown: [{ transform: 'translateY(-14%)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          zoom: [{ transform: 'scale(.86)', opacity: 0 }, { transform: 'none', opacity: 1 }],
          flip: [{ transform: 'perspective(900px) rotateY(-70deg)', opacity: 0 }, { transform: 'none', opacity: 1 }],
        }[t.type];
        if (F) { const a = stage.animate(F, D); S.lastTransition = a; }
      }
      async function enter(id) {
        if (++burst.n > 60) {
          S.gen++; clearTimers(); burst.n = 0;
          log('Loop detected: frames kept sending the player to each other without waiting — stopped here.', 'warn');
          FT.ui.toast('Stopped: frames are sending each other in a loop.', 'error');
          return;
        }
        if (!burst.t) burst.t = setTimeout(() => { burst.n = 0; burst.t = null; }, 0);
        const gen = ++S.gen;
        clearTimers();
        let frame;
        try { frame = await FT.model.getFrame(id); } catch (e) { log('Cannot load frame: ' + e.message, 'warn'); FT.ui.error(e); return; }
        if (gen !== S.gen) return;
        S.frameId = id; S.frame = frame; S.step = 0;
        S.maxStep = frame.elements.reduce((m, e) => Math.max(m, ...(e.anims || []).map((a) => a.step || 0), 0), 0);
        S.nodes = FT.render.frame(frame, stage, { mode: 'play' });
        log(`▶ Frame "${frame.name}"`, 'nav');
        if (S.entered) transition(frame.transition);
        S.entered = true;
        for (const el of frame.elements) {
          bind(el, S.nodes[el.id]);
          const n = S.nodes[el.id];
          if (n && n._label && el.type !== 'graphic' && /\{\{/.test(el.visual.text || '')) n._tpl = el.visual.text;
        }
        for (const el of frame.elements) if ((el.anims || []).some((a) => (a.step || 0) >= 1 && (FT.ANIMS[a.kind] || {}).group === 'entrance') && !(el.anims || []).some((a) => (a.step || 0) === 0)) setVisible(el.id, false);
        refreshVars();
        fit(); updateBar();
        const onLoad = (frame.events || []).filter((e) => e.trigger === 'onLoad');
        for (const ev of onLoad) await run(ev.actions, 'On load');
        if (gen !== S.gen) return;
        for (const el of frame.elements) for (const ev of (el.controls && el.controls.events) || []) {
          if (ev.trigger === 'onFrameLoad') { await run(ev.actions, `When the frame appears ("${el.name}")`); if (gen !== S.gen) return; }
        }
        frame.timers.filter((t) => t.autoStart).forEach((t) => startTimer(t.id, 'auto-start'));
        const interactive = frame.elements.some((el) => (el.controls && el.controls.events || []).length) || S.maxStep > 0 || frame.timers.length || (frame.events || []).some((ev) => ev.trigger !== 'onLoad');
        const last = S.list.indexOf(id) === S.list.length - 1;
        if (!interactive) showHint(S.clickAdv ? (last ? 'Nothing interactive here. This is the last frame.' : 'Nothing interactive here. Click anywhere, or press → / Space, for the next frame.') : 'Nothing interactive here. Press → / Space for the next frame.', false);
        else hint.hidden = true;
        await playStep(0);
      }
      function hop(d) {
        const i = S.list.indexOf(S.frameId);
        const j = i + d;
        if (j >= 0 && j < S.list.length) enter(S.list[j]);
        else log('No further frames in this run', 'warn');
      }

      /** Elements with a click control or a link can be reached with Tab and used with Enter / Space, and are announced as buttons. */
      function makeKeyboardOperable(el, node) {
        if (node._kb || el.type === 'textbox') return;
        node._kb = true;
        if (el.type !== 'button') node.setAttribute('role', 'button');
        node.tabIndex = 0;
        const text = (el.visual && (el.type === 'graphic' ? '' : el.visual.text)) || '';
        node.setAttribute('aria-label', (text && text.length < 60 ? text : el.name) || el.name);
        node.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault(); e.stopPropagation();
          node.click();
        });
      }
      function bind(el, node) {
        const evs = ((el.controls && el.controls.events) || []).filter((x) => x.trigger !== 'onFrameLoad');
        const link = el.controls && typeof el.controls.link === 'string' ? el.controls.link.trim() : '';
        // A button (or text box, or hyperlink) keeps its clicks even with no controls: clicking it does nothing, it never advances the slideshow.
        if (el.type === 'button' || el.type === 'textbox' || link) node._consumes = true;
        if (link) {
          node.classList.add('clickable'); node.style.cursor = 'pointer';
          makeKeyboardOperable(el, node);
          node.addEventListener('click', (e) => {
            e.stopPropagation();
            if (!/^(https?:\/\/|mailto:|tel:)/i.test(link)) { log(`Hyperlink on "${el.name}" blocked: only http(s), mailto and tel links open (${link})`, 'warn'); return; }
            log(`Hyperlink on "${el.name}": opening ${link}`, 'nav');
            try { window.open(link, '_blank', 'noopener'); } catch (err) { log('Could not open the link: ' + err.message, 'warn'); }
          });
        }
        if (!evs.length) return;
        const fire = (trigger) => (e) => {
          const mine = evs.filter((x) => x.trigger === trigger);
          if (!mine.length) return;
          if (trigger === 'onClick' || trigger === 'onDoubleClick') e.stopPropagation();
          mine.forEach((ev) => run(ev.actions, `${FT.triggerLabel(trigger)} on "${el.name}"`));
        };
        const has = (t) => evs.some((x) => x.trigger === t);
        if (has('onRightClick')) node.addEventListener('contextmenu', (e) => { e.preventDefault(); fire('onRightClick')(e); });
        if (has('onLongPress')) {
          let tm = null;
          node.addEventListener('mousedown', (e) => { clearTimeout(tm); tm = setTimeout(() => fire('onLongPress')(e), 600); });
          ['mouseup', 'mouseleave'].forEach((n) => node.addEventListener(n, () => clearTimeout(tm)));
        }
        if (node._input && has('onKeyPress')) {
          node._input.addEventListener('keydown', (e) => evs.filter((x) => x.trigger === 'onKeyPress' && (!x.key || x.key.toLowerCase() === e.key.toLowerCase()))
            .forEach((ev) => run(ev.actions, `Key "${e.key}" in "${el.name}"`)));
        }
        const map = { onClick: 'click', onDoubleClick: 'dblclick', onPress: 'mousedown', onRelease: 'mouseup', onHover: 'mouseenter', onHoverEnd: 'mouseleave' };
        for (const [t, dom] of Object.entries(map)) if (has(t)) node.addEventListener(dom, fire(t));
        if (has('onClick') || has('onDoubleClick')) node.classList.add('clickable');
        if (has('onClick') || has('onDoubleClick') || has('onPress')) makeKeyboardOperable(el, node);
        if (['onClick', 'onDoubleClick', 'onPress', 'onRelease', 'onLongPress', 'onRightClick'].some(has)) node._consumes = true;
        if (node._input) {
          if (has('onChange')) node._input.addEventListener('input', fire('onChange'));
          if (has('onFocus')) node._input.addEventListener('focus', fire('onFocus'));
          if (has('onBlur')) node._input.addEventListener('blur', fire('onBlur'));
          if (has('onSubmit')) node._input.addEventListener('keydown', (e) => { if (e.key === 'Enter') fire('onSubmit')(e); });
        }
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.stopPropagation(); stop(); return; }
        // Frame-level "On key press" events take priority over the player's own shortcuts (Space/arrows/PageUp/PageDown).
        const typing = e.target && /INPUT|TEXTAREA/.test(e.target.tagName);
        const mine = S.frame && !(typing && e.key.length === 1)
          ? (S.frame.events || []).filter((ev) => ev.trigger === 'onKeyPress' && (!ev.key || ev.key.toLowerCase() === e.key.toLowerCase())) : [];
        if (mine.length) { e.preventDefault(); mine.forEach((ev) => run(ev.actions, `Key "${e.key}"`)); return; }
        if (typing) return;
        // Space / Enter on a focused button (the bar's buttons, or an element acting as a button) activates that button instead of advancing.
        if ((e.key === ' ' || e.key === 'Enter') && e.target && e.target.closest && e.target.closest('button,[role=button],a,label')) return;
        if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); forward(); }
        else if (e.key === 'ArrowLeft') { e.preventDefault(); hop(-1); }
        else if (e.key === 'PageDown') hop(1);
        else if (e.key === 'PageUp') hop(-1);
      }
      document.addEventListener('keydown', onKey, true);

      FT.player._last = { stop, S };
      area.tabIndex = -1; area.focus({ preventScroll: true });
      await enter(startId && S.list.includes(startId) ? startId : S.list[0]);
    },
  };
})(globalThis);
