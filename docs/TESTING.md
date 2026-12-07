# Testing Feature Tracker

The whole suite is plain scripts: **31 files** — 9 quick Node tests (no browser, ~10 s) and 22 browser tests (headless Chromium via Playwright). There is no framework to learn: every file is run with `node test/<name>.test.js` and exits `1` on failure.

## 1. Run it on GitHub Codespaces (recommended)

1. On the repository page: green **Code** button ▸ **Codespaces** tab ▸ **Create codespace on main**.
2. Wait for the terminal to finish the “Setting up your codespace” step. It reads `.devcontainer/devcontainer.json` and runs `npm install` and `npx playwright install --with-deps chromium` for you (about 2–4 minutes the first time).
3. In the terminal at the bottom:
   ```bash
   npm run test:fast        # ~10 seconds: quick Node tests only
   npm test                 # everything: about 5–10 minutes on the default 2-core machine (it took 4.8 minutes in the sandbox where it was developed)
   npm test -- --jobs 2     # two browser tests at a time: faster, slightly more likely to be flaky on 2 cores
   ```
4. Read the summary at the end: `PASS`/`FAIL` per file, and for a failure the last 40 lines of its output right under it. The report of the last run is also saved in `test/.last-run.json`.
5. Try the app itself: `npm start`, then open the **Ports** tab ▸ port **8765** ▸ the globe icon. (Codespaces serves it over HTTPS, so the install/offline features work there too.)
6. **Stop the codespace when you are done** (Command palette ▸ *Codespaces: Stop Current Codespace*); the free allowance is by hours used.

If the setup step failed or you started in a plain terminal: `npm install && npx playwright install --with-deps chromium`.

## 2. Run it on your own computer
Needs Node 20+ and Python 3 (only for `npm start`).
```bash
npm install
npx playwright install chromium          # on Linux add --with-deps
npm test
```
On Windows use PowerShell or Git Bash; every command above is the same.

## 3. Running part of it
```bash
node test/run-all.js --list                 # what exists and which are quick vs browser
node test/run-all.js --match ui1            # every file whose name contains “ui1”
node test/run-all.js --only ui --bail       # browser tests, stop at the first failure
node test/ui19.test.js                      # one file, raw output (shows every check)
node test/robust2.test.js 7                 # robust2 only: a single numbered scenario
node test/run-all.js --timeout 600          # allow slow machines more time per file (default 300 s)
```

## 4. What each file covers
| File | Covers |
|---|---|
| `model`, `model2`, `bundle`, `flow`, `gallery`, `worker`, `cloud-check`, `site`, `robust` (Node) | data model & sanitiser, `.ftproj` bundles, flow-map graph, every gallery template, the Cloudflare Worker (against a fake KV), `tools/check-cloud.js`, `build-site`/`bump-version`, fuzzing |
| `ui` … `ui9` | editor basics: selection, move/resize/rotate, undo, play, export, packages |
| `ui10`–`ui13` | folders & recents, 0.7 features (events, timers, attach, shapes, reuse), accessibility |
| `ui14` | remembering projects, default folder, reopen on start |
| `ui15` | JSON panel, transitions, dark theme |
| `ui16` | pen/sketch basics, onion skin, paste/drop images, flow map basics |
| `ui17` | web mode, `.ftproj` files, gallery & fork, cloud client (against the real Worker code) |
| `ui18` | PWA: manifest, icons, service worker precache, offline reload & editing, update flow, install prompt, file handler |
| `ui19` | **0.9** pen: “Draw more” into an existing sketch, eraser, undo, rotated sketches, attached children |
| `ui20` | **0.9** interactive flow map: drag boxes (saved), click an arrow → the causing control is selected, keyboard, reset |
| `robust2` | failed saves, player loops, hostile text, undo/redo fuzz, rotated-resize property test |
| `selftest.run` | the in-app `selftest.html` in Chromium (over http and `file://`) |

## 5. What the suite does NOT prove
* **Real Windows 11 + Edge, real Firefox, real Android/iOS devices** — everything runs in headless Chromium on Linux. Firefox/Android behaviour is simulated by removing the File System Access APIs.
* **A real Cloudflare deployment** — the Worker is tested behind a local server with a fake KV (real KV is eventually consistent). `tools/check-cloud.js` is how you test the real one.
* **The real Anthropic API** (AI review) — only a fake `fetch`.
* **Real installation of the PWA** (the Android “Install app” sheet) — the manifest, service worker, offline behaviour and the install-prompt wiring are tested; the operating system's install UI is not.
* **Screen-reader speech** — roles, labels and live regions are asserted, not what NVDA/TalkBack say.

## 6. When something fails
1. Re-run just that file: `node test/<name>.test.js` — flaky timing failures usually pass on a second run; real ones do not.
2. Read the first `FAIL`/`AssertionError` line: tests are written so the message names the expectation.
3. `Executable doesn't exist … playwright install` → run `npx playwright install --with-deps chromium`.
4. A browser test hangs on a tiny machine → `--timeout 600` and `--jobs 1`.
5. Still stuck → open an issue with `test/.last-run.json` and the failing file's output.

## 7. Notes for people changing the tests
* Tests start their own local web server on a random port; nothing needs to be running.
* Headless Chromium crashes if an OPFS folder handle is stored in IndexedDB and the page reloads, so tests either disable `indexedDB` (`Object.defineProperty(window,'indexedDB',{value:undefined})`) or use the `FT.store._codec` seam.
* Do not `await page.evaluate(() => …)` something that waits for a dialog — it blocks; trigger it and `await page.waitForSelector(…)`.
* A Playwright `waitForFunction` that calls `FT.model.project()` must tolerate “No project open”.
* `.modal:last-of-type` matches every modal; use `.modal:has-text("…")`.
* New file? Name it `something.test.js` in `test/` (the runner finds it; a file that `require('playwright')` is treated as a browser test). Files starting with `_` are developer tools, not tests.

## 8. Continuous integration
`.github/workflows/test.yml` runs the quick tests and then the browser tests on every push and pull request, and uploads `test/.last-run.json`. Suggested: Settings ▸ Branches ▸ add a rule for `main` requiring the **Tests** checks to pass.
