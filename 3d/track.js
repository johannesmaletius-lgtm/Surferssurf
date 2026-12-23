// Surfers Surf 3D: Streckenregeln ohne Grafik. Gleicher Startwert = gleiche Strecke, auf jedem Gerät und bei jeder Bildrate.
// Alle Entfernungen d in Metern ab Start. Die Lösbarkeit prüft tests/strecke.test.mjs mit genau diesen Werten.
export const TRACK_VERSION = 1; // erhöhen, sobald sich Muster oder Abstände ändern (steht im Link der Tagesstrecke)

export const LANE_W = 2.5, LANE_T = 0.15, DUCK_T = 0.75;
export const JUMP_V = 11, RAMP_V = 13.5, GRAV = 30, FAST_FALL = -20;
// Schwerkraft mit kurzem Schweben am höchsten Punkt: Sprünge lesen sich klarer
export const gravAt = vy => GRAV * (Math.abs(vy) < 2.5 ? 0.55 : 1);
// Tempo hängt nur von der Entfernung ab: 14 m/s, dann 0,35 m/s² bis 30 m/s
export const speedAt = d => Math.min(30, Math.sqrt(196 + 0.7 * Math.max(0, d)));

export const OBS_TYPES = {
  rock: { w: 2.1, d: 1.8, h: 2.6 },
  log: { w: 2.3, d: 0.8, h: 0.6, jump: true },
  turtle: { w: 1.8, d: 1.6, h: 0.6, jump: true },
  arch: { w: 12, d: 1.4, h: 99, duck: true },
  boat: { w: 1.9, d: 4.4, h: 1.8 },
  shark: { w: 1.1, d: 1.2, h: 0.95, jump: true },
  buoy: { w: 1.4, d: 1.4, h: 2.8 },
  jetty: { w: 2.5, d: 0.6, h: 99, duck: true },
  ramp: { w: 2.4, d: 4.0, h: 0, ramp: true },
};
export const HIT_Z = 0.55, HIT_X = 0.3; // halbe Größe des Surfers

// Bewegte Hindernisse: Ort hängt nur davon ab, wie weit der Surfer noch von der Reihe weg ist (left).
// Ein Boot trifft ihn so immer genau an seiner Reihe, nie zu früh.
export const BOAT_START = 40, SHARK_SWING = LANE_W * 0.55;
export const boatShift = left => Math.min(left, BOAT_START) * 0.28;
export const turtleShift = left => -Math.min(left, 60) * 0.05;
export const sharkPhase = (left, ph) => ph - left * 0.09;

export function mulberry(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function hashSeed(text) { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

/* ---------- Tagesstrecke ---------- */
export function isDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const d = new Date(s + 'T12:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s && s >= '2026-01-01';
}
export const dayOf = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export const daySeed = day => hashSeed(`surf-${TRACK_VERSION}-${day}`);
export const dayTheme = day => daySeed(day) % 2 ? 'abend' : 'mittag'; // immer Tropeninsel, damit alle mitfahren können
export function dayLink(href, day, goal) {
  const u = new URL(href); u.search = ''; u.hash = '';
  u.searchParams.set('strecke', day); u.searchParams.set('v', TRACK_VERSION); if (goal > 0) u.searchParams.set('ziel', Math.floor(goal));
  return u.href;
}
/** Link lesen; null bei fehlender, ungültiger oder zukünftiger Strecke (einen Tag Spielraum für andere Zeitzonen) */
export function parseDay(search, now = new Date()) {
  const q = new URLSearchParams(search), day = q.get('strecke');
  if (!isDay(day) || day > dayOf(new Date(now.getTime() + 864e5))) return null;
  const goal = /^\d{1,6}$/.test(q.get('ziel') || '') ? +q.get('ziel') : 0;
  return { day, goal, stale: q.has('v') && q.get('v') !== String(TRACK_VERSION) };
}

/* ---------- Streckengenerator ---------- */
/** next() liefert die nächste Reihe: { d, pattern, items: [{ t: 'obs'|'coin'|'pow', ... }] } */
export function createTrack({ seed, map = 'insel', intro = false }) {
  const R = mulberry(seed), rand = (a, b) => a + R() * (b - a), pick = a => a[Math.floor(R() * a.length)], TAU = Math.PI * 2;
  const canyon = map === 'canyon';
  let items = [], d = 45, step = intro ? 0 : -1, last = '';
  const obs = (type, lane, at, extra) => items.push({ t: 'obs', type, lane, d: at, ph: R() * TAU, ...extra });
  const coin = (lane, y, at) => items.push({ t: 'coin', lane, y, d: at });
  const line = (l, at, n = 6, y = 0.9) => { for (let i = 0; i < n; i++) coin(l, y, at - 10 + i * 2.2); };
  const hop = (l, at) => { for (let i = -2; i <= 2; i++) coin(l, 1.2 + Math.cos(i / 2.5 * Math.PI / 2) * 1.7, at + i * 1.5); };
  // Münzbogen genau auf der Flugbahn der Schanze: gleiche Physik und das Tempo, das der Surfer dort wirklich hat
  const arc = (l, at) => {
    let x = at - OBS_TYPES.ramp.d / 2 - HIT_Z, y = 0.1, vy = RAMP_V, t = 0, next = 0.12; const dt = 1 / 120;
    while (t < 2) { vy -= gravAt(vy) * dt; y += vy * dt; x += speedAt(x) * dt; t += dt; if (y < 0.4 && vy < 0) break; if (t >= next) { coin(l, y + 0.9, x); next += 0.1; } }
  };
  // Name, Gewicht nach Strecke d und Stufe lv (0..1), Muster mit freier Spur f und den anderen o. Rückgabe: zusätzliche Sekunden danach
  const PATTERNS = [
    ['felsen', (d, lv) => 3 - lv, (d, f, o) => { let n = 0; for (const l of o) if (R() < 0.75 || (n === 0 && l === o[1])) { obs('rock', l, d); n++; } line(f, d); }],
    ['fels', () => 1.6, (d, f, o) => { obs('rock', pick(o), d); line(f, d); }],
    ['treibholz', () => 2, d => { const l = pick([-1, 0, 1]); obs('log', l, d); hop(l, d); }],
    ['schildkröte', d => d > 40 && !canyon ? 1.3 : 0, d => { const l = pick([-1, 0, 1]); obs('turtle', l, d); hop(l, d); }],
    ['bogen', d => d > 120 ? (canyon ? 1.7 : 1.1) : 0, (d, f) => { obs('arch', 0, d); for (let i = 0; i < 5; i++) coin(f, 0.55, d - 4 + i * 2); }],
    // Motorboot kommt entgegen, später mit Fels daneben
    ['boot', (d, lv) => d > 180 ? 1 + lv : 0, (d, f, o, lv) => { const l = pick(o); obs('boat', l, d); if (lv > 0.3 && R() < 0.6) obs('rock', o.find(k => k !== l), d); line(f, d, 7); return 0.25; }],
    // Hai pendelt zwischen zwei Spuren, Münzen in der dritten
    ['hai', d => d > 100 && !canyon ? 1.2 : 0, d => { const left = R() < 0.5; obs('shark', left ? -0.5 : 0.5, d); line(left ? 1 : -1, d); }],
    // Bojen in zwei Spuren, in der dritten manchmal Treibholz
    ['bojen', () => 1.4, (d, f, o, lv) => { for (const l of o) obs('buoy', l, d + rand(-1, 1)); if (lv > 0.25 && R() < 0.5) { obs('log', f, d); hop(f, d); } else line(f, d); }],
    // Steg: drunter ducken; später ist der Ausweg zu
    ['steg', d => d > 140 ? 1.3 : 0, (d, f, o, lv) => { const two = R() < 0.5 + lv * 0.3, js = two ? o : [pick(o)]; for (const l of js) obs('jetty', l, d);
      if (two && lv > 0.4 && R() < 0.5) obs('rock', f, d); else line(f, d, 5);
      for (let i = 0; i < 4; i++) coin(js[0], 0.5, d - 3 + i * 2); }],
    // Schanze mit Münzbogen in der Luft; danach Zeit zum Landen
    ['schanze', d => d > 70 ? 1.1 : 0, (d, f, o, lv) => { const l = pick([-1, 0, 1]); obs('ramp', l, d); for (const k of [-1, 0, 1]) if (k !== l && (lv > 0.2 || R() < 0.5)) obs('rock', k, d + 1); arc(l, d); return 0.6; }],
    // Mauer: zwei Felsen, in der freien Spur Treibholz, also springen
    ['mauer', (d, lv) => d > 260 ? 0.5 + lv : 0, (d, f, o) => { for (const l of o) obs('rock', l, d); obs('log', f, d); hop(f, d); }],
  ];
  // Einstieg: nacheinander Ausweichen, Springen, Ducken, Schanze
  const INTRO = [
    [45, 'ausweichen', d => { obs('rock', 0, d, { tut: 'Ausweichen' }); line(-1, d); line(1, d); }],
    [95, 'springen', d => { for (const l of [-1, 0, 1]) { obs('log', l, d, { tut: 'Springen' }); hop(l, d); } }],
    [147, 'ducken', d => { obs('arch', 0, d, { tut: 'Ducken' }); for (const l of [-1, 0, 1]) for (let i = 0; i < 5; i++) coin(l, 0.55, d - 4 + i * 2); }],
    [200, 'schanze', d => { for (const l of [-1, 0, 1]) { obs('ramp', l, d); arc(l, d); } return 0.6; }],
  ];
  return {
    /** Entfernung der nächsten Reihe */
    get nextD() { return step >= 0 && step < INTRO.length ? INTRO[step][0] : d; },
    next() {
      items = [];
      let at = this.nextD, pattern, extra;
      if (step >= 0 && step < INTRO.length) { pattern = INTRO[step][1]; extra = INTRO[step][2](at) || 0; step++; }
      else {
        const lanes = [-1, 0, 1], f = pick(lanes), o = lanes.filter(l => l !== f), lv = Math.min(1, Math.max(0, (at - 200) / 1600));
        if (R() < 0.12 && at > 60) items.push({ t: 'pow', type: pick(['magnet', 'shield', 'kite']), lane: f, d: at - 9 });
        const ws = PATTERNS.map(([n, w]) => w(at, lv) * (n === last ? 0.35 : 1)); // selten zweimal dasselbe hintereinander
        let r = R() * ws.reduce((a, b) => a + b, 0), i = 0; while (i < ws.length - 1 && r >= ws[i]) r -= ws[i++];
        pattern = last = PATTERNS[i][0]; extra = PATTERNS[i][2](at, f, o, lv) || 0;
      }
      // Abstand in Sekunden statt in Metern: bleibt bei jedem Tempo schaffbar
      const lv = Math.min(1, Math.max(0, (at - 200) / 1600));
      d = at + speedAt(at) * ((1.25 - 0.35 * lv) * rand(1, 1.35) + extra);
      return { d: at, pattern, items };
    },
  };
}
