/* Run: node test/selftest.run.js — opens selftest.html in headless Chromium (http and file://) and prints the report. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
(async () => {
  const server = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' }); r.end(d); } }); }).listen(0);
  const port = server.address().port;
  const browser = await chromium.launch();
  let bad = 0;
  for (const url of [`http://127.0.0.1:${port}/selftest.html`, 'file://' + path.join(root, 'selftest.html')]) {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => /passed|FAILED/.test(document.getElementById('sum').textContent), null, { timeout: 60000 });
    console.log('==', url.slice(0, 30), '\n' + await page.evaluate(() => document.getElementById('sum').textContent + '\n' + document.getElementById('env').textContent + '\n' + [...document.querySelectorAll('#list li')].map((l) => l.className + ' ' + l.querySelector('.st-nm').textContent + ' ' + l.querySelector('.st-msg').textContent).join('\n')));
    if (errs.length) console.log('page errors', errs);
    if (/FAILED/.test(await page.textContent('#sum')) || errs.length) bad++;
  }
  await browser.close(); server.close(); process.exit(bad ? 1 : 0);
})();
