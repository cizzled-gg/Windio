# Feature Tracker — hand-off (v0.9.0)

Written so a **new chat can continue without the old one**. Read this first, then `docs/architecture.md` (module map, schema, behaviour, §7f = v0.8, §7g = v0.9) and `README.md` (what each version added).

## 1. What this is
A visual planner for apps/websites that runs in the browser (plain HTML/CSS/JS, **no build step**). Hierarchy: Project → Block → Sequence → Frame → Element. Each frame is one JSON document drawn by one generic renderer; the player runs its events; "Export for AI" turns it into a prompt. Target user: one person on Windows 11 with Edge/Chrome who plans apps visually and is short on time.
Start it with `run.bat` (Python 3 → `http://127.0.0.1:8765`, opens an Edge app window) or any static server. GitHub Pages works too (it is all static files) — `.github/workflows/pages.yml` publishes it; see `docs/DEPLOY.md`. Since 0.9 it is an installable, offline-capable PWA.

## 2. How the user wants to work (standing preferences)
* **Build everything first, deliver once at the end**; they review and test it all together. Parts are fine, but do not stop midway for approval.
* They have little time to test → **end each delivery with a few ready-to-paste next prompts**.
* They like honest answers about what is and is not verified. Say plainly what was only tested against fakes.

## 3. Decisions already made (do not re-litigate without asking)
* **No accounts.** (They first asked for accounts and sharing between friends, then said "forget this".) Cloud backup uses a secret code (only its SHA-256 goes to the server); sharing = unlisted links; **fork** = open a copy that remembers `forkedFrom`.
* **Connector arrows were declined** ("the left panel already does it"). The Flow map is a read-only overview, not an arrow-drawing tool.
* **Public ideas** = a moderated queue, not direct commits to the GitHub repo. Static gallery (`gallery/index.json` + `.ftproj` files) + optional community gallery from the Worker.
* **Web mode** (browser workspace) reuses the whole model by giving it an in-memory folder (`js/memfs.js`) instead of rewriting storage. Firefox/Android cannot overwrite files, so they download a new `.ftproj` each time and the app says so.
* AI review of submissions is **optional, off by default, writes a review only** (never edits, never publishes unless `AUTO_APPROVE_SCORE` is set).
* Native `.exe` was discussed earlier; the answer was: not needed — `run.bat` opens an app-style Edge window; a packaged app (Tauri/Electron) is a possible later step.

## 4. State of the code (v0.9.0)
Everything below is implemented and covered by automated tests (see §6):
folders + recents + default Projects folder + Continue/auto-reopen (0.7.1); events/variables/timers; multi-edit; lock; attach; shapes; element history/reuse; accessibility (keyboard, ARIA, text size, high contrast, shortcuts); **0.8.0:** frame transitions, dark theme, JSON panel, pen/sketch element, onion skin, paste/drop images, flow map, `.ftproj` bundles, web mode, gallery + fork, optional cloud client + Cloudflare Worker; **0.9.0:** PWA (manifest, icons, `sw.js`, `js/pwa.js`, update flow, offline pill, `.ftproj` file handler, `config.json` cloud address), 13 gallery templates, pen *draw more* + eraser, interactive flow map (drag, saved `flowPos`, click an arrow → select the causing control), test runner, Cloudflare deploy guide + `tools/check-cloud.js`, Codespaces/CI setup.
Files added in 0.9: `manifest.webmanifest sw.js config.json icons/ js/pwa.js`, `tools/{check-cloud,build-site,bump-version}.js`, `test/{run-all,ui18,ui19,ui20,gallery,cloud-check,site}`, `cloud/wrangler.toml.example`, `docs/{DEPLOY,TESTING}.md`, `.devcontainer/`, `.github/workflows/`, `.gitignore`.
Files added in 0.8: `js/jsondock.js flow.js memfs.js bundle.js workspace.js cloud.js`, `cloud/` (worker + README), `gallery/`, `tools/make-gallery.js`, tests `ui15–ui17 flow bundle worker` + `fake-kv.js`.

## 5. NOT verified (be upfront about these)
* **Real Windows 11 / Edge** — everything was tested in headless Chromium on Linux.
* **A real Cloudflare deployment** (Worker + KV + cron) — tested only with the real worker code behind a local HTTP server and a fake KV; `docs/DEPLOY.md` and `tools/check-cloud.js` were written from Cloudflare's docs and never run against a real account. Real KV is eventually consistent, so the rate limit is soft.
* **The AI review against the real Anthropic API** — only a fake `fetch`. Check the model name (`AI_MODEL`, default `claude-haiku-5-5`) when deploying.
* **Real Firefox / Android** — the code path is the "no File System Access" path, tested by deleting those APIs in Chromium. Real browsers may differ (downloads, drag-drop, memory limits on big projects).
* `showSaveFilePicker` silent re-save on a real disk (an OPFS file stands in); screen-reader speech (roles/labels/live regions are asserted, not the speech).
* **Real PWA installation on Android/desktop** (the OS install sheet), real GitHub Pages, real Codespaces and the GitHub Actions workflows — the manifest, service worker, offline and update flows are tested in headless Chromium; the workflows/devcontainer were only syntax-checked.
* Very large projects as a single `.ftproj` (base64 images; limit 60 MB / 4000 files by design).

## 6. Working on it — practical notes
* Global namespace `FT`; script order matters (see architecture §4 + §7f). `edit(label, fn, {inspector})` is the single mutation path in the editor (whole-frame JSON undo). `sanitizeFrame` is the gate for all file/JSON input.
* Tests: **`npm test`** (= `node test/run-all.js`; `--only node|ui`, `--match`, `--jobs`, `--bail`, `--list`) runs all 31 files; see `docs/TESTING.md` (Codespaces how-to). A full pass took 4.8 min on 2 CPUs in the sandbox (robust2 ≈ 2.5 min and ui2 ≈ 1 min are the slow ones). Single file: `node test/<name>.test.js`. Node ones: `model model2 flow bundle worker gallery cloud-check site robust`; browser (Playwright, headless Chromium): `ui … ui20`, `robust2` (`robust2.test.js <n>`; scenario 5 does not exist), `selftest.run.js`. In this sandbox `playwright` resolves from a global install (no `node_modules`); on a fresh checkout run `npm install && npx playwright install --with-deps chromium`.
* **Release routine:** change code → `npm run bump -- x.y.z` (package.json + core.js + sw.js; installed PWAs only update when `sw.js` VERSION changes) → `npm test` → commit → push (Pages workflow publishes).
* Test traps: the headless browser crashes when an OPFS handle is stored in IndexedDB and the page reloads → the tests either disable `indexedDB` (`Object.defineProperty(window,'indexedDB',{value:undefined})`) or use the `FT.store._codec` seam. `page.evaluate(() => promise-that-waits-for-a-dialog)` blocks — do not `await` it. Playwright `waitForFunction` predicates that call `FT.model.project()` must tolerate "No project open". `.modal:last-of-type` matches every modal; use `.modal:has-text(...)`.
* The Bash tool is sometimes flaky ("auto mode classifier" error): retry the same command.
* Patch style that worked: small Python scripts with exact-match `assert s.count(old)==1` replacements.
* PWA trap: a service worker that `clients.claim()`s on first install fires `controllerchange` on the very first visit — only reload on it when a controller already existed (fixed in 0.9; tested in ui18).
* A bug class to remember: CSS classes that set `display` defeat the `hidden` attribute (now fixed globally with `[hidden]{display:none!important}`).

## 7. Backlog / ideas (nothing here is started)
1. Pen: shape snapping, partial-stroke erasing (today the eraser removes whole strokes), pressure/smoothing options.
2. Flow map across the **whole project** (today one sequence), auto-layout button that untangles crossing arrows, arrows for variable-guarded links drawn differently.
3. **Frame-package / template insert** from the gallery into an *existing* project (today a template opens as a whole project copy).
4. **Real-device hardening**: run the deployment for real (`docs/DEPLOY.md`), install on a real Android phone, run `selftest.html` there; measure large `.ftproj` open time; chunked upload if needed.
5. **Packaged app** (Tauri/Electron) with a real file association for `.ftproj` (the PWA already registers one on desktop Chrome/Edge).
6. **Turnstile / WAF** in front of the Worker before sharing the address publicly; consider a paid KV plan (free = 1,000 writes/day).
7. Optional GitHub Action to deploy `cloud/` on push (needs `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` secrets) — not written.
8. Search-and-replace, scroll/drag triggers, a "recent projects" list in `player.html` (old roadmap items); a v0.9 check inside `selftest.html`.

## 8. Next prompts the user can paste
* "Read HANDOFF.md. I deployed the Worker and `node tools/check-cloud.js` fails on check N with <paste output> — fix it."
* "Read HANDOFF.md. The GitHub Actions *Tests* run failed: <paste the log>. Find out whether it is a flaky test or a real bug and fix it."
* "Review the whole project for the five most likely things to break on a real Windows 11 + Edge machine and add guards or tests."
* "Make the flow map work across the whole project, with an auto-layout button."
* "Insert a gallery template's frames into my existing project instead of opening a copy."
* "Add partial-stroke erasing and shape snapping to the pen, with tests."
* "Write a GitHub Action that deploys `cloud/` to Cloudflare when `cloud/` changes."
