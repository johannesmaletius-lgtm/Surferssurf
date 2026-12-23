// Surfers Surf: gemeinsamer Spielstand für 2D und 3D (klassisches Skript, wird vor dem jeweiligen Spiel geladen).
// Regeln:
// - Jeder Wert wird beim Laden geprüft, Kaputtes fällt auf den Startwert zurück. Gekauftes bleibt immer erhalten.
// - Gespeichert wird als Änderung gegenüber dem zuletzt gelesenen Stand (persist/pull). So überschreiben sich
//   2D und 3D oder zwei offene Tabs nicht: Münzen beider Seiten werden addiert, Käufe zusammengeführt.
// - ?nosave speichert nichts, ?test nutzt einen eigenen Spielstand (Testmünzen landen nie im echten).
(() => {
  const search = typeof location === 'undefined' ? '' : location.search;
  const TEST = /[?&]test\b/.test(search), NOSAVE = /[?&]nosave\b/.test(search);
  const KEY = 'surfersSurf.web.v1' + (TEST ? '.test' : '');
  const DEFAULT = {
    coins: 0, best: 0, runs: 0,
    board: 'classic', boards: ['classic'],
    surfer: 'kai', surfers: ['kai'],
    up: { magnet: 1, shield: 1, kite: 1, double: 1 },
    items: { ring: 0, turbo: 0 },
    music: true, sfx: true, quality: 'auto', autoLevel: -1, qv: 2,
    tut: false, tipWave: false,
    world: 'tropen', worlds: ['tropen'], permits: [], chal: {},
  };
  // Expedition Canyon: in beiden Versionen gleich (800 Münzen, dann drei Aufgaben in der Tropeninsel, gemeinsamer Fortschritt).
  // t3/types3: Entsprechung in 3D, wo es keine großen Wellen gibt.
  const CANYON = { price: 800, goals: [
    { k: 'dist', n: 800, t: 'Surfe 800 m in einem Lauf' },
    { k: 'jump', types: ['turtle'], n: 12, t: 'Springe über 12 Schildkröten', types3: ['turtle', 'log'], t3: 'Springe über 12 Schildkröten oder Treibholz' },
    { k: 'duck', types: ['waveB'], n: 4, t: 'Tauche durch 4 große Wellen', types3: ['arch', 'jetty'], t3: 'Ducke dich 4-mal unter Bögen oder Stegen' },
  ] };

  const copy = o => JSON.parse(JSON.stringify(o));
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const int = (v, min, max, def) => typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.floor(v))) : def;
  const MAX = 1e9;
  const LISTS = { boards: 'classic', surfers: 'kai', worlds: 'tropen', permits: null };
  const COUNTS = ['coins', 'runs'];

  /** Beliebige Daten zu einem gültigen Spielstand machen; unbekannte Felder bleiben erhalten */
  function clean(raw) {
    const d = isObj(raw) ? raw : {}, s = Object.assign({}, copy(d), copy(DEFAULT));
    for (const k of [...COUNTS, 'best']) s[k] = int(d[k], 0, MAX, 0);
    for (const k in LISTS) {
      s[k] = [...new Set((Array.isArray(d[k]) ? d[k] : []).filter(v => typeof v === 'string' && v))];
      if (LISTS[k] && !s[k].includes(LISTS[k])) s[k].unshift(LISTS[k]);
    }
    if (s.boards.includes(d.board)) s.board = d.board;
    if (s.surfers.includes(d.surfer)) s.surfer = d.surfer;
    if (s.worlds.includes(d.world)) s.world = d.world;
    for (const k in s.up) s.up[k] = int(isObj(d.up) ? d.up[k] : 0, 1, 5, 1);
    for (const k in s.items) s.items[k] = int(isObj(d.items) ? d.items[k] : 0, 0, 9999, 0);
    for (const k of ['music', 'sfx', 'tut', 'tipWave']) if (typeof d[k] === 'boolean') s[k] = d[k];
    if (['auto', 'high', 'mid', 'low'].includes(d.quality)) s.quality = d.quality;
    if (isObj(raw) && d.qv !== 2 && s.quality === 'high') s.quality = 'auto'; // alte Stände: „Hoch“ war fest eingestellt
    s.autoLevel = int(d.autoLevel, -1, 2, -1);
    if (isObj(d.chal)) for (const id in d.chal) if (Array.isArray(d.chal[id])) s.chal[id] = d.chal[id].map(v => int(v, 0, MAX, 0));
    return s;
  }

  /** Änderungen von base nach mine auf den gespeicherten Stand disk anwenden */
  function merge(base, mine, disk) {
    const out = copy(disk);
    for (const k of Object.keys(mine)) {
      const b = base[k], m = mine[k], d = disk[k];
      if (COUNTS.includes(k)) out[k] = Math.max(0, d + m - b);
      else if (k === 'best') out[k] = m > b ? Math.max(m, d) : d;
      else if (k in LISTS) out[k] = [...new Set([...d, ...m.filter(v => !b.includes(v))])];
      else if (k === 'up' || k === 'items') for (const i in m) out[k][i] = d[i] + m[i] - b[i];
      else if (k === 'chal') for (const id in m) out.chal[id] = m[id].map((v, i) => { const bv = (b[id] || [])[i] || 0, dv = (d[id] || [])[i] || 0; return v > bv ? Math.max(v, dv) : dv; });
      else if (JSON.stringify(m) !== JSON.stringify(b)) out[k] = m;
    }
    return clean(out);
  }

  /** store: { save, persist, pull, reset }. save bleibt dasselbe Objekt und wird an Ort und Stelle aktualisiert */
  function open(storage, { key = KEY, nosave = NOSAVE } = {}) {
    let base = null;
    // null: Speicher nicht erreichbar
    function read() {
      let raw; try { raw = storage.getItem(key); } catch (e) { return null; }
      if (raw === null || raw === undefined) return clean({});
      try { const d = JSON.parse(raw); if (isObj(d)) return clean(d); } catch (e) {}
      try { storage.setItem(key + '.defekt', raw); } catch (e) {} // kaputten Text aufheben, mit dem letzten guten Stand weiter
      return base ? copy(base) : clean({});
    }
    const write = s => { try { storage.setItem(key, JSON.stringify(s)); return true; } catch (e) { return false; } };
    const save = read() || clean({});
    base = copy(save);
    const put = s => { for (const k in save) if (!(k in s)) delete save[k]; Object.assign(save, copy(s)); };
    /** Stand der anderen Version übernehmen, eigene noch nicht gespeicherte Änderungen bleiben erhalten */
    function pull() {
      if (nosave) return;
      const disk = read(); if (!disk) return;
      put(merge(base, save, disk)); base = disk;
    }
    function persist() { if (nosave) return; pull(); if (write(save)) base = copy(save); }
    function reset(keep) { put(clean(keep || {})); if (!nosave) write(save); base = copy(save); }
    return { save, persist, pull, reset };
  }

  const local = { getItem: k => localStorage.getItem(k), setItem: (k, v) => localStorage.setItem(k, v) };
  globalThis.SurfSave = { KEY, TEST, NOSAVE, DEFAULT, CANYON, clean, merge, open: (storage, opt) => open(storage || local, opt) };
})();
