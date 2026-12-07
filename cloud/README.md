# Optional cloud (Cloudflare Worker + KV)

Feature Tracker works fully without this. Deploy it only if you want an off-site backup, share links and a public gallery with a review queue.
**This code has been tested against a fake KV store and a local server, not against a real Cloudflare deployment** — try it with a throw-away project first.

> **Step-by-step guide, a 10-point checklist and the automated check script are in [`../docs/DEPLOY.md`](../docs/DEPLOY.md)** (`node tools/check-cloud.js <worker-address>`). `wrangler.toml.example` in this folder is the ready-made config. The short version follows.

## Deploy (free tier is enough)
1. `npm i -g wrangler`, then `wrangler login`.
2. In this folder create `wrangler.toml`:
   ```toml
   name = "feature-tracker"
   main = "worker.js"
   compatibility_date = "2025-01-01"
   kv_namespaces = [{ binding = "FT_KV", id = "<paste the id from the next command>" }]
   [vars]
   ALLOWED_ORIGIN = "https://<you>.github.io"   # or "*" while testing
   [triggers]
   crons = ["0 6 * * *"]                          # optional: daily AI review of the queue
   ```
3. `wrangler kv namespace create FT_KV` → copy the id into `wrangler.toml`.
4. `wrangler secret put ADMIN_TOKEN` (any long random string; without it the admin calls are disabled).
5. Optional AI review: `wrangler secret put ANTHROPIC_API_KEY`. It only *writes a review* beside each submission (score, summary, up to 3 suggestions). It never edits a project and never publishes unless you also set `AUTO_APPROVE_SCORE` (for example `"9"`).
6. `wrangler deploy`. In the app: File ▸ Cloud backup & sharing… → paste the address (`https://feature-tracker.<you>.workers.dev`) and press *Make a code*.

## Approving submissions
```
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://<worker>/admin/queue
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<worker>/admin/approve/<id>
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<worker>/admin/reject/<id>
```
Approved projects appear in the home-page gallery of every copy of the app that points at your worker. To put a project in the **built-in** gallery (the static GitHub Pages one), download the `.ftproj` from the queue, drop it in `gallery/projects/` and list it in `gallery/index.json`, then push.

## What is and is not protected
* **No accounts.** A backup is found by the SHA-256 of a secret code (the code never leaves the browser); a share link is a random id (90 days). Anyone with the code or link can read that project, so treat them like passwords. Nobody can recover a lost code.
* Every uploaded bundle is re-validated (paths, sizes, JSON, project format); bundles that contain key/token patterns are refused; texts are length-limited and stripped of `< >`; the app renders everything as text, never as HTML.
* Public submissions are **never public until approved**. Spam, abuse, large uploads and API cost are still real concerns on any public endpoint: the limits here are soft (KV is eventually consistent). For heavier use add Cloudflare Turnstile or WAF rate-limiting in front.
* Do not put the Anthropic key anywhere except `wrangler secret` — never in `wrangler.toml`, the app or the repo.
