# Deploying Feature Tracker (GitHub Pages + the optional Cloudflare cloud)

Two independent parts. **Part A** publishes the app itself (static files → installable, works offline). **Part B** deploys `cloud/` (backup, share links, public gallery) and is entirely optional — the app works without it.

> **Honest status:** every command below was written from Cloudflare's and GitHub's current documentation, and the Worker code and the smoke-check script were tested against a *local* server with a *fake* KV store. Nobody has run this against a real Cloudflare account yet, so the first real deploy is the real test. If a step's output looks different from what is described, trust the output and `npx wrangler --help`.

---

## Part B — Deploy `cloud/` to Cloudflare, step by step

**You need:** a free Cloudflare account (https://dash.cloudflare.com/sign-up), Node 20+, and this repository on your computer or in a Codespace. No credit card is needed for the free plan.

### Step 0 — Get into the `cloud/` folder
```bash
cd cloud
```
Everything below runs from here. `npx wrangler …` downloads Cloudflare's CLI on first use; nothing to install globally.

### Step 1 — Log in to Cloudflare
*On your own PC* (a browser is on the same machine):
```bash
npx wrangler login
```
A browser tab opens, you press **Allow**, and the terminal says “Successfully logged in”.

*In a GitHub Codespace* (the login page cannot reach the Codespace, so use a token instead):
1. Dashboard ▸ top-right profile ▸ **My Profile ▸ API Tokens ▸ Create Token** (or *Manage Account ▸ Account API tokens*).
2. Start from **Custom token** and give it the permission **Account ▸ Workers Scripts ▸ Edit** and **Account ▸ Workers KV Storage ▸ Edit**; scope it to your account only. (If a template named **“Edit Cloudflare Workers”** is offered, it also works.)
3. Copy the token once, then in the terminal:
```bash
export CLOUDFLARE_API_TOKEN="paste-token-here"
export CLOUDFLARE_ACCOUNT_ID="paste-account-id"   # dashboard ▸ Workers & Pages ▸ right-hand side “Account ID”
npx wrangler whoami                                 # should print your account
```
Never commit the token. It lives only in that terminal session.

### Step 2 — Create the KV store (where everything is saved)
```bash
npx wrangler kv namespace create FT_KV
```
It prints a block containing `id = "…32 hex characters…"`. **Copy that id.** (Older wrangler versions spell it `kv:namespace create`.)

### Step 3 — Write `wrangler.toml`
```bash
cp wrangler.toml.example wrangler.toml
```
Open `wrangler.toml` and change two things:
* `id = "…"` → the id from step 2.
* `ALLOWED_ORIGIN` → the address your app is served from, **scheme + host only**, e.g. `https://yourname.github.io` (no `/feature-tracker`, no trailing `/`). Use `"*"` only for a first test.

If you do not want the daily AI review, delete the `[triggers]` block. `wrangler.toml` contains no secrets and may be committed.

### Step 4 — Set the admin token (secret)
Make a long random string and save it in your password manager:
```bash
openssl rand -hex 32
npx wrangler secret put ADMIN_TOKEN        # paste it when asked
```
Without `ADMIN_TOKEN` the admin calls (approve / reject submissions) stay switched off.

### Step 5 — (Optional) AI review of submissions
```bash
npx wrangler secret put ANTHROPIC_API_KEY
```
The review only *writes a note* beside each submission; it never edits or publishes anything. Costs apply to your Anthropic account. Check that `AI_MODEL` in `wrangler.toml` names a current model.

### Step 6 — Deploy
```bash
npx wrangler deploy
```
The first time, it may ask you to choose a `workers.dev` subdomain. The last lines show your address:
`https://feature-tracker.<your-subdomain>.workers.dev` — **copy it.**

### Step 7 — Check it works (automated)
From the repository root (one level up):
```bash
cd ..
export FT_ADMIN_TOKEN="the-token-from-step-4"          # keeps it out of shell history
node tools/check-cloud.js https://feature-tracker.<your-subdomain>.workers.dev --origin https://yourname.github.io
```
You want ten ✔ (check 10 is skipped without a token, so set it). §6 below says what each check proves and §7 what to do when one fails.

### Step 8 — Connect the app
1. Put the Worker address in **`config.json`** at the repository root: `{ "cloudEndpoint": "https://feature-tracker.<your-subdomain>.workers.dev" }`.
2. Commit and push (Part A / post-commit steps below). Everyone who opens your published app now has the cloud preconfigured.
3. Or, for just yourself: in the app **File ▸ Cloud backup & sharing…** → paste the address → *Make a code* (write the code down: it is the only way back to your backup).

### Useful afterwards
```bash
npx wrangler tail                      # live log of requests and errors (Ctrl+C to stop)
npx wrangler secret list               # which secrets exist (values are never shown)
curl -H "Authorization: Bearer $FT_ADMIN_TOKEN" https://<worker>/admin/queue          # pending submissions
curl -X POST -H "Authorization: Bearer $FT_ADMIN_TOKEN" https://<worker>/admin/approve/<id>
curl -X POST -H "Authorization: Bearer $FT_ADMIN_TOKEN" https://<worker>/admin/reject/<id>
npx wrangler dev                       # run the Worker locally with a local KV, for experiments
```

### Free-plan limits to know (Cloudflare Workers KV, as documented)
Reads 100,000/day · **writes 1,000/day** · deletes 1,000/day · lists 1,000/day · 1 GB stored; limits reset 00:00 UTC and further operations of that type then fail. The Worker writes a small counter key for every upload as well as the upload itself, so plan on **roughly 500 backups/shares/submissions per day** in total across all users. Plenty for you and friends; not for a public launch (then upgrade, or put Cloudflare Turnstile/WAF in front).

---

## Part A — Publish the app (GitHub Pages)

The repository already contains `.github/workflows/pages.yml`, which runs the quick tests, copies only the app files (`tools/build-site.js`) and publishes them.

1. Create the GitHub repository and push this folder to branch `main`.
2. **Settings ▸ Pages ▸ Build and deployment ▸ Source: “GitHub Actions”** (one time).
3. The **Actions** tab shows “Publish to GitHub Pages” running; when green, the address is `https://<you>.github.io/<repository>/`.

---

## Post-commit steps (everything that must happen after you commit and push)

Do these in order the first time; afterwards only 6–8 are routine.

1. **Push to `main`** → watch **Actions**: both *Tests* and *Publish to GitHub Pages* should go green. If *Tests* fails, open the failed run ▸ the step's log (see `docs/TESTING.md` §6).
2. **Enable Pages** (Settings ▸ Pages ▸ Source: GitHub Actions) if you have not, then re-run the Pages workflow.
3. **Commit `package-lock.json`.** The first `npm install` (in the Codespace or on your PC) creates it. Commit it so every run installs the same Playwright; then you may change `npm install` to `npm ci` in `.github/workflows/test.yml`.
4. **Deploy `cloud/`** (Part B) and put its address into `config.json` → commit → push. *(`config.json` and `gallery/` are always fetched fresh; no version bump needed for these two.)*
5. **Set `ALLOWED_ORIGIN`** in `cloud/wrangler.toml` to the exact Pages origin (`https://<you>.github.io`) and `npx wrangler deploy` again. A wrong value shows up as check 2 failing and as “CORS” errors in the browser console.
6. **Bump the version before every release that changes any app file** (`css/`, `js/`, `*.html`, `icons/`, `manifest`):
   ```bash
   npm run bump -- 0.9.1        # sets package.json, js/core.js and sw.js together
   ```
   Installed copies of the app only fetch new code when `sw.js`'s `VERSION` changes. Users then see **⟳ Update ready** in the menu bar and switch when they like. Forgetting this is the number-one reason “I pushed but my phone still shows the old app”.
7. **Verify the live site** (2 minutes): open the Pages address in Chrome ▸ DevTools ▸ *Application* ▸ *Manifest* (no errors; icons shown) and *Service Workers* (“activated and is running”); then tick **Offline** and reload — the app must still open.
8. **Verify on Android**: open the address in Chrome ▸ ⋮ ▸ **Install app** (or *Add to Home screen*) → launch it from the icon → switch on airplane mode → open it again → open a template from *Ideas gallery*. On iPhone/iPad use Safari ▸ Share ▸ Add to Home Screen.
9. **Run the cloud check against the live Worker** whenever you redeploy it: `node tools/check-cloud.js <worker> --origin https://<you>.github.io`.
10. **Optional hardening before sharing the Worker address widely:** custom domain, Turnstile/WAF rules, a Cloudflare alert on KV usage, and a reminder to rotate `ADMIN_TOKEN` (`npx wrangler secret put ADMIN_TOKEN`) if it ever leaks.

Other static hosts work too: `npm run build:site` makes a clean `_site/` folder you can drop on Cloudflare Pages, Netlify, or any web server (HTTPS is required for install and offline).

---

## §6 The 10-point verification checklist

`node tools/check-cloud.js <worker> --origin <your site> --admin <token>` runs these. Each is something that would silently break the app if wrong.

| # | Proves | If it fails |
|---|---|---|
| 1 | The Worker is deployed, reachable over HTTPS and is *this* Worker (`/gallery` returns `{items:[…]}`) | Wrong address, not deployed, or a `workers.dev` subdomain not registered yet |
| 2 | CORS: your site's origin is allowed and the preflight (`OPTIONS`) answers 204 | `ALLOWED_ORIGIN` ≠ the exact origin; fix and redeploy |
| 3 | A backup can be saved and read back by the hash of a code | KV not bound (`FT_KV` id wrong), or a KV daily limit hit |
| 4 | A wrong code finds nothing (404, no data leak) | Should never fail; if it does, stop and report it |
| 5 | A share link round-trips and has an expiry (90 days) | As 3 |
| 6 | A hostile bundle (path escape `../`) is refused with 400 | Validation not deployed — redeploy the current `worker.js` |
| 7 | A submission lands in the **private** queue and is *not* in the public gallery | Never publish the address until this passes |
| 8 | A bundle containing a key-looking secret is refused | Redeploy the current `worker.js` |
| 9 | Admin calls are closed without (or with a wrong) token → 401 | `ADMIN_TOKEN` not set (step 4) |
| 10 | Admin works with your token: lists the test submission, then rejects (removes) it | Token typo; or the secret was set on a different Worker name |

**Then three things only a human can check (2 minutes, in the real app):**
* **A.** *File ▸ Cloud backup & sharing…* → Back up now → open the app in a **different browser** → restore with the code → the project is identical.
* **B.** Share link: create one, open it in a private window → it opens as a copy.
* **C.** If you enabled the AI review: submit a project, wait for the 06:00 UTC cron (to test sooner, set `crons` in `wrangler.toml` to a time a few minutes ahead and redeploy) → `GET /admin/queue` shows a `review`. Not verified against the real Anthropic API by the author.

The check leaves behind one small backup key and one share link (which expires by itself). The test submission is removed when you pass `--admin`.

## §7 Troubleshooting

* **“Failed to fetch” / CORS error in the browser, but the script passes:** you ran the script without `--origin`. Re-run with your real site origin.
* **`Authentication error` from wrangler in a Codespace:** the token lacks *Workers Scripts: Edit* or *Workers KV Storage: Edit*, or `CLOUDFLARE_ACCOUNT_ID` is missing/wrong.
* **`KV namespace … not found` on deploy:** the `id` in `wrangler.toml` is not the one printed in step 2 (or belongs to another account).
* **Everything returns 500 “Server error.”:** `npx wrangler tail`, repeat the request, read the exception.
* **429 “Too many requests”:** the soft rate limit (40 non-GET requests/minute per address) — wait a minute.
* **KV operations suddenly fail all day:** the daily free limit was hit (see above); it resets at 00:00 UTC.
