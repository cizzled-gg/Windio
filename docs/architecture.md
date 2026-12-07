# Feature Tracker — architecture (working notes, v0.8.0)

Private notes for whoever continues the build. The owner has said they will not review this; it is the
single source of truth for decisions, so keep it current when things change.

## 1. What it is
A visual planning tool: a "graphical prompt architect". The user lays out *frames* (one visual state of a
page of the real app/site being planned), wires behaviour (events → actions), and the tool converts selected
frames/sequences/blocks into a prompt (Markdown, optionally with exact JSON) for an AI that builds the real app.

Hierarchy: **Project → Block → Sequence → Frame → Element**.

## 2. Platform decisions
| Decision | Choice | Why |
|---|---|---|
| Runtime | Plain HTML/CSS/JS, **no build step, no dependencies** | Runs on Windows 11 with only a browser; easy for an AI to edit |
| Script loading | Classic `<script>` tags sharing the global `FT` namespace | ES modules are blocked on `file://` |
| Disk access | File System Access API (`showDirectoryPicker`, readwrite) | Real project folders, no server needed. Chrome/Edge only |
| Launch | `run.bat` starts `python -m http.server` on 127.0.0.1 and opens Edge/Chrome | Secure-context-safe, avoids `file://` quirks |
| Frame storage | One JSON "database" per frame; **one** generic renderer (`render.js`) | Spec: never one HTML per frame |
| Slideshow | `player.js`: full-screen overlay in the app (Stop button) AND `standalone.js`: one self-contained `.html` (v0.2) | Same player code in both |

Python was considered for editing; rejected: a browser-native editor needs no bridge and the same renderer
serves editor, thumbnails and player.

## 3. Project folder layout
```
<project>/
  project.json                         meta + ordered block index [{id, forgotten}]
  blocks/<blockId>/block.json          meta + ordered sequence index [{id, forgotten}]
  blocks/<blockId>/sequences/<seqId>/sequence.json   meta + ordered frame index [{id, name, forgotten}]
  blocks/<blockId>/sequences/<seqId>/frames/<frameId>.json   the frame database
  assets/<id>.<ext>                    imported images
  exports/*.md                         saved AI exports
```
* **Forget** = flag `forgotten:true` in the *parent's index*. Nothing is moved or deleted. (Chosen over renaming
  files: one atomic write, trivially reversible.)
* **Delete**: frames always; blocks only when they contain no sequences at all (including forgotten ones);
  sequences cannot be deleted (spec: forget only).
* Order of children = order of the index array. Forgotten entries stay in the array.
* Frame names are duplicated into the sequence index so lists and the "go to frame" picker need no frame loads.
  `model.renameFrame` is the only place that must keep both in sync.

## 4. Module map (`js/`, load order matters)
1. `core.js` — namespace, ids, clone/debounce, **all enums** (element types, triggers, actions, animations).
2. `store.js` — File System Access wrapper. Serialised write queue, JSON read/write, asset blob URLs, recents (IndexedDB). DOM-free.
3. `model.js` — project/block/sequence/frame operations, counts, frame & element factories, id remapping. DOM-free.
4. `export.js` — scope → Markdown/JSON prompt. DOM-free. `AI_GUIDE` text lives here and in `docs/AI_GUIDE.md`.
5. `ui.js` — `h()` DOM helper, toast, modal, form, confirm, menu, reorder.
6. `render.js` — frame JSON → DOM (edit/thumb/play), animation keyframes.
7. `player.js` — runtime: steps, events, actions, timers, log.
8. `standalone.js` — builds the single-file slideshow: fetches `core/ui/render/player.js` + `styles.css` (needs http, i.e. run.bat; fails with a clear message on file://),
   embeds frames + images (data URLs) as a JSON bundle and a small shim (`FT.model`/`FT.store`) that replaces the project folder. Frames reachable via
   "Go to frame" are included even when outside the exported scope. Player must therefore only use: `FT.h`, `FT.ui.toast/error`, `FT.model.{flush,getFrame,frameName,frameLabel}`,
   `FT.store.assetUrl`, `FT.render`, `FT.ANIMS`, `FT.triggerLabel`. **Adding anything else to player.js requires extending the shim in standalone.js.**
8b. `editor.js` — frame editor (canvas, tree, inspector, undo).
9. `views.js` — home, project, block, sequence pages, variables/search/export dialogs, drag-reorder (`sortable`).
10. `app.js` — menu bar, routing, new/open project flows.
11. `playerapp.js` — only used by `player.html` (which loads core, store, model, ui, render, player — *not* editor/views/export). Opens the folder with `mode:'read'`
    (`store.pickFolder('read')`); `model.open` and `getFrame` never write, and a test asserts `project.json` is byte-identical after playing.

DOM-free modules are testable in Node (`vm`) or headless Chrome with a mock directory handle (`test/`).

## 5. Frame schema (schema v1)
```
frame: { id, seqId, blockId, name, description, created, updated,
         canvas:{w,h,bg}, elements:[Element], events:[{id,trigger:'onLoad',actions}],
         timers:[{id,name,delayMs,repeat,autoStart,actions}], notes }
element: { id, type, name, parentId|null, x,y,w,h   (x,y relative to parent), rotation (deg, v0.4),
           visibleAtStart, visual:{…}, controls:{events:[{id,trigger,actions}], dynamicEdit, dynamicEditNote},
           anims:[{id,kind,step,duration,delay}], notes }
action:  { id, type, …params, condition (free text), when:{var,op,value}|undefined, note }
project.json also holds  variables:[{name,initial,note}]
```
* Action types added in v0.5: `goBack`, `playAnim {target,kind}`, `setVar {variable,op:set|add|toggle,value}`, `openUrl {url}`. Triggers added: `onRightClick`, `onLongPress`,
  `onKeyPress {key}` (text boxes), frame-level `onKeyPress`. `FT.evalWhen` evaluates the structured `when` guard; the free-text `condition` is still never executed.
  Variable values are typed by `FT.parseValue` (true/false/number/text). `{{name}}` in element text is interpolated by the player.
* v0.5 visuals: `fillType:'image'` (`fillImage` asset path, `fillFit` cover|contain|stretch|tile), per-side borders (`borderTop/Right/Bottom/Left`), text shadow (`textShadow`,`tsX/Y/Blur/Color/Opacity`).
  Both asset fields (`visual.image`, `visual.fillImage`) are collected by `standalone.js` and by frame packages.
* Array order of `elements` = z-order among siblings (later = on top). Parents contain children via `parentId`.
* **Steps** (PowerPoint-like): `anim.step` 0 plays on frame load; step n plays when step n is reached
  (`nextStep`/`gotoStep` actions, or the player's Next-step button). Entrance anims on elements that
  start hidden reveal them.
* **If/else logic** is deliberately *not* executable: each action has a free-text `condition` and `note` for the AI
  to interpret. The player runs actions unconditionally and logs the condition.
* Style set (v0.4): solid or linear-gradient fill (`fillType`,`gradFrom`,`gradTo`,`gradAngle`), stroke colour/width/style (`borderStyle`), radius, shape, opacity,
  shadow with offset/blur/colour/alpha (`shadowX/Y/Blur/Color/Opacity`), rotation, font family/size/weight/italic/underline/colour/align, `lineHeight`, `letterSpacing`,
  `cursor` (applied in play only). All defaults live in `model.BASE_VISUAL`; `getFrame` merges it into every loaded element, so **files written by older versions load with
  defaults** (renderer also falls back via `D()`). When adding a visual field: add it to `BASE_VISUAL`, `render.applyStyle`, the inspector, and `export.visualSummary`.
  Rotation uses the CSS `rotate` property (not `transform`) so it composes with WAAPI animations that animate `transform`. Since v0.5 resize handles work in the element's own
  (rotated) axes and keep the opposite corner fixed; a rotated *parent* still does not rotate the selection box of its children — known limitation.

## 6. Editor behaviour (as built)
* Mousedown selects; moving > 4px starts a drag; element stays selected afterwards. Hover ≠ select: hover adds the
  `.hl` glow on the canvas and in the tree, in both directions.
* Drop logic: after a drag, the deepest Panel that fully contains the element becomes its parent (so dragging out
  of a panel un-parents it). Only Panels can contain.
* Undo/redo = whole-frame JSON snapshots (cap 200). Every edit, including drags and resizes, is one undo step.
* Autosave: 300 ms debounce, flushed on leaving the editor and best-effort on `beforeunload`.
* **Selection model:** `S.multi` = ordered ids, `S.sel` = primary (last clicked). Ctrl/Shift+click (canvas or tree) toggles; rubber-band on empty canvas
  (shift/ctrl adds; panels are only picked when fully enclosed so you can marquee over them); Ctrl+A = all. `topLevel(ids)` drops any id whose ancestor is also
  selected, because children travel with their parent: drag, nudge, align, duplicate, delete, copy and z-order all operate on top-level selected roots.
  Plain click (no drag) on a member of a multi-selection collapses to that element. Single selection shows resize handles; multi shows per-element outlines + group box.
* **Multi inspector:** align left/centre/right/top/middle/bottom and distribute H/V (needs ≥3). Property editing needs a single selection.
* **Copy / cut / paste (Ctrl+C/X/V, also buttons):** clipboard is `FT.editor.clipboard` (in memory, survives opening other frames, lost on page reload; not shared across projects
  because image paths are project-relative). Paste = `reidClone` (all nested ids fresh, internal references remapped), roots re-parented to frame root (absolute position kept) or into the
  *selected panel* (clamped inside) — unless that panel is what the previous paste just created, so repeated Ctrl+V cascades by 16px. Names are made unique. Action `target`/`timerId`
  that do not exist in the destination frame are cleared; `frameId` links are kept.
* **Tree drag & drop (HTML5 DnD on the left list):** rows are front-first. Upper half of a row = placed in front of it, lower half = behind it, middle of a *Panel* row = becomes its child,
  empty list space = frame root. Absolute position is preserved (clamped inside the new panel). Dropping onto itself/its own descendants is refused. Dragging a member of a multi-selection moves all of them.
* **Snapping (v0.4):** while dragging (single or group) the moving bounding box's left/centre/right and top/middle/bottom snap to the same lines of every element outside
  the moving subtrees and to the canvas edges/centre, threshold 6 screen-px (`6 / scale` canvas px). Pink guide lines show the matched lines and disappear on drop. Alt bypasses;
  the toolbar "Snap" checkbox disables (per editor session, not persisted). Not applied to resize or arrow-key nudging.
* Left sidebar = element tree with names; hovering a row shows a read-only property popup. Right panel edits the
  selected element in big categories: Identity, Layout, Visual Deco, Controls, Anims, Notes. With nothing selected
  it edits the frame (canvas, timers, onLoad actions, notes).

## 7. Deviations from the original brief (and why)
* Slideshow is available both as an in-app overlay and (v0.2) as an exported single HTML (`Export for AI… → Download slideshow`). It is
  generated per export, not a fixed `S.html` that opens projects itself; Stop returns to a landing page rather than "the program".
* "Click-hold to select" is implemented as select-on-mousedown + drag threshold; strictly a superset.
* Forgotten-frame count on a block card counts frames flagged forgotten anywhere in that block's sequences (including
  inside forgotten sequences).

## 7b. Testing (v0.1–v0.3)
* `node test/model.test.js` — 18 checks of store/model/export (incl. moveFrame, moveSeq, old-format frames, export of new visuals) against an in-memory folder (`test/mock-fs.js`).
* `node test/ui.test.js` — 17 end-to-end checks in headless Chromium (needs `playwright`). The folder picker is routed to the
  browser's OPFS so real File System Access calls run. IndexedDB is disabled in that test because storing an OPFS handle in
  IndexedDB crashes the sandbox's Chrome; consequently the **Recent projects list was never exercised** and needs a manual
  check on a real Windows Chrome/Edge (File → Open, then reload and look for the recent entry).
* Bugs found by looking at screenshots (fixed): player stage mis-centred (transform-origin), CSS class clash `.anim`
  between inspector and player log (log kinds are now `k-*`). Keep UI class names unique per area.
* `node test/ui2.test.js` — 9 checks: forgotten blocks/sequences UI, image import, timers, go-to-frame, standalone slideshow opened from `file://` (no network requests).
* `node test/ui3.test.js` — 13 checks: multi-select, marquee, group drag/undo, align/distribute, copy/cut/paste across frames (incl. dangling-reference cleanup, paste into panel),
  tree drag-drop (before/after/inside/root, refusal, undo), Move-to-sequence via UI.
* Bugs found by these tests and fixed: repeated paste stacked copies exactly on top of each other; pasting twice nested the copy inside the first pasted panel (see paste rule above).
* `node test/ui4.test.js` — 11 checks: inspector → rendering for gradient/border style/shadow/rotation/cursor, same visuals in the player, snapping (edge, Alt bypass, toggle, canvas centre,
  guide lines appear and clear), Move-sequence-to-block via UI.
* `node test/ui5.test.js` — 10 checks: rotation handle (Shift snaps 15°), rotated resize keeps the opposite corner fixed, group resize, per-side borders, text shadow, image fill (import → render → AI export →
  standalone embed), export of selected elements only, snap/zoom prefs persisting (localStorage).
* `node test/ui6.test.js` — 8 checks: drag-reorder blocks/frames (HTML5 DnD), project search (names, descriptions, element text, notes; hit opens editor with the element selected), frame package
  save → import into a *different* project (fresh ids, links remapped, images and variables brought along, links outside the package cleared and reported, wrong file rejected).
* `node test/ui7.test.js` — 6 checks: `player.html` (read-only mode requested, plays, follows Go-to-frame, Stop/Escape return to overview, project.json unchanged).
* `node test/ui8.test.js` — 16 checks: variables dialog, typed initial values, `{{name}}`, `when` skipping/running, right click, long press, text-box and frame key events, play animation, go back, variables across
  frames, inspector "only if" row, AI export text, standalone embeds variables. **This test found a real bug** (variables dialog rendered "[object HTMLDivElement]" because an array was passed to `replaceChildren`); fixed.
* `node test/robust.test.js` — 28 node-only checks: seeded random-operation fuzzing of the model (6 seeds × 400 ops over add/rename/forget/reorder/move frame+sequence/duplicate/delete, with periodic flush → close → reopen and a
  disk-vs-index audit: every index entry has a file, no orphan frame files, no duplicate ids, names never reach file paths), corrupt/missing project/block/sequence/frame files, odd frame JSON (null elements, unknown types,
  NaN geometry, parent cycles), closed-project errors, 300 rapid saves, 40 parallel addFrame, hostile frame packages (`__proto__`, tiny ids, duplicate ids, bad/empty images, path tricks in asset keys, 3000-element frame,
  200-frame package, round-trip equality), nasty names through export and search.
* `node test/robust2.test.js [n]` — 14 browser scenarios (run one by number to debug; each launches a fresh project): failed disk write, A↔B on-load loop, 0 ms timer, HTML/script text in every UI surface incl. the standalone
  slideshow, editor fuzz (3 seeds × 120 UI actions, validity after every step, undo-all/redo-all round trip, disk compared to memory), rotated-resize property test (60 random cases), 600-frame project (cold reopen/search/export
  timings are printed), 5000 elements and absurd geometry, damaged frame file, rapid open/close/route changes + tiny/huge windows, dangling references while playing, bad package files through the UI.
* Defects these suites found and that were fixed in 0.5.1: (1) a failed frame write was swallowed (`console.error` only) so the editor said "All changes saved" — `scheduleSave` now records failures, `model.flush` retries them and rejects;
  (2) two frames with "on load → Go to frame" loops spun in microtasks and froze the tab — `player.enter` has a burst guard (>60 entries without yielding) and the log is capped at 500 lines; (3) `getFrame` threw on a null/odd
  element — new `model.sanitizeFrame` repairs every loaded or imported frame; (4) `reidClone` replaced id strings anywhere in the JSON, so a package with tiny ids ("a") corrupted itself and duplicate ids stayed duplicate — it now only
  rewrites reference keys (`id,parentId,frameId,target,timerId`) and sanitising makes ids unique first; (5) an empty or invalid embedded image is rejected before any frame is added.
* `node test/ui9.test.js` — 7 checks with **two real tabs** of one browser context (shared OPFS): the second tab is warned and can decline, can take over, the first tab shows the banner, a stale tab cannot overwrite the new owner,
  closing the stale tab keeps the owner's lock and closing the owner releases it, a reload is not blocked by the tab's own lock. `robust.test.js` also covers the lock with two simulated windows (own FT instance + session id).
* Run all: `for t in model ui ui2 ui3 ui4 ui5 ui6 ui7 ui8 ui9 robust robust2; do node test/$t.test.js; done` (163 checks in total). `node test/_prof.js` is a developer tool (CPU profile of one nudge on 5000 elements), not part of the suite.
* Tests use fixed waits only where a real timer is the thing under test (long press); a hit list that updates asynchronously must be awaited by content, not by presence (a stale-result race bit ui6 once).
* Measured (headless Chromium, Linux): 600 frames — reopen 0.6 s, cold deep search 1.6 s, cold whole-project export 2.4 s, whole-project slideshow 7 MB; 5000 elements — editor opens in 0.7 s but select-all + nudge takes ~3 s
  (each edit snapshots the whole frame for undo); acceptable for real frames (tens of elements), the first thing to optimise if it matters.
* Project lock (v0.5.2): `model.open/create` write `.ft-lock.json` `{session, since, beat, app}` and refresh `beat` every 4 s (`model.lockConfig` is shortened in tests). `open` throws `code:'LOCKED'` (with `.lock`) if a *different* session's beat is
  < 12 s old; `opts.force` takes over; `opts.readOnly` (player.html) never locks and never writes. Every heartbeat first reads the file: if another session now owns it the window calls `store.freeze(msg)` — all ordinary writes then reject with that
  message (the editor shows "Save failed!") — and `model.onLockLost` shows the red banner. `close()` removes the lock only if this window still owns it, using the captured folder handle after pending writes drain (found by a test: the first version
  removed it via the already-cleared store root and never released it). The session id lives in `sessionStorage` so a reload of the same tab is never blocked by its own lock. A closed/crashed tab leaves the lock for ≤ 12 s: opening then asks first.
* Editor performance (v0.5.2): `byId`/`kids` use Map tables rebuilt when `ver` changes (bumped by `edit`, `touch`, `restore`) — they were linear scans called per element (quadratic). The multi-select inspector lists at most 40 names.
  Select-all + nudge on 5000 elements: 2.9 s → 0.9 s (one nudge ≈ 0.6 s; the rest is the full tree/canvas refresh).
* Group rotation (v0.5.2): `startGroupRotate` rotates every top-level selected element about the centre of the union box; children turn with their parent via the DOM. Boxes of already-rotated elements are taken unrotated for the centre — fine for typical use.
* Not covered: HTTP/file actions (simulated only), real Windows/Edge, keyboard drag in tree (mouse only), touch input, the Recent projects list.

## 7c. v0.6.0 additions
* Inspector: `tabbed(scope, tabs)` builds a sticky `.itabs` bar; active tab per scope is kept in `S.tab` and saved in `ft.prefs`. Field builders (`fText/fNum/fRange/fCheck/fSelect/fColor`) capture `tg(obj)` at build time: while `grp` is set (multi-selection) `tg` returns the equivalent objects of every selected element, so one field edit applies to all.
* Lock: `el.locked` (schema, sanitised to boolean). `isLocked(el)` = self or any ancestor. `syncLocks()` toggles `.ft-locked` (`pointer-events:none` in edit mode only); `setSelection`/`select`/`edit`/`restore` all run selections through `unlockedIds`/`dropLocked`, so marquee, select-all, paste and undo can never select a locked element. Tree rows carry a `.lk` padlock button. Export lists "locked in the editor".
* Frame background: `canvas.bgImage` (asset path) + `canvas.bgFit` (cover|contain|stretch|tile). Rendered in `R.frame`; handled by `frameAssetPaths`, package import remapping, standalone asset embedding and the AI export.
* Player: `forward()` = next step else next frame; stage click calls it unless `S.clickAdv` is off, the target is a form control, or an ancestor element has `_consumes` (own click/press/long-press/right-click events). Editor Play passes the whole sequence and the current frame as `startId`. Entrance animations at step ≥ 1 start hidden.
* `model.duplicateSeq(seqId, toBlockId?)` / `duplicateBlock(blockId)` reuse `importFramePackage(..., {keepAssets:true})` (images are shared, not copied); `duplicateBlock` remaps links between sibling sequences afterwards.
* `selftest.html`: Blob-backed in-memory folder fallback when OPFS is unavailable (e.g. under `file://` in some browsers); the slideshow-export check is skipped on `file://`.
* Lite mode: `html[data-lite]` + `ft.lite` in localStorage; CSS-only, excludes `.ft-el` so designs and element animations are unaffected.
* Tests added: `model2`, `ui10` (tabs, multi-edit, lock, save pill stability), `ui11` (Lite, duplicate menus, bg image, slideshow), `selftest.run.js` (runs selftest.html headless over http and file://).

## 7d. v0.7.0 additions
* Schema: `visual.fillOpacity` (0–1, default 1), `controls.link` (string), action `delay` / `seconds`, trigger `onFrameLoad` (element-level), actions `showFor` / `hideFor`; `sanitizeFrame` clamps all of them. `FT.SHAPES` has 24 kinds; non-rect polygons are CSS `clip-path` (`CLIP` in render.js) with an SVG outline layer (`node._outline`) because a CSS border would be clipped.
* Fill transparency: when `fillOpacity < 1` the fill (solid / gradient / image) is painted on a `.ft-bgl` child layer with its own opacity (`node._bgl`), so text, borders and children stay opaque.
* Tree: any element can be a parent (`parentId`); `moveInTree` clamps into the parent and refuses descendants; `dropZone` middle band = "inside". Multi-select: `S.multi` (selectable) + `S.tl` (tree-only picks of locked rows); `treeBar` is the mass-action toolbar; `treeKey` is the keyboard handler (roving tabindex, focus restored after every `refreshTree`).
* Multi-edit: `mix(row, T, key, label)` marks a row `.mixed` when values differ across the group and intercepts mousedown/click/keydown to ask `ui.confirm('Overwrite together?')`; the edit is one `edit()` so one undo. Mass controls use `S.draft` events that are *appended* (copied with fresh ids) to every selected element.
* Reuse: `js/reuse.js` — `FT.reuse.open({frameId, insert})`. "From another frame" renders the other frame (`render.frame`, mode edit) inside the dialog only; "History" scans every frame once, de-duplicates by a signature (type, size, visual, event count, children) and groups by kind. Output is an editor-clipboard object, so inserting = the normal paste path (`reidClone`, unique names, dropped dangling references).
* `model.unreachable()` → `{frames, seqs, blocks}` sets (first project frame exempt; a sequence/block counts as reached only by links from outside it); `views.card({warn})` fills the badge lazily in one batch.
* Player: `delay` handled generically in `run()` (timer entries are in `S.timers` so Stop/frame change cancels them); `showFor`/`hideFor` schedule the restore; element `onFrameLoad` events run after the frame's own On load; hyperlinks only open `http(s)/mailto/tel`; buttons, text boxes and links set `_consumes`, so a control-less button swallows its click.
* Accessibility (`js/a11y.js`, plus changes in ui/editor/player/views): `ui.modal` (role=dialog, aria-labelledby, Tab trap, focus return, safe initial focus), `ui.menu` (role=menu, roving focus, Esc), toasts live regions, `FT.a11y.say()` live region, MutationObserver adds `aria-label` from `title` on icon-only buttons, preferences in `localStorage['ft.a11y']` → `html[data-text|data-contrast|data-motion]`. Text size uses CSS `zoom` on app panels only (never `.ed-center`/canvas, so pointer maths is unaffected; menus/toasts scale by font-size because they are positioned from client rects). Player: `makeKeyboardOperable` (tabindex, role=button, Enter/Space → click); the global Space/Enter handler ignores keys on buttons.
* Found by the new tests: new events defaulted to the first trigger (became "When this frame appears") → now `onClick`.
* Tests added: `ui12` (v0.7 features), `ui13` (accessibility), two new `selftest.html` checks.
* Not covered: real Windows/Edge, screen-reader speech itself (roles/labels/live regions are asserted, the spoken output is not), `zoom` in Firefox older than 126, frame-background-image opacity (not implemented).

## 7e. v0.7.1 — remembering projects
* `store.js`: IndexedDB `feature-tracker` v2 with `recent` (folder handles) and `settings` (`projectsFolder`, `autoOpen`). Every call opens and closes its own connection; if IndexedDB is unavailable `getSetting/setSetting` fall back to memory and `canRemember()` is false (home shows a warning). `permissionState` / `requestPersistence` / `listProjectsIn(dir)` / `makeProjectFolder(dir,title)` (slug, -2, -3…). `_codec` is a test seam (the headless test browser crashes when an OPFS handle is persisted, so tests store stand-ins).
* `app.js`: `newProject` (inside the Projects folder when set, else `newProjectElsewhere`), `openProject` (list dialog when set, else `openElsewhere` with `startIn` = last project), `chooseProjectsFolder`, `autoOpen` (only if permission is already 'granted'; never takes over a locked project; once per page load). `views.home` is guarded so a late render cannot overwrite a project that auto-opened.
* Browsers only allow re-using a saved folder after a user gesture once per visit unless permission is persistent (Chrome/Edge offer “Allow on every visit” for localhost-type origins): that is why Continue exists next to auto-open.

## 7f. v0.8.0 additions
* **Load order** (`index.html`): core, store, model, memfs, bundle, export, flow, ui, render, player, standalone, a11y, reuse, jsondock, editor, views, workspace, cloud, app. `selftest.html` has the same minus workspace/cloud/app.
* **Transitions**: `frame.transition {type, ms}` (`FT.TRANSITIONS`), played by `player.transition()` with the Web Animations API on the stage (skipped for reduced motion / 'none' / the first frame shown). Not in the standalone-export shim beyond what player.js already uses.
* **Theme**: `FT.a11y` pref `theme` → `html[data-theme]`; CSS has an explicit dark block and an OS-follow block guarded by `:not([data-theme=light])`. `[hidden]{display:none!important}` is global (a `display:grid` class used to defeat the attribute).
* **JSON dock** (`jsondock.js`): `create({getFrame, selectedElements, applyFrame})`. Frame scope applies through the editor's `applyFrameJson` (keeps id/seqId/blockId/created/name, `sanitizeFrame`, `pushUndo`, `ver++`, re-selects). Selection scope merges elements by id (missing = deleted, new = appended). Dock height/open/scope in `localStorage['ft.jsondock']`; opening dispatches `resize` so the canvas re-fits.
* **Sketch element** (`type:'sketch'`): `visual.strokes [{c,w,p:[x,y,…]}]` in a `sketchW × sketchH` box drawn as an SVG with `preserveAspectRatio=none` (so resize stretches it). `model.cleanSketch` caps 600 strokes / 6000 numbers, validates colour (`#hex` only), width 0.5–80; the renderer also tolerates junk. Pen tool (`pen` state in editor.js): `penCatch` overlay captures pointer input, strokes accumulate in `pen.strokes`, Done → one `addElement('sketch', …, {x,y})` (one undo). Ctrl+Z inside the pen undoes a stroke.
* **Onion skin**: `S.onion {on, op}` (persisted in `ft.prefs`); `syncOnion()` renders the previous frame (`M().listFrames(seq)`) with `render.frame(mode:'thumb')` into `.onion-layer` (pointer-events none, opacity). Rebuilt only when the previous frame id changes.
* **Images by paste / drop**: `addImageFile(file, centre)`; `document 'paste'` handler. The Ctrl+V keydown still pastes the internal element clipboard synchronously; if the paste event then carries an image, that paste is undone and the image added instead (`keyPaste`). Drop on `.ed-center` places the image centred under the pointer.
* **Flow map**: `flow.js` (DOM-free) `links(frame)`, `build(frames, loaded, nameOf)` → nodes/edges (`goto` real links, `next` order), `layout()`; `views.flowMap` draws SVG + a text `<details>` list. Sequence page toggle persisted in `ft.seqview`.
* **Single-file projects**: `memfs.js` (in-memory FileSystem handle: the whole model/editor runs on it unchanged), `bundle.js` (`pack(dir)` → `{format:'feature-tracker-bundle', files:{path:{t:'text'|'b64', d}}}`, `validate`, `unpack(bundle, dir, patchProject)`). Allowed paths: `project.json`, `blocks/**.json`, `assets/<image>`; never `.ft-lock.json`/`exports/`/`..`/absolute. Limits 4000 files / 60 MB. Everything inside is untrusted and re-sanitised by the model on load.
* **Web workspace** (`workspace.js`, `FT.web`): `newWorkspace`, `openBundle(b,{fork,source,fileHandle,fileName})`, `openFile/pickFile/openUrl`, `saveToFile(asNew)` (showSaveFilePicker + silent re-save 6 s after a write when available, else a download after a name prompt), `saveAsFolder`, `fork`, `confirmLeave`, browser-cache snapshots (IndexedDB v3 store `snapshots`, 8 newest, written 2.5 s after a write via `FT.store.onWrite`), `galleryItems`, `init` (drag-drop, beforeunload, `?open=`). `FT.web.limited()` = no `showDirectoryPicker` → New/Open go to web mode automatically. Fork = `unpack` with a `patchProject` that gives a new `id` and `forkedFrom {title, source, at}`.
* **Cloud** (`js/cloud.js` client, `cloud/worker.js` Worker + KV): see `cloud/README.md`. Backup key = SHA-256 of `feature-tracker:` + normalised code (the code never leaves the browser). The worker re-validates every bundle, rejects bundles containing key/token patterns, rate-limits softly, moderates the gallery (`/submit` → `q:` queue → admin approve → `g:` + `gallery:index`), and has an optional scheduled AI review (`reviewQueue`) that only writes a review (and never publishes unless `AUTO_APPROVE_SCORE` is set).
* Tests added: `ui15`, `ui16`, `ui17` (browser), `flow`, `bundle`, `worker` (node; `fake-kv.js`). `ui17` runs the real worker code behind a local HTTP server — only KV and the Cloudflare runtime are faked.
* Not covered: a real Cloudflare deployment, real Firefox/Android, Windows/Edge, `showSaveFilePicker` on real disks (an OPFS stand-in is used), screen-reader speech.

## 7g. v0.9.0 additions
* **PWA / offline.** `manifest.webmanifest` (relative `start_url`/`scope`, so it works under `/<repo>/` on GitHub Pages; `file_handlers` for `.ftproj`; shortcut `?new=1`; `launch_handler: focus-existing`), `icons/` (192, 512, maskable, apple-touch, favicon, svg), `sw.js`, `js/pwa.js` (`FT.pwa`).
  * `sw.js` precaches `ASSETS` under cache `ft-<VERSION>` plus the gallery; **cache-first** on real hosts, **network-first** on localhost/127.0.0.1 (and `?strategy=network`), so run.bat users always see edited files. `config.json` and `gallery/*` are network-first everywhere (they change at deploy time). Navigation falls back to `index.html` offline; `ignoreSearch` makes `?open=`/`?new=1` hit the cached page. Cross-origin requests (the cloud) are never touched.
  * A new worker waits; `FT.pwa` shows “⟳ Update ready”, `applyUpdate()` flushes the project, posts `SKIP_WAITING`, and the page reloads on `controllerchange` — **only if there already was a controller** (first visit must not reload; this was a real bug caught by the 0.9 tests). Rule: **bump `VERSION` (`npm run bump -- x.y.z`: package.json + js/core.js + sw.js) whenever any cached file changes.** `test/ui18` checks `ASSETS` against what the pages load, and that the three versions agree.
  * `config.json` `{cloudEndpoint}` preconfigures the cloud address for everyone using a hosted copy (`FT.cloud.loadDefaults()`).
* **Gallery:** 13 templates (`tools/make-gallery.js` SPECS → `gallery/index.json` + `.ftproj`); `test/gallery.test.js` validates every one (sanitiser, opens, notes, no broken links).
* **Pen v2 (`editor.js`).** `pen = {on, mode:'pen'|'erase', target, hist, strokes, color, width}`. `penStart(id)` loads an existing sketch's strokes into canvas coordinates (`sketchToCanvas`: undoes `sketchW/H` scaling and the element's rotation, adds `abs()`), hides the original node, and `penCommitTarget` writes back in ONE `edit('Edit sketch')`: the box is refitted in the element's own rotated frame (so rotation is kept), and attached children are shifted by the opposite offset so nothing moves on screen. Eraser = whole-stroke hit test (`strokeHit`, distance to segments ≤ radius + half stroke width; radius = 6 + pen width). `hist` is a snapshot stack for Undo inside the session (draw *and* erase). Erasing everything deletes the sketch, unless other elements are attached to it (then it is kept empty). A sketch inside a *rotated* ancestor is refused (`abs()` ignores ancestor rotation). Keys while pen is on: P / E switch mode, Ctrl+Z undo, Enter/Esc commit. Adding any non-sketch element commits first.
* **Flow map v2 (`flow.js`, `views.js flowMap`).** `links()` now returns `fromEl` (the element whose control causes the arrow; `null` for frame events and timers). Boxes are draggable (pointer events; <4 px = click), positions saved as `sequence.json` → `flowPos {frameId:{x,y}}` through `M.updateSeq`, cleaned on load by `FT.flow.cleanPos` (unknown ids, non-numbers, clamp 0–6000), `layout(graph,{pos})` honours them and grows the canvas. Real “Go to frame” arrows are keyboard-focusable links (`.fl-edge-g.act`, wide invisible `.fl-hit` path) → `editor.open(frame, {select: fromEl})`. Alt+arrows move a focused box (Shift = 40 px). “Reset layout” clears `flowPos`. The sequence page now restores the last view mode (cards/flow) so returning from the editor lands on the map.
* **Tooling.** `test/run-all.js` (runner: auto-detects browser vs Node tests, `--only/--match/--jobs/--bail/--timeout/--list`, writes `test/.last-run.json`), `tools/check-cloud.js` (10 live checks for a deployed Worker; its own test runs the real worker code behind a local server), `tools/build-site.js` (publishable folder + sanity checks), `tools/bump-version.js`, `.devcontainer/`, `.github/workflows/{test,pages}.yml`, `docs/DEPLOY.md`, `docs/TESTING.md`.
* Not covered: the OS install sheet on Android, a real Cloudflare account, the real Anthropic API, Windows/Edge, screen-reader speech.

## 8. Known gaps / roadmap
* Done in v0.3: multi-select & group move, align/distribute, copy/cut/paste between frames, move frames between sequences (`model.moveFrame`; frame ids never change so links survive),
  drag-reorder / re-parent in the element tree.
* Done in v0.4: richer visual properties (above), snapping + guides, `model.moveSeq` (moves a sequence and all its frames, forgotten included, to another block; crash-safe order:
  load all, write new, switch indexes, delete old folder last).
* Done in v0.5: variables + structured `when` guards + new triggers/actions; rotation handle, rotation-aware resize, group resize; per-side borders, text shadow, image fills; persisted snap/zoom;
  export of selected elements; drag-reorder cards; frame packages (`model.buildFramePackage` / `importFramePackage`); project search (`model.search`); `player.html`.
* Not yet: moving frames/sequences between parents by dragging cards (use the ⋮ menu); scroll/drag triggers; search-and-replace; a Recent list in `player.html`.
* Limits to remember: the player *simulates* HTTP request / file edit / open URL (logs only); group resize scales a rotated child's box but not its angle; search loads every frame when "inside frames" is ticked.
* Windows 11 only is a non-goal for code (it is just a browser app) but is the only tested target.
* Multi-window: protected by the heartbeat lock (see above), but it relies on both windows running this version; an older build or another tool writing the folder is not detected.
* Big projects: all block/sequence JSON is loaded at open; frames load lazily. Fine for thousands of frames; revisit
  if sequence indexes get huge.
