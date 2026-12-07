/* Run: node test/flow.test.js — flow-map graph building (DOM-free). */
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ctx = vm.createContext({ console, JSON, Math }); ctx.globalThis = ctx;
for (const f of ['core', 'flow']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', f + '.js'), 'utf8'), ctx);
const FT = ctx.FT; let n = 0; const ok = (m) => { n++; console.log('  ok  ' + m); };
const mk = (id, els, events, timers) => ({ id, elements: els || [], events: events || [], timers: timers || [] });
const btn = (name, ...targets) => ({ name, type: 'button', controls: { events: [{ trigger: 'onClick', actions: targets.map((t) => ({ type: 'gotoFrame', frameId: t })) }] } });
const frames = [{ id: 'a', name: 'Home' }, { id: 'b', name: 'Login' }, { id: 'c', name: 'Dash' }, { id: 'd', name: 'Orphan' }];
const loaded = {
  a: mk('a', [btn('Sign in', 'b'), btn('Docs', 'zzz')]),
  b: mk('b', [btn('Go', 'c', 'a')], [{ name: 'Logout', actions: [{ type: 'gotoFrame', frameId: 'x1' }] }]),
  c: mk('c', [], [{ trigger: 'onLoad', actions: [{ type: 'gotoFrame', frameId: 'c' }] }]),
  d: mk('d'),
};
const g = FT.flow.build(frames, loaded, (id) => ({ x1: 'Elsewhere' }[id] || ''));
const gotos = g.edges.filter((e) => e.kind === 'goto');
assert.strictEqual(gotos.length, 6);
assert(gotos.find((e) => e.from === 'a' && e.to === 'b' && /On click · Sign in/.test(e.label)));
assert(gotos.find((e) => e.from === 'b' && e.to === 'a'));
assert(gotos.find((e) => e.from === 'c' && e.to === 'c' && /frame: onLoad/.test(e.label)));
ok('every go-to-frame action becomes a labelled arrow (elements, frame events, timers)');
assert.strictEqual(g.edges.filter((e) => e.kind === 'next').length, 3);
ok('the plain order of the sequence is drawn as dashed "next" arrows');
const node = (id) => g.nodes.find((x) => x.id === id);
assert.strictEqual(node('a').col, 0); assert.strictEqual(node('b').col, 1); assert.strictEqual(node('c').col, 2);
assert(node('d').col >= 3, 'frames only reached by order still get a column');
ok('columns follow the distance from the first frame');
assert(node('x1').external === true && node('x1').name === 'Elsewhere');
assert(node('zzz').missing === true);
ok('links into another sequence are shown as outside boxes; links to nothing are flagged missing');
const L = FT.flow.layout(g);
assert(L.width > 0 && L.height > 0 && [...L.pos.values()].every((p) => p.x >= 0 && p.y >= 0));
const keys = new Set([...L.pos.values()].map((p) => p.x + ',' + p.y)); assert.strictEqual(keys.size, g.nodes.length);
ok('boxes never overlap');
const empty = FT.flow.build([], {}, () => ''); assert.strictEqual(empty.nodes.length, 0);
const dupe = FT.flow.build([{ id: 'a', name: 'A' }], { a: mk('a', [btn('B', 'a', 'a')]) }, () => '');
assert.strictEqual(dupe.edges.filter((e) => e.kind === 'goto').length, 1);
ok('empty sequences and repeated identical links are handled');
// v0.9: arrows remember which control causes them; saved box positions
const ab = gotos.find((e) => e.from === 'a' && e.to === 'b');
assert.strictEqual(ab.fromEl, null, 'fixture has no element ids');
const withIds = FT.flow.build(frames, { a: mk('a', [Object.assign(btn('Sign in', 'b'), { id: 'el_1' })]), b: mk('b', [Object.assign(btn('Go', 'c'), { id: 'el_2' })], [], [{ name: 'T', actions: [{ type: 'gotoFrame', frameId: 'c' }] }]), c: mk('c'), d: mk('d') }, () => '');
const wg = withIds.edges.filter((e) => e.kind === 'goto');
assert.strictEqual(wg.find((e) => e.from === 'a').fromEl, 'el_1'); assert.strictEqual(wg.find((e) => e.from === 'b' && /Go/.test(e.label)).fromEl, 'el_2');
assert.strictEqual(wg.find((e) => /timer/.test(e.label)).fromEl, null, 'timer/frame-event arrows have no single control');
assert.strictEqual(withIds.edges.find((e) => e.kind === 'next').fromEl, undefined);
ok('each arrow carries the id of the element that causes it (null for timers and frame events)');
const L2 = FT.flow.layout(g, { pos: { a: { x: 500, y: 400 }, b: { x: 'no', y: 3 } } });
assert.strictEqual(L2.pos.get('a').x, 500); assert.strictEqual(L2.pos.get('a').y, 400);
assert.notStrictEqual(L2.pos.get('b').x, 'no');
assert(L2.width >= 500 + 190 && L2.height >= 400 + 64, 'canvas grows to hold moved boxes');
ok('layout honours custom positions, ignores bad ones, and grows to fit');
const cp = FT.flow.cleanPos({ a: { x: 12.4, y: -50 }, gone: { x: 1, y: 1 }, b: { x: 1e9, y: 'x' }, c: { x: 9e9, y: 5 }, d: null, __proto__: { x: 1 } }, ['a', 'b', 'c', 'd']);
assert.strictEqual(JSON.stringify(cp), JSON.stringify({ a: { x: 12, y: 0 }, c: { x: 6000, y: 5 } }));
assert.strictEqual(JSON.stringify(FT.flow.cleanPos('junk', ['a'])), '{}'); assert.strictEqual(JSON.stringify(FT.flow.cleanPos(null, ['a'])), '{}');
ok('saved positions from a file are cleaned (unknown frames, non-numbers, huge values)');
console.log(n + ' flow checks passed');
