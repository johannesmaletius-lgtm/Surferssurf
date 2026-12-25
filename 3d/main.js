// Surfers Surf 3D – Prototyp mit Three.js (MIT, siehe vendor/LICENSE-three.txt)
import * as THREE from './vendor/three.min.js';
import * as Sound from './sound.js';
import { loadSurfer } from './surfer.js';
import * as Shop from './shop.js';
import * as Track from './track.js';
import { LANE_W, LANE_T, DUCK_T, JUMP_V, RAMP_V, FAST_FALL, gravAt, speedAt, OBS_TYPES } from './track.js';
const { EffectComposer, RenderPass, UnrealBloomPass, OutputPass } = THREE;

/* =========================================================================
   Grundlagen
   ========================================================================= */
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const rand = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
// Texturen in 4-facher Auflösung zeichnen (gleiche Koordinaten, nur schärfer) – wirkt auf HD-Bildschirmen nicht verwaschen
const HI = 4; function hiCanvas(w, h) { const c = document.createElement('canvas'); c.width = w * HI; c.height = h * HI; const x = c.getContext('2d'); x.scale(HI, HI); return [c, x]; }
const pick = a => a[Math.floor(Math.random() * a.length)];
const smooth01 = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const $ = id => document.getElementById(id);
const TEST = /[?&]test\b/.test(location.search);
const QUERY = new URLSearchParams(location.search);

const EDGE = 4.6;
let MAP = 'insel'; // aktuelle Karte: 'insel' (Mittag, Abend) oder 'canyon'
const canvas = $('c');
// Kantenglättung direkt im Bildschirmpuffer: auf Handys (Kachel-Grafik) fast kostenlos
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;

/* ---------- Qualitätsstufen: Leuchten, Auflösung, Shader-Details passen sich dem Gerät an ----------
   Stufe 2: mit Leuchten (Nachbearbeitung) · 1: direkt gezeichnet · 0: zusätzlich einfachere Shader, weniger Partikel */
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const COARSE = matchMedia('(pointer: coarse)').matches;
const MAX_DPR = Math.min(window.devicePixelRatio || 1, 2);
const GPU_NAME = (() => { try { const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info'); return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ''; } catch (e) { return ''; } })();
const SOFTWARE_GL = /swiftshader|llvmpipe|software|basic render/i.test(GPU_NAME);
const WEAK = SOFTWARE_GL || (navigator.deviceMemory && navigator.deviceMemory <= 3) || (COARSE && (navigator.hardwareConcurrency || 8) <= 4) || /Mali-[GT][0-7]\d\b|Adreno \(TM\) [3-5]\d\d|PowerVR/i.test(GPU_NAME);
const LADDER = (SOFTWARE_GL ? [[0, 0.7], [0, 0.85], [0, 1]] : []).concat([[0, 1.25], [0, 1.5], [1, 1.5], [1, 1.75], [1, 2], [2, 2]])
  .map(([t, d]) => [t, Math.min(d, Math.max(1, MAX_DPR))]) // native Auflösung nicht überschreiten
  .filter((l, i, a) => i === 0 || l[0] !== a[i - 1][0] || l[1] !== a[i - 1][1]);
const levelFor = (t, d) => { let best = 0; LADDER.forEach(([lt, ld], i) => { if (lt <= t && ld <= d + 1e-6) best = i; }); return best; };
let qLevel = QUERY.has('q') ? levelFor(+QUERY.get('q'), MAX_DPR) : WEAK ? levelFor(0, 1.25) : COARSE ? levelFor(1, MAX_DPR) : levelFor(2, MAX_DPR);
let tier = LADDER[qLevel][0], pixelRatio = LADDER[qLevel][1];
renderer.setPixelRatio(pixelRatio);
const MAX_ANISO = Math.min(16, renderer.capabilities.getMaxAnisotropy());

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 4000); // nicht zu nah: genauere Tiefe, kein Flimmern an fernen Stränden

/* =========================================================================
   Himmel, Sonne, Licht
   ========================================================================= */
const HORIZON = new THREE.Color('#c4e8f5');
const ZENITH = new THREE.Color('#2a7fd4');
scene.fog = new THREE.Fog(HORIZON, 45, 600);
const SUN_DIR = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 48), THREE.MathUtils.degToRad(28)); // hinten rechts: Surfer gut beleuchtet, keine Blendung
// Himmel: Verlauf, Sonne mit Hof, weiche Wolken – alles im Shader, keine Bilddateien
const skyMat = new THREE.ShaderMaterial({
  uniforms: { uZenith: { value: ZENITH }, uHorizon: { value: HORIZON }, uSun: { value: SUN_DIR }, uSunCol: { value: new THREE.Color('#fff2cf') }, uTime: { value: 0 }, uCloud: { value: new THREE.Color('#ffffff') }, uGlow: { value: 0 } },
  vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position = p.xyww; }`,
  fragmentShader: `uniform vec3 uZenith, uHorizon, uSun, uSunCol, uCloud; uniform float uTime, uGlow; varying vec3 vDir;
    float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
    #ifdef LOWQ
    #define OCT 3
    #else
    #define OCT 5
    #endif
    float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < OCT; i++) { v += a * n2(p); p = p * 2.03 + 7.1; a *= .5; } return v; }
    void main(){
      vec3 d = normalize(vDir); float h = d.y;
      vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0., 1.), .5));
      float sd = max(dot(d, uSun), 0.);
      col += uSunCol * (pow(sd, 1400.) * 8. + pow(sd, 24.) * .22 + pow(sd, 4.) * .07);
      // warmes Glühen am Horizont in Richtung Sonne (Abendstimmung)
      float az = max(dot(normalize(vec3(d.x, 0., d.z) + 1e-4), normalize(vec3(uSun.x, 0., uSun.z) + 1e-4)), 0.);
      col += uSunCol * pow(az, 3.) * (1. - smoothstep(0., .4, h)) * uGlow;
      vec2 uv = d.xz / max(h + .08, .06) * .55 + vec2(uTime * .004, 0.);
      float c = fbm(uv * 1.3);
      float cm = smoothstep(.58, .74, c) * smoothstep(.0, .2, h);
      #ifdef LOWQ
      float shade = smoothstep(.55, .95, c);
      #else
      float shade = smoothstep(.5, .85, fbm(uv * 1.3 + vec2(.05, .09)));
      #endif
      vec3 cc = mix(uCloud * 1.02, mix(uHorizon, uZenith, .25) * 1.02, shade * .55) + uSunCol * pow(sd, 6.) * .25 + uSunCol * pow(az, 4.) * uGlow * .3 * (1. - shade);
      col = mix(col, cc, cm * .9);
      col = mix(col, uHorizon, (1. - smoothstep(-.02, .06, h)));
      gl_FragColor = vec4(col, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  side: THREE.BackSide, depthWrite: false, fog: false,
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 24), skyMat);
sky.frustumCulled = false; sky.renderOrder = -1;
scene.add(sky);

const hemi = new THREE.HemisphereLight('#cfeeff', '#1a6f8c', 1.15);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff1d6', 2.4);
sun.position.copy(SUN_DIR).multiplyScalar(60);
scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight('#9fd8ff', 0.9); // Licht von hinten auf den Rücken des Surfers
fill.position.set(-4, 6, 12);
scene.add(fill, fill.target);

// Umgebungslicht aus dem Himmel (für glänzende Münzen)
const envGround = new THREE.MeshBasicMaterial({ color: '#0d5f86' });
function buildEnv() {
  const pm = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene(); const s2 = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat); envScene.add(s2);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(90, 24), envGround); ground.rotation.x = -Math.PI / 2; ground.position.y = -2; envScene.add(ground);
  if (scene.environment) scene.environment.dispose();
  scene.environment = pm.fromScene(envScene, 0, 0.1, 300).texture;
  pm.dispose();
}
buildEnv();

/* =========================================================================
   Wellen: dieselben Gerstner-Wellen auf CPU (Brett, Bojen) und GPU (Wasser)
   ========================================================================= */
const WAVE_SCALE = 0.8; // etwas weniger Welle
const WAVES = [
  { d: [0.18, 1], A: 0.34, L: 24 },
  { d: [-0.62, 0.78], A: 0.17, L: 12.5 },
  { d: [0.82, 0.57], A: 0.1, L: 7.3 },
  { d: [-0.25, -1], A: 0.05, L: 4.4 },
  { d: [1, 0.12], A: 0.035, L: 2.9 },
  { d: [-0.7, -0.7], A: 0.022, L: 1.7 },
].map(w => { const l = Math.hypot(w.d[0], w.d[1]), k = TAU / w.L; return { dx: w.d[0] / l, dz: w.d[1] / l, A: w.A * WAVE_SCALE, A0: w.A, k, c: Math.sqrt(9.81 / k), Q: 0 }; });
WAVES.forEach(w => { w.Q = 0.62 / (w.k * w.A0 * WAVES.length); }); // Steilheit sinkt mit der Höhe: sanftere Kämme
let time = 0;
// Gerstner verschiebt Wasser auch seitlich: Ausgangspunkt suchen, dessen verschobene Lage (x, z) trifft
function waveH(x, z, n = 5) {
  let x0 = x, z0 = z;
  for (let it = 0; it < 3; it++) {
    let dx = 0, dz = 0;
    for (let i = 0; i < n; i++) { const w = WAVES[i], c = Math.cos(w.k * (w.dx * x0 + w.dz * z0 - w.c * time)); dx += w.Q * w.A * w.dx * c; dz += w.Q * w.A * w.dz * c; }
    x0 = x - dx; z0 = z - dz;
  }
  let y = 0;
  for (let i = 0; i < n; i++) { const w = WAVES[i]; y += w.A * Math.sin(w.k * (w.dx * x0 + w.dz * z0 - w.c * time)); }
  return y;
}
const _n = new THREE.Vector3();
function waveN(x, z, out = _n) {
  let nx = 0, ny = 1, nz = 0;
  for (let i = 0; i < 5; i++) { const w = WAVES[i], f = w.k * (w.dx * x + w.dz * z - w.c * time), wa = w.k * w.A, c = Math.cos(f), s = Math.sin(f); nx -= w.dx * wa * c; nz -= w.dz * wa * c; ny -= w.Q * wa * s; }
  return out.set(nx, ny, nz).normalize();
}

/* ---------- Wasserfläche: dichtes Gitter nah, grobes fern; Licht pro Pixel ---------- */
function waterGeometry(st = 0.5) {
  const xs = [], zs = [];
  for (let x = -30; x <= 30 + 1e-6; x += st) xs.push(x);
  for (let i = 1, x = 30; i <= 26; i++) { x += 0.5 * Math.pow(1.22, i); xs.push(x); xs.unshift(-x); }
  for (let z = 22; z >= -70 - 1e-6; z -= st) zs.push(z);
  for (let i = 1, z = -70; i <= 34; i++) { z -= 0.5 * Math.pow(1.17, i); zs.push(z); }
  const pos = new Float32Array(xs.length * zs.length * 3); let p = 0;
  for (const z of zs) for (const x of xs) { pos[p++] = x; pos[p++] = 0; pos[p++] = z; }
  const idx = [], W = xs.length;
  for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < W - 1; i++) { const a = j * W + i, b = a + 1, c = a + W, d = c + 1; idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, -400), 2000);
  return g;
}
const waveU = WAVES.map(w => new THREE.Vector4(w.dx, w.dz, w.k, w.A));
const waterMat = new THREE.ShaderMaterial({
  uniforms: {
    uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uW: { value: waveU }, uQ: { value: WAVES.map(w => w.Q) }, uC: { value: WAVES.map(w => w.c) },
    uSun: { value: SUN_DIR.clone() }, uDeep: { value: new THREE.Color('#05486e') }, uShallow: { value: new THREE.Color('#1fb8c8') }, uSss: { value: new THREE.Color('#5ff0e0') },
    uZenith: { value: ZENITH.clone() }, uHorizon: { value: HORIZON.clone() }, uSunCol: { value: new THREE.Color('#fff4d8') },
    uWake: { value: new THREE.Vector4(0, 0, 0, 0) },
    uSpec: { value: 1 }, uIsl: { value: Array.from({ length: 12 }, () => new THREE.Vector4(0, 0, -1, 0)) }, uLagoon: { value: new THREE.Color('#38e0cf') }, uSand: { value: new THREE.Color('#bff3dc') }, uCanyon: { value: 0 },
  },
  vertexShader: /* glsl */`
    uniform float uTime; uniform vec3 uCam; uniform vec4 uW[6]; uniform float uQ[6]; uniform float uC[6];
    varying vec3 vWorld; varying float vH;
    void main(){
      vec4 wp = modelMatrix * vec4(position, 1.);
      float fade = 1. - smoothstep(45., 120., length(wp.xz - uCam.xz));
      vec3 d = vec3(0.);
      for (int i = 0; i < 5; i++) { vec4 w = uW[i]; float f = w.z * (dot(w.xy, wp.xz) - uC[i] * uTime); float c = cos(f);
        d.x += uQ[i] * w.w * w.x * c; d.z += uQ[i] * w.w * w.y * c; d.y += w.w * sin(f); }
      wp.xyz += d * fade; vH = d.y * fade; vWorld = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */`
    uniform float uTime; uniform vec3 uCam, uSun, uDeep, uShallow, uSss, uZenith, uHorizon, uSunCol, uLagoon, uSand; uniform float uSpec, uCanyon; uniform vec4 uWake; uniform vec4 uW[6]; uniform float uQ[6]; uniform float uC[6]; uniform vec4 uIsl[12];
    varying vec3 vWorld; varying float vH;
    // Hash ohne sin(): bleibt auch bei großen Koordinaten (weit gefahren) stabil
    float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
    void main(){
      vec2 xz = vWorld.xz; float foot = length(fwidth(xz));
      vec3 n = vec3(0., 1., 0.);
      for (int i = 0; i < 6; i++) { vec4 w = uW[i];
        float aa = 1. - smoothstep(.12, .45, foot * w.z / 6.2832);   // zu feine Wellen in der Ferne ausblenden (kein Flimmern)
        float f = w.z * (dot(w.xy, xz) - uC[i] * uTime), wa = w.z * w.w * aa;
        n.x -= w.x * wa * cos(f); n.z -= w.y * wa * cos(f); n.y -= uQ[i] * wa * sin(f); }
      // feine Kräuselung, nur in der Nähe
      float near = 1. - smoothstep(8., 40., length(vWorld - uCam));
      #ifndef LOWQ
      vec2 q = xz * 1.7 + vec2(uTime * .35, uTime * .8);
      // Gegensinnige kurze Wellen erzeugen weiche, bewegte Lichtbänder.
      float r1 = sin(xz.y * 1.9 + xz.x * .7 - uTime * 1.1 + noise(q * .45) * 2.4);
      float r2 = sin(xz.x * 2.4 - xz.y * .38 + uTime * .85);
      n.xz += (vec2(r2, r1) * .055 + (vec2(noise(q), noise(q + 17.3)) - .5) * .065) * near;
      #endif
      n = normalize(n);
      vec3 V = normalize(uCam - vWorld);
      float ndv = max(dot(n, V), 0.);
      float fres = .035 + .965 * pow(clamp(1. - ndv, 0., 1.), 5.); // nie pow() mit negativer Basis: ergibt NaN, das Leuchten macht daraus einen Blitz
      vec3 R = reflect(-V, n); R.y = abs(R.y);
      vec3 skyc = mix(uHorizon * .9, uZenith, pow(clamp(R.y, 0., 1.), .45));
      skyc += uSunCol * pow(max(dot(R, uSun), 0.), 12.) * .25;
      float h = clamp(vH * 1.25 + .5, 0., 1.1);
      // Licht scheint durch die Wellenkämme
      float sss = pow(max(dot(V, -uSun) * .5 + .5, 0.), 3.) * smoothstep(.45, 1., h);
      // Mehr Volumen: dunkle Wellentäler und durchscheinende türkise Kämme,
      // nicht einfach eine flache blaue Fläche.
      float crest = smoothstep(.17, .87, h);
      float diffuse = max(dot(n, uSun), 0.);
      vec3 water = mix(uDeep * .72, uShallow, crest * .82 + .05);
      water *= .88 + diffuse * .28;
      water += uSss * sss * .37;
      // Flachwasser um die Inseln: türkis, zum Strand hin hell und sandig
      float dI = 99.;
      for (int i = 0; i < 12; i++) { vec4 is = uIsl[i]; if (is.z > 0.) dI = min(dI, length(xz - is.xy) - is.z); }
      // Canyon: Felswände links und rechts (gleiche Formel wie canyonX im Spiel)
      if (uCanyon > .5) { float sd = xz.x < 0. ? -1. : 1., K = 6.2831853 / 560.0;
        dI = min(dI, 15. + 2.6 * sin(xz.y * K * 3. + sd * 1.7) + 1.3 * sin(xz.y * K * 11. + sd * .9) - abs(xz.x)); }
      float lagoon = 1. - smoothstep(0., 14., dI), sandy = 1. - smoothstep(0., 3.5, dI);
      water = mix(water, uLagoon * (.85 + h * .25), lagoon * .85);
      water = mix(water, uSand, sandy * .7);
      // Breite organische Lichtbänder im Flachwasser, sanft mit der Tiefe auslaufend.
      float caustic = abs(sin(xz.x*.58 + xz.y*.46 + uTime*.6 + noise(xz*.3)*2.1)
                         * sin(xz.y*.94 - xz.x*.42 - uTime*.4));
      water += uLagoon * pow(caustic, 5.) * .13 * lagoon * near;
      vec3 col = mix(water, skyc, fres * .78 * (1. - lagoon * .5));
      // breiter, weicher Sonnenglanz (keine Glitzerpunkte)
      float sp = max(dot(R, uSun), 0.);
      col += uSunCol * (pow(sp, 180.) * .82 + pow(sp, 28.) * .13) * uSpec;
      // helle Wellenkämme: Licht fällt auf die Vorderseite
      col += uShallow * smoothstep(.55, 1.05, h) * .18 * (1. - lagoon);
      #ifndef LOWQ
      // Glitzern: kleine funkelnde Sonnenblitze, die auf den Wellen tanzen (in der Nähe und mittleren Ferne)
      float gd = length(vWorld.xz - uCam.xz), gmask = (1. - smoothstep(25., 140., gd)) * smoothstep(3., 9., gd);
      vec2 gc = xz * 1.6 + vec2(0., uTime * .6); vec2 gi = floor(gc), gf = fract(gc) - .5;
      float gr = hash(gi), tw = pow(max(sin(uTime * (3. + gr * 5.) + gr * 40.), 0.), 6.);
      float star = (1. - smoothstep(0., .09, length(gf - (vec2(hash(gi + 3.1), hash(gi + 7.7)) - .5) * .6))) * step(.6, gr);
      col += uSunCol * star * tw * gmask * pow(max(dot(R, uSun), 0.), 3.) * 2.2 * uSpec;
      #endif
      // Schaum auf hohen Kämmen
      #ifdef LOWQ
      float fn = noise(xz * .9 + uTime * .2), lace = noise(xz * 2.2 + vec2(uTime * .3, 0.));
      #else
      float fn = noise(xz * .9 + uTime * .2) * .6 + noise(xz * 2.3 - uTime * .3) * .4;
      float lace = noise(xz * 2.2 + vec2(uTime * .3, 0.)) * .6 + noise(xz * 4.7 - vec2(0., uTime * .4)) * .4;
      #endif
      float foam = smoothstep(.82, 1.03, h + fn * .15) * smoothstep(.38, .77, lace) * near;
      col = mix(col, mix(uHorizon, vec3(.93, .99, 1.), .72), foam * .58);
      // Brandung: Schaumsaum am Strand, läuft in Wellen an
      float far = 1. - smoothstep(150., 420., length(vWorld.xz - uCam.xz));
      float surf = sin(dI * 2.4 - uTime * 1.8 + noise(xz * .4) * 3.) * .5 + .5;
      float shore = (1. - smoothstep(.15, 1.3 + surf * .9, dI + noise(xz * 1.6 + uTime * .3) * .5)) * step(-1.5, dI);
      float wash = (1. - smoothstep(.07,.22,abs(sin(dI*1.1-uTime*1.15+noise(xz*.32)*1.25))))
                 * smoothstep(.7,1.8,dI) * (1. - smoothstep(2.4,6.0,dI));
      col = mix(col, mix(uHorizon, vec3(.97,.99,1.), .8), clamp((shore*.78+wash*.27)*far,0.,1.));
      // Eingefärbter Kontaktschatten direkt auf der bewegten Wasseroberfläche.
      vec2 b = xz - uWake.xy;
      b.x += b.y * uWake.w * .18;
      float contact = exp(-dot(b*vec2(1.75,.9), b*vec2(1.75,.9))*1.6);
      col = mix(col, col * .52 + uDeep*.12, contact*uWake.z*.58);
      // Dunst zum Horizont
      float dist = length(vWorld.xz - uCam.xz);
      col = mix(col, uHorizon, smoothstep(60., 560., dist) * .92);
      gl_FragColor = vec4(col, 1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const water = new THREE.Mesh(waterGeometry(tier === 0 ? 0.75 : 0.5), waterMat);
water.userData.st = tier === 0 ? 0.75 : 0.5;
water.frustumCulled = false;
scene.add(water);

/* =========================================================================
   Materialien: Cartoon-Licht mit dunkler Kontur
   ========================================================================= */
// weiche Cartoon-Stufen: drei Bänder mit sanftem Übergang (wirkt hochwertiger als harte, treppige Kanten)
const toonRamp = (() => { const N = 64, d = new Uint8Array(N), st = [[0, 88], [0.32, 150], [0.6, 212], [0.86, 255]];
  for (let i = 0; i < N; i++) { const x = i / (N - 1); let v = st[0][1]; for (let k = 1; k < st.length; k++) v = lerp(v, st[k][1], smooth01((x - st[k][0]) / 0.07 + 0.5)); d[i] = v; }
  const t = new THREE.DataTexture(d, N, 1, THREE.RedFormat); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; })();
const toon = (color, extra = {}) => new THREE.MeshToonMaterial({ color, gradientMap: toonRamp, ...extra });
const OUTLINE = new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTh: { value: 0.022 }, uCol: { value: new THREE.Color('#0a1020') } }]),
  vertexShader: `uniform float uTh;
    #include <fog_pars_vertex>
    void main(){ vec4 mvPosition = modelViewMatrix * vec4(position + normal * uTh, 1.); gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
    }`,
  fragmentShader: `uniform vec3 uCol;
    #include <fog_pars_fragment>
    void main(){ gl_FragColor = vec4(uCol, 1.);
    #include <fog_fragment>
    }`,
  side: THREE.BackSide, fog: true,
});
const outlineThick = th => { const m = OUTLINE.clone(); m.uniforms.uTh.value = th; return m; };
function withOutline(mesh, th = 0.022) {
  const o = new THREE.Mesh(mesh.geometry, th === 0.022 ? OUTLINE : outlineThick(th)); o.raycast = () => {}; mesh.add(o); return mesh;
}

/* =========================================================================
   Statische Gruppen backen: alle Teile mit gleichem Material zu einem Mesh zusammenfassen.
   Spart hunderte Zeichenaufrufe (Inseln, Hindernisse, Tiere) – wichtig für ältere Geräte.
   Teile mit userData.keep bleiben beweglich (Flossen, Flügel, winkender Arm).
   ========================================================================= */
const OUTLINE_BAKED = OUTLINE.clone(); OUTLINE_BAKED.uniforms.uTh.value = 0;
const isOutline = m => m && m.isShaderMaterial && m.uniforms && m.uniforms.uTh && m.vertexShader === OUTLINE.vertexShader;
// Cartoon-Materialien, die sich nur in der Farbe unterscheiden, werden eins – die Farbe wandert in die Eckpunkte
const VC_MATS = new Map();
function vcMaterial(m) {
  const key = [m.map ? m.map.uuid : '', m.alphaTest, m.side, m.transparent, m.opacity, m.wireframe, m.gradientMap ? m.gradientMap.uuid : '', m.fog].join('|');
  let v = VC_MATS.get(key);
  if (!v) { v = new THREE.MeshToonMaterial({ vertexColors: true, map: m.map, alphaTest: m.alphaTest, side: m.side, transparent: m.transparent, opacity: m.opacity, wireframe: m.wireframe, gradientMap: m.gradientMap, fog: m.fog }); VC_MATS.set(key, v); }
  return v;
}
function bake(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), buckets = new Map(), kept = [];
  const rel = new THREE.Matrix4(), nm = new THREE.Matrix3(), p = new THREE.Vector3(), n = new THREE.Vector3();
  const take = (mesh, geo, mat, start, count) => {
    const outline = isOutline(mat), th = outline ? mat.uniforms.uTh.value : 0, toonVC = !outline && mat.isMeshToonMaterial;
    const key = outline ? OUTLINE_BAKED : toonVC ? vcMaterial(mat) : mat, mc = toonVC ? mat.color : null;
    rel.multiplyMatrices(inv, mesh.matrixWorld); nm.getNormalMatrix(rel); const flip = rel.determinant() < 0;
    const pa = geo.attributes.position, na = geo.attributes.normal, ua = geo.attributes.uv, ca = geo.attributes.color, idx = geo.index;
    const cnt = count ?? (idx ? idx.count : pa.count), st = start || 0;
    const piece = { pos: [], nrm: [], uv: ua ? [] : null, col: ca || mc ? [] : null };
    const order = flip ? [0, 2, 1] : [0, 1, 2];
    for (let k = 0; k + 2 < cnt; k += 3) for (const o of order) {
      const j = idx ? idx.getX(st + k + o) : st + k + o;
      p.fromBufferAttribute(pa, j); n.fromBufferAttribute(na, j);
      if (th) p.addScaledVector(n, th);
      p.applyMatrix4(rel); n.applyMatrix3(nm).normalize();
      piece.pos.push(p.x, p.y, p.z); piece.nrm.push(n.x, n.y, n.z);
      if (ua) piece.uv.push(ua.getX(j), ua.getY(j));
      if (mc) piece.col.push(mc.r * (ca ? ca.getX(j) : 1), mc.g * (ca ? ca.getY(j) : 1), mc.b * (ca ? ca.getZ(j) : 1));
      else if (ca) piece.col.push(ca.getX(j), ca.getY(j), ca.getZ(j));
    }
    if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(piece);
  };
  const walk = o => {
    if (o !== root && o.userData.keep) { kept.push(o); return; }
    if (o.isMesh && !o.isInstancedMesh && o.geometry.attributes.normal) {
      const g = o.geometry;
      if (Array.isArray(o.material)) for (const gr of g.groups) take(o, g, o.material[gr.materialIndex], gr.start, gr.count);
      else take(o, g, o.material);
    } else if (o !== root && !o.isGroup && !o.isMesh) { kept.push(o); return; }
    for (const c of o.children) walk(c);
  };
  walk(root);
  for (const k of kept) { k.updateMatrixWorld(true); rel.multiplyMatrices(inv, k.matrixWorld); k.removeFromParent(); rel.decompose(k.position, k.quaternion, k.scale); }
  while (root.children.length) root.remove(root.children[0]);
  for (const [mat, pieces] of buckets) {
    const useUv = pieces.every(q => q.uv), useCol = pieces.every(q => q.col), cat = k => new Float32Array(pieces.flatMap(q => q[k]));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(cat('pos'), 3)); g.setAttribute('normal', new THREE.BufferAttribute(cat('nrm'), 3));
    if (useUv) g.setAttribute('uv', new THREE.BufferAttribute(cat('uv'), 2)); if (useCol) g.setAttribute('color', new THREE.BufferAttribute(cat('col'), 3));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); if (mat === OUTLINE_BAKED) m.raycast = () => {}; root.add(m);
  }
  for (const k of kept) root.add(k);
  return root;
}
const bakeOne = mesh => bake(new THREE.Group().add(mesh));

/* ---------- Surfbrett: Umriss extrudiert, runde Kanten, Deck mit Streifen ---------- */
function makeBoard() {
  const sh = new THREE.Shape(), L = 2.2, W = 0.29;
  const halfW = v => v < 0.42 ? lerp(0.62, 1, Math.sin(v / 0.42 * Math.PI / 2)) : Math.pow(Math.max(0, Math.cos((v - 0.42) / 0.58 * Math.PI / 2)), 0.7);
  const N = 72; const pts = []; // fein genug für eine glatte Umrisslinie
  for (let i = 0; i <= N; i++) { const v = i / N; pts.push([halfW(v) * W, v * L - 0.6]); }
  sh.moveTo(-pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) sh.lineTo(-pts[i][0], pts[i][1]);
  for (let i = pts.length - 2; i >= 0; i--) sh.lineTo(pts[i][0], pts[i][1]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.035, bevelSegments: 8, curveSegments: 8 });
  g.rotateX(-Math.PI / 2); g.translate(0, 0.03, 0); // Spitze zeigt nach -Z
  // Nase leicht hochgebogen (Rocker)
  const pa = g.attributes.position;
  for (let i = 0; i < pa.count; i++) { const z = pa.getZ(i); if (z < -0.9) pa.setY(i, pa.getY(i) + Math.pow((-0.9 - z) / 0.7, 2) * 0.13); if (z > 0.45) pa.setY(i, pa.getY(i) + Math.pow((z - 0.45) / 0.2, 2) * 0.02); }
  // weiche Normalen über die runden Kanten (die Geometrie hat je Fläche eigene Punkte): glatte Rails statt Facetten
  { g.computeVertexNormals(); const na = g.attributes.normal, acc = new Map(), key = i => Math.round(pa.getX(i) * 2e3) + ',' + Math.round(pa.getY(i) * 2e3) + ',' + Math.round(pa.getZ(i) * 2e3);
    for (let i = 0; i < pa.count; i++) { const k = key(i), v = acc.get(k) || acc.set(k, [0, 0, 0]).get(k); v[0] += na.getX(i); v[1] += na.getY(i); v[2] += na.getZ(i); }
    for (let i = 0; i < pa.count; i++) { const v = acc.get(key(i)), l = Math.hypot(v[0], v[1], v[2]) || 1; na.setXYZ(i, v[0] / l, v[1] / l, v[2] / l); } }
  const deckTex = (() => { const [c, x] = hiCanvas(64, 256); x.fillStyle = '#f6ecd2'; x.fillRect(0, 0, 64, 256); x.fillStyle = '#34a3ec'; x.fillRect(28, 0, 8, 256); x.fillStyle = '#ff6b4a'; x.fillRect(22, 0, 3, 256); x.fillRect(39, 0, 3, 256); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  // UV entlang der Länge für den Streifen
  const uv = new Float32Array(pa.count * 2); for (let i = 0; i < pa.count; i++) { uv[i * 2] = pa.getX(i) / (W * 2) + 0.5; uv[i * 2 + 1] = (pa.getZ(i) + 1.6) / 2.2; }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const m = withOutline(new THREE.Mesh(g, toon('#ffffff', { map: deckTex })), 0.02);
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.18), toon('#1d2636')); fin.position.set(0, -0.07, 0.5); m.add(fin);
  return m;
}

// der Surfer: eigenes 3D-Modell (models/surfer.glb, gebaut von tools/build-surfer.mjs) mit Skelett
const surfer = await loadSurfer('./models/surfer.glb', { gradientMap: toonRamp });
const board = bakeOne(makeBoard());
// Brett aus dem Shop: Deck-Bemalung (und bei Obsidian/Gold ein Leuchtbild) aufs Brett legen
let boardMat = null; board.traverse(o => { if (o.material && o.material.map) boardMat = o.material; });
const deckTexCache = new Map();
function deckTex(c) { let t = deckTexCache.get(c); if (!t) { t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = MAX_ANISO; deckTexCache.set(c, t); } return t; }
let boardInfo = Shop.getBoard(Shop.save.board);
function applyBoard() {
  boardInfo = Shop.getBoard(Shop.save.board); const { deck, glow } = Shop.deckCanvas(boardInfo);
  boardMat.map = deckTex(deck); boardMat.emissiveMap = glow ? deckTex(glow) : null; boardMat.emissive.set(glow ? '#ffffff' : '#000000'); boardMat.emissiveIntensity = boardInfo.design === 'lava' ? 1.3 : 0.6; boardMat.needsUpdate = true;
}
applyBoard();
// Farbe der Gischt am Brett (Regenbogenbrett: bunt)
const sprayCol = () => boardInfo.trail === 'rainbow' ? Shop.RAINBOW[Math.floor(Math.random() * 6)] : boardInfo.trail === '#ffffff' ? (Math.random() < 0.3 ? '#c8f8ff' : '#ffffff') : (Math.random() < 0.5 ? boardInfo.trail : '#ffffff');
const player = new THREE.Group(); // folgt Position + Wellenneigung
player.add(board, surfer.root);
scene.add(player);

/* =========================================================================
   Posen (die eigentliche Haltung rechnet surfer.js)
   ========================================================================= */
const P = { x: 0, lane: 0, fromX: 0, toX: 0, laneT: 1, z: 0, y: 0, vy: 0, air: false, airT: 0, speed: 14, lean: 0, landT: 0, alive: true, trick: null, trickT: 0, flinch: 0, duck: 0 };
const UP = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const poseState = { t: 0, dt: 0, lean: 0, air: false, airT: 0, vy: 0, speed: 14, kite: false, duck: 0, trick: null, trickT: 0, idle: false, crashT: -1, wet: false, rot: 0, coins: 0, pw: 0, bump: 0 };
function pose(t, dt) {
  const st = poseState;
  st.t = t; st.dt = dt; st.lean = P.lean; st.air = P.air; st.airT = P.airT; st.vy = P.vy; st.speed = P.speed; st.kite = pw.kite > 0 && state === 'play';
  st.duck = P.duck > 0 ? smooth01((DUCK_T - P.duck) / 0.1) * smooth01(P.duck / 0.15) : 0; st.trick = P.trick; st.trickT = P.trickT;
  st.idle = state === 'ready'; st.crashT = state === 'crash' ? crashT : -1; st.wet = !!CR.wet; st.rot = CR.rot;
  // kurze Reaktionen: Münze, Power-up, am Rand angestoßen
  if (runCoins > st.coins) surfer.react('coin'); st.coins = runCoins;
  const pwSum = pw.magnet + pw.shield + pw.kite; if (pwSum > st.pw + 0.5) surfer.react('power'); st.pw = pwSum;
  const bump = P.bump || 0; if (bump && !st.bump) surfer.react('bump', Math.sign(bump)); st.bump = bump;
  surfer.pose(st);
}

/* =========================================================================
   Welt: Inseln mit Palmen, Berge, Bojen, Hindernisse, Münzen
   ========================================================================= */
const frondTex = (() => {
  const [c, x] = hiCanvas(128, 512);
  x.strokeStyle = '#ffffff'; x.lineCap = 'round';
  x.lineWidth = 7; x.beginPath(); x.moveTo(64, 0); x.lineTo(64, 512); x.stroke();
  for (let i = 0; i < 34; i++) { const y = 10 + i * 14.5, l = 58 * Math.sin((i + 2) / 37 * Math.PI) + 6; x.lineWidth = 9 - i * 0.12;
    for (const sd of [-1, 1]) { x.beginPath(); x.moveTo(64, y); x.quadraticCurveTo(64 + sd * l * 0.5, y + 6, 64 + sd * l, y + 26); x.stroke(); } }
  const t = new THREE.CanvasTexture(c); return t;
})();
const M_FROND = [toon('#3f9a3a', { map: frondTex, alphaTest: 0.5, side: THREE.DoubleSide }), toon('#5cb848', { map: frondTex, alphaTest: 0.5, side: THREE.DoubleSide })];
const M_TRUNK = [toon('#9a6b3d'), toon('#7a5230')], M_SAND = toon('#f3d9a0'), M_GRASS = toon('#538e48'), M_ROCK = toon('#6f7a8a'), M_RROCK = toon('#c25a34'), M_RCAP = toon('#eaa66a'), M_ROCKD = toon('#4d5766');
function frondGeo(len, droop) {
  const seg = 8, g = new THREE.PlaneGeometry(0.9, len, 2, seg); g.translate(0, len / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i), t = y / len, x = p.getX(i); p.setZ(i, -Math.sin(t * Math.PI * 0.5) * 0 + Math.abs(x) * 0.25); p.setY(i, y * Math.cos(t * droop)); p.setZ(i, p.getZ(i) - Math.pow(t, 2) * droop * len * 0.55); }
  g.rotateX(-Math.PI / 2); g.computeVertexNormals(); return g;
}
const FRONDS = [frondGeo(2.6, 1.2), frondGeo(2.2, 1.5), frondGeo(2.9, 1.0)];
function makePalm(h, bend) {
  const g = new THREE.Group(); let pos = new THREE.Vector3(), dir = new THREE.Vector3(0, 1, 0);
  const segs = 7; for (let i = 0; i < segs; i++) {
    const l = h / segs, r = lerp(0.2, 0.12, i / segs);
    const c = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(r * 0.9, r, l * 1.05, 8), M_TRUNK[i % 2]), 0.02);
    const nd = dir.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), bend / segs).normalize();
    c.position.copy(pos).addScaledVector(nd, l / 2); c.quaternion.setFromUnitVectors(UP, nd); g.add(c);
    pos.addScaledVector(nd, l); dir = nd;
  }
  const n = 8; for (let i = 0; i < n; i++) {
    const f = new THREE.Mesh(pick(FRONDS), M_FROND[i % 2]); f.position.copy(pos); f.rotation.set(0, i / n * TAU + rand(0.3), 0); f.rotateX(rand(-0.25, 0.15)); g.add(f);
  }
  const nut = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), toon('#5a3a1a')); nut.position.copy(pos).add(new THREE.Vector3(0.1, -0.15, 0.1)); g.add(nut);
  return g;
}
function makeRockMesh(seed, sx, sy, sz, mossy, red = false) {
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
  const R = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233 + seed * 37.7) * 43758.5453; return s - Math.floor(s); };
  const cache = new Map();
  for (let i = 0; i < p.count; i++) { const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`; let f = cache.get(k); if (f === undefined) { f = 0.75 + R(p.getX(i) * 3 + p.getZ(i), p.getY(i) * 5) * 0.5; cache.set(k, f); } p.setXYZ(i, p.getX(i) * f * sx, Math.max(-0.2, p.getY(i)) * f * sy, p.getZ(i) * f * sz); }
  g.computeVertexNormals();
  const m = withOutline(new THREE.Mesh(g, red ? M_RROCK : mossy ? M_ROCK : M_ROCKD), 0.03);
  if (mossy) { const moss = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6, 0, TAU, 0, 0.9), red ? M_RCAP : toon('#5aa04a')); moss.scale.set(sx * 0.7, sy * 0.35, sz * 0.7); moss.position.y = sy * 0.62; m.add(moss); }
  return m;
}
function makeIsland(seed) {
  const g = new THREE.Group(), r = rand(5, 9); g.userData.r = r;
  const sand = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 10, 0, TAU, 0, Math.PI / 2), M_SAND); sand.scale.y = 0.16; g.add(sand);
  const grass = new THREE.Mesh(new THREE.SphereGeometry(r * 0.62, 18, 8, 0, TAU, 0, Math.PI / 2), M_GRASS); grass.scale.y = 0.28; grass.position.y = 0.2; g.add(grass);
  const n = 3 + Math.floor(rand(3)); for (let i = 0; i < n; i++) { const pm = makePalm(rand(5, 7.5), rand(-0.6, 0.6)); pm.position.set(rand(-r * 0.4, r * 0.4), 0.6, rand(-r * 0.4, r * 0.4)); pm.rotation.y = rand(TAU); g.add(pm); }
  for (let i = 0; i < 3; i++) { const rk = makeRockMesh(seed * 10 + i, rand(0.6, 1.3), rand(0.5, 1), rand(0.6, 1.2), true); const a = rand(TAU); rk.position.set(Math.cos(a) * r * 0.85, 0, Math.sin(a) * r * 0.85); g.add(rk); }
  for (let i = 0; i < 10; i++) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(rand(0.65, 1.2), 8, 6).scale(1,.7,1), i%3===0 ? toon('#286b4d') : M_GRASS);
    const a=rand(TAU), d=rand(r*.25,r*.65);
    b.position.set(Math.cos(a)*d,.55,Math.sin(a)*d); g.add(b);
  }
  return g;
}
const islands = [];
for (let i = 0; i < 12; i++) { const isl = bake(makeIsland(i)); isl.userData.side = i % 2 ? 1 : -1; isl.userData.r = isl.userData.r || 7; isl.position.set(isl.userData.side * rand(16, 30), -0.25, -i * 38 - rand(20)); islands.push(isl); scene.add(isl); }

// ferne Berginseln: verrauschte Kegel mit Strand am Fuß, Dschungel und Fels (wandern mit der Kamera = wirken weit weg)
const hash2 = (x, y) => { const s2 = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s2 - Math.floor(s2); };
function vnoise(x, y) { const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return lerp(lerp(hash2(ix, iy), hash2(ix + 1, iy), ux), lerp(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), ux), uy); }
function fbm2(x, y) { return vnoise(x, y) * 0.55 + vnoise(x * 2.1 + 5, y * 2.1) * 0.3 + vnoise(x * 4.3 + 9, y * 4.3) * 0.15; }
function makeMountain(R, H, seed) {
  // Echte zusammenhängende Insel-Topografie statt einzelner grüner Kegel.
  // Drei versetzte Gipfel, Felskämme, bewaldete Hänge und ein sanftes Küstenplateau.
  const g = new THREE.PlaneGeometry(R * 2.5, R * 2.5, 58, 58).rotateX(-Math.PI / 2);
  const p = g.attributes.position, cols = new Float32Array(p.count * 3);
  const SAND = new THREE.Color('#d7bc83'), WET = new THREE.Color('#436b67'),
    J1 = new THREE.Color('#4c805a'), J2 = new THREE.Color('#235845'), LIGHT = new THREE.Color('#789063'),
    ROCK = new THREE.Color('#766f61'), c = new THREE.Color();
  const ridgeAngle = seed * 1.71;
  const ca = Math.cos(ridgeAngle), sa = Math.sin(ridgeAngle);
  function height(x,z) {
    const u = x * ca - z * sa, v = x * sa + z * ca;
    const radial = Math.hypot(u * .93, v * 1.13);
    const coast = Math.max(0, 1 - radial / 1.14);
    if (coast <= 0) return 0;
    const peak = (a,b,rx,rz,h) => h * Math.exp(-((u-a)**2/rx + (v-b)**2/rz));
    const summits = Math.max(peak(-.24,.08,.23,.18,1),peak(.37,-.13,.14,.21,.76),peak(.02,.43,.20,.16,.58));
    const erosion = .83 + fbm2(u*5+seed, v*5-seed)*.23 + Math.abs(vnoise(u*8+seed*3,v*8)-.5)*.24;
    return H * Math.pow(coast,.86) * (summits * 1.16 + .14) * erosion;
  }
  for (let i=0;i<p.count;i++) {
    const x=p.getX(i)/R,z=p.getZ(i)/R, y=height(x,z), t=y/H;
    p.setY(i,y);
    const slope = Math.hypot(height(x+.025,z)-height(x-.025,z),height(x,z+.025)-height(x,z-.025))/(R*.05);
    const n=fbm2(x*19+seed,z*19-seed), patches=fbm2(x*6-seed,z*6+seed);
    if (y<2.8) c.copy(WET);
    else if(y<5.5) c.copy(SAND).lerp(J1,smooth01((y-3.1)/2.4));
    else c.copy(J2).lerp(J1,n*.8).lerp(LIGHT, smooth01((patches-.46)*2)*.40);
    c.lerp(ROCK, smooth01((slope-.65)/.85)*smooth01((t-.05)/.33)*.76);
    cols.set([c.r,c.g,c.b],i*3);
  }
  g.setAttribute('color',new THREE.BufferAttribute(cols,3));
  g.computeVertexNormals();
  return new THREE.Mesh(g,M_MOUNTAIN);
}
// Berge bekommen eigenen, weiteren Dunst: sie tauchen weit vorn aus dem Dunst auf und ziehen seitlich vorbei
const mountainHaze = { uHN: { value: 95 }, uHF: { value: 850 }, uHMax: { value: 0.9 } };
const M_MOUNTAIN = new THREE.MeshLambertMaterial({ color: '#ffffff', vertexColors: true });
M_MOUNTAIN.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, mountainHaze);
  sh.fragmentShader = 'uniform float uHN, uHF, uHMax;\n' + sh.fragmentShader.replace('#include <fog_fragment>',
    '#ifdef USE_FOG\n gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(uHN, uHF, vFogDepth) * uHMax);\n#endif');
};
const MOUNT_N = 12, MOUNT_GAP = 130;
const mountains = [];
function placeMountain(m, z) {
  const R = m.userData.R; m.userData.side = -m.userData.side;
  m.position.set(m.userData.side * (R + rand(45, 130)), -3, z); m.rotation.y = rand(TAU);
}
for (let i = 0; i < MOUNT_N; i++) {
  const R = rand(55, 95), m = makeMountain(R, rand(55, 135), i * 7.3 + 1); m.userData.R = R; m.userData.side = i % 2 ? -1 : 1;
  placeMountain(m, 60 - i * MOUNT_GAP - rand(40)); mountains.push(m); scene.add(m);
}
function updateMountains() {
  for (const m of MAP === 'canyon' ? mesas : mountains) if (m.position.z > camera.position.z + m.userData.R + 60) placeMountain(m, m.position.z - MOUNT_N * MOUNT_GAP - rand(-20, 20));
}

// Bojenleinen am Rand des Spielbereichs
const BUOY_N = 70;
const buoys = new THREE.InstancedMesh(new THREE.SphereGeometry(0.135, 16, 10).scale(1, 0.75, 1.25), toon('#ffffff'), BUOY_N * 2);
buoys.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(BUOY_N * 2 * 3), 3);
{ const cR = new THREE.Color('#fa9b51'), cW = new THREE.Color('#d6f0dc'); for (let i = 0; i < BUOY_N * 2; i++) buoys.setColorAt(i, (i >> 1) % 2 ? cR : cW); }
buoys.frustumCulled = false; scene.add(buoys);
// Leine zwischen den Bojen, hängt leicht durch
const ROPE_SUB = 3, ropePos = new Float32Array(2 * ((BUOY_N - 1) * ROPE_SUB + 1) * 3), ropeGeo = new THREE.BufferGeometry();
ropeGeo.setAttribute('position', new THREE.BufferAttribute(ropePos, 3).setUsage(THREE.DynamicDrawUsage));
{ const idx = [], n = (BUOY_N - 1) * ROPE_SUB + 1; for (let sd = 0; sd < 2; sd++) for (let i = 0; i < n - 1; i++) idx.push(sd * n + i, sd * n + i + 1); ropeGeo.setIndex(idx); }
const rope = new THREE.LineSegments(ropeGeo, new THREE.LineBasicMaterial({ color: '#b7dfd8', transparent: true, opacity: 0.38 })); rope.frustumCulled = false; scene.add(rope);
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();
function updateBuoys() {
  const z0 = Math.floor(P.z / 2.5) * 2.5 + 8;
  for (let i = 0; i < BUOY_N; i++) { const z = z0 - i * 2.5; for (const sd of [0, 1]) { const x = sd ? EDGE : -EDGE; _p.set(x, waveH(x, z, 3) + 0.05, z); _m4.compose(_p, _q, _s); buoys.setMatrixAt(i * 2 + sd, _m4); } }
  buoys.instanceMatrix.needsUpdate = true;
  const n = (BUOY_N - 1) * ROPE_SUB + 1;
  for (let sd = 0; sd < 2; sd++) { const x = sd ? EDGE : -EDGE; for (let j = 0; j < n; j++) { const z = z0 - j * 2.5 / ROPE_SUB, f = (j % ROPE_SUB) / ROPE_SUB, o = (sd * n + j) * 3;
    ropePos[o] = x; ropePos[o + 1] = waveH(x, z, 3) + 0.05 - Math.sin(f * Math.PI) * 0.05; ropePos[o + 2] = z; } }
  ropeGeo.attributes.position.needsUpdate = true;
}

// Hindernisse
const obstacles = [];
const ROCKS = [0, 1, 2, 3].map(s => bakeOne(makeRockMesh(100 + s, 1.25, 1.8, 1.1, true)));
const LOG = (() => { const g = new THREE.Group(); const body = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 2.3, 12), toon('#8a5a32')), 0.03); body.rotation.z = Math.PI / 2; g.add(body);
  for (const sd of [-1, 1]) { const end = new THREE.Mesh(new THREE.CircleGeometry(0.32, 14), toon('#e0b47a')); end.position.x = sd * 1.16; end.rotation.y = sd * Math.PI / 2; g.add(end); }
  const br = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.7, 6), toon('#7a4e2a')), 0.02); br.position.set(0.4, 0.35, 0); br.rotation.z = -0.6; g.add(br); return g; })();
const foamTex = (() => { const [c, x] = hiCanvas(128, 128);
  const g = x.createRadialGradient(64, 64, 22, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.35, 'rgba(255,255,255,.95)'); g.addColorStop(.55, 'rgba(235,250,255,.55)'); g.addColorStop(1, 'rgba(235,250,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 60; i++) { const a = Math.random() * TAU, r = 30 + Math.random() * 26; x.fillStyle = 'rgba(255,255,255,.7)'; x.beginPath(); x.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 2 + Math.random() * 4, 0, TAU); x.fill(); }
  return new THREE.CanvasTexture(c); })();
const foamMat = new THREE.MeshBasicMaterial({ map: foamTex, transparent: true, depthWrite: false, fog: true });
const foamGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
// Felsbogen über alle Spuren: nur geduckt kommt man durch
const ARCH = (() => {
  const g = new THREE.Group();
  for (const sd of [-1, 1]) { const pl = makeRockMesh(300 + sd, 1.2, 2.6, 1.1, true); pl.position.set(sd * 5.4, -0.3, 0); g.add(pl); }
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(-5.6, 1.45, 0), new THREE.Vector3(-3.2, 1.95, 0), new THREE.Vector3(0, 2.2, 0), new THREE.Vector3(3.2, 1.95, 0), new THREE.Vector3(5.6, 1.45, 0)]);
  const tg = new THREE.TubeGeometry(curve, 40, 0.5, 10, false), tp = tg.attributes.position;
  for (let i = 0; i < tp.count; i++) { const x = tp.getX(i), y = tp.getY(i), z = tp.getZ(i), n = vnoise(x * 1.3 + 3, z * 2 + y) - 0.5; tp.setXYZ(i, x, y + n * 0.18, z * 1.25 + n * 0.12); }
  tg.computeVertexNormals();
  g.add(withOutline(new THREE.Mesh(tg, M_ROCK), 0.03));
  const moss = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.3, 8, false), toon('#5aa04a')); moss.position.y = 0.32; moss.scale.z = 1.6; g.add(moss);
  // Lianen hängen herab
  for (let i = 0; i < 9; i++) { const x = -4 + i, top = curve.getPoint((x + 5.6) / 11.2).y - 0.4, len = rand(0.25, 0.6);
    const v = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, len, 5), toon('#3f8a3a')); v.position.set(x + rand(-0.3, 0.3), top - len / 2, rand(-0.2, 0.2)); g.add(v);
    const lf = new THREE.Mesh(new THREE.SphereGeometry(0.08, 6, 4).scale(1, 0.6, 1), toon('#5cb848')); lf.position.set(v.position.x, top - len, v.position.z); g.add(lf); }
  return g;
})();
// Meeresschildkröte: flacher Panzer mit Wabenmuster, paddelnde Flossen
const shellTex = (() => { const [c, x] = hiCanvas(128, 128); x.fillStyle = '#6b7a2e'; x.fillRect(0, 0, 128, 128);
  x.strokeStyle = '#3e4a18'; x.lineWidth = 4; x.fillStyle = '#8a9a3c';
  for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) { const cx = i * 30 + (j % 2) * 15 - 4, cy = j * 26 + 6; x.beginPath(); for (let k = 0; k < 6; k++) { const a = k / 6 * TAU + Math.PI / 6; x.lineTo(cx + Math.cos(a) * 13, cy + Math.sin(a) * 13); } x.closePath(); x.fill(); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
function makeTurtle() {
  const g = new THREE.Group(), skin = toon('#8fbf6a');
  const shell = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.8, 20, 12, 0, TAU, 0, Math.PI / 2).scale(1, 0.42, 1.15), toon('#ffffff', { map: shellTex })), 0.03); g.add(shell);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.86, 0.08, 20).scale(1, 1, 1.15), toon('#c9b77a')); rim.position.y = 0.02; g.add(rim);
  const head = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10).scale(1, 0.85, 1.2), skin), 0.02); head.position.set(0, 0.1, -1.05); g.add(head);
  for (const sd of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 6), new THREE.MeshBasicMaterial({ color: '#141a24' })); e.position.set(sd * 0.13, 0.17, -1.2); g.add(e); }
  const fl = [];
  for (const [sx, sz, big] of [[-1, -0.55, 1], [1, -0.55, 1], [-1, 0.6, 0], [1, 0.6, 0]]) {
    const piv = new THREE.Group(); piv.position.set(sx * 0.7, 0, sz); piv.userData.keep = true; g.add(piv);
    const f = withOutline(new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6).scale(big ? 0.45 : 0.25, 0.05, big ? 0.18 : 0.14), skin), 0.015); f.position.x = sx * (big ? 0.38 : 0.2); piv.add(f);
    fl.push({ piv, sx, big });
  }
  return g; // Flossen werden beim Klonen neu gesucht (keine Objekte in userData, die würden beim Klonen serialisiert)
}
const TURTLE = makeTurtle();
const stripeTex = (cols, n, w = 16, h = 128, vertical = false) => { const [c, x] = hiCanvas(vertical ? h : w, vertical ? w : h);
  for (let i = 0; i < n; i++) { x.fillStyle = cols[i % cols.length]; if (vertical) x.fillRect(i * h / n, 0, h / n + 1, w); else x.fillRect(0, i * h / n, w, h / n + 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
// Motorboot: kommt in seiner Spur entgegen – nur ausweichen hilft
const BOAT = (() => {
  const g = new THREE.Group();
  const sh = new THREE.Shape(); // Draufsicht, spitzer Bug zeigt nach +Z (auf den Surfer zu)
  sh.moveTo(0, -2.25); sh.quadraticCurveTo(0.95, -1.2, 0.92, 0.4); sh.lineTo(0.85, 1.95); sh.lineTo(-0.85, 1.95); sh.lineTo(-0.92, 0.4); sh.quadraticCurveTo(-0.95, -1.2, 0, -2.25);
  const hg = new THREE.ExtrudeGeometry(sh, { depth: 0.75, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 2, curveSegments: 10 });
  hg.rotateX(-Math.PI / 2); const hp = hg.attributes.position;
  for (let i = 0; i < hp.count; i++) { const z = hp.getZ(i); if (z > 0.8) hp.setY(i, hp.getY(i) + Math.pow((z - 0.8) / 1.45, 2) * 0.32); }
  hg.computeVertexNormals();
  const hull = withOutline(new THREE.Mesh(hg, toon('#f6f3ea')), 0.03); hull.position.y = -0.3; g.add(hull);
  const sg = new THREE.ExtrudeGeometry(sh, { depth: 0.16, bevelEnabled: false, curveSegments: 10 }); sg.rotateX(-Math.PI / 2); sg.scale(1.04, 1, 1.03);
  const stripe = new THREE.Mesh(sg, toon('#e8483a')); stripe.position.y = 0.05; g.add(stripe);
  const deck = new THREE.Mesh(new THREE.ShapeGeometry(sh, 10).rotateX(-Math.PI / 2).scale(0.86, 1, 0.86), toon('#b9834f')); deck.position.y = 0.56; g.add(deck);
  const glass = withOutline(new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.45, 0.08), toon('#9fe3ff')), 0.02); glass.position.set(0, 0.85, 0.35); glass.rotation.x = -0.45; g.add(glass);
  const seat = withOutline(new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.35, 0.6), toon('#2a5db8')), 0.02); seat.position.set(0, 0.74, -0.75); g.add(seat);
  // Fahrer mit Sonnenhut winkt
  const drv = new THREE.Group(); drv.position.set(0.25, 0.9, -0.55); g.add(drv);
  drv.add(withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.3, 4, 10), toon('#3cc0a0')), 0.02));
  const hd = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), toon('#c98a5e')), 0.015); hd.position.y = 0.45; drv.add(hd);
  const hat = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, 0.12, 16), toon('#f4e2a4')), 0.015); hat.position.y = 0.6; drv.add(hat);
  for (const sd of [-1, 1]) { const gl = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.03), new THREE.MeshBasicMaterial({ color: '#141a24' })); gl.position.set(sd * 0.06, 0.47, 0.16); drv.add(gl); }
  const arm = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.32, 4, 8), toon('#c98a5e')), 0.012); arm.geometry = arm.geometry.clone().translate(0, 0.2, 0); arm.children[0].geometry = arm.geometry;
  arm.position.set(0.2, 0.18, 0); arm.name = 'arm'; arm.userData.keep = true; drv.add(arm);
  const motor = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.7, 0.4), toon('#2b2f38')), 0.02); motor.position.set(0, 0.55, -2.05); g.add(motor);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 6), toon('#e8e2d4')); pole.position.set(-0.6, 1.1, -1.6); g.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.3), toon('#ffcc33', { side: THREE.DoubleSide })); flag.position.set(-0.6, 1.5, -1.85); flag.rotation.y = Math.PI / 2; flag.name = 'flag'; flag.userData.keep = true; g.add(flag);
  return g;
})();
// Hai: Rückenflosse zieht zwischen zwei Spuren hin und her – drüberspringen
const SHARK = (() => {
  const g = new THREE.Group(), grey = toon('#5f7186');
  const fs = new THREE.Shape(); fs.moveTo(-0.5, 0); fs.quadraticCurveTo(-0.1, 0.35, 0.22, 1.0); fs.quadraticCurveTo(0.2, 0.42, 0.48, 0); fs.lineTo(-0.5, 0);
  const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2 }); fg.translate(0, -0.12, -0.04);
  const fin = withOutline(new THREE.Mesh(fg, grey), 0.025); g.add(fin);
  const tg = new THREE.ExtrudeGeometry(fs, { depth: 0.05, bevelEnabled: false }); tg.scale(0.45, 0.45, 1); tg.translate(1.5, -0.1, -0.025);
  g.add(withOutline(new THREE.Mesh(tg, grey), 0.02));
  const body = new THREE.Mesh(new THREE.CircleGeometry(1, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#06223a', transparent: true, opacity: 0.38, depthWrite: false, fog: true }));
  body.scale.set(1.9, 1, 0.55); body.position.set(0.55, -0.08, 0); body.renderOrder = 1; g.add(body);
  // weiße Bugwelle an der Flosse: auch von weitem gut zu sehen
  const ring = new THREE.Mesh(foamGeo, foamMat); ring.scale.set(1.1, 1, 0.5); ring.position.set(-0.45, -0.06, 0); ring.renderOrder = 1; g.add(ring);
  g.children[0].scale.setScalar(1.35); g.children[1].scale.setScalar(1.2);
  return g;
})();
// große Seezeichen-Tonne mit Blinklicht – ausweichen
const lampMat = new THREE.MeshStandardMaterial({ color: '#ffe680', emissive: '#ffcc33', emissiveIntensity: 1.2 });
const BUOY = (() => {
  const g = new THREE.Group();
  const base = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 0.6, 18), toon('#d8392c')), 0.03); base.position.y = 0.05; g.add(base);
  const body = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.46, 1.5, 16), toon('#ffffff', { map: stripeTex(['#d8392c', '#f8f4ea'], 4) })), 0.03); body.position.y = 1.1; g.add(body);
  const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.35, 8, 1, true), toon('#2b2f38', { wireframe: true })); cage.position.y = 2.05; g.add(cage);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 8), lampMat); lamp.position.y = 2.05; g.add(lamp);
  const top = withOutline(new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.4, 12), toon('#d8392c')), 0.02); top.position.y = 2.45; g.add(top);
  return g;
})();
// Holzsteg über einer Spur: tief geduckt drunter durch
const JETTY = (() => {
  const g = new THREE.Group(), wood = toon('#9a6b3d'), woodD = toon('#7a5230');
  for (const sd of [-1, 1]) { const post = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 3, 10), woodD), 0.025); post.position.set(sd * 1.18, 0.6, 0); g.add(post);
    const cap2 = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 10), wood); cap2.position.set(sd * 1.18, 2.12, 0); g.add(cap2); }
  const beamTex = (() => { const [c, x] = hiCanvas(256, 32); x.fillStyle = '#ffd23f'; x.fillRect(0, 0, 256, 32);
    x.fillStyle = '#1d2636'; for (let i = -2; i < 18; i++) { x.beginPath(); x.moveTo(i * 18, 32); x.lineTo(i * 18 + 9, 32); x.lineTo(i * 18 + 25, 0); x.lineTo(i * 18 + 16, 0); x.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  const beam = withOutline(new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.34, 0.4), [wood, wood, wood, wood, toon('#ffffff', { map: beamTex }), wood]), 0.025); beam.position.y = 1.82; g.add(beam);
  for (let i = 0; i < 4; i++) { const pl = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 1.4), i % 2 ? wood : woodD); pl.position.set(-0.98 + i * 0.65, 2.02, 0); g.add(pl); }
  // bunte Wimpel hängen herab – gut sichtbar, dass man hier tief muss
  const cols = ['#ff4d4d', '#ffcc33', '#2fa3ff', '#3cd070'];
  for (let i = 0; i < 7; i++) { const tri = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.26, 3), toon(cols[i % 4])); tri.rotation.x = Math.PI; tri.scale.z = 0.2; tri.position.set(-1.0 + i * 0.333, 1.53, 0.21); g.add(tri); }
  return g;
})();
// Sprungschanze: Fahr drauf und flieg weit – oben warten Münzen
const RAMP = (() => {
  const g = new THREE.Group();
  const sh = new THREE.Shape(); sh.moveTo(-2, 0); sh.lineTo(-2, 0.06); sh.lineTo(2, 1.15); sh.lineTo(2, 0); sh.lineTo(-2, 0);
  const rg = new THREE.ExtrudeGeometry(sh, { depth: 2.2, bevelEnabled: false }); rg.rotateY(Math.PI / 2); rg.translate(-1.1, 0, 0);
  const plank = (() => { const [c, x] = hiCanvas(64, 256); x.fillStyle = '#c58a4f'; x.fillRect(0, 0, 64, 256);
    x.fillStyle = '#9a6634'; for (let i = 0; i < 256; i += 32) x.fillRect(0, i, 64, 3);
    x.fillStyle = '#ffd23f'; for (let i = 0; i < 3; i++) { const y = 40 + i * 70; x.beginPath(); x.moveTo(10, y + 26); x.lineTo(32, y); x.lineTo(54, y + 26); x.lineTo(44, y + 26); x.lineTo(32, y + 12); x.lineTo(20, y + 26); x.fill(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })();
  // Planken-Textur auf die schräge Fläche legen (UV entlang der Länge)
  const uv = rg.attributes.uv, pp = rg.attributes.position; for (let i = 0; i < uv.count; i++) uv.setXY(i, (pp.getX(i) + 1.1) / 2.2, (2 - pp.getZ(i)) / 4);
  g.add(withOutline(new THREE.Mesh(rg, toon('#ffffff', { map: plank })), 0.03));
  for (const sd of [-1, 1]) {
    const len = Math.hypot(4, 1.1), rail = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, len), toon('#ff5a3c')), 0.02);
    rail.position.set(sd * 1.12, 0.62, 0); rail.rotation.x = Math.atan2(1.1, 4); g.add(rail);
    const pon = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 4.2, 12).rotateX(Math.PI / 2), toon('#2a5db8')), 0.025); pon.position.set(sd * 0.85, -0.05, 0); g.add(pon);
  }
  return g;
})();
// Canyon: Hängebrücke von Wand zu Wand, hängt in der Mitte tief durch – nur geduckt kommt man drunter durch
const ROCKS_RED = [0, 1, 2, 3].map(s => bakeOne(makeRockMesh(200 + s, 1.3, 1.9, 1.15, true, true)));
const bridgeY = x => 2.0 + Math.pow(x / 17, 2) * 10;
const BRIDGE = (() => {
  const g = new THREE.Group(), wood = toon('#a8743f'), woodD = toon('#7a5230'), rope = toon('#e2cc92');
  for (let i = 0, x = -18; x <= 18; x += 0.44, i++) {
    const y = bridgeY(x), sl = Math.atan((bridgeY(x + 0.01) - y) / 0.01);
    const pl = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.07, 1.3), i % 3 === 1 ? woodD : wood), 0.015);
    pl.position.set(x, y, rand(-0.05, 0.05)); pl.rotation.set(rand(-0.05, 0.05), rand(-0.06, 0.06), sl + rand(-0.06, 0.06)); g.add(pl);
  }
  const ropeAt = (dy, z) => { const pts = []; for (let x = -18; x <= 18.01; x += 1.5) pts.push(new THREE.Vector3(x, bridgeY(x) + dy - (dy > 0.3 ? 0.12 * Math.cos(x / 1.5 * Math.PI) ** 2 : 0), z)); return new THREE.CatmullRomCurve3(pts); };
  for (const z of [-0.68, 0.68]) {
    g.add(withOutline(new THREE.Mesh(new THREE.TubeGeometry(ropeAt(0.95, z), 60, 0.045, 6), rope), 0.012));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(ropeAt(-0.04, z), 60, 0.035, 5), rope));
    for (let x = -16.5; x <= 16.6; x += 1.5) { const h = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.95, 4), rope); h.position.set(x, bridgeY(x) + 0.47, z); g.add(h); }
  }
  // bunte Wimpel unter der Brücke über den drei Spuren: hier heißt es ducken
  const cols = ['#ff4d4d', '#ffcc33', '#2fa3ff', '#3cd070'];
  for (let i = 0; i < 15; i++) { const x = -4.9 + i * 0.7, tri = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.32, 3), toon(cols[i % 4])); tri.rotation.x = Math.PI; tri.scale.z = 0.25; tri.position.set(x, bridgeY(x) - 0.2, 0.62); g.add(tri); }
  return g;
})();
[LOG, ARCH, TURTLE, BOAT, SHARK, BUOY, JETTY, RAMP, BRIDGE].forEach(g => bake(g));
const OBS_MESH = { rock: () => pick(MAP === 'canyon' ? ROCKS_RED : ROCKS).clone(), log: () => LOG.clone(), turtle: () => TURTLE.clone(), arch: () => (MAP === 'canyon' ? BRIDGE : ARCH).clone(), boat: () => BOAT.clone(), shark: () => SHARK.clone(), buoy: () => BUOY.clone(), jetty: () => JETTY.clone(), ramp: () => RAMP.clone() };
const FOAM_SIZE = { rock: [3.6, 3.2], log: [3.4, 1.6], turtle: [2.8, 3], boat: [3.2, 6], shark: [1.8, 1.4], buoy: [2.6, 2.6], jetty: [3.4, 1.4], ramp: [3.4, 5] };
const easeOutBack = t => { const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
function addObstacle(type, lane, z, opt = {}) {
  if (MAP === 'canyon' && type === 'turtle') type = 'log'; // im Fluss: Treibholz statt Schildkröten
  const mesh = OBS_MESH[type](); let o_arm = null, o_flag = null;
  if (type === 'boat') { o_arm = mesh.getObjectByName('arm'); o_flag = mesh.getObjectByName('flag'); }
  if (type === 'turtle') mesh.userData.fl = mesh.children.filter(c => c.type === 'Group').map((piv, i) => ({ piv, sx: i % 2 ? 1 : -1, big: i < 2 }));
  if (type === 'arch') lane = 0;
  mesh.rotation.y = type === 'rock' ? rand(TAU) : 0;
  const o = { type, lane, x: lane * LANE_W, z, z0: z, mesh, ...OBS_TYPES[type], hit: false, ph: rand(TAU), born: time, arm: o_arm, flag: o_flag, ...opt }; // z0: Reihe, zu der es gehört
  if (type === 'shark') { o.cx = o.x; o.x = o.cx; }
  mesh.position.set(o.x, -2, z); mesh.scale.setScalar(0.01); scene.add(mesh); obstacles.push(o);
  if (type === 'arch') { o.foam = new THREE.Group(); if (MAP !== 'canyon') for (const sd of [-1, 1]) { const f2 = new THREE.Mesh(foamGeo, foamMat); f2.scale.set(3.4, 1, 3); f2.position.set(sd * 5.4, 0.05, 0); f2.renderOrder = 1; mesh.add(f2); } }
  else { o.foam = new THREE.Mesh(foamGeo, foamMat); const fs = FOAM_SIZE[type]; o.foam.scale.set(fs[0], 1, fs[1]); o.foam.userData.s = fs; o.foam.renderOrder = 1; }
  scene.add(o.foam);
  return o;
}

/* =========================================================================
   Karte „Canyon“: rote Felswände mit Gesteinsschichten, Wasserfälle, Tafelberge in der Ferne.
   Die Wände wiederholen sich alle CAN_P Meter genau – Abschnitte springen nach vorn, ohne neu gebaut zu werden.
   ========================================================================= */
const CAN_SEG = 40, CAN_N = 14, CAN_P = CAN_SEG * CAN_N, CAN_K = TAU / CAN_P;
const canyonX = (z, sd) => 15 + 2.6 * Math.sin(z * CAN_K * 3 + sd * 1.7) + 1.3 * Math.sin(z * CAN_K * 11 + sd * 0.9); // Abstand der Wand von der Flussmitte (auch im Wasser-Shader)
const canyonH = (z, sd) => 28 + 6 * Math.sin(z * CAN_K * 2 + sd * 2.3) + 3 * Math.sin(z * CAN_K * 7 + sd);
// Querschnitt der Wand: [nach außen, Höhe als Anteil] – Stufen und Simse wie im echten Canyon
const CAN_PROF = [[-1.4, -0.09], [0, 0], [0.45, 0.11], [0.2, 0.23], [1.2, 0.25], [2.0, 0.265], [2.2, 0.44], [1.9, 0.54], [3.1, 0.56], [3.9, 0.575], [4.1, 0.79], [4.7, 0.965], [5.8, 1], [16, 1.02], [42, 1]];
const STRATA = ['#a63e25', '#c4552e', '#d9733f', '#b8492b', '#e89a5c', '#cc6236', '#f2bd86', '#bf5230'].map(c => new THREE.Color(c));
function canyonPoint(z, sd, row, inset = 0, out = _v1) {
  const H = canyonH(z, sd), [dx, f] = CAN_PROF[row], y = f * H;
  const rough = row > 0 && row < CAN_PROF.length - 2 ? 0.55 * Math.sin(z * CAN_K * 29 + y * 0.7 + sd) + 0.35 * Math.sin(z * CAN_K * 61 + y * 1.9 + sd * 2) + 0.25 * Math.sin(z * CAN_K * 97 - y * 2.7) : 0;
  return out.set(sd * (canyonX(z, sd) + dx + rough * (row === 1 ? 0.4 : 1) - inset), y, z);
}
const M_CANYON = toon('#ffffff', { vertexColors: true });
const M_SHRUB = [toon('#6f9a3e'), toon('#8aae4a')];
function makeCanyonWall(z0, sd) {
  const cols = 25, rows = CAN_PROF.length, pos = new Float32Array(cols * rows * 3), col = new Float32Array(cols * rows * 3), c = new THREE.Color(), idx = [];
  for (let i = 0; i < cols; i++) {
    const z = z0 - i / (cols - 1) * CAN_SEG;
    for (let r = 0; r < rows; r++) {
      const p = canyonPoint(z, sd, r), k = (i * rows + r) * 3, y = p.y;
      pos[k] = p.x; pos[k + 1] = y; pos[k + 2] = z - z0;
      const band = Math.floor((y + 1.3 * Math.sin(z * CAN_K * 5 + sd) + 0.6 * Math.sin(z * CAN_K * 17)) / 2.3);
      c.copy(STRATA[((band % 8) + 8) % 8]);
      if (y < 0.7) c.lerp(new THREE.Color('#5e2a1c'), 0.6);                         // nasser Fuß
      if (r === 5 || r === 9 || r >= 12) c.lerp(new THREE.Color('#e8ae74'), 0.55);  // staubige Simse und Hochebene
      col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
    }
  }
  for (let i = 0; i < cols - 1; i++) for (let r = 0; r < rows - 1; r++) { const a = i * rows + r, b = a + 1, d = a + rows, e = d + 1; if (sd > 0) idx.push(a, b, d, b, e, d); else idx.push(a, d, b, b, d, e); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(idx);
  const fg = g.toNonIndexed(); fg.computeVertexNormals(); // kantige Felsflächen
  const grp = new THREE.Group(); grp.add(new THREE.Mesh(fg, M_CANYON));
  // Büsche auf den Simsen
  for (let i = 0; i < 7; i++) { const z = z0 - rand(CAN_SEG), r = pick([5, 9, 12]), p = canyonPoint(z, sd, r, -0.6, new THREE.Vector3()), b = withOutline(new THREE.Mesh(new THREE.SphereGeometry(rand(0.45, 0.9), 8, 6).scale(1, 0.7, 1), pick(M_SHRUB)), 0.02); b.position.set(p.x, p.y + 0.2, p.z - z0); grp.add(b); }
  return grp;
}
// Wasserfall: Streifen folgt der Wand von der Kante bis ins Wasser, Streifen laufen nach unten
const fallMat = new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 } }]),
  vertexShader: `varying vec2 vUv;
    #include <fog_pars_vertex>
    void main(){ vUv = uv; vec4 mvPosition = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
    }`,
  fragmentShader: `uniform float uTime; varying vec2 vUv;
    #include <fog_pars_fragment>
    float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
    void main(){
      float edge = smoothstep(0., .2, vUv.x) * (1. - smoothstep(.8, 1., vUv.x));
      float s = n(vec2(vUv.x * 7., vUv.y * .5 + uTime * 2.4)) * .6 + n(vec2(vUv.x * 19., vUv.y * 1.3 + uTime * 3.3)) * .4;
      vec3 c = mix(vec3(.5, .86, .88), vec3(1.), smoothstep(.35, .72, s));
      float foot = (1. - smoothstep(0., 2.5, vUv.y));
      c = mix(c, vec3(1.), foot);
      gl_FragColor = vec4(c, edge * (.62 + .38 * s) * (.85 + foot * .15));
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      #include <fog_fragment>
    }`,
  transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
});
function makeFall(z0, zc, sd) {
  const W = 3.4, cols = 5, rows = CAN_PROF.length - 2, pos = [], uv = [], idx = [], p = new THREE.Vector3();
  for (let i = 0; i < cols; i++) {
    const z = zc + (i / (cols - 1) - 0.5) * W; let len = 0, prev = null;
    for (let r = rows - 1; r >= 1; r--) { canyonPoint(z, sd, r, 1.5, p); if (prev) len += p.distanceTo(prev); prev = (prev || new THREE.Vector3()).copy(p); pos.push(p.x, p.y, p.z - z0); uv.push(i / (cols - 1), len); }
  }
  // v soll unten 0 sein: umdrehen
  const R = rows - 1; for (let i = 0; i < cols; i++) { const tot = uv[(i * R + R - 1) * 2 + 1]; for (let r = 0; r < R; r++) uv[(i * R + r) * 2 + 1] = tot - uv[(i * R + r) * 2 + 1]; }
  for (let i = 0; i < cols - 1; i++) for (let r = 0; r < R - 1; r++) { const a = i * R + r, b = a + 1, d = a + R, e = d + 1; idx.push(a, b, d, b, e, d); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  const m = new THREE.Mesh(g, fallMat); m.renderOrder = 1; m.frustumCulled = false;
  return m;
}
const canyon = new THREE.Group(); canyon.visible = false; scene.add(canyon);
const canyonSegs = [], canyonFalls = [];
const FALLS = { 1: -1, 3: 1, 5: -1, 6: 1, 8: -1, 10: 1, 12: -1, 13: 1 };
for (let i = 0; i < CAN_N; i++) {
  const z0 = 40 - i * CAN_SEG, seg = new THREE.Group(); seg.userData.z0 = z0;
  for (const sd of [-1, 1]) seg.add(bake(makeCanyonWall(z0, sd)));
  if (FALLS[i]) {
    const sd = FALLS[i], zc = z0 - CAN_SEG * rand(0.3, 0.7);
    seg.add(makeFall(z0, zc, sd));
    const foam = new THREE.Mesh(foamGeo, foamMat); foam.scale.set(5, 1, 4.5); foam.position.set(sd * (canyonX(zc, sd) - 1.2), 0.08, zc - z0); foam.renderOrder = 1; seg.add(foam);
    canyonFalls.push({ seg, sd, x: sd * (canyonX(zc, sd) - 1.3), dz: zc - z0, foam });
  }
  canyonSegs.push(seg); canyon.add(seg);
}
// Abschnitte so legen, dass sie von knapp hinter der Kamera bis CAN_P voraus reichen
function placeCanyon(force) {
  const base = camera.position.z + 25;
  for (const s of canyonSegs) if (force || s.position.z - CAN_SEG > base) s.position.z = s.userData.z0 - CAN_P * Math.ceil((s.userData.z0 - base) / CAN_P);
}
// Tafelberge: flache Kuppen mit Gesteinsschichten, ragen in der Ferne über die Wände
function makeMesa(R, H, seed) {
  const g = new THREE.CylinderGeometry(R * 0.8, R * 1.15, H, 22, 8, false); g.translate(0, H / 2, 0);
  const p = g.attributes.position, cols = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), top = y > H - 0.01, rr = Math.hypot(x, z);
    const f = top ? 1 : 0.85 + fbm2(Math.cos(a) * 2 + seed, Math.sin(a) * 2 + y * 0.03) * 0.35;
    p.setXYZ(i, x * f, y, z * f);
    c.copy(STRATA[(Math.floor(Math.max(0, y) / H * 7) + seed) % 8]); if (top && rr > 0) c.lerp(new THREE.Color('#d9965c'), 0.4);
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3)); g.computeVertexNormals();
  return new THREE.Mesh(g, M_MOUNTAIN);
}
const mesas = [];
for (let i = 0; i < 10; i++) {
  const R = rand(30, 60), m = makeMesa(R, rand(55, 110), i * 3); m.userData.R = R; m.userData.side = i % 2 ? -1 : 1; m.visible = false;
  placeMountain(m, 60 - i * MOUNT_GAP - rand(40)); m.position.x = m.userData.side * (R + rand(70, 170)); mesas.push(m); scene.add(m);
}
function updateCanyon(dt) {
  if (MAP !== 'canyon') return;
  placeCanyon(false); fallMat.uniforms.uTime.value = time;
  for (const f of canyonFalls) {
    const z = f.seg.position.z + f.dz; f.foam.rotation.y = time * 0.4;
    // Gischt am Fuß des Wasserfalls, nur in der Nähe
    if (z < P.z + 10 && z > P.z - 70 && Math.random() < 0.7) addPart(f.x + rand(-1, 1), 0.3, z + rand(-1.5, 1.5), -f.sd * rand(0.5, 2), rand(1.5, 4), rand(-1, 1), rand(0.6, 1.1), rand(0.25, 0.5), '#f4fdff', 2);
  }
}

// Münzen: geprägter Goldtaler mit erhabenem Rand und Stern, Cartoon-Kontur und wanderndem Glanzstreif (eine Instanz-Gruppe)
const COIN_N = 320, COIN_R = 0.4, COIN_POP = 0.24;
const coinTex = (() => {
  const S = 256, m = S / 2, [c, x] = hiCanvas(S, S);
  const disc = (r, fill) => { x.fillStyle = fill; x.beginPath(); x.arc(m, m, r, 0, TAU); x.fill(); };
  const rg = (r0, r1, a, b, ox, oy) => { const g = x.createRadialGradient(m + ox, m + oy, r0, m, m, r1); g.addColorStop(0, a); g.addColorStop(1, b); return g; };
  x.fillStyle = '#b86f00'; x.fillRect(0, 0, S, S);                       // Kante (der schmale Außenring landet auf der Münzkante)
  disc(m * 0.97, rg(m * 0.5, m * 0.97, '#fff0a0', '#f2a81a', -26, -26));  // erhabener Rand
  disc(m * 0.79, '#c98500');                                              // Fuge zwischen Rand und Feld
  disc(m * 0.74, rg(6, m * 0.74, '#ffe778', '#f5b321', -22, -26));         // Feld
  const star = (ox, oy, r, fill) => { x.fillStyle = fill; x.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.46 : r; x.lineTo(m + ox + Math.cos(a) * rr, m + oy + Math.sin(a) * rr); } x.closePath(); x.fill(); };
  star(5, 6, m * 0.5, '#b97500'); star(-3, -3, m * 0.5, '#fff8d0'); star(0, 0, m * 0.47, '#ffc928'); // geprägt: Schatten, Licht, Fläche
  x.fillStyle = 'rgba(255,255,255,.8)'; x.beginPath(); x.ellipse(m * 0.52, m * 0.46, m * 0.13, m * 0.055, -0.75, 0, TAU); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = MAX_ANISO; return t;
})();
const coinGeo = (() => {
  const R = COIN_R, T = 0.065, F = 0.04, V = (r, y) => new THREE.Vector2(r, y);
  const g = new THREE.LatheGeometry([V(0, F), V(0.7 * R, F), V(0.79 * R, T), V(0.95 * R, T), V(R, T * 0.45), V(R, -T * 0.45), V(0.95 * R, -T), V(0.79 * R, -T), V(0.7 * R, -F), V(0, -F)].reverse(), 32);
  g.rotateX(Math.PI / 2); // Bildseiten zeigen nach ±Z (zur Kamera), gedreht wird um die Hochachse
  const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (2 * R) + 0.5, p.getY(i) / (2 * R) + 0.5);
  return g;
})();
const coinTime = { value: 0 };
const coinMat = new THREE.MeshStandardMaterial({ map: coinTex, metalness: 0.3, roughness: 0.35, emissive: '#ffffff', emissiveMap: coinTex, emissiveIntensity: 0.42, envMapIntensity: 0.9, fog: true });
coinMat.onBeforeCompile = sh => {
  sh.uniforms.uTime = coinTime;
  sh.vertexShader = 'varying float vPh;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\n vPh = instanceMatrix[3].z * .093 + instanceMatrix[3].x * .21;\n#else\n vPh = 0.;\n#endif');
  // schräger Glanzstreif läuft ab und zu über jede Münze (jede zu ihrer eigenen Zeit)
  sh.fragmentShader = 'uniform float uTime; varying float vPh;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>',
    '#include <emissivemap_fragment>\n { float s = vMapUv.x + vMapUv.y - (fract(uTime * .55 + vPh) * 5. - 1.5); totalEmissiveRadiance += vec3(1., .94, .72) * (1. - smoothstep(0., .12, abs(s))) * .75; }');
};
const coinMesh = new THREE.InstancedMesh(coinGeo, coinMat, COIN_N); coinMesh.frustumCulled = false; scene.add(coinMesh);
// dunkelbraune Kontur wie bei allen Cartoon-Teilen: dieselben Instanzen, Rückseite etwas aufgeblasen
const coinOutline = new THREE.InstancedMesh(coinGeo, new THREE.ShaderMaterial({
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uCol: { value: new THREE.Color('#4a2a00') } }]),
  vertexShader: `#include <fog_pars_vertex>
    void main(){ vec4 p = vec4(position + normal * .03, 1.);
    #ifdef USE_INSTANCING
    p = instanceMatrix * p;
    #endif
    vec4 mvPosition = modelViewMatrix * p; gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
    }`,
  fragmentShader: OUTLINE.fragmentShader, side: THREE.BackSide, fog: true,
}), COIN_N);
coinOutline.instanceMatrix = coinMesh.instanceMatrix; coinOutline.frustumCulled = false; scene.add(coinOutline);
// Lichtblitz beim Einsammeln: weicher Schein mit Strahlen (einige Sprites, werden reihum vergeben)
const flashTex = (() => {
  const S = 128, m = S / 2, [c, x] = hiCanvas(S, S);
  const g = x.createRadialGradient(m, m, 0, m, m, m); g.addColorStop(0, 'rgba(255,255,235,1)'); g.addColorStop(0.18, 'rgba(255,236,150,.85)'); g.addColorStop(0.45, 'rgba(255,200,60,.25)'); g.addColorStop(1, 'rgba(255,190,40,0)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  x.translate(m, m); x.fillStyle = 'rgba(255,248,200,.9)';
  for (let i = 0; i < 8; i++) { const l = i % 2 ? m * 0.55 : m * 0.95, w = i % 2 ? 3 : 5; x.rotate(TAU / 8); x.beginPath(); x.moveTo(0, -w); x.lineTo(l, 0); x.lineTo(0, w); x.closePath(); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const coinFlashes = Array.from({ length: 8 }, () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); s.visible = false; s.renderOrder = 4; scene.add(s); return s; });
const coins = [];
function addCoin(x, y, z) { if (coins.length >= COIN_N) return; coins.push({ x, y, z, taken: false, t: 0, born: time }); }
// eingesammelt: Münze hüpft über den Kopf, blitzt auf und fliegt dann als Symbol in den Zähler oben rechts
function takeCoin(c) {
  c.taken = true; c.t = 0; c.ox = c.x - P.x; c.oy = c.y - P.y; c.oz = c.z - P.z; c.a0 = time * 3 + c.z * 0.3;
  runCoins++; coinStreak = time - lastCoinT < 0.6 ? coinStreak + 1 : 0; lastCoinT = time; Sound.fx.coin(coinStreak);
  // Funken fliegen mit dem Surfer mit (sonst rast die Kamera durch sie hindurch)
  for (let i = 0; i < 12; i++) { const a = rand(TAU), v = rand(2, 4.5); addPart(c.x, c.y, c.z, Math.cos(a) * v, Math.sin(a) * v + 1.5, rand(-0.5, 0.5) - P.speed, rand(0.3, 0.5), rand(0.06, 0.12), pick(['#fff6b0', '#ffd23f', '#ffffff', '#ffb820']), 3); }
}
function coinPopPos(c, out) {
  const e = 1 - Math.pow(1 - Math.min(1, c.t / COIN_POP), 3);
  return out.set(P.x + c.ox * (1 - e * 0.7), P.y + lerp(c.oy, 2.5, e), P.z + lerp(c.oz, -0.6, e));
}
// fliegende Münzen im HUD
const flyers = [], flyPool = [];
let shownCoins = 0, coinTarget = null;
function coinFly(wp) {
  if (state !== 'play') { shownCoins = runCoins; $('coins').textContent = shownCoins; return; }
  if (!coinTarget) { const r = document.querySelector('#hud .coin').getBoundingClientRect(); coinTarget = { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
  _v1.copy(wp).project(camera);
  const el = flyPool.pop() || document.body.appendChild(Object.assign(document.createElement('div'), { className: 'coinfly' }));
  el.hidden = false; flyers.push({ el, t: 0, x0: (_v1.x + 1) / 2 * innerWidth, y0: (1 - _v1.y) / 2 * innerHeight });
  updateFlyers(0);
}
function updateFlyers(dt) {
  for (let i = flyers.length - 1; i >= 0; i--) {
    const f = flyers[i]; f.t += dt / 0.45;
    if (f.t >= 1) {
      f.el.hidden = true; flyPool.push(f.el); flyers.splice(i, 1);
      shownCoins = Math.min(runCoins, shownCoins + 1); $('coins').textContent = shownCoins;
      $('coinPill').animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)', offset: 0.3 }, { transform: 'scale(1)' }], { duration: 230, easing: 'ease-out' });
      continue;
    }
    // Bogen: erst etwas hoch, dann beschleunigt in den Zähler
    const e = f.t * f.t * (3 - 2 * f.t) * 0.35 + f.t * f.t * 0.65, cx = lerp(f.x0, coinTarget.x, 0.25), cy = Math.min(f.y0, coinTarget.y) - 70;
    const u = 1 - e, x = u * u * f.x0 + 2 * u * e * cx + e * e * coinTarget.x, y = u * u * f.y0 + 2 * u * e * cy + e * e * coinTarget.y;
    f.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) scale(${lerp(1.7, 1, e).toFixed(3)}) rotateY(${(f.t * 540).toFixed(0)}deg)`;
  }
}
function clearFlyers() { for (const f of flyers) { f.el.hidden = true; flyPool.push(f.el); } flyers.length = 0; shownCoins = 0; coinTarget = null; }

/* =========================================================================
   Power-ups: Magnet, Schild, Drachen – schwebende Blasen mit Symbol
   ========================================================================= */
const PW = { magnet: { dur: 10, col: '#ff5a6e' }, shield: { dur: 15, col: '#5fd0ff' }, kite: { dur: 6, col: '#ffcc33' } };
const pw = { magnet: 0, shield: 0, kite: 0, grace: 0 };
function iconTex(type) {
  const [c, x] = hiCanvas(128, 128);
  x.lineCap = x.lineJoin = 'round'; x.translate(64, 64);
  if (type === 'magnet') {
    x.lineWidth = 30; x.strokeStyle = '#0d2a4a'; x.beginPath(); x.arc(0, -4, 30, Math.PI, 0); x.lineTo(30, 34); x.moveTo(-30, -4); x.lineTo(-30, 34); x.stroke();
    x.lineWidth = 20; x.strokeStyle = '#ff4a5e'; x.beginPath(); x.arc(0, -4, 30, Math.PI, 0); x.lineTo(30, 22); x.moveTo(-30, -4); x.lineTo(-30, 22); x.stroke();
    x.fillStyle = '#e8eef4'; x.fillRect(-41, 22, 22, 16); x.fillRect(19, 22, 22, 16);
  } else if (type === 'shield') {
    x.fillStyle = '#0d2a4a'; x.beginPath(); x.moveTo(0, -46); x.quadraticCurveTo(40, -40, 42, -26); x.quadraticCurveTo(40, 22, 0, 48); x.quadraticCurveTo(-40, 22, -42, -26); x.quadraticCurveTo(-40, -40, 0, -46); x.fill();
    x.fillStyle = '#4fc8ff'; x.beginPath(); x.moveTo(0, -36); x.quadraticCurveTo(32, -31, 33, -21); x.quadraticCurveTo(31, 16, 0, 37); x.quadraticCurveTo(-31, 16, -33, -21); x.quadraticCurveTo(-32, -31, 0, -36); x.fill();
    x.fillStyle = 'rgba(255,255,255,.7)'; x.beginPath(); x.ellipse(-12, -14, 9, 15, -0.4, 0, TAU); x.fill();
  } else {
    x.fillStyle = '#0d2a4a'; x.beginPath(); x.moveTo(0, -50); x.lineTo(40, -6); x.lineTo(0, 34); x.lineTo(-40, -6); x.closePath(); x.fill();
    const g = x.createLinearGradient(-34, 0, 34, 0); g.addColorStop(0, '#ff4d4d'); g.addColorStop(.33, '#ffcc33'); g.addColorStop(.66, '#2fa3ff'); g.addColorStop(1, '#3cd070');
    x.fillStyle = g; x.beginPath(); x.moveTo(0, -41); x.lineTo(31, -6); x.lineTo(0, 25); x.lineTo(-31, -6); x.closePath(); x.fill();
    x.strokeStyle = '#0d2a4a'; x.lineWidth = 5; x.beginPath(); x.moveTo(0, 34); x.quadraticCurveTo(14, 46, 2, 58); x.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const ICONS = { magnet: iconTex('magnet'), shield: iconTex('shield'), kite: iconTex('kite') };
const ICON_URL = Object.fromEntries(Object.entries(ICONS).map(([k, t]) => [k, t.image.toDataURL()]));
const bubbleMat = new THREE.ShaderMaterial({
  uniforms: { uCol: { value: new THREE.Color('#bff4ff') }, uA: { value: 0.85 } },
  vertexShader: `varying vec3 vN, vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform vec3 uCol; uniform float uA; varying vec3 vN, vV; void main(){ vec3 n = normalize(vN), v = normalize(vV); float f = pow(clamp(1. - abs(dot(n, v)), 0., 1.), 2.2); vec3 c = mix(uCol * .6, vec3(1.), f * .7);
    float hl = smoothstep(.93, .99, dot(n, normalize(vec3(-.5, .6, .6)))); gl_FragColor = vec4(min(c + hl, vec3(1.2)), clamp((f * .9 + .08 + hl) * uA, 0., 1.));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`,
  transparent: true, depthWrite: false,
});
const pickups = [];
function addPickup(type, lane, z) {
  const g = new THREE.Group();
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.62, 24, 16), bubbleMat); g.add(b);
  const ic = new THREE.Sprite(new THREE.SpriteMaterial({ map: ICONS[type], transparent: true, depthWrite: false })); ic.scale.setScalar(0.8); g.add(ic);
  g.position.set(lane * LANE_W, 1.1, z); g.scale.setScalar(0.01); scene.add(g);
  pickups.push({ type, x: lane * LANE_W, z, g, taken: false, t: 0, born: time });
}
// Schutzblase um den Surfer
const shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(1.25, 32, 20), bubbleMat.clone());
shieldMesh.material.uniforms = { uCol: { value: new THREE.Color('#7fe0ff') }, uA: { value: 0.75 } };
shieldMesh.visible = false; scene.add(shieldMesh);
// Drachen: bunter Lenkdrachen mit Leinen zu den Händen
const kite = (() => {
  const g = new THREE.Group();
  const [kc, x] = hiCanvas(256, 128);
  ['#ff4d4d', '#ffcc33', '#ffffff', '#2fa3ff', '#ffffff', '#ffcc33', '#ff4d4d'].forEach((c, i) => { x.fillStyle = c; x.fillRect(i * 256 / 7, 0, 256 / 7 + 1, 128); });
  const kt = new THREE.CanvasTexture(kc); kt.colorSpace = THREE.SRGBColorSpace;
  const sh = new THREE.Shape(); sh.moveTo(-1.7, 0.2); sh.bezierCurveTo(-1.4, 1.1, 1.4, 1.1, 1.7, 0.2); sh.bezierCurveTo(1.1, 0.55, -1.1, 0.55, -1.7, 0.2);
  const sg = new THREE.ShapeGeometry(sh, 16); const uv = sg.attributes.uv, ps = sg.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (ps.getX(i) + 1.7) / 3.4, ps.getY(i));
  // leicht gewölbt
  for (let i = 0; i < ps.count; i++) ps.setZ(i, -Math.pow(ps.getX(i) / 1.7, 2) * 0.35);
  sg.computeVertexNormals();
  g.add(withOutline(new THREE.Mesh(sg, toon('#ffffff', { map: kt, side: THREE.DoubleSide })), 0.03));
  const lineGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
  const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: '#1d2636', transparent: true, opacity: 0.7 }));
  lines.frustumCulled = false; scene.add(lines);
  g.userData.lines = lines; g.visible = false; scene.add(g); return g;
})();
function activate(type) {
  if (type === 'kite') { pw.kite = PW.kite.dur; P.air = true; P.vy = 0; P.trick = null; P.duck = 0; kiteCoins(); }
  else pw[type] = PW[type].dur;
  Sound.fx.power(); popup({ magnet: 'Magnet!', shield: 'Schutzblase!', kite: 'Drachen!' }[type], PW[type].col);
  for (let i = 0; i < 24; i++) { const a = rand(TAU); addPart(P.x + Math.cos(a) * 0.8, P.y + 1 + Math.sin(a) * 0.8, P.z, Math.cos(a) * 3, Math.sin(a) * 3, 0, rand(0.4, 0.7), rand(0.08, 0.15), PW[type].col, 2); }
}
// Drachenflug: sofort eine Münzspur in Flughöhe über die ganze Flugstrecke legen, Bodenmünzen darunter weg
let kiteEndZ = null, kiteRnd = Math.random;
function kiteCoins() {
  const len = P.speed * (PW.kite.dur - 0.6); kiteEndZ = P.z - len;
  for (let i = coins.length - 1; i >= 0; i--) { const c = coins[i]; if (!c.taken && c.z < P.z && c.z > kiteEndZ - 6) coins.splice(i, 1); }
  let lane = P.lane, run = 0;
  for (let z = P.z - P.speed * 0.6; z > kiteEndZ + 4; z -= 2.4) {
    if (++run > 6 && kiteRnd() < 0.35) { lane = clamp(lane + (kiteRnd() < 0.5 ? -1 : 1), -1, 1); run = 0; }
    addCoin(lane * LANE_W, 6.3, z);
  }
}
function popShield(o) {
  combo = 0; pw.shield = 0; pw.grace = 1.2; Sound.fx.pop(); shake = Math.max(shake, 0.3); popup('Blase geplatzt!', '#9fe6ff');
  for (let i = 0; i < 30; i++) { const a = rand(TAU), b = rand(-1, 1); addPart(P.x + Math.cos(a) * 1.2, P.y + 1 + b, P.z + Math.sin(a) * 1.2, Math.cos(a) * 4, b * 3 + 1, Math.sin(a) * 4, rand(0.4, 0.8), rand(0.08, 0.16), '#bff0ff', 3); }
  smashObstacle(o);
}
function smashObstacle(o) {
  o.hit = true; scene.remove(o.mesh, o.foam);
  for (let i = 0; i < 30; i++) addPart(o.x + rand(-1, 1), rand(0, 1.5), o.z, rand(-4, 4), rand(2, 6), rand(-2, 3), rand(0.5, 0.9), rand(0.1, 0.2), '#ffffff');
  if (o.type !== 'turtle') for (let i = 0; i < 12; i++) addPart(o.x + rand(-0.8, 0.8), rand(0.3, 1.5), o.z, rand(-4, 4), rand(3, 7), rand(-2, 3), rand(0.8, 1.2), rand(0.12, 0.24), o.type === 'log' ? '#8a5a32' : MAP === 'canyon' ? '#c25a34' : '#6f7a8a');
}
function updatePowers(dt) {
  const play = state === 'play';
  for (const k of ['magnet', 'shield', 'kite']) if (pw[k] > 0 && play) pw[k] = Math.max(0, pw[k] - dt);
  pw.grace = Math.max(0, pw.grace - dt);
  if (pw.kite > 0 && pw.kite - dt <= 0.0001 && play) { pw.grace = Math.max(pw.grace, 1.4); }
  if (pw.kite <= 0) kiteEndZ = null;
  // Blasen auf der Strecke
  for (let i = pickups.length - 1; i >= 0; i--) {
    const u = pickups[i]; u.t += dt;
    if (u.z > P.z + 1.5 || (u.taken && u.t > 0.3)) { scene.remove(u.g); pickups.splice(i, 1); continue; }
    if (u.taken) { const k = u.t / 0.3; u.g.scale.setScalar(1 + k * 0.8); u.g.children[0].material.opacity = 1 - k; continue; }
    u.g.position.y = 1.1 + waveH(u.x, u.z, 2) * 0.5 + Math.sin(time * 2.4 + u.z) * 0.15; u.g.children[0].rotation.y = time;
    u.g.scale.setScalar(Math.max(0.01, easeOutBack(smooth01((time - u.born) / 0.5))));
    if (play && P.alive && Math.abs(u.z - P.z) < 1 && Math.abs(u.x - P.x) < 1.1 && Math.abs(u.g.position.y - (P.y + 1)) < 2.2) { u.taken = true; u.t = 0; activate(u.type); }
  }
  // Magnet zieht Münzen vor dem Surfer heran
  if (pw.magnet > 0 && play) for (const c of coins) if (!c.taken && c.z < P.z + 1 && c.z > P.z - 16 && Math.abs(c.x - P.x) < 7) { c.mag = true; }
  for (const c of coins) if (c.mag && !c.taken) { c.x = damp(c.x, P.x, 7, dt); c.y = damp(c.y, P.y + 1, 7, dt); c.z = damp(c.z, P.z, 5, dt); }
  if (pw.magnet > 0 && play && Math.random() < 0.6) { const a = time * 6 + rand(TAU); addPart(P.x + Math.cos(a) * 1.1, P.y + 0.6 + rand(1), P.z + Math.sin(a) * 1.1, -Math.cos(a) * 1.5, 0.5, -Math.sin(a) * 1.5 - P.speed, 0.4, rand(0.05, 0.09), Math.random() < 0.5 ? '#ff5a78' : '#ffd0d8', 0); }
  // Anzeige
  const box = $('pow'); let html = '';
  for (const k of ['magnet', 'shield', 'kite']) if (pw[k] > 0 && play) html += `<div class="pw" style="--c:${PW[k].col}"><img src="${ICON_URL[k]}" alt=""><i style="width:${(pw[k] / PW[k].dur * 100).toFixed(0)}%"></i><span>${{ magnet: 'Magnet', shield: 'Blase', kite: 'Drachen' }[k]}</span></div>`;
  if (box.dataset.h !== html) { box.innerHTML = html; box.dataset.h = html; }
}
// kurze Texte über dem Surfer
const popups = [];
function popup(text, col) {
  const el = document.createElement('div'); el.className = 'pop'; el.textContent = text; el.style.color = col; document.body.appendChild(el);
  popups.push({ el, half: el.offsetWidth / 2 + 10, t: 0, slot: popups.filter(u => u.t < 0.6).length });
}
function updatePopups(dt) {
  for (let i = popups.length - 1; i >= 0; i--) { const u = popups[i]; u.t += dt;
    if (u.t > 1.2) { u.el.remove(); popups.splice(i, 1); continue; }
    _v1.set(P.x, P.y + 2.7 + u.slot * 0.7 + u.t * 0.8, P.z).project(camera);
    u.el.style.transform = `translate(${clamp((_v1.x + 1) / 2 * innerWidth, Math.min(u.half, innerWidth / 2), Math.max(innerWidth - u.half, innerWidth / 2)).toFixed(0)}px,${((1 - _v1.y) / 2 * innerHeight).toFixed(0)}px) translate(-50%,-50%) scale(${(1 + Math.max(0, 0.25 - u.t) * 2).toFixed(2)})`;
    u.el.style.opacity = String(Math.min(1, (1.2 - u.t) * 3)); }
}

/* =========================================================================
   Leben: Delfine springen neben der Strecke, Möwen kreisen, Segelboote am Horizont
   ========================================================================= */
function makeDolphin() {
  const g = new THREE.Group();
  const prof = [[0.001, -1.02], [0.045, -1.0], [0.065, -0.9], [0.075, -0.82], [0.17, -0.74], [0.27, -0.55], [0.33, -0.25], [0.32, 0.1], [0.24, 0.45], [0.13, 0.72], [0.07, 0.9], [0.001, 1.0]].map(([r, y]) => new THREE.Vector2(r, y));
  const bg = new THREE.LatheGeometry(prof, 22); bg.rotateX(Math.PI / 2); bg.scale(1, 0.92, 1);
  const pa = bg.attributes.position, cols = new Float32Array(pa.count * 3), TOP = new THREE.Color('#58789a'), BEL = new THREE.Color('#e4edf2'), c = new THREE.Color();
  for (let i = 0; i < pa.count; i++) { c.copy(TOP).lerp(BEL, smooth01((-pa.getY(i) + 0.02) / 0.14)); cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b; }
  bg.setAttribute('color', new THREE.BufferAttribute(cols, 3)); bg.computeVertexNormals();
  const mat = toon('#ffffff', { vertexColors: true }), dark = toon('#58789a');
  g.add(withOutline(new THREE.Mesh(bg, mat), 0.02));
  const finShape = new THREE.Shape(); finShape.moveTo(-0.22, 0); finShape.quadraticCurveTo(0.05, 0.12, 0.2, 0.36); finShape.quadraticCurveTo(0.12, 0.12, 0.2, 0); finShape.lineTo(-0.22, 0);
  const fin = withOutline(new THREE.Mesh(new THREE.ExtrudeGeometry(finShape, { depth: 0.04, bevelEnabled: false }), dark), 0.015); fin.rotation.y = -Math.PI / 2; fin.position.set(0.02, 0.24, 0.02); g.add(fin);
  for (const sd of [-1, 1]) {
    const fl = withOutline(new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6).scale(0.2, 0.03, 0.09), dark), 0.012); fl.position.set(sd * 0.3, -0.12, -0.38); fl.rotation.set(0, sd * 0.5, sd * -0.5); g.add(fl);
    const fk = withOutline(new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6).scale(0.24, 0.025, 0.1), dark), 0.012); fk.position.set(sd * 0.17, 0, 1.0); fk.rotation.y = sd * 0.45; g.add(fk);
  }
  for (const sd of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), new THREE.MeshBasicMaterial({ color: '#141a24' })); e.position.set(sd * 0.13, 0.03, -0.66); g.add(e); }
  g.scale.setScalar(1.15);
  return g;
}
const dolphins = [];
for (let i = 0; i < 3; i++) { const m = bake(makeDolphin()); scene.add(m); dolphins.push({ m, side: i % 2 ? 1 : -1, x: 0, z: -40 - i * 25, wait: rand(0.5, 2.5), t: -1, dur: 1.2, h: 2 }); }
function respawnDolphin(d) { d.side = Math.random() < 0.5 ? -1 : 1; d.x = d.side * rand(7, 11); d.z = P.z - rand(30, 70); d.t = -1; d.wait = rand(0.8, 3); }
dolphins.forEach(respawnDolphin);
function splash(x, y, z, n, s = 1) { for (let i = 0; i < n; i++) { const a = rand(TAU); addPart(x + Math.cos(a) * 0.3, y, z + Math.sin(a) * 0.5, Math.cos(a) * rand(0.5, 2.5) * s, rand(2, 5) * s, Math.sin(a) * rand(0.5, 2) * s, rand(0.5, 0.9), rand(0.1, 0.2), '#ffffff'); } }
function dolphinSound(d) { const dist = Math.hypot(d.x - P.x, d.z - P.z); if (dist < 45) Sound.fx.dolphin(clamp((d.x - P.x) / 10, -1, 1), clamp(1.4 - dist / 35, 0.1, 1)); }
function updateDolphins(dt) {
  const sp = state === 'crash' ? 4 : P.speed * 0.93;
  for (const d of dolphins) {
    d.m.visible = MAP !== 'canyon'; if (!d.m.visible) continue;
    d.z -= sp * dt;
    if (d.z > P.z + 12 || d.z < P.z - 140) { respawnDolphin(d); continue; }
    const wy = waveH(d.x, d.z, 3);
    if (d.t < 0) { // schwimmt: nur die Rückenflosse schneidet durchs Wasser
      d.wait -= dt; d.m.position.set(d.x, wy - 0.42, d.z); d.m.rotation.set(0, 0, Math.sin(time * 2 + d.x) * 0.05);
      if (d.wait <= 0) { d.t = 0; d.dur = rand(1.05, 1.35); d.h = rand(1.6, 2.6); splash(d.x, wy, d.z - 0.8, 14); dolphinSound(d); }
    } else {
      d.t += dt; const q = d.t / d.dur, y = wy - 0.42 + Math.sin(q * Math.PI) * d.h, vy = Math.cos(q * Math.PI) * Math.PI * d.h / d.dur;
      d.m.position.set(d.x, y, d.z); d.m.rotation.set(Math.atan2(vy, sp + 6), 0, Math.sin(q * Math.PI) * 0.15 * d.side);
      if (q >= 1) { d.t = -1; d.wait = rand(1.5, 4); splash(d.x, wy, d.z + 0.6, 22); dolphinSound(d); }
    }
  }
}

function makeGull() {
  const g = new THREE.Group(), W = toon('#ffffff'), G = toon('#9aa8b4'), K = toon('#222a33');
  g.add(withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.32, 4, 8).rotateX(Math.PI / 2), W), 0.012));
  const head = withOutline(new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), W), 0.012); head.position.set(0, 0.04, -0.24); g.add(head);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.1, 6).rotateX(-Math.PI / 2), toon('#ffb020')); beak.position.set(0, 0.03, -0.34); g.add(beak);
  const wings = [];
  for (const sd of [-1, 1]) {
    const piv = new THREE.Group(); piv.position.set(sd * 0.06, 0.03, -0.04); piv.userData.keep = true; g.add(piv);
    const inner = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.02, 0.2), W), 0.01); inner.position.x = sd * 0.21; piv.add(inner);
    const op = new THREE.Group(); op.position.x = sd * 0.42; piv.add(op);
    const outer = withOutline(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.018, 0.15), G), 0.01); outer.position.set(sd * 0.2, 0, 0.02); op.add(outer);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.02, 0.12), K); tip.position.set(sd * 0.42, 0, 0.03); op.add(tip);
    wings.push({ piv, op, sd });
  }
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.015, 0.14), W); tail.position.set(0, 0, 0.26); g.add(tail);
  g.userData.wings = wings; g.scale.setScalar(1.4); return g;
}
const gulls = [];
for (let i = 0; i < 5; i++) { const m = bake(makeGull()); scene.add(m); gulls.push({ m, cx: rand(-14, 14), cy: rand(7, 13), dz: rand(18, 60), r: rand(5, 10), w: rand(0.35, 0.6) * (Math.random() < 0.5 ? -1 : 1), a: rand(TAU), ph: rand(TAU) }); }
function updateGulls(dt) {
  for (const b of gulls) {
    b.a += b.w * dt; b.dz -= dt * 3; if (b.dz < 12) { b.dz = rand(50, 80); b.cx = rand(-16, 16); b.cy = rand(7, 13); }
    const cz = P.z - b.dz, x = b.cx + Math.cos(b.a) * b.r, z = cz + Math.sin(b.a) * b.r * 0.7, y = b.cy + Math.sin(b.a * 1.7 + b.ph) * 0.8;
    b.m.position.set(x, y, z);
    b.m.rotation.set(0, -b.a - (b.w > 0 ? 0 : Math.PI), 0, 'YXZ'); b.m.rotation.z = -Math.sign(b.w) * 0.35;
    const flap = Math.sin(time * 0.9 + b.ph) > 0.2, ang = flap ? Math.sin(time * 9 + b.ph) * 0.6 : 0.08 + Math.sin(time * 1.3 + b.ph) * 0.05;
    for (const w of b.m.userData.wings) { w.piv.rotation.z = w.sd * ang; w.op.rotation.z = w.sd * ang * 0.6; }
  }
}

function makeSailboat(stripe) {
  const g = new THREE.Group();
  const hull = withOutline(new THREE.Mesh(new THREE.CapsuleGeometry(0.7, 3.2, 4, 10).rotateX(Math.PI / 2).scale(1, 0.5, 1), toon('#f4f1e8')), 0.03); hull.position.y = 0.1; g.add(hull);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.12, 3.2), toon('#b07a4a')); deck.position.y = 0.42; g.add(deck);
  const mast = withOutline(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 6.5, 6), toon('#e8e2d4')), 0.02); mast.position.set(0, 3.6, -0.4); g.add(mast);
  const [sc, x] = hiCanvas(64, 128); x.fillStyle = '#fbfaf5'; x.fillRect(0, 0, 64, 128); x.fillStyle = stripe; x.fillRect(0, 70, 64, 18); x.fillRect(0, 96, 64, 8);
  const st = new THREE.CanvasTexture(sc); st.colorSpace = THREE.SRGBColorSpace;
  const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(0, 6); sh.quadraticCurveTo(1.4, 2.6, 2.6, 0); sh.lineTo(0, 0);
  const sg = new THREE.ShapeGeometry(sh); const uv = sg.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 2.6, uv.getY(i) / 6);
  const sail = withOutline(new THREE.Mesh(sg, toon('#ffffff', { map: st, side: THREE.DoubleSide })), 0.02); sail.rotation.y = -Math.PI / 2; sail.position.set(0, 0.7, -0.35); g.add(sail);
  return g;
}
const boats = [makeSailboat('#e8483a'), makeSailboat('#2f8fe0')].map(b => bake(b));
boats.forEach((b, i) => { b.position.set((i ? 1 : -1) * rand(60, 110), 0, P.z - rand(120, 260)); b.rotation.y = rand(TAU); scene.add(b); });
function updateBoats() {
  for (const b of boats) {
    if (b.position.z > P.z + 30) { b.position.set((Math.random() < 0.5 ? -1 : 1) * rand(60, 110), 0, P.z - rand(220, 320)); b.rotation.y = rand(TAU); }
    b.position.y = waveH(b.position.x, b.position.z, 2) * 0.8; b.rotation.z = Math.sin(time * 0.8 + b.position.x) * 0.06; b.rotation.x = Math.sin(time * 0.6 + b.position.z) * 0.04;
  }
}

/* =========================================================================
   Partikel: Gischt, Funken (weiche Punkte)
   ========================================================================= */
const PART_N = 900;
const partGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(PART_N * 3), pCol = new Float32Array(PART_N * 4), pSize = new Float32Array(PART_N);
partGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
partGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 4).setUsage(THREE.DynamicDrawUsage));
partGeo.setAttribute('size', new THREE.BufferAttribute(pSize, 1).setUsage(THREE.DynamicDrawUsage));
const partMat = new THREE.ShaderMaterial({
  uniforms: { uScale: { value: 400 } },
  vertexShader: `attribute float size; attribute vec4 color; varying vec4 vC; uniform float uScale;
    void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.); float z = max(-mv.z, .01);
      // dicht vor der Kamera ausblenden und Größe begrenzen – sonst blitzen riesige Flecken übers Bild
      vC.a *= smoothstep(1.2, 3., z);
      gl_PointSize = min(size * uScale / z, uScale * .06); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `varying vec4 vC; void main(){ vec2 d = gl_PointCoord - .5; float r = length(d); float a = exp(-r * r * 14.) * (1. - smoothstep(.38, .5, r)); vec3 c = vC.rgb * (.88 + .12 * (1. - smoothstep(0., .5, length(d - vec2(.1, .1))))) + (1. - smoothstep(0., .3, length(d + vec2(.13, .13)))) * .3; gl_FragColor = vec4(c, a * vC.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`,
  transparent: true, depthWrite: false,
});
const partPoints = new THREE.Points(partGeo, partMat); partPoints.frustumCulled = false; partPoints.renderOrder = 3; scene.add(partPoints);
// Partikel in festen Feldern statt einzelner Objekte: kein Müll für den Speicherbereiniger (der sonst ruckeln lässt)
const PF = 13, pData = new Float32Array(PART_N * PF); // x y z vx vy vz life max size r g b grav
let partCount = 0, partCap = PART_N;
const colCache = new Map(), _c = new THREE.Color();
function addPart(x, y, z, vx, vy, vz, life, size, col, grav = 14) {
  if (partCount >= partCap) return;
  let c = colCache.get(col); if (!c) { _c.set(col); c = [_c.r, _c.g, _c.b]; colCache.set(col, c); }
  const o = partCount++ * PF;
  pData[o] = x; pData[o + 1] = y; pData[o + 2] = z; pData[o + 3] = vx; pData[o + 4] = vy; pData[o + 5] = vz;
  pData[o + 6] = life; pData[o + 7] = life; pData[o + 8] = size; pData[o + 9] = c[0]; pData[o + 10] = c[1]; pData[o + 11] = c[2]; pData[o + 12] = grav;
}
const PART_ATTRS = ['position', 'color', 'size'];
function updateParts(dt) {
  for (let i = 0; i < partCount; i++) {
    let o = i * PF;
    if ((pData[o + 6] -= dt) <= 0) { partCount--; if (i < partCount) { pData.copyWithin(o, partCount * PF, partCount * PF + PF); i--; } continue; }
    pData[o + 4] -= pData[o + 12] * dt; pData[o] += pData[o + 3] * dt; pData[o + 1] += pData[o + 4] * dt; pData[o + 2] += pData[o + 5] * dt;
  }
  for (let n = 0; n < partCount; n++) {
    const o = n * PF, k = pData[o + 6] / pData[o + 7];
    pPos[n * 3] = pData[o]; pPos[n * 3 + 1] = pData[o + 1]; pPos[n * 3 + 2] = pData[o + 2];
    pCol[n * 4] = pData[o + 9]; pCol[n * 4 + 1] = pData[o + 10]; pCol[n * 4 + 2] = pData[o + 11]; pCol[n * 4 + 3] = Math.min(1, k * 2.2) * 0.95;
    pSize[n] = pData[o + 8] * (0.6 + 0.6 * (1 - k));
  }
  partGeo.setDrawRange(0, partCount);
  for (const a of PART_ATTRS) partGeo.attributes[a].needsUpdate = true;
}

/* ---------- Fahrtwind: feine Luftstreifen, die mit dem Tempo deutlicher werden ---------- */
const WIND_N = 30, windGeo = new THREE.BufferGeometry(), wiPos = new Float32Array(WIND_N * 6), wiA = new Float32Array(WIND_N * 2), winds = [];
windGeo.setAttribute('position', new THREE.BufferAttribute(wiPos, 3).setUsage(THREE.DynamicDrawUsage));
windGeo.setAttribute('alpha', new THREE.BufferAttribute(wiA, 1).setUsage(THREE.DynamicDrawUsage));
const windMat = new THREE.ShaderMaterial({ uniforms: { uO: { value: 0 } },
  vertexShader: `attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
  fragmentShader: `uniform float uO; varying float vA; void main(){ gl_FragColor = vec4(1., 1., 1., vA * uO); }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
const windLines = new THREE.LineSegments(windGeo, windMat); windLines.frustumCulled = false; windLines.renderOrder = 4; scene.add(windLines);
function placeWind(w, z) { const a = rand(TAU), r = rand(2.2, 7); w.x = Math.cos(a) * r * 1.3; w.y = 1.8 + Math.sin(a) * r * 0.55; w.z = z; w.a = rand(0.25, 0.7); w.l = rand(0.6, 1.4); }
for (let i = 0; i < WIND_N; i++) { const w = {}; placeWind(w, rand(-40, 6)); winds.push(w); }
function updateWind(dt) {
  if (REDUCED.matches) { windLines.visible = false; windMat.uniforms.uO.value = 0; return; }
  const k = state === 'play' ? clamp((P.speed - 15) / 13, 0, 1) : 0, flyK = pw.kite > 0 && state === 'play' ? 1 : 0;
  windMat.uniforms.uO.value = damp(windMat.uniforms.uO.value, Math.max(k, flyK) * (tier === 0 ? 0.3 : 0.45), 3, dt);
  windLines.visible = windMat.uniforms.uO.value > 0.01; if (!windLines.visible) return;
  const len = 1.2 + P.speed * 0.12;
  winds.forEach((w, i) => { if (w.z > 7) placeWind(w, rand(-45, -25)); w.z += P.speed * dt * 0.35; // relativ zum Surfer, kommt schneller entgegen
    const x = P.x * 0.6 + w.x, y = P.y * 0.4 + w.y, z = P.z + w.z, o = i * 6;
    wiPos[o] = x; wiPos[o + 1] = y; wiPos[o + 2] = z - len * w.l; wiPos[o + 3] = x; wiPos[o + 4] = y; wiPos[o + 5] = z;
    const fade = smooth01((w.z + 45) / 12) * smooth01((7 - w.z) / 4); wiA[i * 2] = 0; wiA[i * 2 + 1] = w.a * fade; });
  windGeo.attributes.position.needsUpdate = windGeo.attributes.alpha.needsUpdate = true;
}

/* ---------- Kielwelle: zwei Schaumbänder, folgen der gefahrenen Linie ---------- */
const WAKE_SEG = 36;
const trail = []; // {x, z, air}
const wakeGeo = new THREE.BufferGeometry();
const wPos = new Float32Array(2 * (WAKE_SEG + 1) * 2 * 3), wA = new Float32Array(2 * (WAKE_SEG + 1) * 2), wU = new Float32Array(2 * (WAKE_SEG + 1) * 2 * 2);
wakeGeo.setAttribute('position', new THREE.BufferAttribute(wPos, 3).setUsage(THREE.DynamicDrawUsage));
wakeGeo.setAttribute('alpha', new THREE.BufferAttribute(wA, 1).setUsage(THREE.DynamicDrawUsage));
wakeGeo.setAttribute('uv', new THREE.BufferAttribute(wU, 2).setUsage(THREE.DynamicDrawUsage));
{ const idx = []; for (let s = 0; s < 2; s++) { const o = s * (WAKE_SEG + 1) * 2; for (let i = 0; i < WAKE_SEG; i++) { const a = o + i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } } wakeGeo.setIndex(idx); }
const wakeMat = new THREE.ShaderMaterial({
  vertexShader: `attribute float alpha; varying float vA; varying vec2 vUv; void main(){ vA = alpha; vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
  fragmentShader: `varying float vA; varying vec2 vUv; float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
    void main(){ float edge = smoothstep(0., .35, vUv.x) * (1. - smoothstep(.55, 1., vUv.x)); float f = n(vec2(vUv.x * 4., vUv.y * 1.3)) * .6 + n(vec2(vUv.x * 9., vUv.y * 3.1)) * .4;
      float core = smoothstep(.34,.7,f+vA*.28);
      float bubbles = 1. - smoothstep(.10,.29,abs(sin(vUv.y*5.7+f*2.7)));
      float alpha = vA * edge * mix(.35,1.,core) * (.66+bubbles*.34);
      gl_FragColor = vec4(mix(vec3(.51,.87,.91),vec3(.98,1.,1.),core), alpha * .9);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  transparent: true, depthWrite: false, depthTest: false,
});
const wake = new THREE.Mesh(wakeGeo, wakeMat); wake.frustumCulled = false; wake.renderOrder = 1; scene.add(wake);
const trailHit = { x: 0, air: false };
function trailAt(z) {
  for (let i = trail.length - 1; i > 0; i--) { const a = trail[i - 1], b = trail[i]; if (a.z >= z && b.z <= z) { const t = (a.z - z) / Math.max(1e-3, a.z - b.z); trailHit.x = lerp(a.x, b.x, t); trailHit.air = a.air || b.air; return trailHit; } }
  return null;
}
const WAKE_ATTRS = ['position', 'alpha', 'uv'];
function updateWake() {
  const last = trail[trail.length - 1];
  if (!last || last.z - P.z > 0.25) trail.push({ x: P.x, z: P.z, air: P.air || !P.alive }); else { last.x = P.x; last.air = last.air && (P.air || !P.alive); }
  while (trail.length > 2 && trail[0].z > P.z + 30) trail.shift();
  for (let s = 0; s < 2; s++) {
    const sd = s ? 1 : -1;
    for (let i = 0; i <= WAKE_SEG; i++) {
      const d = i / WAKE_SEG * 18, z = P.z + 0.65 + d, w = trailAt(z), o = (s * (WAKE_SEG + 1) + i) * 2;
      const off = 0.20 + d * 0.23, hw = 0.18 + d * 0.055, cx = (w ? w.x : P.x) + sd * off;
      for (let e = 0; e < 2; e++) {
        const x = cx + (e ? 1 : -1) * hw, y = waveH(x, z, 5) + 0.075;
        wPos[(o + e) * 3] = x; wPos[(o + e) * 3 + 1] = y; wPos[(o + e) * 3 + 2] = z;
        wA[o + e] = w && !w.air ? Math.pow(1 - d / 18, 1.25) * smooth01(d / 0.5) : 0;
        wU[(o + e) * 2] = e; wU[(o + e) * 2 + 1] = (z) * 0.35;
      }
    }
  }
  for (const a of WAKE_ATTRS) wakeGeo.attributes[a].needsUpdate = true;
}

/* =========================================================================
   Nachbearbeitung: Leuchten, Kantenglättung, Farbwiedergabe
   ========================================================================= */
// nur auf Stufe 2: Leuchten über eine Nachbearbeitung; sonst wird direkt in den Bildschirm gezeichnet
let composer = null, bloom = null, bloomStrength = 0.28;
function ensureComposer() {
  if (composer) return;
  composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
  composer.addPass(new RenderPass(scene, camera));
  bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), bloomStrength, 0.55, 0.92);
  composer.addPass(bloom); composer.addPass(new OutputPass());
  composer.setPixelRatio(pixelRatio); composer.setSize(innerWidth, innerHeight);
}
function dropComposer() { if (!composer) return; composer.dispose(); bloom.dispose(); composer = bloom = null; }
function renderFrame(dt) { if (composer) composer.render(dt); else renderer.render(scene, camera); }
// Stufe anwenden: einfache Shader, gröberes Wassergitter und weniger Partikel auf Stufe 0
function applyTier() {
  const low = tier === 0;
  for (const m of [waterMat, skyMat]) { m.defines = m.defines || {}; if (('LOWQ' in m.defines) !== low) { if (low) m.defines.LOWQ = ''; else delete m.defines.LOWQ; m.needsUpdate = true; } }
  const st = low ? 0.75 : 0.5; if (water.userData.st !== st) { water.geometry.dispose(); water.geometry = waterGeometry(st); water.userData.st = st; }
  partCap = low ? 450 : PART_N; partCount = Math.min(partCount, partCap);
  if (tier >= 2) ensureComposer(); else dropComposer();
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(pixelRatio); renderer.setSize(w, h, false);
  if (composer) { composer.setPixelRatio(pixelRatio); composer.setSize(w, h); }
  camera.aspect = w / h; camera.updateProjectionMatrix(); coinTarget = null;
  partMat.uniforms.uScale.value = h * pixelRatio * 1.1;
}
let resizePending = false;
addEventListener('resize', () => { resizePending = true; });

/* =========================================================================
   Welten (Tageszeiten): Farben, Sonne, Licht und Wasser wechseln gemeinsam
   ========================================================================= */
const THEMES = {
  mittag: { name: 'Mittag', zenith: '#2a7fd4', horizon: '#c4e8f5', el: 48, az: 28, sunCol: '#fff2cf', cloud: '#ffffff', glow: 0, deep: '#05486e', shallow: '#1fb8c8', sss: '#5ff0e0', lagoon: '#38e0cf', sand: '#bff3dc',
    hemi: ['#cfeeff', '#1a6f8c', 1.15], sun: ['#fff1d6', 2.4], fill: ['#9fd8ff', 0.9], spec: 1, bloom: 0.28, ground: '#0d5f86', fogFar: 600 },
  abend: { name: 'Abend', zenith: '#2b3a8f', horizon: '#ffb27a', el: 12, az: 156, sunCol: '#ffcf86', cloud: '#ffb4a0', glow: 0.75, deep: '#173b6c', shallow: '#2b7494', sss: '#ff9a62', lagoon: '#47aba8', sand: '#f3c6a0',
    hemi: ['#ffc39a', '#283a6a', 1.05], sun: ['#ffae6a', 2.1], fill: ['#ff9fc4', 1.0], spec: 0.55, bloom: 0.42, ground: '#3a3f6e', fogFar: 520 },
  canyon: { name: 'Canyon', map: 'canyon', zenith: '#4a78c8', horizon: '#ffd7a6', el: 40, az: 35, sunCol: '#ffe4b4', cloud: '#fff3e2', glow: 0.25, deep: '#0d5650', shallow: '#2aae9a', sss: '#86f2d2', lagoon: '#47cdb4', sand: '#d9b48a',
    hemi: ['#ffe2c4', '#8a4a2a', 1.1], sun: ['#ffe2b6', 2.4], fill: ['#ffc4a0', 0.85], spec: 0.8, bloom: 0.3, ground: '#7a3a20', fogFar: 470 },
};
const THEME_KEY = 'surfersSurf3d.world';
// Tagesstrecke: { day, goal, stale } oder null (freie Fahrt). Ein Link ?strecke=… führt direkt dorthin
let course = Track.parseDay(location.search);
let themeId = 'mittag'; try { const t = localStorage.getItem(THEME_KEY); if (THEMES[t] && Shop.themeUnlocked(t)) themeId = t; } catch (e) {}
function applyTheme(id, keep = true) {
  const T = THEMES[id] || THEMES.mittag; themeId = THEMES[id] ? id : 'mittag';
  // Karte wechseln: Inseln, Berge, Delfine und Segelboote gegen Canyon-Wände und Tafelberge tauschen
  MAP = T.map || 'insel'; const can = MAP === 'canyon';
  canyon.visible = can; if (can) placeCanyon(true); waterMat.uniforms.uCanyon.value = can ? 1 : 0;
  for (const o of islands) o.visible = !can; for (const m of mountains) m.visible = !can; for (const m of mesas) m.visible = can; for (const b of boats) b.visible = !can;
  ZENITH.set(T.zenith); HORIZON.set(T.horizon);
  SUN_DIR.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - T.el), THREE.MathUtils.degToRad(T.az));
  const su2 = skyMat.uniforms; su2.uSunCol.value.set(T.sunCol); su2.uCloud.value.set(T.cloud); su2.uGlow.value = T.glow;
  const wu = waterMat.uniforms; wu.uSun.value.copy(SUN_DIR); wu.uZenith.value.set(T.zenith); wu.uHorizon.value.set(T.horizon); wu.uSunCol.value.set(T.sunCol);
  wu.uDeep.value.set(T.deep); wu.uShallow.value.set(T.shallow); wu.uSss.value.set(T.sss); wu.uLagoon.value.set(T.lagoon); wu.uSand.value.set(T.sand); wu.uSpec.value = T.spec;
  scene.fog.color.set(T.horizon); scene.fog.far = T.fogFar;
  hemi.color.set(T.hemi[0]); hemi.groundColor.set(T.hemi[1]); hemi.intensity = T.hemi[2];
  sun.color.set(T.sun[0]); sun.intensity = T.sun[1]; fill.color.set(T.fill[0]); fill.intensity = T.fill[1];
  bloomStrength = T.bloom; if (bloom) bloom.strength = T.bloom; envGround.color.set(T.ground);
  document.body.style.background = T.horizon;
  buildEnv();
  if (keep) try { localStorage.setItem(THEME_KEY, themeId); } catch (e) {}
  syncWorldBtns();
}
function syncWorldBtns() {
  document.querySelectorAll('.wbtn[data-w]').forEach(b => { const lock = !Shop.themeUnlocked(b.dataset.w); b.classList.toggle('on', !course && b.dataset.w === themeId); b.classList.toggle('lock', lock); b.setAttribute('aria-pressed', String(!course && b.dataset.w === themeId));
    b.querySelector('.pr').textContent = lock ? '🔒 ' + (Shop.expedition() ? Shop.expedition().done + '/3' : Shop.worldOf(b.dataset.w).price) : ''; });
  $('dayBtn').classList.toggle('on', !!course); $('dayBtn').setAttribute('aria-pressed', String(!!course));
}

/* =========================================================================
   Spielablauf
   ========================================================================= */
const SUF = SurfSave.TEST ? '.test' : '', BEST_KEY = 'surfersSurf3d.best' + SUF, DAY_KEY = 'surfersSurf3d.tage' + SUF, INTRO_KEY = 'surfersSurf3d.einstieg' + SUF;
const readKey = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const writeKey = (k, v) => { if (!SurfSave.NOSAVE) try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const meters = v => typeof v === 'number' && v > 0 && v < 1e7 ? Math.floor(v) : 0;
let best = meters(readKey(BEST_KEY));
// Rekorde der Tagesstrecken, nur die letzten 30 Tage
const dayBests = {}; for (const [k, v] of Object.entries(readKey(DAY_KEY) || {})) if (Track.isDay(k) && meters(v)) dayBests[k] = meters(v);
const refBest = () => course ? dayBests[course.day] || 0 : best; // Rekord, der für diesen Lauf zählt
let introDone = readKey(INTRO_KEY) === true, practice = false;
let recordShown = false;
let track = null, combo = 0;
let state = 'ready', runCoins = 0, startZ = 0, crashT = 0, shake = 0, hitStop = 0;
const CR = { body: new THREE.Vector3(), vel: new THREE.Vector3(), rot: 0, board: new THREE.Vector3(), bvel: new THREE.Vector3(), brot: new THREE.Vector3() };
const camState = { pos: new THREE.Vector3(0, 3, 7), look: new THREE.Vector3(), fov: 0 };

// Nur Darstellung: Distanzziele, lesbare Aktionshinweise und Sturzfeedback.
// Kein Eingriff in Streckengenerator, Kollision, Ökonomie oder Rekord-Wertung.
const SURF_HINTS = {
  rock: ['Ausweichen', 'Felsen', 'Wechsle früh auf eine freie Spur.'],
  log: ['Springen', 'Treibholz', 'Spring über das Holz oder wähle eine freie Spur.'],
  turtle: ['Springen', 'Schildkröte', 'Spring über sie hinweg oder weiche seitlich aus.'],
  arch: ['Ducken', 'Felsbogen', 'Duck dich vor der Durchfahrt und bleib unten.'],
  boat: ['Ausweichen', 'Motorboot', 'Das Boot kommt dir entgegen. Wechsle früh auf eine freie Spur.'],
  shark: ['Springen', 'Hai', 'Spring über den Hai oder wähle die freie Spur.'],
  buoy: ['Ausweichen', 'Boje', 'Wechsle vor der Boje auf die freie Spur.'],
  jetty: ['Ducken', 'Steg', 'Duck dich rechtzeitig oder nutze eine freie Spur.'],
};
const TOUCH_HOW = { Ausweichen: 'zur Seite wischen', Springen: 'nach oben wischen', Ducken: 'nach unten wischen' };
const KEY_HOW = { Ausweichen: 'Pfeil links oder rechts', Springen: 'Leertaste oder Pfeil hoch', Ducken: 'Pfeil runter' };
const fmtResult = n => Number(n).toLocaleString('de-DE');
function nextDistanceGoal(distance, record) {
  return Math.max(100, (Math.floor(Math.max(0, distance, record) / 100) + 1) * 100);
}
let currentRunGoal = 0;
function updateRunGoal(distance) {
  const target = course && course.goal > distance ? course.goal : nextDistanceGoal(distance, refBest());
  if (target === currentRunGoal) return;
  currentRunGoal = target;
  $('runTarget').querySelector('b').textContent = fmtResult(target) + ' m';
}
function clearHazardHint() { $('hazardHint').hidden = true; }
function updateHazardHint(distance) {
  // Nur Einstiegshilfe in den ersten 200 m jedes Laufs; später bleibt die Strecke ungeblendet.
  if (distance > 200 || state !== 'play' || pw.kite > 0 || pw.grace > 0) { clearHazardHint(); return; }
  let candidate = null, nearest = Infinity;
  for (const o of obstacles) {
    if (o.hit || o.used || !SURF_HINTS[o.type]) continue;
    if (Math.abs(o.x - P.lane * LANE_W) > o.w / 2 + 0.3) continue;
    const ahead = P.z - o.z - o.d / 2;
    const eta = ahead / (P.speed + (o.type === 'boat' ? 5 : 0));
    if (eta < 0.16 || eta > 2.2 || eta >= nearest) continue;
    nearest = eta; candidate = o;
  }
  if (!candidate) { clearHazardHint(); return; }
  const [action, what] = SURF_HINTS[candidate.type], hint = $('hazardHint'), key = MAP + ':' + candidate.type + ':' + (candidate.tut || '');
  if (hint.dataset.key !== key) {
    hint.dataset.key = key; const name = candidate.type === 'arch' && MAP === 'canyon' ? 'Hängebrücke' : what;
    $('hazardAction').textContent = action;
    $('hazardText').textContent = candidate.tut ? (COARSE ? TOUCH_HOW : KEY_HOW)[action] : name;
  }
  hint.hidden = false;
}
function renderRunResult({ dist: distance, prev: previousBest, rec: record }) {
  const world = MAP === 'canyon' ? 'Canyon' : 'Tropeninsel · ' + THEMES[themeId].name, own = refBest(), beat = course && course.goal > 0 && distance > course.goal;
  $('resultWorld').textContent = course ? 'Tagesstrecke ' + dayText(course.day) : world + ' · 3D';
  $('resultBadge').hidden = !(record && distance > 20);
  $('overText').textContent = beat ? 'Ziel geschlagen!' : record && distance > 20 ? 'Starke Welle!' : 'Wipeout!';
  $('resultDist').textContent = fmtResult(distance);
  $('resultBest').textContent = fmtResult(own) + ' m';
  $('resultCoins').textContent = '+' + fmtResult(runCoins);
  $('resultBank').textContent = fmtResult(Shop.save.coins);
  const [, cause, tip] = SURF_HINTS[lastCrash?.type] || ['', 'Nächster Versuch', 'Lies die Welle und plane die nächste Bewegung.'];
  $('resultCause').textContent = (lastCrash?.type === 'arch' && MAP === 'canyon' ? 'Hängebrücke' : cause);
  $('resultTip').textContent = tip;
  const friend = course && course.goal >= distance ? course.goal : 0, chaseRecord = previousBest > 0 && previousBest >= distance;
  $('resultTargetLabel').textContent = friend ? 'Ziel aus dem Link' : chaseRecord ? 'Nächster persönlicher Rekord' : 'Nächstes Streckenziel';
  const displayTarget = friend ? friend + 1 : chaseRecord ? previousBest + 1 : nextDistanceGoal(distance, own);
  $('resultTarget').textContent = fmtResult(displayTarget) + ' m';
  $('resultMeter').setAttribute('aria-valuemax', String(displayTarget));
  $('resultMeter').setAttribute('aria-valuenow', String(Math.min(distance, displayTarget)));
  $('resultFill').style.width = (Math.min(1, distance / displayTarget) * 100) + '%';
  const ex = Shop.expedition(); $('resultExp').hidden = !ex && !unlockedNow;
  if (unlockedNow) $('resultExp').textContent = 'Canyon freigeschaltet! Wähle ihn im Startbildschirm.';
  else if (ex) $('resultExp').textContent = `Expedition Canyon ${ex.done}/3. ${ex.next.t}: ${fmtResult(ex.next.have)}/${fmtResult(ex.next.n)}`;
  $('shareDay').hidden = !course;
}
const dayText = day => `vom ${+day.slice(8)}.${+day.slice(5, 7)}.`;

function reset() {
  for (const o of obstacles) scene.remove(o.mesh, o.foam); obstacles.length = 0; coins.length = 0;
  for (const u of pickups) scene.remove(u.g); pickups.length = 0; pw.magnet = pw.shield = pw.kite = pw.grace = 0;
  Object.assign(P, { lane: 0, x: 0, fromX: 0, toX: 0, laneT: 1, y: 0, vy: 0, air: false, airT: 0, speed: 14, lean: 0, landT: 0, alive: true, trick: null, trickT: 0, tricks: 0, duck: 0, duckBuf: false, jumpBuf: 0, bump: 0, px: 0 });
  trail.length = 0; partCount = 0; sprayCredit = 0;
  kiteEndZ = null; runCoins = 0; banked = 0; combo = 0; result = null; unlockedNow = false; clearFlyers(); startZ = P.z; recordShown = false; $('coins').textContent = '0';
  currentRunGoal = 0; updateRunGoal(0); clearHazardHint();
  surfer.root.rotation.set(0, 0, 0); surfer.root.position.set(0, 0, 0); board.rotation.set(0, 0, 0); board.position.set(0, 0, 0);
}
// eingesammelte Münzen aufs Konto (geteilt mit der 2D-Version)
// Kann jederzeit aufgerufen werden: bucht nur, was seit dem letzten Mal dazukam
let banked = 0, result = null, unlockedNow = false;
function bankCoins() { const n = runCoins - banked; banked = runCoins; Shop.addCoins(n); showBank(); }
/** Lauf abschließen (Sturz oder Abbruch): Rekorde und Münzen genau einmal werten */
function finishRun() {
  if (result) return result;
  const dist = Math.max(0, Math.floor(startZ - P.z)), prev = refBest(), rec = dist > prev;
  if (dist > best) { best = dist; writeKey(BEST_KEY, best); }
  if (course && rec) {
    dayBests[course.day] = dist; for (const k of Object.keys(dayBests).sort().slice(0, -30)) delete dayBests[k];
    writeKey(DAY_KEY, dayBests);
  }
  quest('dist', null, dist); bankCoins(); return result = { dist, prev, rec };
}
/** Fortschritt der Expedition melden (läuft nur in der Tropeninsel, wie in 2D) */
function quest(kind, type, amount) {
  if (MAP !== 'insel') return;
  const r = Shop.questEvent(kind, type, amount); if (!r) return;
  popup('Aufgabe geschafft!', '#b8ffb0'); Sound.fx.record();
  if (r.unlocked) { unlockedNow = true; setTimeout(() => popup('Canyon freigeschaltet!', '#ffe14d'), 900); syncWorldBtns(); }
}
function showBank() { $('bank').textContent = Shop.save.coins.toLocaleString('de-DE'); $('resultBank').textContent = fmtResult(Shop.save.coins); }
function pause() { if (state !== 'play') return; state = 'pause'; clearHazardHint(); bankCoins(); $('pause').hidden = false; }
function resume() { if (state !== 'pause') return; state = 'play'; $('pause').hidden = true; last = performance.now(); canvas.focus(); }
function showBest() {
  const b = refBest(), rec = b > 0 ? `Rekord: ${fmtResult(b)} m` : '';
  $('best').textContent = !course ? rec : [`Strecke ${dayText(course.day)}`, course.goal ? `Schlag ${fmtResult(course.goal)} m` : '', rec].filter(Boolean).join(' · ');
  $('stale').hidden = !(course && course.stale); $('practice').hidden = !introDone || !!course;
}
function start() {
  const first = state === 'ready';
  for (const k in PW) PW[k].dur = course ? Shop.POWERS[k].dur[0] : Shop.powerDur(k); // Tagesstrecke: gleiche Ausrüstung für alle
  reset();
  const seed = course ? Track.daySeed(course.day) : (Math.random() * 2 ** 32) >>> 0;
  track = Track.createTrack({ seed, map: MAP, intro: !course && (practice || !introDone) }); kiteRnd = Track.mulberry(seed + 1); practice = false;
  state = 'play'; camBlendT = first ? 0 : 1; $('start').hidden = true; $('over').hidden = true; $('hud').hidden = false; canvas.focus(); Sound.init(); Sound.fx.start();
}
function moveLane(d) { if (state !== 'play' || !P.alive) return; const nl = clamp(P.lane + d, -1, 1); if (nl === P.lane) { if (P.laneT >= 1) P.bump = 0.18 * d; return; } P.bump = 0; P.lane = nl; P.fromX = P.x; P.toX = nl * LANE_W; P.laneT = 0; Sound.fx.swish();
  for (let i = 0; i < (P.air ? 0 : 14); i++) addPart(P.x - d * 0.2, P.y + 0.1, P.z + rand(-0.4, 0.6), -d * rand(2, 5), rand(1.5, 4), rand(-1, 1) - P.speed * 0.6, rand(0.3, 0.55), rand(0.08, 0.16), '#ffffff'); }
const SPAWN_AHEAD = 150;
function duck() {
  if (state !== 'play' || !P.alive) return;
  if (P.air && pw.kite <= 0) { P.vy = Math.min(P.vy, FAST_FALL); if (P.trick && P.trickT < TRICK_T) combo = 0; P.trick = null; P.duckBuf = true; P.jumpBuf = 0; return; } // in der Luft: schnell runter, dann ducken
  if (P.air) return;
  if (P.duck <= 0) Sound.fx.duck();
  P.duck = DUCK_T;
  for (let i = 0; i < 14; i++) addPart(P.x + rand(-0.5, 0.5), P.y + 0.1, P.z + rand(-0.3, 0.8), rand(-2.5, 2.5), rand(1.5, 3.5), rand(-1, 2) - P.speed * 0.6, rand(0.3, 0.55), rand(0.08, 0.15), '#ffffff');
}
/* Tricks: in der Luft noch einmal springen. Reihenfolge fest (Grab, Shaka, 360), jeder braucht TRICK_T Sekunden.
   Wer zu spät dran ist oder abbricht, verliert die Serie; jeder dritte saubere Trick in Folge bringt TRICK_BONUS Münzen. */
const TRICK_T = 0.45, TRICK_BONUS = 5, TRICKS = ['grab', 'shaka', 'spin'], TRICK_NAME = { grab: 'Grab', shaka: 'Shaka', spin: '360' };
let trickHint = 3; // Hinweis bei den ersten Schanzen, bis ein Trick gelingt
function airLeft() { let y = P.y - waveH(P.x, P.z, 3), vy = P.vy, t = 0; while (t < 2 && y > 0) { vy -= gravAt(vy) / 60; y += vy / 60; t += 1 / 60; } return t; }
function startTrick() { P.trick = TRICKS[(combo + P.tricks) % 3]; P.trickT = 0; P.tricks++; Sound.fx.swish(); }
function landTricks() {
  if (!P.trick) return;
  if (P.trickT < TRICK_T) { combo = 0; popup('Zu spät!', '#ffc9b0'); return; }
  const before = combo; combo += P.tricks; trickHint = 0;
  popup(TRICK_NAME[P.trick] + '!' + (combo > 1 ? ' ×' + combo : ''), '#ffe9b0');
  const bonus = (Math.floor(combo / 3) - Math.floor(before / 3)) * TRICK_BONUS;
  if (bonus) { runCoins += bonus; shownCoins += bonus; $('coins').textContent = shownCoins; popup(`+${bonus} Münzen`, '#ffd23f'); Sound.fx.power(); }
}
function jump(v = JUMP_V) {
  if (state !== 'play' || !P.alive) return;
  if (P.air) { // in der Luft: Trick, kurz vor der Landung stattdessen direkt wieder abspringen
    if (pw.kite <= 0 && airLeft() > 0.25) { if (!P.trick || P.trickT >= TRICK_T) startTrick(); } else P.jumpBuf = 0.2;
    return;
  }
  P.air = true; P.vy = v; P.airT = 0; P.duck = 0; P.duckBuf = false; P.jumpBuf = 0; P.trick = null; P.tricks = 0; Sound.fx.jump();
  for (let i = 0; i < 16; i++) addPart(P.x + rand(-0.4, 0.4), P.y + 0.05, P.z + rand(-0.6, 0.6), rand(-1.5, 1.5), rand(2, 5), rand(-1, 1) - P.speed * 0.6, rand(0.3, 0.6), rand(0.08, 0.16), '#ffffff'); }
function launch(o) {
  o.used = true; jump(RAMP_V); popup(trickHint-- > 0 ? 'Nochmal springen!' : 'Schanze!', '#ffe9b0'); camKickV += 2;
}
function land() { if (state === 'play') landTricks(); P.air = false; P.vy = 0; P.landT = 0.34; P.trick = null; camKickV -= 1.6; Sound.fx.land();
  for (let i = 0; i < 30; i++) { const a = rand(TAU); addPart(P.x + Math.cos(a) * 0.5, P.y + 0.05, P.z + Math.sin(a) * 0.9, Math.cos(a) * rand(1, 3.5), rand(1.5, 4), Math.sin(a) * rand(1, 3) - P.speed * 0.6, rand(0.3, 0.6), rand(0.09, 0.18), '#ffffff'); }
  if (P.jumpBuf > 0 && state === 'play') { P.jumpBuf = 0; jump(); return; }
  if (P.duckBuf) { P.duckBuf = false; P.duck = DUCK_T * 0.85; Sound.fx.duck(); } }
let sprayCredit = 0;
let camKick = 0, camKickV = 0, coinStreak = 0, lastCoinT = -9, camBlendT = 0;

/* ---------- Strecke: track.js liefert die Reihen, hier werden sie aufgebaut ---------- */
function spawnRow({ d, items }) {
  const z = startZ - d;
  if (kiteEndZ !== null && z > kiteEndZ - 12) return; // unter dem Drachenflug: Münzen liegen schon in der Luft
  for (const i of items) {
    if (i.t === 'coin') addCoin(i.lane * LANE_W, i.y, startZ - i.d);
    else if (i.t === 'pow') addPickup(i.type, i.lane, startZ - i.d);
    else addObstacle(i.type, i.lane, startZ - i.d, { ph: i.ph, tut: i.tut });
  }
}
function collide() {
  const wy = waveH(P.x, P.z, 3), above = P.y - wy;
  for (const o of obstacles) {
    if (o.hit || o.used || time - o.born < 0.3) continue;
    if (Math.abs(o.z - P.z) > o.d / 2 + 0.55) continue;
    if (Math.abs(o.x - P.x) > o.w / 2 + 0.3) continue;
    if (o.ramp) { if (!P.air && pw.kite <= 0) launch(o); continue; }
    if (pw.kite > 0 || pw.grace > 0) continue;
    if (above > o.h * (o.jump ? 0.7 : 1)) { if (o.jump && !o.did) { o.did = true; quest('jump', o.type, 1); } continue; } // drübergesprungen
    if (o.duck && P.duck > 0 && !P.air) { if (!o.did) { o.did = true; quest('duck', o.type, 1); } continue; }              // drunter geduckt
    if (pw.shield > 0) { popShield(o); return; }
    o.hit = true; crash(o); return;
  }
  for (const c of coins) if (!c.taken && Math.abs(c.z - P.z) < 0.9 && Math.abs(c.x - P.x) < 1.0 && Math.abs(c.y - (P.y + 0.9)) < 1.3) takeCoin(c);
}
let lastCrash = null;
function crash(o) {
  lastCrash = o; clearHazardHint(); P.alive = false; state = 'crash'; combo = 0; finishRun(); crashT = 0; shake = 0.9; hitStop = 0.12; Sound.fx.crash();
  CR.body.set(0, 0, 0); if (o.type === 'rock') CR.vel.set((Math.random() < 0.5 ? -1 : 1) * rand(1.5, 2.5), 5.5, 3.5); else CR.vel.set(rand(-1, 1), 5.5, -P.speed * 0.25); CR.rot = 0; CR.wet = false;
  CR.board.set(0, 0, 0); CR.bvel.set(rand(-2, 2), 7.5, -P.speed * 0.2); CR.brot.set(rand(-6, 6), rand(-4, 4), rand(8, 12));
  for (let i = 0; i < 60; i++) addPart(P.x + rand(-0.8, 0.8), P.y + rand(0, 1.2), P.z + rand(-0.6, 0.4), rand(-4, 4), rand(2, 7), rand(-6, 1), rand(0.6, 1.1), rand(0.1, 0.24), '#ffffff');
  if (o.type === 'rock') for (let i = 0; i < 14; i++) addPart(o.x + rand(-0.6, 0.6), rand(0.5, 2), o.z + 0.5, rand(-3, 3), rand(2, 5), rand(0, 3), 1, rand(0.12, 0.22), MAP === 'canyon' ? '#c25a34' : '#6f7a8a');
}
function update(dt) {
  time += dt;
  const play = state === 'play';
  if (play) P.speed = speedAt(startZ - P.z);
  Sound.wind(play ? clamp((P.speed - 12) / 30, 0, 0.45) : 0.04);
  if (state === 'ready') { P.speed = 12; P.x = Math.sin(time * 0.5) * 1.2; P.lean = Math.cos(time * 0.5) * 0.35; }
  if (state !== 'crash') {
    P.z -= P.speed * dt;
    if (state === 'play') {
      if (P.laneT < 1) { P.laneT = Math.min(1, P.laneT + dt / LANE_T); const e = 1 - Math.pow(1 - P.laneT, 3); P.x = lerp(P.fromX, P.toX, e); }
      // gegen den Rand gewischt: kurzes Anstoßen statt gar keiner Reaktion
      if (P.bump) { const b = P.bump; P.bump = Math.abs(b) < 0.01 ? 0 : b - Math.sign(b) * Math.min(Math.abs(b), dt * 1.5); P.x = P.lane * LANE_W + Math.sin(Math.abs(P.bump) / 0.18 * Math.PI) * Math.sign(b) * 0.25; }
      const vx = (P.x - (P.px ?? P.x)) / Math.max(dt, 1e-4); P.lean = damp(P.lean, clamp(vx / 16, -1, 1), 14, dt);
      P.jumpBuf = Math.max(0, (P.jumpBuf || 0) - dt);
    }
    P.px = P.x;
    const wy = waveH(P.x, P.z) + 0.06;
    if (pw.kite > 0 && state === 'play') { P.air = true; P.vy = 0; P.airT += dt; P.y = damp(P.y, wy + 5.4, 2.4, dt); }
    else if (P.air) { P.airT += dt; P.vy -= gravAt(P.vy) * dt; P.y += P.vy * dt; if (P.trick) P.trickT += dt; if (P.y <= wy && P.vy < 0) { P.y = wy; land(); } }
    else P.y = damp(P.y, wy, 30, dt);
    P.landT = Math.max(0, P.landT - dt); P.duck = Math.max(downHeld && !P.air && state === 'play' && P.duck > 0 ? 0.2 : 0, P.duck - dt);
    // Gischt an den Kanten des Bretts
    if (!P.air) {
      // Emission pro Sekunde, nicht pro Bild: auch bei 30/120 Hz dieselbe Gischt.
      const carve = Math.abs(P.lean), rate = (55 + P.speed * 3 + carve * 100) * (tier === 0 ? .68 : 1);
      sprayCredit += Math.min(dt, .05) * rate;
      const n = Math.floor(sprayCredit); sprayCredit -= n;
      for (let i = 0; i < n; i++) {
        const sd = carve > .18 && rand() < .72 ? -Math.sign(P.lean) : (rand() < .5 ? -1 : 1);
        const fan = 1 + carve * .65;
        addPart(P.x + sd * rand(.22,.43), P.y + .07, P.z + rand(.15,.80),
          sd * rand(.7,2.4) * fan, rand(.7,2.8) * fan, rand(1.2,3.8),
          rand(.26,.55), rand(.035,.1), sprayCol());
      }
    } else { sprayCredit = 0;
    }
    if (play) {
      collide();
      const dist = Math.floor(startZ - P.z); $('dist').textContent = dist + ' m';
      while (track.nextD < startZ - P.z + SPAWN_AHEAD) spawnRow(track.next());
      quest('dist', null, dist); if (!introDone && dist > 160) { introDone = true; writeKey(INTRO_KEY, true); }
      updateRunGoal(dist); updateHazardHint(dist);
      if (!recordShown && refBest() > 50 && dist > refBest()) { recordShown = true; popup('Neuer Rekord!', '#b8ffb0'); Sound.fx.record(); }
    }
  } else {
    crashT += dt;
    CR.vel.y -= 18 * dt; CR.body.addScaledVector(CR.vel, dt); const surf = waveH(P.x + CR.body.x, P.z + CR.body.z) - 0.55 - P.y; if (CR.body.y < surf) { if (!CR.wet) { CR.wet = true; for (let i = 0; i < 40; i++) { const a = rand(TAU); addPart(P.x + CR.body.x + Math.cos(a) * 0.4, P.y + CR.body.y + 0.5, P.z + CR.body.z + Math.sin(a) * 0.4, Math.cos(a) * rand(1, 4), rand(2, 6), Math.sin(a) * rand(1, 4), rand(0.5, 1), rand(0.1, 0.22), '#ffffff'); } } CR.body.y = surf; CR.vel.set(CR.vel.x * 0.9, 0, CR.vel.z * 0.9); CR.rot = damp(CR.rot, Math.PI * 0.5, 4, dt); } else CR.rot += dt * 7;
    CR.bvel.y -= 18 * dt; CR.board.addScaledVector(CR.bvel, dt); if (CR.board.y + P.y < waveH(P.x + CR.board.x, P.z + CR.board.z) - P.y * 0) { CR.bvel.set(CR.bvel.x * 0.5, Math.abs(CR.bvel.y) * 0.25, CR.bvel.z * 0.5); CR.brot.multiplyScalar(0.6); }
    board.rotation.x += CR.brot.x * dt; board.rotation.y += CR.brot.y * dt; board.rotation.z += CR.brot.z * dt;
    if (crashT > 1.3 && $('over').hidden) {
      renderRunResult(finishRun());
      clearHazardHint();
      $('over').hidden = false; $('hud').hidden = true; showBest();
      $('again').focus({ preventScroll: true });
    }
  }
  // Hindernisse treiben auf den Wellen, tauchen weit vorn sanft auf und verschwinden hinter der Kamera
  for (let i = obstacles.length - 1; i >= 0; i--) { const o = obstacles[i]; if (o.z > P.z + 15) { scene.remove(o.mesh, o.foam); obstacles.splice(i, 1); continue; }
    if (o.type === 'arch' || o.type === 'jetty') o.mesh.visible = o.z < P.z + 0.9; // hinter dem Surfer ausblenden, sonst verdeckt er die Sicht
    if (o.type === 'boat') { // fährt los, wenn der Surfer nah ist
      o.z = o.z0 - Track.boatShift(P.z - o.z0);
      if (!o.moving && P.z - o.z0 < Track.BOAT_START && play) { o.moving = true; Sound.fx.horn(); }
      if (o.moving && state !== 'crash') { if (Math.random() < 0.7) { const sd = Math.random() < 0.5 ? -1 : 1; addPart(o.x + sd * 0.7, 0.2, o.z + 2.2, sd * rand(1, 3), rand(1, 3), rand(2, 5), rand(0.4, 0.7), rand(0.12, 0.22), '#ffffff'); } }
      if (o.arm) o.arm.rotation.z = -0.6 + Math.sin(time * 9 + o.ph) * 0.5;
      if (o.flag) o.flag.rotation.x = Math.sin(time * 12 + o.ph) * 0.25;
    }
    if (o.type === 'shark') { const a = Track.sharkPhase(P.z - o.z0, o.ph); o.x = o.cx + Math.sin(a) * Track.SHARK_SWING; o.mesh.scale.x = Math.cos(a) > 0 ? -1 : 1; if (Math.random() < 0.4) addPart(o.x, 0.1, o.z, rand(-1, 1), rand(0.5, 1.5), rand(-0.5, 0.5), 0.4, rand(0.08, 0.14), '#ffffff'); }
    const h = waveH(o.x, o.z, 3), e = smooth01((time - o.born) / 0.5), grow = Math.max(0.01, easeOutBack(e));
    const ty = o.type, baseY = ty === 'log' ? h + 0.12 : ty === 'turtle' ? h - 0.05 : ty === 'arch' ? 0 : ty === 'boat' ? h * 0.8 : ty === 'shark' ? h : ty === 'buoy' ? h * 0.9 - 0.15 : ty === 'jetty' ? h * 0.5 : ty === 'ramp' ? h * 0.7 : h * 0.4 - 0.25;
    o.mesh.position.set(o.x, baseY - (1 - e) * 1.5, o.z);
    if (o.type === 'shark') o.mesh.scale.set(Math.sign(o.mesh.scale.x) * grow, grow, grow); else o.mesh.scale.setScalar(grow);
    if (o.type === 'arch' && MAP === 'canyon') { o.mesh.rotation.x = Math.sin(time * 1.4 + o.ph) * 0.035; o.mesh.position.y += Math.sin(time * 2.1 + o.ph) * 0.05; }
    if (o.type === 'turtle') { for (const f of o.mesh.userData.fl) f.piv.rotation.z = Math.sin(time * 3 + o.ph + (f.big ? 0 : 1.5)) * (f.big ? 0.5 : 0.3) * f.sx; o.mesh.rotation.y = Math.sin(time * 0.7 + o.ph) * 0.25; o.z = o.z0 - Track.turtleShift(P.z - o.z0); }
    if (o.type === 'log' || o.type === 'buoy' || o.type === 'boat' || o.type === 'ramp') { waveN(o.x, o.z); const k = o.type === 'buoy' ? 1.6 : o.type === 'log' ? 0.8 : 0.4; o.mesh.rotation.z = _n.x * -k; o.mesh.rotation.x = _n.z * k + (o.type === 'buoy' ? Math.sin(time * 1.7 + o.ph) * 0.06 : 0); }
    if (!o.foam.isGroup) { const fs = o.foam.userData.s; o.foam.scale.set(fs[0] * e, 1, fs[1] * e); }
    o.foam.position.set(o.x, h + 0.05, o.z); o.foam.rotation.y = o.type === 'boat' || o.type === 'ramp' || o.type === 'jetty' ? 0 : time * 0.3 + o.ph; }
  lampMat.emissiveIntensity = Math.sin(time * 4) > 0.3 ? 2.2 : 0.4;
  for (let i = coins.length - 1; i >= 0; i--) { const c = coins[i];
    if (c.taken) { c.t += dt; if (c.t >= COIN_POP) { coinFly(coinPopPos(c, _v3)); coins.splice(i, 1); } }
    else if (c.z > P.z + 2) coins.splice(i, 1); } // verpasste Münzen nicht an der Kamera vorbeiblitzen lassen
  for (const isl of islands) if (isl.position.z > P.z + 40) { isl.position.z -= islands.length * 38; isl.position.x = isl.userData.side * rand(16, 30); isl.rotation.y = rand(TAU); }
  islands.forEach((isl, i) => waterMat.uniforms.uIsl.value[i].set(isl.position.x, isl.position.z, MAP === 'insel' ? isl.userData.r * 0.97 : -1, 0));
  updatePowers(dt); updatePopups(dt); updateFlyers(dt); updateDolphins(dt); updateGulls(dt); updateBoats(); updateMountains(); updateCanyon(dt);
  updateParts(dt);
}

/* ---------- Zeichnen ---------- */
function syncScene(dt) {
  // Spieler auf der Welle: Position, Neigung nach Wellennormale, Schräglage in der Kurve
  player.position.set(P.x, P.y, P.z);
  if (state !== 'crash') {
    waveN(P.x, P.z);
    const tgtPitch = Math.atan2(-_n.z, _n.y) * 0.8, tgtRoll = Math.atan2(_n.x, _n.y) * 0.8 - P.lean * 0.35;
    player.rotation.x = damp(player.rotation.x, P.air ? -0.12 + Math.min(0.3, P.vy * 0.02) : tgtPitch, 8, dt);
    player.rotation.z = damp(player.rotation.z, P.air ? 0 : tgtRoll, 8, dt);
    let spin = 0; if (P.trick === 'spin' && P.air) spin = smooth01(P.trickT / TRICK_T) * TAU;
    player.rotation.y = -P.lean * 0.25 + spin;
    pose(time, dt);
  } else {
    surfer.root.position.copy(CR.body); board.position.copy(CR.board); pose(time, dt); // Sturz: surfer.js dreht und bewegt ihn
    player.rotation.set(0, 0, 0);
  }
  shieldMesh.visible = pw.shield > 0 && state === 'play' && (pw.shield > 2 || Math.floor(time * 8) % 2 === 0);
  if (shieldMesh.visible) { shieldMesh.position.set(P.x, P.y + 1.05, P.z); const w = Math.sin(time * 5) * 0.03; shieldMesh.scale.set(1 + w, 1 - w, 1 + w); }
  kite.visible = pw.kite > 0 && state === 'play' && (pw.kite > 1.2 || Math.floor(time * 8) % 2 === 0);
  if (kite.visible) {
    kite.position.set(P.x + Math.sin(time * 0.9) * 0.4, P.y + 3.6, P.z - 1.2); kite.rotation.set(-0.25, 0, Math.sin(time * 1.3) * 0.1);
    const la = kite.userData.lines.geometry.attributes.position, hl = surfer.handWorld('L', _v1), hr = surfer.handWorld('R', _v2);
    la.setXYZ(0, hl.x, hl.y, hl.z); la.setXYZ(1, kite.position.x - 1.5, kite.position.y + 0.2, kite.position.z); la.setXYZ(2, hr.x, hr.y, hr.z); la.setXYZ(3, kite.position.x + 1.5, kite.position.y + 0.2, kite.position.z); la.needsUpdate = true;
  }
  kite.userData.lines.visible = kite.visible;
  const hAir = Math.max(0, P.y - waveH(P.x, P.z, 3));
  waterMat.uniforms.uWake.value.set(P.x, P.z, state === 'crash' ? 0 : clamp(1 - hAir * .45, 0, 1), P.lean);
  // Münzen: drehen sich und wippen leicht; eingesammelte hüpfen hoch, wachsen kurz und verschwinden im Lichtblitz
  let n = 0, nf = 0; coinTime.value = time;
  for (const c of coins) {
    if (c.taken) {
      const k = Math.min(1, c.t / COIN_POP);
      coinPopPos(c, _p); _q.setFromAxisAngle(UP, c.a0 + c.t * 28);
      _s.setScalar(k < 0.35 ? lerp(1, 1.35, smooth01(k / 0.35)) : 1.35 * (1 - smooth01((k - 0.35) / 0.65)) + 0.01);
      const f = coinFlashes[nf++ % coinFlashes.length]; f.visible = true; f.position.copy(_p); f.position.z += 0.05;
      f.scale.setScalar(lerp(0.7, 2.4, 1 - Math.pow(1 - k, 2))); f.material.rotation = k * 1.2 + c.a0; f.material.opacity = Math.pow(1 - k, 1.4) * 0.9;
    } else {
      const g = easeOutBack(smooth01((time - c.born) / 0.45));
      _p.set(c.x, c.y + Math.sin(time * 2.6 + c.z * 0.45) * 0.07, c.z); _q.setFromAxisAngle(UP, time * 3 + c.z * 0.3); _s.setScalar(Math.max(0.01, g));
    }
    _m4.compose(_p, _q, _s); coinMesh.setMatrixAt(n++, _m4);
  }
  for (let i = nf; i < coinFlashes.length; i++) coinFlashes[i].visible = false;
  coinMesh.count = coinOutline.count = n; coinMesh.instanceMatrix.needsUpdate = true; _s.set(1, 1, 1);
  updateBuoys(); updateWake(); updateWind(dt);
  // Wasser und ferne Kulisse folgen der Kamera
  water.position.set(Math.round(P.x / 0.5) * 0.5, 0, Math.round(P.z / 0.5) * 0.5);
  waterMat.uniforms.uTime.value = time; skyMat.uniforms.uTime.value = time;
  // Kamera: hinter dem Surfer, federt bei der Landung, weitet sich mit Tempo
  camKickV += (-170 * camKick - 15 * camKickV) * Math.min(dt, 1 / 30); camKick += camKickV * Math.min(dt, 1 / 30);
  // hoch und weiter hinten, Blick weit nach vorn: alle drei Spuren und kommende Hindernisse gut sichtbar.
  // Hochformat (Handy): noch höher, weiter weg und breiter, damit die äußeren Spuren im Bild bleiben
  const ka = clamp((camera.aspect - 0.5) / 0.8, 0, 1);
  const back = lerp(8.6, 6.5, ka), up = lerp(5.7, 4.35, ka), follow = lerp(0.3, 0.45, ka), ahead = lerp(11, 9, ka);
  const flying = pw.kite > 0 && state === 'play', tx = state === 'crash' ? P.x : P.x * follow, ty = flying ? P.y + 2.4 + camKick : (state === 'crash' ? P.y : Math.max(P.y, 0)) * 0.3 + up + camKick, tz = P.z + back;
  camState.pos.x = damp(camState.pos.x, tx, 7, dt); camState.pos.y = damp(camState.pos.y, ty, 5, dt); camState.zOff = damp(camState.zOff || 0, flying ? 1.5 : 0, 3, dt); camState.pos.z = tz + camState.zOff;
  camState.look.set(camState.pos.x * 0.5 + P.x * 0.25, flying ? P.y + 0.2 : (state === 'crash' ? P.y : Math.max(P.y, 0)) * 0.25 + 0.3, P.z - ahead);
  camera.position.copy(camState.pos);
  // Startbildschirm: Kamera kreist langsam um den Surfer, beim Start weicher Übergang in die Verfolgerkamera
  if (state === 'ready' || camBlendT < 1) {
    if (state !== 'ready') camBlendT = Math.min(1, camBlendT + dt / 1.3);
    const e = state === 'ready' ? 0 : smooth01(camBlendT), a = REDUCED.matches ? .6 : .6 + Math.sin(time*.12)*.38, R = camera.aspect < .8 ? 7.8 : 6.5;
    _v3.set(P.x + Math.sin(a) * R, P.y + 2.3, P.z + Math.cos(a) * R);
    camera.position.lerpVectors(_v3, camState.pos, e);
    // Querformat: Platz links für das Menü, Surfer rechts im echten Panorama.
    const menuOffset = camera.aspect > 1.25 ? -1.65 : 0;
    camState.look.lerpVectors(_v2.set(P.x + menuOffset, P.y + (camera.aspect < .8 ? 2.15 : 1.5), P.z - 1.4), camState.look, e);
  }
  if (shake > 0 && !REDUCED.matches) { camera.position.x += (Math.sin(time * 61) + Math.sin(time * 37)) * shake * 0.08; camera.position.y += (Math.sin(time * 53) + Math.sin(time * 29)) * shake * 0.08; }
  camera.lookAt(camState.look);
  camState.roll = damp(camState.roll || 0, state === 'play' && !REDUCED.matches ? -P.lean * 0.065 : 0, 6, dt); camera.rotateZ(camState.roll);
  if (window.surf3d && surf3d.camOverride) { const o = surf3d.camOverride, l = surf3d.lookOverride; camera.position.set(P.x + o[0], P.y + o[1], P.z + o[2]);
    if (surf3d.lookAtGull) camera.lookAt(gulls[0].m.position); else if (l) camera.lookAt(P.x + l[0], l[1], P.z + l[2]); else camera.lookAt(P.x, P.y + 1.0, P.z); }
  const fovT = lerp(76, 58, ka) + (REDUCED.matches ? 0 : clamp((P.speed - 14) / 16, 0, 1) * 7);
  camState.fov = damp(camState.fov || fovT, fovT, 2, dt);
  if (Math.abs(camera.fov - camState.fov) > 0.01) { camera.fov = camState.fov; camera.updateProjectionMatrix(); }
  sky.position.copy(camera.position); waterMat.uniforms.uCam.value.copy(camera.position);
  sun.target.position.copy(player.position); sun.position.copy(player.position).addScaledVector(SUN_DIR, 60);
  fill.target.position.copy(player.position); fill.position.copy(player.position).add(_v1.set(-4, 6, 12));
}

/* ---------- Schleife: geglättete Bildzeit, Qualität passt sich an ---------- */
let last = performance.now(), dtS = 1 / 60, acc = 0, frames = 0, sumSq = 0, goodFor = 0, drops = 0;
const startLevel = qLevel;
function setLevel(l) { qLevel = l; [tier, pixelRatio] = LADDER[l]; applyTier(); resize(); }
// Bildrate halten: erst das Leuchten weg, dann Auflösung, dann einfachere Shader. Wird VOR dem Zeichnen geändert –
// eine Größenänderung nach dem Zeichnen leert die Leinwand (sonst blitzt der Seitenhintergrund durch).
function adaptQuality(dtRaw) {
  if (TEST || QUERY.has('q') || state !== 'play') { acc = frames = sumSq = 0; return; }
  acc += dtRaw; frames++; sumSq += dtRaw * dtRaw;
  if (acc < 1.5) return;
  const mean = acc / frames, sd = Math.sqrt(Math.max(0, sumSq / frames - mean * mean)), fps = 1 / mean;
  acc = frames = sumSq = 0;
  const capped30 = fps > 27 && fps < 33 && sd < 0.0025; // fest auf 30 Bilder begrenzt (Stromsparmodus): nicht unnötig verschlechtern
  if (fps < 50 && qLevel > 0 && !(capped30 && qLevel <= levelFor(1, 1))) { setLevel(qLevel - 1); drops++; goodFor = 0; }
  else if (fps > 58 && qLevel < startLevel && drops < 3 && ++goodFor > 6) { setLevel(qLevel + 1); goodFor = 0; }
}
function frame(now) {
  requestAnimationFrame(frame);
  const raw = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  // kleine Schwankungen im Bildtakt glätten – sonst zittert die Welt, obwohl alles flüssig läuft
  dtS += (raw - dtS) * (Math.abs(raw - dtS) > 0.012 ? 0.5 : 0.15);
  const dtReal = dtS;
  if (resizePending) { resizePending = false; resize(); }
  if (state === 'pause') { renderFrame(dtReal); return; }
  adaptQuality(raw);
  if (hitStop > 0) hitStop -= dtReal; else if (!(window.surf3d && surf3d.freeze)) update(dtReal);
  shake = Math.max(0, shake - dtReal * 1.8);
  syncScene(dtReal);
  renderFrame(dtReal);
}

/* ---------- Eingaben ---------- */
addEventListener('keydown', e => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (!$('shop').hidden) { if (k === 'escape') { Shop.closeShop(); e.preventDefault(); } return; }
  if ((k === 'escape' || k === 'p') && (state === 'play' || state === 'pause')) { state === 'play' ? pause() : resume(); e.preventDefault(); return; }
  if (state === 'pause') { if (k === ' ' || k === 'enter') { resume(); e.preventDefault(); } return; }
  if (state !== 'play' && (k === ' ' || k === 'enter') && (state === 'ready' || !$('over').hidden)) {
    // Tastatur-Fokus auf einem Button/Link: dessen native Aktion auslösen, nicht blind neu starten.
    if (e.target instanceof Element && e.target.closest('button, a')) return;
    start(); e.preventDefault(); return;
  }
  if (k === 'arrowleft' || k === 'a') moveLane(-1);
  else if (k === 'arrowright' || k === 'd') moveLane(1);
  else if (k === 'arrowup' || k === 'w' || k === ' ') jump();
  else if (k === 'arrowdown' || k === 's') { downHeld = true; duck(); }
  else return;
  e.preventDefault();
});
// Runter gedrückt halten: bleibt geduckt
let downHeld = false;
addEventListener('keyup', e => { const k = e.key.toLowerCase(); if (k === 'arrowdown' || k === 's') downHeld = false; });
addEventListener('blur', () => { downHeld = false; });
// Wischen reagiert sofort, sobald der Finger weit genug gewandert ist – nicht erst beim Loslassen.
// Ohne Absetzen kann man weiterwischen (z. B. erst zur Seite, dann hoch).
let touch = null;
// Pro Berührung höchstens ein Spurwechsel je Richtung: ein langer Wisch landet in der mittleren Spur,
// nicht gleich auf der anderen Seite. Zurückwischen (Richtung wechseln) geht ohne Absetzen.
const swipeTh = () => clamp(Math.min(innerWidth, innerHeight) * 0.05, 18, 44);
canvas.addEventListener('pointerdown', e => {
  touch = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), acted: false, lastH: 0, lastV: 0 };
  try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
});
canvas.addEventListener('pointermove', e => {
  if (!touch || e.pointerId !== touch.id) return;
  const dx = e.clientX - touch.x, dy = e.clientY - touch.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < swipeTh()) return;
  if (Math.abs(dx) > Math.abs(dy) * 0.9) { const d = dx > 0 ? 1 : -1; if (d !== touch.lastH) { moveLane(d); touch.lastH = d; touch.lastV = 0; touch.acted = true; } }
  else { const d = dy < 0 ? -1 : 1; if (d !== touch.lastV) { if (d < 0) jump(); else duck(); touch.lastV = d; touch.lastH = 0; touch.acted = true; } }
  touch.x = e.clientX; touch.y = e.clientY;
});
const endTouch = (e, tap) => {
  if (!touch || e.pointerId !== touch.id) return;
  if (tap && !touch.acted && performance.now() - touch.t < 300) jump(); // kurzes Tippen springt
  touch = null;
};
canvas.addEventListener('pointerup', e => endTouch(e, true));
canvas.addEventListener('pointercancel', e => endTouch(e, false));
$('go').addEventListener('click', start);
// Auswahl im Startbildschirm: Welt oder Tagesstrecke. Danach liegt der Fokus auf „Los!“, damit Leertaste und Enter starten
function freeRide(id) { course = null; applyTheme(id); showBest(); $('go').focus({ preventScroll: true }); }
$('dayBtn').addEventListener('click', e => { e.stopPropagation(); course = { day: Track.dayOf(new Date()), goal: 0, stale: false }; applyTheme(Track.dayTheme(course.day), false); showBest(); $('go').focus({ preventScroll: true }); });
$('practice').addEventListener('click', e => { e.stopPropagation(); practice = true; start(); });
async function shareDay() {
  const b = refBest(), text = `Ich habe auf der Tagesstrecke ${dayText(course.day)} in Surfers Surf ${fmtResult(b)} m geschafft. Schaffst du mehr?`, url = Track.dayLink(location.href, course.day, b);
  if (navigator.share && COARSE) { try { await navigator.share({ title: 'Surfers Surf', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(text + '\n' + url); Shop.toast('Link kopiert. Schick ihn deinen Freunden!'); } catch (e) { prompt('Link zum Kopieren:', url); }
}
$('shareDay').addEventListener('click', e => { e.stopPropagation(); Sound.fx.click(); shareDay(); });
document.querySelectorAll('.wbtn[data-w]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); if (Shop.themeUnlocked(b.dataset.w)) freeRide(b.dataset.w); else { Sound.init(); Shop.openShop('worlds'); } }));
// Shop: Brett/Welt sofort am Surfer im Hintergrund zeigen
Shop.initShop({ sound: Sound.fx, icons: ICON_URL, theme: () => course ? '' : themeId, selectTheme: freeRide, onClose: () => { const b = $('over').hidden ? $('go') : $('again'); b.focus({ preventScroll: true }); }, onChange: () => { applyBoard(); showBank(); syncWorldBtns(); if (!Shop.themeUnlocked(themeId) && state === 'ready') applyTheme('mittag'); } });
$('shopBtn').addEventListener('click', e => { e.stopPropagation(); Sound.init(); Sound.fx.click(); Shop.openShop(); });
$('overShop').addEventListener('click', e => { e.stopPropagation(); Sound.fx.click(); Shop.openShop(); });
showBank();
if (course) applyTheme(Track.dayTheme(course.day), false); else applyTheme(themeId);
$('pauseBtn').addEventListener('click', e => { e.stopPropagation(); pause(); });
$('resume').addEventListener('click', resume);
function returnToStart() {
  finishRun();
  $('pause').hidden = true; $('over').hidden = true; state = 'ready';
  reset(); $('hud').hidden = true; $('start').hidden = false; camBlendT = 0;
  showBest(); $('go').focus({ preventScroll: true });
}
$('quit').addEventListener('click', returnToStart);
$('overMenu').addEventListener('click', returnToStart);
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
addEventListener('pagehide', bankCoins); // Seite mitten im Lauf geschlossen: Münzen sind trotzdem auf dem Konto
addEventListener('pageshow', e => { if (e.persisted) { Shop.pull(); showBank(); } });
showBest();
const sndBtn = $('snd'), syncSnd = () => { sndBtn.className = 'snd ' + (Sound.isOn() ? 'on' : 'off'); };
sndBtn.addEventListener('click', e => { e.stopPropagation(); Sound.toggle(); syncSnd(); canvas.focus(); }); syncSnd();
// Meeresrauschen schon im Startbildschirm, sobald der Browser Ton erlaubt (erste Berührung/Taste)
const wakeAudio = () => { Sound.init(); removeEventListener('pointerdown', wakeAudio); removeEventListener('keydown', wakeAudio); };
addEventListener('pointerdown', wakeAudio); addEventListener('keydown', wakeAudio);
$('again').addEventListener('click', start);
// Shader und Texturen aller Hindernisse schon jetzt vorbereiten – sonst hakt es, wenn ein Boot oder Steg zum ersten Mal auftaucht
function warmUp() {
  const tmp = new THREE.Scene();
  for (const k in OBS_MESH) tmp.add(OBS_MESH[k]());
  tmp.add(new THREE.Mesh(foamGeo, foamMat));
  for (const k in ICONS) { const g = new THREE.Group(); g.add(new THREE.Mesh(new THREE.SphereGeometry(0.62, 8, 6), bubbleMat), new THREE.Sprite(new THREE.SpriteMaterial({ map: ICONS[k], transparent: true, depthWrite: false }))); tmp.add(g); }
  renderer.setRenderTarget(composer ? composer.renderTarget1 : null);
  try { renderer.compile(scene, camera); renderer.compile(tmp, camera, scene); } catch (e) {}
  renderer.setRenderTarget(null);
  const tex = new Set();
  for (const root of [scene, tmp]) root.traverse(o => { if (o.material) for (const m of [].concat(o.material)) for (const k of ['map', 'gradientMap', 'alphaMap']) if (m[k]) tex.add(m[k]); });
  for (const t of tex) { if (t !== toonRamp && !t.isDataTexture) { t.anisotropy = MAX_ANISO; t.needsUpdate = true; } renderer.initTexture(t); } // scharf auch flach von der Seite gesehen
}
applyTier();
resize();
warmUp();
requestAnimationFrame(t => { last = t; frame(t); });
// Testzugang für automatische Bildprüfung
window.surf3d = { P, get state() { return state; }, get time() { return time; }, get startZ() { return startZ; }, get runCoins() { return runCoins; }, get lastCrash() { return lastCrash; }, obstacles, coins, step: dt => { update(dt); syncScene(dt); }, duck, start, jump, moveLane, addObstacle, setDpr: v => { pixelRatio = v; resize(); }, get bloom() { return bloom; }, renderer, scene, sky, water, get composer() { return composer; }, get quality() { return { tier, pixelRatio, level: qLevel, gpu: GPU_NAME }; }, setLevel, wakeGeo, trail, CR, surfer, board, player, camera, dolphins, gulls, boats, pw, addPickup, activate, applyTheme, Shop, applyBoard, get course() { return course; }, get combo() { return combo; }, get track() { return track; }, collected: () => ({ runCoins, banked }) };
