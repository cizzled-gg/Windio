# (Project Windio) Feature Tracker v0.9.0

**0.9.0 — installable, offline, sketch editing, interactive flow map, deploy & test tooling**
* **Install it as an app and use it offline** (Chrome/Edge desktop, Android Chrome; iPhone/iPad via Share ▸ Add to Home Screen). Host the files on any HTTPS site (GitHub Pages workflow included), open the address, then *Install app* (menu or browser prompt). After the first visit everything — editor, player, starter templates — works without a connection; “Offline” shows in the top bar and cloud features simply wait. New versions install quietly and show **⟳ Update ready**. `.ftproj` files open with the installed app (desktop Chrome/Edge). On localhost the files are always fetched fresh, so development is unaffected.
* **13 starter templates** in the gallery (added: settings, search with filters, onboarding, notifications, chat, profile editor, pricing page, file upload, dashboard, error pages).
* **Pen: draw more + eraser.** Select a Sketch → *✎ Draw more* adds strokes to the same element (box grows, rotation and attached elements stay put); *⌫ Eraser* (or press **E**) rubs out whole strokes of a drawing in progress or of an existing sketch; **P** switches back to the pen; Undo steps back through draws and erases; erasing everything removes the sketch.
* **Interactive flow map.** Drag boxes to arrange the map (kept with the sequence; *↺ Reset layout*), **click an arrow to open the frame with the control that causes it selected**; arrows and boxes work from the keyboard (Enter opens, Alt+arrows move). The sequence page remembers whether you were on Cards or the Flow map.
* **Deploy & test:** `docs/DEPLOY.md` (Cloudflare step by step, a 10-point checklist, everything to do after you commit), `node tools/check-cloud.js <worker>` (automated checks), `docs/TESTING.md` (run the whole suite on GitHub Codespaces: `npm test`), `.devcontainer/`, `.github/workflows/` (tests on every push; publish to GitHub Pages).
* Tests: `ui18` (PWA), `ui19` (sketch edit + eraser), `ui20` (flow map), `gallery`, `cloud-check`, `site`, extended `flow`; one command runs all 31 files: `npm test`.

## 0.8.0 (previous)

**0.8.0 — web mode, sketching, JSON editor, cloud (optional)**
* **Works in any browser, from one file.** Projects can live in the browser and travel as a single **`.ftproj`** file (File ▸ Save to file…). Open one with *Open project file…*, by dropping it on the home page, or from a link `…/index.html?open=<address of a .ftproj>`. Chrome/Edge: the first save asks where, afterwards changes are written to that file by themselves. **Firefox and Android cannot overwrite a file**, so each save downloads a new file and asks you to name it (the app says so). A copy is also kept in the browser's cache (“Kept in this browser” on the home page) and the page warns before you close with unsaved changes — but browsers can clear their cache, so save a file.
* **Ideas gallery** on the home page (from `gallery/index.json`, three starter templates included: login flow, empty/loading/error states, checkout). **Open a copy** = a **fork**: your own independent copy that remembers where it came from (`forkedFrom` in project.json). File ▸ **Fork this project…** does the same for your own projects. Add templates with `node tools/make-gallery.js` or by dropping a `.ftproj` in `gallery/projects/` and listing it.
* **JSON panel** (top bar “{ } JSON”, or Ctrl+\`): a VS Code–style panel at the bottom of the editor. Edit the whole frame or just the selection as JSON; errors show with line and column; **Apply** (Ctrl+Enter) is one undo step and goes through the same sanitiser as files.
* **Pen / Sketch**: draw freehand on the canvas; Done makes one *Sketch* element (move, resize, recolour, describe in Notes). **Onion skin**: the previous frame shows faintly behind this one. **Paste or drop images** onto the canvas (screenshots from Ctrl+V). **Flow map** on a sequence page (⇢ Flow map): frames as boxes, every *Go to frame* as an arrow, with a text list for screen readers.
* **Frame transitions** (Frame tab ▸ Slideshow transition: fade, slide, zoom, flip) and a **dark theme** (View ▸ Theme: system / light / dark; works together with High contrast).
* **Optional cloud** (`cloud/`, a small Cloudflare Worker — see `cloud/README.md`): off-site backup by a secret code (no accounts), unlisted share links, and suggest-a-project-for-the-gallery with a review queue and an optional AI review. **Nothing requires it.** The code was tested against a fake KV store, not a real deployment.
* No accounts, by design: a backup is found by the hash of a code you keep; sharing is by unlisted link.
* Tests: `ui15` (JSON panel, transitions), `ui16` (pen, onion skin, paste/drop, flow map), `ui17` (web mode, files, gallery, fork, cloud with the real worker code), `flow`, `bundle`, `worker` (node). `HANDOFF.md` describes the state of the project for a new chat.


**0.7.1 — remembering your projects**
* **▶ Continue: <project>** on the home screen, and the last project **reopens by itself** when you start the app (File ▸ “Reopen the last project when the app starts” switches that off). If the browser has not yet allowed access to the folder this visit, you see the Continue button instead and one click does it.
* **Default projects folder** (File ▸ Set a default projects folder…): choose it once. **New Project** then only asks for a name and creates a sub-folder inside it (no folder picker); **Open Project** lists the projects in it; the home screen lists them too. “New project in another folder…” / “Open from another folder…” remain in the File menu. Changing or stopping it never deletes anything.
* The Recent list keeps 12, says when a folder was moved/deleted (and offers to remove it), and the home screen warns when the browser cannot remember (private window) or the page was opened as a plain file instead of through run.bat.
* `run.bat` opens Feature Tracker in its own app-style window (Edge `--app`) on the fixed address http://127.0.0.1:8765, so recents and settings are remembered reliably.
* Test: `node test/ui14.test.js` (9 checks, real browser storage).

## 0.7.0 — what's new

**0.7.0 — what's new**
* **Quick signs on every element in the left list:** ⚡ has controls, 🔗 has a hyperlink, ✦ has animations, 📝 has notes, ⊘ hidden at start (hover for details).
* **Go to frame ▸ ＋ New frame…** creates and names a frame right there and links it, so you never have to leave the editor to build the next screen first.
* **Time functions:** the trigger *When this frame appears*; the actions *Show element for N seconds, then hide* and *Hide element for N seconds, then show*; and a *Wait first (seconds)* delay on every action — like PowerPoint's timings.
* **Reuse… (editor top bar):** *From another frame* opens any frame only for looking (click or tick elements, copy them in, nothing in the other frame changes and you stay where you are); *History* lists everything built in the project, sorted by Images / Buttons / Text / Shapes / Panels / Icons.
* **Attach any element to any other** (not itself or its own children): Attached-to list in the inspector, the *Attach to ▾* button in the list toolbar, or drag a row onto the middle of another row. Attached elements move with their parent.
* **Any image as the background** of a panel, button, text, shape… (Style → Fill type → Image). **Transparent fills** (Style → Fill opacity): the fill fades, the text and borders stay solid.
* **Left-list multi-select:** Ctrl-click, Shift-click ranges; a toolbar appears for mass Lock / Unlock / Hide at start / Show at start / Attach to / Delete. Locked rows can still be picked in the list so they can be unlocked.
* **Multi-edit is safer:** a field whose value already differs between the selected elements is greyed; touching it asks *“Overwrite together?”* and one Undo reverts everything. Adding controls to many elements at once is additive and never greyed (Controls tab).
* **Hyperlink control** on any element (Controls tab): in a slideshow it opens the web address (http, https, mailto, tel only).
* **“Nothing leads here” warnings** on frame, sequence and block cards when no *Go to frame* control points there (the project's first frame is exempt).
* **Many more shapes**, like MS Paint: arrows (→ ← ↑ ↓ ↔), line with arrow head, lines, triangle, right triangle, diamond, trapezoid, parallelogram, pentagon, hexagon, octagon, star, plus, cross, chevron, speech bubble. *Arrows & shapes ▾* in the top bar.
* **A button with no controls does nothing** when clicked in a slideshow (it no longer advances).

**Accessibility & ease of use (0.7.0)**
* **Keyboard everywhere:** menus (↑ ↓ Home End Esc), dialogs (Tab stays inside, Esc closes, focus returns to where you were; destructive confirmations start on *Cancel*), cards/recent projects/search hits (Tab + Enter), inspector tabs (← →), and the **Elements list** (Tab into it; ↑/↓ select, Shift+↑/↓ extend, Space add/remove, Home/End, Enter or F2 rename, **L** lock).
* In a slideshow, any element with a click control or a link can be reached with Tab and used with Enter / Space (and is announced as a button); exported slideshows get this too.
* **Screen readers:** labelled dialogs, menus, lists and icon-only buttons; list rows read out their type, lock state, controls, animations and notes; selections, undo/redo and lock changes are announced; images get alt text; a *Skip to content* link.
* **View menu:** *Text size* (Normal / Large 125% / Extra large 150% — scales the app, never the design canvas), *High contrast*, *Reduce motion in the app* (also follows your system setting). All remembered.
* **Keyboard shortcuts** dialog: press **?** or **F1** anywhere (View ▸ Keyboard shortcuts…).
* Clearer focus ring, darker secondary text, and friendlier empty states (an empty frame tells you how to start; empty project/block/sequence tell you which button to press).

**Tests:** `node test/ui12.test.js` (v0.7 features) and `node test/ui13.test.js` (accessibility); `selftest.html` now has 14 checks.

**0.6.0:**
* **Inspector tabs** (Layout · Style · Controls · Anims · Notes; Frame · Events · Timers) with a sticky tab bar, so controls are at the top and the last tab you used is remembered.
* **Multi-edit:** with several elements selected, every field (position, size, rotation, fill, border, text, image…) changes all of them at once, as one undo step.
* **Lock / unlock:** Ctrl+L (or the Locked checkbox, or the padlock on a row in the left list) makes an element invisible to the cursor — cannot be clicked, dragged, marquee-selected or select-all'ed. Children of a locked panel are locked too. Unlock with the row's padlock, **Unlock all** (left list footer) or Ctrl+Shift+L. Play ignores locks.
* **Frame background image** (Frame tab → Background image) with Cover / Contain / Stretch / Tile; element image fills already existed (Style tab → Fill type → Image).
* **Play from the editor is a slideshow:** it plays the whole sequence from the current frame. Click empty space, Space or → = next step, then next frame; ← = previous frame. Elements with their own click/press events keep their clicks. A hint appears on frames with nothing interactive; the *Click to advance* tick box (remembered) turns click-advance off. Elements whose animation starts at step ≥ 1 now stay hidden until that step.
* **Duplicate** for sequences and blocks (⋮ menu); links between the copied frames follow the copies.
* The Saved/Unsaved indicator is a fixed-size pill, so the top bar no longer jumps.
* **View menu:** *Lite mode* (no shadows/gradients/blur/transitions in the interface; remembered) and *Run self-test…*.
* **`selftest.html`:** open it (via run.bat → `http://127.0.0.1:8765/selftest.html`, or double-click) — it runs ~14 checks on a throw-away in-browser project and shows pass/fail. Tick "Copy results" to send them to me.
* Interface polish (gradients, softer shadows, hover lift, focus rings).


**0.5.2:** a project can no longer be silently overwritten by a second window/tab — the second one is warned and, if it takes the project over, the first shows a red banner and stops saving (a small `.ft-lock.json` heartbeat file lives in the project folder while it is open; it is released on close and ignored once 12 s old, e.g. after a crash) ·
a multi-selection has its own rotation handle · select-all/nudge on thousands of elements is ~3× faster.


**0.5.1 = robustness release:** a failed disk write is now reported ("Save failed!") and retried instead of silently claiming everything is saved; frames that send each other on load can no longer freeze the player; damaged or hand-edited frame files and frame packages are repaired or refused with a message instead of crashing; narrow windows keep a usable canvas.

Visual planner for apps/websites: Project → Block → Sequence → Frame → Elements, exportable as an AI prompt.

**Run (Windows 11):** double-click `run.bat` (needs Python 3), or just open `index.html` in Edge/Chrome. Chrome/Edge can use project **folders** (File System Access API); any other browser uses single-file projects (web mode, above). Folder projects are plain folders of JSON files.

Slideshow: in the app use Play, or Export for AI… → Download slideshow (.html) for one shareable file. (Exporting the file needs the app started with run.bat; the exported file itself opens anywhere.)

**New in v0.5:** variables (Project → Variables…) with "Set variable" actions, "only if variable…" conditions and `{{name}}` in texts · more triggers (right click, long press, key press) and actions (go back, play animation, open URL) ·
rotation handle and rotation-aware resize on the canvas, resize handles for a multi-selection · per-side borders, text shadow, image fills ·
drag cards to reorder blocks, sequences and frames · Save frames as package… / Import frames… (copies frames, with images and links, between projects) · Search (Project → Search…) ·
Export for AI with elements selected exports only those elements · snap/zoom are remembered · **`player.html`**: open a project folder read-only and play it (Stop returns to its overview).

Docs: `docs/architecture.md` (internal notes), `docs/AI_GUIDE.md` (how an AI should read an export).

**Editor shortcuts:** Ctrl/Shift+click or drag a rectangle to multi-select · Ctrl+C / X / V copy, cut, paste (works between frames) · Ctrl+D duplicate · Ctrl+A select all ·
arrow keys nudge (Shift = 10px) · Ctrl+Z / Ctrl+Y undo/redo · Del delete. Drag rows in the left list to reorder or put an element inside a panel.
In a sequence, a frame's ⋮ menu has "Move to another sequence…".
Dragging snaps to other elements and the canvas edges/centre (pink guides; hold Alt to bypass, or untick Snap). Sequence cards have "Move to another block…".
