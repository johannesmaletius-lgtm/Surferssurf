// Prüft die 3D-Strecken: node --test tests/*.mjs   (SEEDS=1000 für einen gründlichen Lauf)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../3d/track.js';
const SEEDS = +process.env.SEEDS || 150, LEN = 3200; // bei 3.200 m ist längst Höchsttempo und höchste Stufe erreicht
const rows = (o, len = LEN) => { const t = T.createTrack(o), r = []; while (t.nextD < len) r.push(t.next()); return r; };

/* Suche über alle erreichbaren Zustände des Surfers (Spur, Höhe, Ducken) in Schritten von 1/20 s.
   Komfortpuffer: Hindernisse gelten 0,06 s früher und später sowie 10 cm breiter, Sprünge müssen 25 cm höher sein,
   Spurwechsel gehen nur alle 0,25 s statt alle 0,15 s. */
const DT = 0.05, PUF_T = 0.06, PUF_X = 0.1, PUF_Y = 0.25;
const flight = v => { const h = [0]; let y = 0, vy = v; for (let i = 1; ; i++) { vy -= T.gravAt(vy) * DT / 5; y += vy * DT / 5; if (y <= 0 && vy < 0) return h; if (i % 5 === 0) h.push(y); } };
const JUMP = flight(T.JUMP_V), RAMP = flight(T.RAMP_V), DUCK = Math.floor(T.DUCK_T / DT), DUCK_LAND = Math.floor(T.DUCK_T * 0.85 / DT);
// Höhenzustände: Boden | geduckt (Restzeit) | Sprung | Schanze | schneller Fall
const V = [{ y: 0 }], idx = {};
idx.duck = V.length; for (let i = 0; i <= DUCK; i++) V.push({ y: 0, duck: i });
idx.jump = V.length; JUMP.forEach((y, i) => V.push({ y, air: i, h: JUMP }));
idx.ramp = V.length; RAMP.forEach((y, i) => V.push({ y, air: i, h: RAMP }));
idx.fall = V.length; for (let i = 0; i <= 20; i++) V.push({ y: i * 0.25, fall: i });
const vNext = V.map((s, i) => s.duck !== undefined ? (s.duck > 0 ? i - 1 : 0) : s.air !== undefined ? (s.air + 1 < s.h.length ? i + 1 : 0) : s.fall !== undefined ? (s.fall > 4 ? i - 4 : idx.duck + DUCK_LAND) : 0);
const vJump = V.map(s => s.air === undefined && s.fall === undefined ? idx.jump : -1);
const vDuck = V.map(s => s.air !== undefined ? idx.fall + Math.min(20, Math.ceil(s.y / 0.25)) : s.fall !== undefined ? -1 : idx.duck + DUCK);
// Spurzustände: 0..2 stehen, danach Wechsel in 5 Schritten (0,15 s Bewegung, dann kurze Sperre)
const H = [-1, 0, 1].map(l => ({ x: l * T.LANE_W, l })), hMove = [[-1, -1], [-1, -1], [-1, -1]];
for (const [a, b] of [[0, 1], [1, 0], [1, 2], [2, 1]]) { hMove[a][b > a ? 1 : 0] = H.length; for (let k = 1; k <= 5; k++) { const p = Math.min(1, k * DT / T.LANE_T), e = 1 - (1 - p) ** 3; H.push({ x: (a - 1 + (b - a) * e) * T.LANE_W, next: k < 5 ? H.length + 1 : b }); } }
const NV = V.length, NH = H.length;

function obstaclesAt(o, D) {
  const left = o.row - D, s = T.OBS_TYPES[o.type];
  return { d: o.d + (o.type === 'boat' ? T.boatShift(left) : o.type === 'turtle' ? T.turtleShift(left) : 0), x: o.lane * T.LANE_W, w: s.w / 2 + (o.type === 'shark' ? T.SHARK_SWING : 0), s }; // Hai: sperrt vorsichtshalber den ganzen Pendelweg
}
function solve(rs, len = LEN - 80) {
  const obs = rs.flatMap(r => r.items.filter(i => i.t === 'obs').map(i => ({ ...i, row: i.d })));
  let cur = new Uint8Array(NV * NH), D = 0, first = 0; cur[1 * NV] = 1;
  while (D < len) {
    const v = T.speedAt(D), nxt = new Uint8Array(NV * NH); let any = false; D += v * DT;
    while (first < obs.length && obs[first].row < D - 15) first++;
    const near = []; for (let i = first; i < obs.length && obs[i].row < D + 20; i++) { const o = obstaclesAt(obs[i], D), reach = o.s.d / 2 + T.HIT_Z + (o.s.ramp ? 0 : v * PUF_T); if (Math.abs(o.d - D) <= reach) near.push(o); }
    const put = (h, vi) => { // Zustand prüfen und eintragen
      const x = H[h].x, s = V[vi];
      for (const o of near) {
        if (Math.abs(o.x - x) > o.w + T.HIT_X + (o.s.ramp ? 0 : PUF_X)) continue;
        if (o.s.ramp) { if (s.air === undefined && s.fall === undefined) vi = idx.ramp; continue; }
        if (o.s.jump && s.y > o.s.h * 0.7 + PUF_Y) continue; if (!o.s.jump && s.y > o.s.h + PUF_Y) continue;
        if (o.s.duck && s.duck > 0) continue;
        return;
      }
      nxt[h * NV + vi] = 1; any = true;
    };
    for (let h = 0; h < NH; h++) for (let vi = 0; vi < NV; vi++) if (cur[h * NV + vi]) {
      const hs = h < 3 ? [h, ...hMove[h].filter(m => m >= 0)] : [H[h].next], vs = [vNext[vi]]; if (vJump[vi] >= 0) vs.push(vJump[vi]); if (vDuck[vi] >= 0) vs.push(vDuck[vi]);
      for (const a of hs) for (const b of vs) put(a, b);
    }
    if (!any) return D; cur = nxt;
  }
  return 0;
}

for (const map of ['insel', 'canyon']) test(`${map}: ${SEEDS} Strecken sind mit Puffer lösbar`, () => {
  for (let i = 0; i < SEEDS; i++) for (const intro of i % 10 ? [false] : [false, true]) { const rs = rows({ seed: T.hashSeed(map + i), map, intro }), at = solve(rs); assert.equal(at, 0, `Startwert ${i} endet bei ${at.toFixed(0)} m, Muster ${rs.filter(r => Math.abs(r.d - at) < 60).map(r => r.pattern + '@' + r.d.toFixed(0))}`); }
});
test('der Prüfer erkennt unlösbare Reihen', () => {
  const wall = [{ d: 60, items: [-1, 0, 1].map(lane => ({ t: 'obs', type: 'rock', lane, d: 60 })) }]; assert.ok(solve(wall, 200) > 0);
  const tight = [[60, [0, 1]], [63, [-1, 0]]].map(([d, l]) => ({ d, items: l.map(lane => ({ t: 'obs', type: 'rock', lane, d })) })); assert.ok(solve(tight, 200) > 0);
});
test('gleicher Startwert ergibt dieselbe Strecke, anderer Tag eine andere', () => {
  const day = s => rows({ seed: T.daySeed(s) }, 5000), a = day('2026-12-23'), b = day('2026-12-23'), c = day('2026-12-24');
  assert.deepEqual(a, b); assert.ok(a.length >= 100); assert.notDeepEqual(a, c);
});
test('Münzen liegen nie in einem tödlichen Hindernis', () => {
  for (let i = 0; i < SEEDS; i++) for (const map of ['insel', 'canyon']) { const all = rows({ seed: i, map }).flatMap(r => r.items), obs = all.filter(o => o.t === 'obs' && !o.type.match(/arch|jetty|ramp/)), coins = all.filter(c => c.t !== 'obs');
    for (const c of coins) for (const o of obs) { if (Math.abs(o.d - c.d) > 6) continue; const s = T.OBS_TYPES[o.type], y = c.y ?? 1.1; if (Math.abs(o.d - c.d) < s.d / 2 && Math.abs(o.lane - c.lane) * T.LANE_W < s.w / 2 && y < s.h) assert.fail(`Startwert ${i}: ${c.t} in ${o.type} bei ${c.d.toFixed(0)} m`); } }
});
test('alle Muster kommen vor', () => { const n = {}; for (let i = 0; i < 20; i++) for (const r of rows({ seed: i })) n[r.pattern] = (n[r.pattern] || 0) + 1; assert.equal(Object.keys(n).length, 11, JSON.stringify(n)); });
test('Link der Tagesstrecke', () => {
  const now = new Date('2026-12-23T12:00:00'), l = new URL(T.dayLink('https://beispiel.test/3d/?q=0#x', '2026-12-23', 812.7));
  assert.equal(l.search, '?strecke=2026-12-23&v=1&ziel=812'); assert.deepEqual(T.parseDay(l.search, now), { day: '2026-12-23', goal: 812, stale: false });
  assert.equal(T.parseDay('?strecke=2026-12-20&v=0', now).stale, true);
  for (const bad of ['', '?strecke=', '?strecke=2026-02-31', '?strecke=<b>', '?strecke=2027-05-01', '?strecke=2020-01-01']) assert.equal(T.parseDay(bad, now), null, bad);
  assert.equal(T.parseDay('?strecke=2026-12-20&ziel=-5', now).goal, 0);
});
