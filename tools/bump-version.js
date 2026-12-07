#!/usr/bin/env node
/* Set the app version everywhere it must match:   node tools/bump-version.js 0.9.1
 * (package.json, js/core.js FT.VERSION, sw.js VERSION). Installed copies of the app only pick up new code when the service worker's VERSION changes,
 * so run this before every release that touches css/js/html/icons. config.json and gallery/ are fetched fresh and do not need a bump. */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v || '')) { console.error('Usage: node tools/bump-version.js 1.2.3'); process.exit(2); }
const edit = (file, re, to) => { const p = path.join(ROOT, file), s = fs.readFileSync(p, 'utf8'); if (!re.test(s)) throw new Error('Pattern not found in ' + file); fs.writeFileSync(p, s.replace(re, to)); };
edit('package.json', /("version": ")[^"]+(")/, `$1${v}$2`);
edit('js/core.js', /(FT\.VERSION = ')[^']+(')/, `$1${v}$2`);
edit('sw.js', /(const VERSION = ')[^']+(')/, `$1${v}$2`);
console.log('Version is now ' + v + ' in package.json, js/core.js and sw.js. Commit and push; installed apps will show “Update ready”.');
