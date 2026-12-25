// Spielt 3D im echten Browser durch: NODE_PATH="$(npm root -g)" node tests/browser.cjs [bildordner]
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), OUT = process.argv[2]; if (OUT) fs.mkdirSync(OUT, { recursive: true });
const TYPES = { html: 'text/html', js: 'text/javascript', json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png', glb: 'model/gltf-binary' };
const server = http.createServer((q, r) => { let p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[p.split('.').pop()] || 'text/plain' }); r.end(e ? '' : d); }); });
let bad = 0; const ok = (name, v, info = '') => { if (!v) bad++; console.log((v ? 'PASS ' : 'FAIL ') + name + (info !== '' ? '  ' + info : '')); };
// Autopilot über die echte Steuerung: sucht in der nächsten Reihe eine freie Spur, sonst springen oder ducken
const BOT = () => { window.bot = (max, until) => {
  const g = surf3d, P = g.P; g.freeze = true;
  for (let i = 0; i < max * 60; i++) {
    if (g.state !== 'play') return g.state;
    const v = P.speed, ahead = g.obstacles.filter(o => !o.hit && !o.used && P.z - o.z0 > -o.d / 2 - 0.6).sort((a, b) => b.z0 - a.z0), first = ahead[0];
    if (first) {
      const row = ahead.filter(o => first.z0 - o.z0 < 4), need = l => { let n = 0; for (const o of row) if (Math.abs((o.cx ?? o.x) - l * 2.5) < o.w / 2 + 0.4 + (o.type === 'shark' ? 1.375 : 0)) n = Math.max(n, o.ramp ? 1 : o.duck ? 2 : o.jump ? 3 : 9); return n; };
      const left = Math.min(...row.map(o => P.z - o.z0 - o.d / 2 - 0.55)), eta = left / v, best = [-1, 0, 1].sort((a, b) => need(a) - need(b) || Math.abs(a - P.lane) - Math.abs(b - P.lane))[0];
      if (need(P.lane) > need(best) && P.laneT >= 1) { const step = Math.sign(best - P.lane), inRow = left < 0; if (!inRow) g.moveLane(step); }
      const n = need(P.lane); if (n === 2 && eta < 0.25) { if (P.air || P.duck < 0.3) g.duck(); } if (n === 3 && eta < 0.16 && eta > -0.05 && !P.air) g.jump();
      if (P.air && n !== 2 && eta > 0.9 && P.trick === null && P.vy > 6 && window.tricks) g.jump();
    }
    g.step(1 / 60); if (until && until()) return 'ziel';
  }
  return g.state; }; };
const launch = () => chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
async function isolatedChecks(URL0) {
  // Start cold in a separate process: no previous pages competing for software WebGL or memory.
  const browser = await launch();
  try {
    const make = async () => {
      const ctx = await browser.newContext({viewport:{width:1024,height:640}});
      await ctx.route(/fonts\.g/, r => r.abort());
      const page = await ctx.newPage(); page.setDefaultTimeout(120000);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      const ready = async () => {
        await page.waitForFunction(() => window.surf3d || document.getElementById('retry')?.hidden === false, null, {timeout:120000});
        if (!await page.evaluate(() => !!window.surf3d)) throw new Error('3D start failed: '+await page.locator('#loadText').textContent()+' '+errors.join(' | '));
      };
      return {ctx,page,ready};
    };
    const t = await make();
    await t.page.goto(URL0 + '?2d&q=0&test');
    await t.ready();
    ok('Testmodus: nur Testspielstand', await t.page.evaluate(() => { surf3d.Shop.addCoins(10000); return localStorage.getItem('surfersSurf.web.v1') === null && JSON.parse(localStorage.getItem('surfersSurf.web.v1.test')).coins === 10000; }));
    await t.ctx.close();

    const o = await make();
    await o.page.goto(URL0 + '?2d&q=0'); await o.ready();
    await o.page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
    await o.page.waitForFunction(async () => (await (await caches.open('surfers-surf-v5-3d')).keys()).length >= 16, null, {timeout:120000});
    await o.page.reload(); await o.ready(); await o.ctx.setOffline(true);
    server.closeAllConnections(); await new Promise(r => server.close(r));
    await o.page.goto(URL0 + '3d/?q=0'); await o.ready(); ok('offline: 3D startet', true);
    ok('offline: fehlendes Skript ist ein Fehler', await o.page.evaluate(() => fetch('/3d/gibtsnicht.js').then(() => false, () => true)));
    await o.page.goto(URL0 + 'gibtsnicht/'); await o.ready(); ok('offline: unbekannte Seite öffnet 3D', new URL(o.page.url()).pathname === '/3d/');
    await o.ctx.close(); await new Promise(r => server.listen(new URL(URL0).port, r));
  } finally { await browser.close(); }
}

(async () => {
  await new Promise(r => server.listen(0, r)); const URL0 = `http://127.0.0.1:${server.address().port}/`;
  const only = process.env.ONLY;
  if (only === 'isolated') { await isolatedChecks(URL0); server.close(); console.log(bad ? `${bad} Fehler` : 'Alles in Ordnung'); process.exit(bad ? 1 : 0); }
  const browser = await launch();
  for (const [name, view] of [['rechner', { viewport: { width: 1280, height: 720 } }], ['handy', { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true }], ['quer', { viewport: { width: 780, height: 360 }, hasTouch: true, isMobile: true }]]) {
    if (only && only !== name) continue;
    const ctx = await browser.newContext(view), errors = []; await ctx.route(/fonts\.g/, r => r.abort()); await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URL0 }).catch(() => {});
    const page = await ctx.newPage(); page.setDefaultTimeout(120000); page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (/THREE\.WebGLProgram: Shader Error|VALIDATE_STATUS.*false/.test(m.text())) errors.push(m.text()); }); page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()); });
    const shot = async n => { if (OUT) await page.screenshot({ path: `${OUT}/${name}-${n}.png` }); }, txt = s => page.textContent(s), vis = s => page.isVisible(s);
    const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('surfersSurf.web.v1')));
    const open3 = async q => { await page.goto(URL0 + '3d/?q=0' + q); await page.waitForFunction(() => window.surf3d); await page.evaluate(BOT); };
    const crash = () => page.evaluate(() => { const g = surf3d; g.freeze = true; for (let i = 0; i < 60 * 200 && g.state === 'play'; i++) g.step(1 / 60); for (let i = 0; i < 100; i++) g.step(1 / 60); return { ...g.collected(), d: Math.floor(g.startZ - g.P.z), type: g.lastCrash.type }; });
    // Alte 2D-Links landen direkt in 3D, Spielstand mit bereits gekaufter Expedition bleibt erhalten.
    await page.addInitScript(() => { if (!sessionStorage.seeded) {
      localStorage.setItem('surfersSurf.mode','2d');
      localStorage.setItem('surfersSurf.web.v1', JSON.stringify({ coins: 200, best: 1234, boards:['classic','gold'], board:'gold', permits:['canyon'], chal:{canyon:[0,0,0]} }));
      sessionStorage.seeded = 'yes';
    }});
    await page.goto(URL0 + '?2d&q=0'); await page.waitForFunction(() => window.surf3d); await page.evaluate(BOT);
    await page.waitForSelector('#start:visible');
    ok(`${name}: alter Link öffnet 3D`, new URL(page.url()).pathname === '/3d/' && !(await page.locator('.to2d,.mode-switch').count()));
    let s = await store(); const coins0 = s.coins;
    ok(`${name}: altes Brett, Expedition, Rekord und Münzen bleiben gespeichert`, coins0 === 200 && s.boards.includes('gold') && s.board === 'gold' && s.best === 1234 && s.permits.includes('canyon'));
    await shot('3d-start');
    ok(`${name} 3D: Canyon zeigt Expedition statt neuem Kauf`, /0\/3/.test(await txt('[data-w=canyon] .pr')));
    await page.click('[data-w=canyon]'); await shot('3d-welten'); await page.click('#shopBack');
    await page.click('#go'); await page.waitForTimeout(500);
    let r = await page.evaluate(() => { surf3d.freeze = true; while (surf3d.startZ - surf3d.P.z < 26) surf3d.step(1 / 60); }); await page.waitForTimeout(300); await shot('3d-einstieg');
    ok(`${name} 3D: Hinweis im Einstieg`, await vis('#hazardHint'), await txt('#hazardHint'));
    r = await page.evaluate(() => bot(60, () => surf3d.startZ - surf3d.P.z > 212)); await page.waitForTimeout(300); await shot('3d-schanze'); ok(`${name} 3D: Einstieg schaffbar`, r === 'ziel', r);
    const beforePause = await page.evaluate(() => surf3d.collected().runCoins); await page.click('#pauseBtn'); ok(`${name} 3D: Pause bucht Münzen`, (await store()).coins === coins0 + beforePause, beforePause); await shot('3d-pause'); await page.click('#resume');
    r = await crash(); await page.waitForTimeout(500); await shot('3d-ergebnis'); s = await store();
    ok(`${name} 3D: Ergebnis, Münzen genau einmal`, await vis('#over') && s.coins === coins0 + r.runCoins && r.runCoins > 0, JSON.stringify(r)); ok(`${name} 3D: Fortschritt gespeichert`, s.chal.canyon[0] === r.d && s.chal.canyon[2] >= 1, s.chal.canyon);
    const fits = await page.evaluate(() => { const b = document.querySelector('.result-panel').getBoundingClientRect(); return { oben: Math.round(b.top), unten: Math.round(innerHeight - b.bottom), scroll: document.querySelector('#over').scrollHeight - innerHeight }; }); ok(`${name} 3D: Ergebniskarte erreichbar`, fits.oben >= 0 && (fits.unten >= 0 || fits.scroll > 0), JSON.stringify(fits));
    await page.click('#overShop'); await page.waitForTimeout(400); await shot('3d-shop'); ok(`${name} 3D: Shop über Ergebnis`, await vis('#shop')); await page.click('#shopBack'); ok(`${name} 3D: zurück zum Ergebnis`, await vis('#over'));
    await page.click('#overMenu'); ok(`${name} 3D: zum Start`, await vis('#start') && !await vis('#over') && await vis('#practice')); await page.click('[data-w=abend]'); await page.keyboard.press('Space'); ok(`${name} 3D: andere Welt, Leertaste startet`, await page.evaluate(() => surf3d.state) === 'play');
    await crash(); await page.click('#again'); ok(`${name} 3D: Nochmal`, await page.evaluate(() => surf3d.state === 'play' && surf3d.collected().runCoins === 0)); ok(`${name} 3D: kein doppeltes Buchen`, (await store()).coins >= s.coins); await crash();
    // --- Tagesstrecke
    await page.click('#overMenu'); await page.click('#dayBtn'); await page.waitForTimeout(400); await shot('3d-tagesstrecke'); await page.click('#go'); r = await crash(); await page.waitForTimeout(400); await shot('3d-tagesergebnis');
    ok(`${name} 3D: Tagesergebnis mit Teilen`, await vis('#shareDay'));
    if (name === 'rechner') {
      await page.click('#shareDay'); await page.waitForTimeout(300); const link = (await page.evaluate(() => navigator.clipboard.readText())).split('\n')[1]; ok('Link kopiert', /strecke=\d{4}-\d\d-\d\d&v=1&ziel=\d+/.test(link), link);
      const rowsOf = async (p, dt) => { await p.goto(link + '&q=0'); await p.waitForFunction(() => window.surf3d); return p.evaluate(dt => { const g = surf3d, seen = new Map(); g.freeze = true; g.start(); g.pw.grace = 1e9; while (g.startZ - g.P.z < 1500) { g.step(dt); for (const o of g.obstacles) seen.set(o, `${o.type} ${o.lane} ${(g.startZ - o.z0).toFixed(3)}`); } return { list: [...seen.values()], best: document.querySelector('#best').textContent, x: g.obstacles.filter(o => o.type === 'boat').length }; }, dt); };
      const ctx2 = await browser.newContext(); await ctx2.route(/fonts\.g/, r => r.abort()); const p2 = await ctx2.newPage(), a = await rowsOf(page, 1 / 60), b = await rowsOf(p2, 1 / 23); ok('Freund bekommt dieselbe Strecke bei anderer Bildrate', a.list.length > 50 && a.list.join() === b.list.join(), a.list.length + ' Hindernisse'); ok('Link zeigt das Ziel', /Schlag \d/.test(b.best), b.best); await ctx2.close();
      await open3('&strecke=quatsch'); ok('ungültiger Link: normaler Start', await page.evaluate(() => surf3d.course === null && surf3d.state === 'ready'));
      // Autopilot fährt freie Strecken im echten Spiel (nicht im Prüfer)
      for (const w of ['mittag', 'canyon']) { const res = await page.evaluate(w => { const out = []; window.tricks = true; surf3d.applyTheme(w); for (let i = 0; i < 12; i++) { surf3d.start(); const st = bot(110); out.push(Math.floor(surf3d.startZ - surf3d.P.z) + (st === 'crash' ? ' ' + surf3d.lastCrash.type : '')); surf3d.freeze = true; for (let k = 0; k < 90; k++) surf3d.step(1 / 60); } return out; }, w); const far = res.map(x => parseInt(x)).sort((a, b) => a - b); ok(`Autopilot ${w}: kommt weit`, far[6] > 1200, res.join(', ')); }
      await page.evaluate(() => { surf3d.start(); bot(28); }); await page.waitForTimeout(500); await shot('3d-canyon');
      s = await store(); ok('Expedition in 3D abgeschlossen', s.worlds.includes('canyon'), s.chal.canyon);
      // Tricks: sauber und zu spät
      await open3(''); const tr = await page.evaluate(() => { const g = surf3d; g.freeze = true; g.start(); g.pw.grace = 1e9; const st = n => { for (let i = 0; i < n; i++) g.step(1 / 60); }, fly = w => { while (g.P.air) st(1); g.jump(); st(w); g.jump(); while (g.P.air) st(1); }; st(30); g.coins.length = 0; const c0 = g.collected().runCoins, a = []; for (let i = 0; i < 3; i++) { fly(6); a.push(g.combo); } const c1 = g.collected().runCoins; fly(30); a.push(g.combo); return { a, plus: c1 - c0 }; }); ok('Tricks: Serie zählt, zu spät bricht ab', tr.a.join() === '1,2,3,0' && tr.plus >= 5, JSON.stringify(tr));
      // geschlossene Seite mitten im Lauf
      const before = (await store()).coins, mid = await page.evaluate(() => { surf3d.start(); surf3d.pw.grace = 1e9; for (let i = 0; i < 1500; i++) surf3d.step(1 / 60); return surf3d.collected().runCoins; }); await page.goto(URL0 + '?2d&q=0'); await page.waitForFunction(() => window.surf3d); ok('Seite verlassen mitten im Lauf: Münzen da', (await store()).coins >= before + mid, `${before}+${mid}`);
      // kaputter Spielstand und Testmodus
      for (const raw of ['{kaputt', '{"coins":"x","up":{"magnet":99},"worlds":null,"boards":5,"chal":[]}']) { for (const u of ['?2d&q=0', '3d/?q=0']) { await page.evaluate(raw => { onpagehide = null; localStorage.setItem('surfersSurf.web.v1', raw); }, raw); const e0 = errors.length; await page.addInitScript(raw => { if (sessionStorage.x !== raw + location.pathname) { sessionStorage.x = raw + location.pathname; localStorage.setItem('surfersSurf.web.v1', raw); } }, raw); await page.goto(URL0 + u); await page.waitForFunction(() => window.surf3d); await page.click('#shopBtn'); ok(`kaputter Stand startet (${u.slice(0, 4)})`, errors.length === e0); } }
    } else { // Wischen
      await page.click('#again'); await page.evaluate(() => { surf3d.freeze = true; }); const swipe = (dx, dy) => page.evaluate(([dx, dy]) => { const c = document.querySelector('#c'), ev = (t, x, y) => c.dispatchEvent(new PointerEvent(t, { pointerId: 5, clientX: x, clientY: y, bubbles: true })); ev('pointerdown', 180, 180); ev('pointermove', 180 + dx, 180 + dy); ev('pointerup', 180 + dx, 180 + dy); return [surf3d.P.lane, surf3d.P.air]; }, [dx, dy]);
      const a = await swipe(80, 0), b = await swipe(0, -80); ok(`${name} 3D: Wischen`, a[0] === 1 && b[1] === true);
    }
    ok(`${name}: keine Seitenfehler`, errors.length === 0, errors.slice(0, 4).join(' | ')); await ctx.close();
  }
  await browser.close(); if (!only) await isolatedChecks(URL0); server.close(); console.log(bad ? `${bad} Fehler` : 'Alles in Ordnung'); process.exit(bad ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
