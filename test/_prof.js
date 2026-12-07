/* Developer tool (not part of the suite): CPU-profile one select-all + nudge on a 5000-element frame. node test/_prof.js */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html')); fs.readFile(p, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); r.end(d); } }); });
(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
  await page.addInitScript(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }); window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('prof', { create: true }); });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.click('text=New Project…'); await page.fill('.modal input[type=text]', 'P'); await page.click('.modal button:has-text("Create project")'); await page.waitForFunction(() => FT.model.isOpen());
  const N = +process.env.N || 5000;
  const f = await page.evaluate(async (N) => { const M = FT.model; const b = await M.addBlock({ name: 'B' }); const s = await M.addSeq(b.id, { name: 'S' }); const fr = await M.addFrame(s.id, { name: 'F' }); const F = await M.getFrame(fr.id); for (let i = 0; i < N; i++) F.elements.push(M.newElement(i % 5 ? 'shape' : 'text', { name: 'E' + i, x: (i * 7) % 1200, y: (i * 13) % 700, w: 30, h: 30 })); M.scheduleSave(F); await M.flush(); await FT.editor.open(fr.id, { onExit() {} }); return fr.id; }, N);
  await page.waitForSelector('.ed .ft-el');
  const cdp = await page.context().newCDPSession(page);
  await page.keyboard.press('Control+a');
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.start');
  const t0 = Date.now(); await page.keyboard.press('ArrowRight'); await page.evaluate(() => 1); const dt = Date.now() - t0;
  const { profile } = await cdp.send('Profiler.stop');
  const self = {}; const total = profile.timeDeltas.reduce((a, b) => a + b, 0);
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  profile.samples.forEach((id, i) => { const n = byId.get(id); const k = n.callFrame.functionName + ' ' + path.basename(n.callFrame.url) + ':' + n.callFrame.lineNumber; self[k] = (self[k] || 0) + profile.timeDeltas[i]; });
  console.log(`N=${N}: one nudge = ${dt} ms wall`);
  Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 14).forEach(([k, v]) => console.log(String((v / 1000).toFixed(0)).padStart(6) + ' ms  ' + k));
  await browser.close(); server.close();
})();
