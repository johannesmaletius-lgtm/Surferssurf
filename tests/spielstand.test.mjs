// node --test tests/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import '../spielstand.js';
const { clean, open, DEFAULT } = SurfSave;
const mem = (init = {}) => { const m = { ...init }; return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); } }; };
const K = 'k', opt = { key: K, nosave: false };

test('leer ergibt den Startstand', () => assert.deepEqual(clean(undefined), DEFAULT));

test('kaputte Werte werden abgefangen, Gekauftes bleibt', () => {
  const s = clean({ coins: 'viel', best: -5, boards: [null, 'gold', 7], board: 'weg', worlds: ['canyon', 'tief'], world: 3, up: { magnet: 99, shield: 'x' }, items: null, chal: { canyon: ['a', 3] }, permits: 'x', quality: 5, music: 'ja', neu: 1 });
  assert.equal(s.coins, 0); assert.equal(s.best, 0); assert.deepEqual(s.boards, ['classic', 'gold']); assert.equal(s.board, 'classic');
  assert.deepEqual(s.worlds, ['tropen', 'canyon', 'tief']); assert.equal(s.up.magnet, 5); assert.equal(s.up.shield, 1); assert.deepEqual(s.items, { ring: 0, turbo: 0 });
  assert.deepEqual(s.chal.canyon, [0, 3]); assert.deepEqual(s.permits, []); assert.equal(s.quality, 'auto'); assert.equal(s.music, true); assert.equal(s.neu, 1);
});

test('beliebiger Müll stürzt nie ab', () => {
  const junk = [null, NaN, Infinity, -1, 1.5, '', 'x', [], {}, [[]], { a: 1 }, true, undefined];
  for (const k of Object.keys(DEFAULT)) for (const j of junk) { const s = clean({ [k]: j }); assert.equal(typeof s[k], typeof DEFAULT[k]); assert.equal(Array.isArray(s[k]), Array.isArray(DEFAULT[k])); assert.ok(s.coins >= 0 && Number.isFinite(s.coins)); }
  for (const raw of ['{', 'null', '[]', '"x"', '7', '']) { const st = mem({ [K]: raw }), s = open(st, opt); assert.equal(s.save.coins, 0); s.save.coins += 3; s.persist(); assert.equal(JSON.parse(st.m[K]).coins, 3); assert.equal(st.m[K + '.defekt'], raw); }
});

test('zwei Tabs: keine verlorenen und keine doppelten Münzen', () => {
  const st = mem({ [K]: JSON.stringify({ coins: 100 }) }), a = open(st, opt), b = open(st, opt);
  a.save.coins += 10; b.save.coins += 5; a.persist(); a.persist(); b.pull(); b.persist(); b.persist(); a.pull();
  assert.equal(a.save.coins, 115); assert.equal(b.save.coins, 115); assert.equal(JSON.parse(st.m[K]).coins, 115);
});

test('zwei Tabs: Käufe, Stufen und Fortschritt werden zusammengeführt', () => {
  const st = mem({ [K]: JSON.stringify({ coins: 2000 }) }), a = open(st, opt), b = open(st, opt);
  a.save.coins -= 300; a.save.boards.push('sunset'); a.save.chal.canyon = [500, 2, 0]; a.persist();
  b.save.coins -= 800; b.save.permits.push('canyon'); b.save.up.kite = 2; b.save.chal.canyon = [200, 0, 3]; b.persist(); a.pull();
  for (const s of [a.save, b.save]) { assert.equal(s.coins, 900); assert.deepEqual(s.boards, ['classic', 'sunset']); assert.deepEqual(s.permits, ['canyon']); assert.equal(s.up.kite, 2); assert.deepEqual(s.chal.canyon, [500, 2, 3]); }
});

test('Zurücksetzen gilt auch im anderen Tab', () => {
  const st = mem({ [K]: JSON.stringify({ coins: 50, boards: ['classic', 'gold'] }) }), a = open(st, opt), b = open(st, opt);
  a.reset({ music: false }); b.pull(); assert.equal(b.save.coins, 0); assert.deepEqual(b.save.boards, ['classic']); assert.equal(b.save.music, false);
});

test('voller Speicher: Münzen gehen nicht verloren und zählen später nur einmal', () => {
  const st = mem(); const s = open(st, opt), set = st.setItem; st.setItem = () => { throw new Error('voll'); };
  s.save.coins += 7; s.persist(); s.persist(); st.setItem = set; s.persist(); assert.equal(s.save.coins, 7); assert.equal(JSON.parse(st.m[K]).coins, 7);
});

test('nosave schreibt nichts', () => { const st = mem(), s = open(st, { key: K, nosave: true }); s.save.coins = 5; s.persist(); assert.deepEqual(st.m, {}); assert.equal(s.save.coins, 5); });
