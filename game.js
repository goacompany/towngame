import * as THREE from 'three';
import FLOWER from './flowermodel.js';
import POT from './pepmodel.js';
import SFX from './sfx.js';

{
const $ = id => document.getElementById(id);
const isTouch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
if (!isTouch) document.body.classList.add('desk');
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- renderer / scene ----------
const canvas = $('c');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }); }
catch (e) { window.gameFail?.('gl'); throw e; } // no 3D on this device: say so instead of loading forever
{ // the graphics driver gave up mid-game: it usually comes back by itself, if not offer a reload
  let lostT = 0;
  canvas.addEventListener('webglcontextlost', () => { clearTimeout(lostT); lostT = setTimeout(() => window.gameFail?.('lost'), 4000); });
  canvas.addEventListener('webglcontextrestored', () => { clearTimeout(lostT); window.gameFail?.(null); });
}
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.6 : 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false; // redrawn every other frame, see frame()
renderer.shadowMap.type = isTouch ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const FOG = 0xcfe6f8;
scene.fog = new THREE.Fog(FOG, 120, 640);
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 900);

// sky dome
{
  const g = new THREE.SphereGeometry(800, 32, 16);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(0x4f9fe8) }, bot: { value: new THREE.Color(0xd6ecfb) } },
    vertexShader: 'varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform vec3 top,bot;varying vec3 p;void main(){float h=clamp(normalize(p).y*1.6,0.,1.);gl_FragColor=vec4(mix(bot,top,pow(h,.7)),1.);}'
  });
  const sky = new THREE.Mesh(g, m); sky.renderOrder = -1; scene.add(sky);
  scene.userData.sky = sky;
}

scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb38a, 1.9));
const sun = new THREE.DirectionalLight(0xfff3df, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
let SC = 42;
Object.assign(sun.shadow.camera, { left: -SC, right: SC, top: SC, bottom: -SC, near: 1, far: 220 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.4;
scene.add(sun, sun.target);
const SUN_OFF = new THREE.Vector3(50, 90, 35);
const SUN_D = SUN_OFF.clone().normalize(), SUN_R = new THREE.Vector3(0, 1, 0).cross(SUN_D).normalize(), SUN_U = SUN_D.clone().cross(SUN_R);

// ---------- helpers ----------
const mats = new Map();
const mat = (c, extra) => {
  const k = c + (extra ? JSON.stringify(extra) : '');
  if (!mats.has(k)) mats.set(k, new THREE.MeshLambertMaterial({ color: c, ...extra }));
  return mats.get(k);
};
const boxG = new THREE.BoxGeometry(1, 1, 1);
function box(w, h, d, color, x, y, z, parent = scene, shadow = true) {
  const m = new THREE.Mesh(boxG, typeof color === 'object' ? color : mat(color));
  m.scale.set(w, h, d); m.position.set(x, y, z);
  m.castShadow = shadow; m.receiveShadow = true;
  parent.add(m); return m;
}
function cyl(rt, rb, h, color, x, y, z, parent = scene, seg = 12) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), typeof color === 'object' ? color : mat(color));
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
}
function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  return t;
}

const colliders = [];   // {x0,x1,z0,z1}
const camBlockers = [];
// collider extras: hf(z, x) = height that varies along it, pr = how close the player may get, ghost = only stops bodies
// (pee hits the real shape instead, and nobody lands on it)
const addCol = (cx, cz, w, d, h = 12) => colliders.push({ x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2, h });
const footprints = [];
const overlaps = (cx, cz, w, d, pad = 0) => colliders.concat(footprints).some(c =>
  cx + w / 2 + pad > c.x0 && cx - w / 2 - pad < c.x1 && cz + d / 2 + pad > c.z0 && cz - d / 2 - pad < c.z1);

// ---------- island shapes ----------
function roundRect(h, r) {
  const s = new THREE.Shape();
  s.moveTo(-h + r, -h); s.lineTo(h - r, -h); s.quadraticCurveTo(h, -h, h, -h + r); s.lineTo(h, h - r); s.quadraticCurveTo(h, h, h - r, h);
  s.lineTo(-h + r, h); s.quadraticCurveTo(-h, h, -h, h - r); s.lineTo(-h, -h + r); s.quadraticCurveTo(-h, -h, -h + r, -h); return s;
}
// a flat-topped slab whose sides slope outwards and down (the bevel makes the slope)
function slab(h, r, depth, slopeH, slopeW, holeMargin = -1) {
  const shape = roundRect(h, r);
  // pool holes (in shape space y is -z, so flip)
  const holes = POOLS.filter(q => !q.bath || holeMargin < 5);
  if (holeMargin >= 5) { const b = POOLS.filter(q => q.bath); holes.push({ x0: Math.min(...b.map(q => q.x0)), x1: Math.max(...b.map(q => q.x1)), z0: Math.min(...b.map(q => q.z0)), z1: Math.max(...b.map(q => q.z1)) }); }
  if (holeMargin >= 0) for (const q of holes) {
    const m = holeMargin, hp = new THREE.Path();
    hp.moveTo(q.x0 - m, -(q.z0 - m)); hp.lineTo(q.x0 - m, -(q.z1 + m)); hp.lineTo(q.x1 + m, -(q.z1 + m)); hp.lineTo(q.x1 + m, -(q.z0 - m)); hp.closePath();
    shape.holes.push(hp);
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: slopeH, bevelSize: slopeW, bevelSegments: 2, curveSegments: 6 });
  g.rotateX(-Math.PI / 2); g.translate(0, slopeH, 0); return g;
}
// distance outside the island's sandy edge (negative inside)
const shoreDist = (x, z, h = BEACH, r = 44) => { const qx = Math.abs(x) - h + r, qz = Math.abs(z) - h + r; return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - r; };

// ---------- town layout ----------
const ROADS = [-150, -90, -30, 30, 90, 150];  // road centers on both axes
const RW = 12;            // road width
const EXT = 180;          // town half size
const BOUND = 176;        // villagers stay in town
const PBOUND = 207;       // the player can walk out onto the beach
const ISL = 194, BEACH = 210; // grass and sand half sizes
// two town blocks kept free of ordinary houses: the village chief's place and the festival square
const CHIEF = { x: -60, z: 60 }, FEST = { x: 60, z: -60 };
// the bathhouse 골든탕: out on the west side, two blocks from the fountain
const BATH = { x: -120, z: 0 };
const inBlock = (b, x, z, m = 24) => Math.abs(x - b.x) < m && Math.abs(z - b.z) < m;
// the water park fills three blocks on the east side (the two cross streets stop at its fence)
const WP = { x0: 99.2, x1: 140.8, z0: -80.8, z1: 80.8, cut: [96, 144], gate: 30 };
const inWP = (x, z, pad = 0) => x > WP.x0 - pad && x < WP.x1 + pad && z > WP.z0 - pad && z < WP.z1 + pad;
const special = (x, z, m = 24) => inBlock(CHIEF, x, z, m) || inBlock(FEST, x, z, m) || inBlock(BATH, x, z, m) || inWP(x, z, m - 20);
// pools: sunk into the ground (the island has holes cut for them)
const POOLS = [
  { x0: 104, x1: 136, z0: -42, z1: 4, floor: -3.2, water: -0.35, kind: 'main' },
  { x0: 104, x1: 124, z0: 44, z1: 62, floor: -1.3, water: -0.3, kind: 'kids' },
  // the bathhouse tubs: 온탕, 열탕, 냉탕 (sunk into the bath hall floor)
  // two men's baths side by side (a wall down the middle at x = -60), each with its own 온탕 / 열탕 / 냉탕
  { x0: -138, x1: -127, z0: -17, z1: -9.5, floor: -2.2, water: -0.35, kind: 'bath', bath: '온탕' },
  { x0: -128, x1: -124, z0: -5, z1: -0.5, floor: -2.2, water: -0.35, kind: 'bath', bath: '열탕' },
  { x0: -138, x1: -132, z0: -5, z1: -0.5, floor: -2.2, water: -0.35, kind: 'bath', bath: '냉탕' },
  { x0: -113, x1: -102, z0: -17, z1: -9.5, floor: -2.2, water: -0.35, kind: 'bath', bath: '온탕' },
  { x0: -116, x1: -112, z0: -5, z1: -0.5, floor: -2.2, water: -0.35, kind: 'bath', bath: '열탕' },
  { x0: -108, x1: -102, z0: -5, z1: -0.5, floor: -2.2, water: -0.35, kind: 'bath', bath: '냉탕' },
];
const GROUND_TOP = Math.max(0.35, ...POOLS.map(q => q.floor + 0.05)); // groundAt never returns more than this
const poolAt = (x, z) => POOLS.find(q => x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1) || null;
// roads that stop at the park: the cross streets z = ±30 between x 96 and 144
const roadCut = (axis, r) => axis === 'z' && Math.abs(r) === 30 ? [WP.cut] : [];

// ground
{
  // grass plateau with a soft edge, sitting on a sandy beach that slopes into the sea
  // (a slab's top is at depth + 2 * slope height)
  const grass = new THREE.Mesh(slab(ISL, 26, 1, 0.15, 0.8, 1.4), mat(0x9ad46e)); grass.position.y = -(1 + 0.3); grass.receiveShadow = true; scene.add(grass);
  const sand = new THREE.Mesh(slab(BEACH, 44, 2, 2.2, 11, 13), mat(0xf1dca6)); sand.position.y = -0.06 - (2 + 4.4); sand.receiveShadow = true; scene.add(sand);
  const park = box(47.9, 0.06, 47.9, 0x86cc5c, 0, 0.03, 0, scene, false);
  park.castShadow = false;
}

const asphalt = mat(0x50555e), walk = mat(0xd8d2c8), curb = mat(0xb9b3a8);
const isRoadAt = t => ROADS.some(r => Math.abs(t - r) < RW / 2);
const groundAt = (x, z) => shoreDist(x, z) > 2.5 ? -0.6 : poolAt(x, z) ? poolAt(x, z).floor : inWP(x, z) ? 0.06 : ROADS.some(r => (Math.abs(Math.abs(x - r) - 7.6) < 1.6 && !isRoadAt(z)) || (Math.abs(Math.abs(z - r) - 7.6) < 1.6 && !isRoadAt(x))) ? 0.3 : 0;
// segments along a road that are not inside a crossing road
function freeSegments(from, to, gap, extra = []) {
  const cuts = ROADS.map(r => [r - gap, r + gap]).concat(extra).sort((a, b) => a[0] - b[0]);
  const segs = []; let s = from;
  for (const [a, b] of cuts) { if (a > s) segs.push([s, a]); s = Math.max(s, b); }
  if (s < to) segs.push([s, to]);
  return segs;
}
for (const r of ROADS) {
  for (const axis of ['x', 'z']) {
    // asphalt
    const len = EXT * 2 + 20;
    const cut = roadCut(axis, r);
    if (axis === 'x') box(RW, 0.1, len, asphalt, r, 0.05, 0, scene, false);
    else if (!cut.length) box(len, 0.1, RW, asphalt, 0, 0.051, r, scene, false);
    else for (const [a, b] of [[-len / 2, cut[0][0]], [cut[0][1], len / 2]]) box(b - a, 0.1, RW, asphalt, (a + b) / 2, 0.051, r, scene, false);
    // sidewalks + dashed center line
    for (const [a, b] of freeSegments(-EXT - 10, EXT + 10, RW / 2, cut.map(([a, b]) => [a - RW / 2 - 3.2, b + RW / 2 + 3.2]))) {
      const L = b - a, m = (a + b) / 2;
      for (const side of [-1, 1]) {
        const o = r + side * (RW / 2 + 1.6);
        if (axis === 'x') { box(3.2, 0.3, L, walk, o, 0.15, m, scene, false); box(0.3, 0.32, L - 0.06, curb, r + side * RW / 2, 0.16, m, scene, false); }
        else { box(L, 0.3, 3.2, walk, m, 0.15, o, scene, false); box(L - 0.06, 0.32, 0.3, curb, m, 0.16, r + side * RW / 2, scene, false); }
      }
      for (let t = a + 2; t < b - 2; t += 6) {
        if (axis === 'x') box(0.35, 0.02, 3, 0xffd23f, r, 0.11, t + 1.5, scene, false);
        else box(3, 0.02, 0.35, 0xffd23f, t + 1.5, 0.11, r, scene, false);
      }
    }
    // crosswalks next to each crossing
    for (const c of ROADS) for (const s of [-1, 1]) {
      const at = c + s * (RW / 2 + 2);
      if (roadCut(axis, r).some(([a, b]) => at > a && at < b)) continue;
      for (let k = -5; k <= 5; k += 2) {
        if (axis === 'x') box(1, 0.02, 3, 0xf4f4f4, r + k, 0.115, at, scene, false);
        else box(3, 0.02, 1, 0xf4f4f4, at, 0.115, r + k, scene, false);
      }
    }
  }
}
// intersection patches so two road layers don't z-fight
for (const x of ROADS) for (const z of ROADS) box(RW, 0.1, RW, asphalt, x, 0.06, z, scene, false);

const leafG = new THREE.IcosahedronGeometry(1, 1);
// ---------- houses ----------
const WALLS = [0xf7c6d9, 0xffd77a, 0xbfe0fb, 0xc9efc6, 0xf6b2a2, 0xfff0c2, 0xd9c8f4, 0xffffff];
const ROOFS = [0xc4524c, 0x5a6fb0, 0x7d5a4b, 0x4f8a6e, 0x8e5aa8, 0xd9853b];
const windowFrame = mat(0xffffff), glass = mat(0x9fd3f2, { emissive: 0x15324a }), doorM = [mat(0x8a5a3c), mat(0xc0392b), mat(0x3d6fb5), mat(0x2f7d5b)];
const ringG = new THREE.TorusGeometry(1, 0.22, 8, 20), discG = new THREE.CircleGeometry(1, 20);

const FLOORS = [0xc8955f, 0xb07a4a, 0xd9b48a, 0x9c6b43], BLANKETS = [0xff8fb1, 0x6fa8ff, 0x7fd18b, 0xffc93c, 0xb07cff], SOFAS = [0x5a6fb0, 0xc4524c, 0x4f8a6e, 0x8e5aa8, 0xe0a040];
const houseRooms = [];
const PAPERS = [0xfff4e0, 0xe6f2ff, 0xffe8f0, 0xe9f7e2, 0xf3ecff].map(c => mat(c, { emissive: new THREE.Color(c).multiplyScalar(0.35) }));
function makeHouse(cx, cz, rotY, opt = {}) {
  const w = opt.w ?? rand(12.5, 15), d = opt.d ?? rand(11, 12.5), hgt = opt.hgt ?? rand(8, 9), rh = opt.rh ?? rand(4.5, 5.5);
  const swap = Math.abs(Math.sin(rotY)) > 0.5;
  if (overlaps(cx, cz, (swap ? d : w) + 1, (swap ? w : d) + 1, 0.5)) return null;
  const g = new THREE.Group();
  const cs = Math.cos(rotY), sn = Math.sin(rotY);
  // collider given in house-local coordinates
  const colL = (lx, lz, lw, ld, h) => addCol(cx + lx * cs + lz * sn, cz - lx * sn + lz * cs, swap ? ld : lw, swap ? lw : ld, h);
  const wallM = mat(opt.wall ?? pick(WALLS)), roofM = mat(opt.roof ?? pick(ROOFS));
  const T = 0.4, fz = d / 2;
  const DW = 3.8, DH = 5.8;
  const dx = opt.dx ?? pick([-1, 0, 1]) * (w / 2 - 3.1);
  // walls with a doorway in the front
  box(w, hgt, T, wallM, 0, hgt / 2, -fz + T / 2, g); colL(0, -fz + T / 2, w, T);
  for (const s2 of [-1, 1]) { box(T, hgt, d, wallM, s2 * (w / 2 - T / 2), hgt / 2, 0, g); colL(s2 * (w / 2 - T / 2), 0, T, d); }
  const l0 = -w / 2, l1 = dx - DW / 2, r0 = dx + DW / 2, r1 = w / 2;
  box(l1 - l0, hgt, T, wallM, (l0 + l1) / 2, hgt / 2, fz - T / 2, g); colL((l0 + l1) / 2, fz - T / 2, l1 - l0, T);
  box(r1 - r0, hgt, T, wallM, (r0 + r1) / 2, hgt / 2, fz - T / 2, g); colL((r0 + r1) / 2, fz - T / 2, r1 - r0, T);
  box(DW, hgt - DH, T, wallM, dx, DH + (hgt - DH) / 2, fz - T / 2, g);
  // wallpaper on the inside so rooms stay bright whichever way the sun is
  { const pm = pick(PAPERS), ph = hgt - 0.3, py = ph / 2, e = T + 0.03;
    box(w - 2 * e, ph, 0.04, pm, 0, py, -fz + e, g, false);
    for (const s2 of [-1, 1]) box(0.04, ph, d - 2 * e, pm, s2 * (w / 2 - e), py, 0, g, false);
    box(l1 - l0 - e, ph, 0.04, pm, (l0 + e + l1) / 2, py, fz - e, g, false);
    box(r1 - r0 - e, ph, 0.04, pm, (r0 + r1 - e) / 2, py, fz - e, g, false);
    box(DW, ph - DH, 0.04, pm, dx, DH + (ph - DH) / 2, fz - e, g, false);
    box(w - 2 * e, 0.5, 0.1, 0xffffff, 0, 0.3, -fz + e, g, false); }
  // door frame and the door standing open inwards
  box(DW + 0.5, 0.35, T + 0.2, windowFrame, dx, DH + 0.1, fz - T / 2, g, false);
  for (const s2 of [-1, 1]) box(0.25, DH, T + 0.2, windowFrame, dx + s2 * (DW / 2 + 0.05), DH / 2, fz - T / 2, g, false);
  const hinge = new THREE.Group(); hinge.position.set(dx - DW / 2 + 0.15, 0, fz - T); hinge.rotation.y = 1.35; g.add(hinge);
  box(DW - 0.3, DH - 0.2, 0.2, pick(doorM), (DW - 0.3) / 2, (DH - 0.2) / 2, 0, hinge);
  box(0.3, 0.3, 0.3, 0xffd23f, DW - 0.8, DH * 0.45, 0.15, hinge, false);
  box(DW + 0.6, 0.35, 1.6, 0xcfc8bd, dx, 0.17, fz + 0.8, g);
  // floor, ceiling and the closed gable
  box(w - T * 2, 0.14, d - T * 2, pick(FLOORS), 0, 0.07, 0, g, false);
  box(w - T * 2, 0.3, d - T * 2, mat(0xfaf6ef, { emissive: 0xb8b4ac }), 0, hgt - 0.15, 0, g);
  const tri = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, rh)]);
  const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: d, bevelEnabled: false }), wallM);
  gable.position.set(0, hgt, -fz); gable.castShadow = true; g.add(gable);
  // roof
  const slope = Math.atan2(rh, w / 2), sl = Math.hypot(w / 2, rh) + 1.2;
  for (const s2 of [-1, 1]) {
    const r = box(sl, 0.55, d + 1.6, roofM, s2 * (w / 4 + 0.15), hgt + rh / 2 + 0.25, 0, g);
    r.rotation.z = -s2 * slope;
  }
  box(0.7, 0.7, d + 1.7, roofM, 0, hgt + rh + 0.3, 0, g);
  if (Math.random() < 0.75 && !opt.noChimney) {
    const cxo = rand(0.2, 0.4) * w * (Math.random() < 0.5 ? -1 : 1), czo = rand(-d / 4, d / 4);
    box(1.4, rh + 2.5, 1.4, 0xa0533c, cxo, hgt + rh / 2 + 1.2, czo, g);
    box(1.8, 0.5, 1.8, 0x7a3c2b, cxo, hgt + rh + 2.4, czo, g);
  }
  // windows
  for (const x of [-w / 2 + 2.4, w / 2 - 2.4]) if (Math.abs(x - dx) > 3.8) addWindow(g, x, hgt * 0.55, fz, false);
  for (const x of [-w / 4, w / 4]) addWindow(g, x, hgt * 0.55, -fz, false, true);
  for (const s2 of [-1, 1]) { const wg = new THREE.Group(); wg.rotation.y = s2 * Math.PI / 2; g.add(wg); addWindow(wg, 0, hgt * 0.55, w / 2); }
  const ring = new THREE.Mesh(ringG, windowFrame); ring.scale.setScalar(0.9); ring.position.set(0, hgt + rh * 0.38, fz + 0.05); g.add(ring);
  const disc = new THREE.Mesh(discG, glass); disc.scale.setScalar(0.85); disc.position.set(0, hgt + rh * 0.38, fz + 0.02); g.add(disc);
  box(2.4, 0.12, 6, 0xd9d0c0, dx, 0.07, fz + 4.6, g, false);

  // ---- furniture ----
  const ix = w / 2 - T, iz = d / 2 - T, s1 = Math.random() < 0.5 ? -1 : 1;
  const wood = 0x8a5a3c;
  // bed in a back corner
  { const bx = s1 * (ix - 1.8), bz = -iz + 2.7;
    box(3.4, 0.9, 5.2, wood, bx, 0.45, bz, g); box(3.2, 0.5, 5, 0xffffff, bx, 1.1, bz, g);
    box(3.28, 0.32, 3.2, pick(BLANKETS), bx, 1.32, bz + 0.85, g); box(2.4, 0.45, 1, 0xffffff, bx, 1.55, bz - 1.9, g);
    box(3.4, 2.2, 0.3, wood, bx, 1.1, -iz + 0.15, g);
    colL(bx, bz, 3.4, 5.2, 2.2); }
  // TV + sofa on the other side
  { const tx = -s1 * (ix - 2.2);
    box(3.2, 1.2, 1, wood, tx, 0.6, -iz + 0.55, g); box(2.8, 1.7, 0.2, 0x15171c, tx, 2.2, -iz + 0.55, g);
    box(2.5, 1.4, 0.05, mat(0x3a7bd5, { emissive: 0x1d4f8f }), tx, 2.2, -iz + 0.67, g, false);
    colL(tx, -iz + 0.55, 3.2, 1, 3.1);
    const sz = -iz + 4.4, sc = pick(SOFAS);
    box(3.8, 1, 1.5, sc, tx, 0.5, sz, g); box(3.8, 1.5, 0.45, sc, tx, 1.25, sz + 0.55, g);
    for (const a2 of [-1, 1]) box(0.45, 1.3, 1.5, sc, tx + a2 * 1.9, 0.65, sz, g);
    colL(tx, sz, 4.2, 1.6, 2);
    box(3.6, 0.04, 2.4, pick(BLANKETS), tx, 0.16, -iz + 2.45, g, false); }
  // table + chairs near the front, away from the door
  { const side = dx === 0 ? s1 : -Math.sign(dx), tx = side * (ix - 2.3), tz = iz - 2.5;
    box(2.4, 0.2, 2.4, 0xd9a066, tx, 1.9, tz, g); box(0.3, 1.8, 0.3, wood, tx, 0.9, tz, g);
    for (const o of [-1, 1]) { box(1, 0.15, 1, wood, tx + o * 1.7, 1.1, tz, g); box(0.15, 1.3, 1, wood, tx + o * 2.15, 1.7, tz, g); for (const q of [-0.4, 0.4]) box(0.12, 1.1, 0.12, wood, tx + o * 1.7 + q, 0.55, tz + q, g, false); }
    box(0.5, 0.5, 0.5, 0xff6b8b, tx, 2.25, tz, g, false);
    colL(tx, tz, 4.6, 2.6, 2.4); }
  // bookshelf on a side wall, plant, picture, ceiling light
  { const bz = Math.max(0.6, -iz + 6.6), bx = -s1 * (ix - 0.5), tableHere = dx !== 0 && Math.sign(dx) === s1; // clear of the sofa, and no shelf where it would run into the table
    if (Math.random() < 0.8 && !(tableHere && bz + 1.35 > iz - 3.8)) {
      box(1, 4.4, 2.6, wood, bx, 2.2, bz, g);
      for (let k = 0; k < 3; k++) for (let j = 0; j < 4; j++) box(0.7, 0.9, 0.35, pick(BLANKETS), bx + s1 * 0.05, 0.9 + k * 1.3, bz - 0.9 + j * 0.6, g, false);
      colL(bx, bz, 1, 2.6, 4.4);
    }
    box(0.9, 0.9, 0.9, 0xb5651d, s1 * (ix - 0.6), 0.45, iz - 0.6, g);
    const pl = new THREE.Mesh(leafG, mat(0x4aa23f, { flatShading: true })); pl.scale.setScalar(0.9); pl.position.set(s1 * (ix - 0.6), 1.6, iz - 0.6); g.add(pl);
    box(0.1, 1.6, 2.2, 0xffffff, s1 * (ix - 0.1), hgt * 0.55, 0.5, g, false);
    box(0.1, 1.3, 1.9, pick(SOFAS), s1 * (ix - 0.14), hgt * 0.55, 0.5, g, false);
    box(1.6, 0.25, 1.6, mat(0xfff6c8, { emissive: 0xfff0a0 }), 0, hgt - 0.4, 0, g, false);
  }

  g.position.set(cx, 0, cz); g.rotation.y = rotY; scene.add(g);
  g.traverse(o => { if (o.isMesh) { camBlockers.push(o); o.receiveShadow = false; } });
  footprints.push({ x0: cx - (swap ? d : w) / 2, x1: cx + (swap ? d : w) / 2, z0: cz - (swap ? w : d) / 2, z1: cz + (swap ? w : d) / 2, top: hgt + rh + 0.6 });
  houseRooms.push({ ceil: hgt - 0.3, x0: cx - (swap ? d : w) / 2 + 0.5, x1: cx + (swap ? d : w) / 2 - 0.5, z0: cz - (swap ? w : d) / 2 + 0.5, z1: cz + (swap ? w : d) / 2 - 0.5,
    door: [cx + dx * cs + (fz + 3) * sn, cz - dx * sn + (fz + 3) * cs], face: rotY + Math.PI });
  return g;
}
function addWindow(g, x, y, z, wide, back) {
  const s = back ? -1 : 1, ww = wide ? 3.2 : 2.2;
  box(ww + 0.5, 2.9, 0.3, windowFrame, x, y, z + s * 0.12, g, false);
  const gl = box(ww, 2.36, 0.1, glass, x, y, z + s * 0.3, g, false); gl.castShadow = false;
  box(0.18, 2.4, 0.12, windowFrame, x, y, z + s * 0.36, g, false);
  box(ww + 0.9, 0.3, 0.7, windowFrame, x, y - 1.55, z + s * 0.35, g, false);
}

// place houses facing the roads, on the outer side of each road
const HOUSE_OFF = 17.5;
const housePlots = [];
for (const r of ROADS) for (const side of [1, -1]) {
  const o = r + side * HOUSE_OFF;
  if (Math.abs(o) > EXT - 7) continue;
  for (const [a, b] of freeSegments(-EXT + 8, EXT - 8, RW / 2 + 7)) {
    const n = Math.floor((b - a) / 16);
    for (let k = 0; k < n; k++) {
      const t = a + (b - a) / n * (k + 0.5);
      if (Math.abs(o) < 27 && Math.abs(t) < 27) continue;   // the park
      if (!special(o, t)) housePlots.push([o, t, side > 0 ? -Math.PI / 2 : Math.PI / 2]);  // along road x=r
      if (!special(t, o)) housePlots.push([t, o, side > 0 ? Math.PI : 0]);               // along road z=r
    }
  }
}
for (const [x, z, ry] of housePlots) {
  makeHouse(x, z, ry);
}

// ---------- trees, lamps, poles ----------
const leafMs = [mat(0x5fb548, { flatShading: true }), mat(0x4aa23f, { flatShading: true }), mat(0x77c457, { flatShading: true })];
// nothing gets planted in the way of a front door: how far (x, z) has to move sideways to leave the doorway clear, or null
function doorstep(x, z) {
  for (const r of houseRooms) {
    if (r.bath) continue;
    const ox = -Math.sin(r.face), oz = -Math.cos(r.face), dx = x - r.door[0], dz = z - r.door[1], out = dx * ox + dz * oz, lat = dx * oz - dz * ox;
    if (out > -3.5 && out < 6 && Math.abs(lat) < 3) { const m = (lat < 0 ? -3 : 3) - lat; return [oz * m, -ox * m]; }
  }
  return null;
}
function tree(x, z, s = 1) {
  if (doorstep(x, z)) return;
  if (overlaps(x, z, 2.5 * s, 2.5 * s, 0.3)) return;
  const g = new THREE.Group();
  cyl(0.45 * s, 0.6 * s, 4 * s, 0x8b5e3c, 0, 2 * s, 0, g, 8);
  const lm = pick(leafMs);
  [[0, 5.5, 0, 2.6], [1.4, 4.7, 0.4, 1.8], [-1.3, 4.9, -0.3, 1.9], [0.2, 6.8, 0.2, 1.7]].forEach(([a, b, c, r]) => {
    const l = new THREE.Mesh(leafG, lm); l.position.set(a * s, b * s, c * s); l.scale.setScalar(r * s);
    l.rotation.set(rand(0, 3), rand(0, 3), 0); l.castShadow = true; g.add(l);
  });
  g.position.set(x, 0, z); scene.add(g);
  addCol(x, z, 1.4 * s, 1.4 * s);
}
const lampHeads = [];
function lamp(x, z, rot) {
  const mv = doorstep(x, z); if (mv) { x += mv[0]; z += mv[1]; }
  const g = new THREE.Group();
  cyl(0.18, 0.25, 9, 0x2f3540, 0, 4.5, 0, g, 8);
  box(0.25, 0.25, 2.2, 0x2f3540, 0, 9, 1, g);
  const head = box(1, 0.5, 1.4, 0x2f3540, 0, 8.8, 2, g);
  box(0.8, 0.1, 1.1, mat(0xfff6c8, { emissive: 0xfff0a0 }), 0, 8.52, 2, g, false);
  g.position.set(x, 0, z); g.rotation.y = rot; scene.add(g);
  lampHeads.push(head);
  addCol(x, z, 0.6, 0.6);
}
const wireM = new THREE.LineBasicMaterial({ color: 0x2a2a2a });
const wirePts = [];
function utilityLine(points) {
  const tops = [];
  for (let [x, z, rot] of points) {
    const mv = doorstep(x, z); if (mv) { x += mv[0]; z += mv[1]; }
    const g = new THREE.Group();
    cyl(0.32, 0.4, 13, 0x6b4a33, 0, 6.5, 0, g, 8);
    box(4, 0.3, 0.3, 0x6b4a33, 0, 12, 0, g);
    box(0.7, 1.2, 0.7, 0x9aa0a6, 0.7, 10.5, 0.3, g);
    g.position.set(x, 0, z); g.rotation.y = rot; scene.add(g);
    addCol(x, z, 0.8, 0.8);
    tops.push([x, z, rot]);
  }
  for (let i = 0; i < tops.length - 1; i++) for (const o of [-1.7, 0, 1.7]) {
    const [x0, z0, r0] = tops[i], [x1, z1] = tops[i + 1];
    const ox = Math.cos(r0) * o, oz = -Math.sin(r0) * o;
    const at = t => new THREE.Vector3(x0 + (x1 - x0) * t + ox, 12.2 - Math.sin(t * Math.PI) * 1.3, z0 + (z1 - z0) * t + oz);
    for (let k = 0; k < 12; k++) wirePts.push(at(k / 12), at((k + 1) / 12));
  }
}
for (const r of ROADS) for (const axis of ['x', 'z']) {
  // poles and lamps along each road (none along the cross streets inside the water park)
  const extra = roadCut(axis, r).map(([a, b]) => [a - 4, b + 4]);
  for (const [a, b] of freeSegments(-EXT + 2, EXT - 2, RW / 2 + 3.5, extra)) {
    const pts = [];
    for (let t = a + 2; t <= b - 1; t += 16) pts.push(axis === 'x' ? [r - Math.sign(r) * (RW / 2 + 2.8), t, 0] : [t, r - Math.sign(r) * (RW / 2 + 2.8), Math.PI / 2]);
    utilityLine(pts);
    for (let t = a + 9; t <= b - 2; t += 16) {
      const o = r + Math.sign(r) * (RW / 2 + 2.8);
      if (axis === 'x') lamp(o, t, Math.sign(r) > 0 ? -Math.PI / 2 : Math.PI / 2);
      else lamp(t, o, Math.sign(r) > 0 ? Math.PI : 0);
    }
  }
}
scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(wirePts), wireM));
// traffic lights at each crossing corner
const trafficLights = [], lampG = new THREE.CircleGeometry(0.38, 16);
const lamps = new THREE.InstancedMesh(lampG, new THREE.MeshBasicMaterial(), ROADS.length * ROADS.length * 3); let lampN = 0;
lamps.userData.dyn = true; lamps.frustumCulled = false; scene.add(lamps);
for (const x of ROADS) for (const z of ROADS) {
  const px = x + Math.sign(x) * (RW / 2 + 1.2), pz = z - Math.sign(z) * (RW / 2 + 1.2);
  const g = new THREE.Group();
  cyl(0.22, 0.25, 7, 0x2f3540, 0, 3.5, 0, g, 8);
  box(1.2, 3.2, 1, 0x1f242c, 0, 7.6, 0, g);
  g.position.set(px, 0, pz); g.rotation.y = Math.atan2(-Math.sign(x), -Math.sign(z)) ; scene.add(g);
  addCol(px, pz, 0.6, 0.6);
  g.updateMatrixWorld();
  const lm = new THREE.Matrix4();
  for (let i = 0; i < 3; i++) lamps.setMatrixAt(lampN + i, lm.makeTranslation(0, 8.6 - i, 0.52).premultiply(g.matrixWorld));
  trafficLights.push({ i0: lampN, on: -1, off: (x > 0) === (z > 0) ? 0 : 5 }); lampN += 3;
}

// trees in the yards between houses and at the back
for (const r of ROADS) {
  for (let t = -EXT + 8; t <= EXT - 8; t += 9) {
    if (isRoadAt(t)) continue;
    for (const side of [-1, 1]) {
      const o = r + side * (RW / 2 + 5.3);
      if (Math.abs(o) < 24 && Math.abs(t) < 24) continue;
      if (Math.random() < 0.45 && !special(o, t, 21)) { tree(o, t + rand(-1, 1), rand(0.8, 1.1)); }
      if (Math.random() < 0.45 && !special(t, o, 21)) { tree(t + rand(-1, 1), o, rand(0.8, 1.1)); }
    }
  }
}
for (let i = 0; i < 210; i++) {
  const e = rand(EXT - 14, EXT - 4) * (Math.random() < 0.5 ? -1 : 1), t = rand(-EXT + 4, EXT - 4);
  if (Math.random() < 0.5) tree(e, t, rand(0.9, 1.4)); else tree(t, e, rand(0.9, 1.4));
}


// ---------- signs (redrawn once the web font has loaded) ----------
const SIGN_FONT = '"Black Han Sans", Jua, sans-serif';
const signs = [];
function signTex(text, w, h, bg, fg, opts = {}) {
  const draw = (x) => {
    x.clearRect(0, 0, w, h);
    x.fillStyle = bg; x.fillRect(0, 0, w, h);
    if (opts.border) { x.strokeStyle = opts.border; x.lineWidth = h * 0.08; x.strokeRect(h * 0.06, h * 0.06, w - h * 0.12, h - h * 0.12); }
    x.fillStyle = fg; x.textAlign = 'center'; x.textBaseline = 'middle';
    let fs = h * (opts.size ?? 0.58); x.font = `${fs}px ${SIGN_FONT}`;
    while (x.measureText(text).width > w * 0.88 && fs > 8) { fs -= 2; x.font = `${fs}px ${SIGN_FONT}`; }
    if (opts.shadow) { x.fillStyle = opts.shadow; x.fillText(text, w / 2 + fs * 0.05, h / 2 + fs * 0.07); x.fillStyle = fg; }
    x.fillText(text, w / 2, h / 2 + fs * 0.04);
  };
  const t = canvasTex(w, h, draw); signs.push([t, draw]); return t;
}
document.fonts && document.fonts.ready.then(() => { for (const [t, draw] of signs) { draw(t.image.getContext('2d')); t.needsUpdate = true; } });
function signBoard(text, w, h, x, y, z, ry, bg, fg, opts, parent = scene) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ map: signTex(text, Math.round(256 * w / h), 256, bg, fg, opts), side: THREE.DoubleSide }));
  m.position.set(x, y, z); m.rotation.y = ry; parent.add(m); return m;
}

// ---------- the village chief's house ----------
let chiefFlag = null;
{
  const { x: X, z: Z } = CHIEF;
  // a big two-tone house set back behind a walled yard, front door facing the road to the south (-z)
  makeHouse(X, Z + 8, Math.PI, { w: 21, d: 14, hgt: 10, rh: 6.5, wall: 0xfff3d6, roof: 0x2f4f6f, dx: 0, noChimney: true });
  // yard: lawn, stone path, low stone wall with a gate
  box(34, 0.05, 20, 0x8fd06a, X, 0.04, Z - 7, scene, false);
  for (let k = 0; k < 7; k++) box(2.6, 0.12, 1.6, 0xd8d2c8, X, 0.08, Z - 16 + k * 2.6, scene, false);
  const stone = mat(0xb8b0a2), cap = mat(0x8f877a);
  const wall = (x0, z0, x1, z1) => {
    const w = Math.abs(x1 - x0) || 0.8, d = Math.abs(z1 - z0) || 0.8, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    box(w, 1.5, d, stone, cx, 0.75, cz); box(w + 0.2, 0.25, d + 0.2, cap, cx, 1.62, cz); addCol(cx, cz, w + 0.2, d + 0.2, 1.75); // jump up and walk along the top
  };
  const W0 = X - 17, W1 = X + 17, S0 = Z - 17, N1 = Z + 17;
  wall(W0, S0, X - 3.2, S0); wall(X + 3.2, S0, W1, S0);   // front, gap for the gate
  wall(W0, S0, W0, N1); wall(W1, S0, W1, N1); wall(W0, N1, W1, N1);
  // gate posts with a roof and the name board
  // tall gate: well above head height, posts are solid
  const GH = 8.2;
  for (const s2 of [-1, 1]) { box(1.1, GH, 1.1, 0x7a4b2e, X + s2 * 3.4, GH / 2, S0); addCol(X + s2 * 3.4, S0, 1.3, 1.3, 12); }
  box(8.8, 0.6, 2, 0x2f4f6f, X, GH + 0.3, S0); box(7.8, 0.35, 1.3, 0x7a4b2e, X, GH - 0.2, S0);
  signBoard('이장님 댁', 5.2, 1.2, X, GH - 1.1, S0 - 0.6, Math.PI, '#5b3a22', '#ffe9b0', { border: '#e8c27a', shadow: '#2a170a' });
  signBoard('이장님 댁', 5.2, 1.2, X, GH - 1.1, S0 + 0.6, 0, '#5b3a22', '#ffe9b0', { border: '#e8c27a', shadow: '#2a170a' });
  // nameplate by the front door
  signBoard('마을 이장 사무소', 4.4, 0.9, X, 7.4, Z + 0.88, Math.PI, '#ffffff', '#2f4f6f', { border: '#2f4f6f' });
  // the village loudspeaker on a pole (for announcements) and a village flag
  cyl(0.16, 0.2, 9, 0x9aa1a8, X - 12, 4.5, Z - 12, scene, 8); addCol(X - 12, Z - 12, 0.6, 0.6);
  for (const a of [Math.PI + 0.6, Math.PI - 0.6]) {
    const hg = new THREE.Group(); hg.position.set(X - 12, 8.3, Z - 12); hg.rotation.y = a; scene.add(hg);
    const horn = cyl(0.15, 0.75, 1.4, 0xd9d9d9, 0, 0, 0.75, hg, 12); horn.rotation.x = Math.PI / 2 + 0.25;
  }
  cyl(0.1, 0.12, 10, 0xffffff, X + 12, 5, Z - 12, scene, 8); addCol(X + 12, Z - 12, 0.5, 0.5);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(3, 2), new THREE.MeshLambertMaterial({ map: canvasTex(192, 128, (x, w, h) => {
    x.fillStyle = '#2f80ed'; x.fillRect(0, 0, w, h); x.fillStyle = '#ffffff'; x.beginPath(); x.arc(w / 2, h / 2, 34, 0, 7); x.fill();
    x.fillStyle = '#41b883'; x.beginPath(); x.moveTo(w / 2 - 26, h / 2 + 16); x.lineTo(w / 2 - 6, h / 2 - 18); x.lineTo(w / 2 + 8, h / 2 + 4); x.lineTo(w / 2 + 16, h / 2 - 8); x.lineTo(w / 2 + 28, h / 2 + 16); x.fill();
  }), side: THREE.DoubleSide }));
  flag.position.set(X + 13.55, 9, Z - 12); flag.userData.dyn = true; scene.add(flag); chiefFlag = flag;
  // pine trees, flower pots and a bench in the yard
  tree(X - 13, Z - 3, 1.1); tree(X + 13.5, Z - 2, 1.0);
  for (const s2 of [-1, 1]) for (let k = 0; k < 3; k++) {
    cyl(0.55, 0.42, 0.8, 0xb5651d, X + s2 * 2.6, 0.4, Z - 14 + k * 3.4, scene, 10);
    const b = new THREE.Mesh(leafG, mat(pick([0xff6b8b, 0xffd23f, 0xb07cff, 0xff8f3f]), { flatShading: true })); b.scale.setScalar(0.55); b.position.set(X + s2 * 2.6, 1.15, Z - 14 + k * 3.4); scene.add(b);
  }
  box(4, 0.3, 1.3, 0xb8763f, X + 8, 1.3, Z - 6); box(4, 1.2, 0.25, 0xb8763f, X + 8, 2.1, Z - 5.4);
  for (const s2 of [-1.6, 1.6]) box(0.25, 1.3, 1.2, 0x2f3540, X + 8 + s2, 0.65, Z - 6);
  addCol(X + 8, Z - 6, 4.2, 1.6, 2.7);
}

// ---------- the bathhouse: 골든탕 ----------
// A big two-storey neighbourhood bathhouse on the west side of town (well away from the fountain).
// Ground floor: the lobby (counter, banana milk, lockers, 평상) and two tiled 남탕 side by side, each with sunken
// 온탕 / 열탕 / 냉탕 you can get into, wash stations, plus the scrub table on one side and a sauna on the other.
// Upstairs (stairs in the lobby): the 찜질방 — warm ochre floor, a 불가마 kiln, the snack bar with 식혜 and
// 맥반석 계란, massage chairs, and guests napping on mats in sheep-head towels. A tall chimney with ♨ on the roof.
const bathSteam = [], bathWalk = [];
{
  const { x: X, z: Z } = BATH;
  const W0 = X - 20, W1 = X + 20, B0 = Z - 19, F1 = Z + 14, H = 11, TOP = 20, T = 0.5;   // 40 x 33, two floors
  const g = new THREE.Group(); scene.add(g);
  const g2 = new THREE.Group(), FLOOR2 = H + 0.2; g2.userData.b2 = true; scene.add(g2); // the whole upper storey: walls, roof, chimney, kiln, furniture
  BATH.top = g2; BATH.inner = []; BATH.walls = []; // inner: indoor things that aren't merged; only drawn from close by (see cullFar)
  BATH.ring = []; BATH.furniture = [];
  const lit = c => mat(c, { emissive: new THREE.Color(c).multiplyScalar(0.32) });
  const brick = mat(0xb5533c), brickD = mat(0x8e3b2a), outer = mat(0xf2e6cf), trim = mat(0x2f6f8f);
  const tileTex = (c1, c2, n) => canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = c2; x.fillRect(0, 0, w, h); x.fillStyle = c1;
    const s = w / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) x.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
  }, true);
  const tileMat = (c1, c2, n, em = 0.38) => new THREE.MeshLambertMaterial({ map: tileTex(c1, c2, n), emissive: new THREE.Color(c1).multiplyScalar(em) });
  // a box wearing its own copy of a tiled material, tiled at about one tile pattern per 3 units
  const tiled = (m, w, h, d, x, y, z, ru, rv) => { const b = box(w, h, d, m.clone(), x, y, z, g, false); b.material.map = m.map.clone(); b.material.map.needsUpdate = true; b.material.map.repeat.set(ru, rv); return b; };
  const wallC = (cx, cz, w, d, h = H) => addCol(cx, cz, w, d, h);                     // ground floor (you can walk over it upstairs)
  const col2 = (cx, cz, w, d, h) => { addCol(cx, cz, w, d, H + h); colliders[colliders.length - 1].y0 = H; }; // upstairs only
  const cut = (rs, h) => rs.flatMap(r => {
    if (h.x0 >= r.x1 || h.x1 <= r.x0 || h.z0 >= r.z1 || h.z1 <= r.z0) return [r];
    const o = [], xa = Math.max(r.x0, h.x0), xb = Math.min(r.x1, h.x1);
    if (h.x0 > r.x0) o.push({ ...r, x1: h.x0 }); if (h.x1 < r.x1) o.push({ ...r, x0: h.x1 });
    if (h.z0 > r.z0) o.push({ x0: xa, x1: xb, z0: r.z0, z1: h.z0 }); if (h.z1 < r.z1) o.push({ x0: xa, x1: xb, z0: h.z1, z1: r.z1 });
    return o;
  });

  // ---- outside ----
  const DW = 6, DH = 6.2;
  box(44, 0.1, 6.6, 0xd8d2c8, X, 0.05, F1 + 3.3, scene, false);                       // paved forecourt
  for (let k = -2; k <= 2; k++) box(2.2, 0.03, 6.5, 0xc9c2b6, X + k * 4.4, 0.11, F1 + 3.3, scene, false);
  const wall2 = (w, d, cx, cz, y0 = 0) => { // one storey each, so the upper half can go
    box(w, FLOOR2 - y0, d, outer, cx, (y0 + FLOOR2) / 2, cz, g); box(w, TOP - FLOOR2, d, outer, cx, (FLOOR2 + TOP) / 2, cz, g2);
    addCol(cx, cz, w, d, TOP + 1); const c = colliders[colliders.length - 1]; BATH.walls.push(c); return c; };
  wall2(40, T, X, B0 + T / 2);
  for (const sx of [W0 + T / 2, W1 - T / 2]) wall2(T, F1 - B0, sx, (B0 + F1) / 2);
  for (const s2 of [-1, 1]) { const a = X + s2 * DW / 2, b = s2 < 0 ? W0 : W1; wall2(Math.abs(b - a), T, (a + b) / 2, F1 - T / 2); }
  wall2(DW, T, X, F1 - T / 2, DH).y0 = DH; // the wall over the door (solid upstairs)
  // brick skirting, blue bands at each floor line and under the roof
  for (const s2 of [-1, 1]) { const a = X + s2 * (DW / 2 + 0.35), b = X + s2 * 20.15; box(Math.abs(b - a), 2.2, 0.15, brick, (a + b) / 2, 1.1, F1 + 0.08, g); } // not across the doorway
  box(40.3, 2.2, 0.15, brick, X, 1.1, B0 - 0.08, g);
  for (const sx of [W0 - 0.08, W1 + 0.08]) box(0.15, 2.2, F1 - B0 + 0.3, brick, sx, 1.1, (B0 + F1) / 2, g);
  for (const [y, gg] of [[H + 0.2, g], [TOP - 0.6, g2]]) {
    box(40.6, 0.8, 0.2, trim, X, y, F1 + 0.1, gg); box(40.6, 0.8, 0.2, trim, X, y, B0 - 0.1, gg);
    for (const sx of [W0 - 0.1, W1 + 0.1]) box(0.2, 0.8, F1 - B0 + 0.4, trim, sx, y, (B0 + F1) / 2, gg);
  }
  // flat roof, parapet, water tank
  box(40.4, 0.5, F1 - B0 + 0.4, mat(0xd9d0bf), X, TOP + 0.25, (B0 + F1) / 2, g2);
  box(40.4, 1, 0.4, outer, X, TOP + 1, F1, g2); box(40.4, 1, 0.4, outer, X, TOP + 1, B0, g2);
  for (const sx of [W0, W1]) box(0.4, 1, F1 - B0, outer, sx, TOP + 1, (B0 + F1) / 2, g2);
  cyl(2, 2, 3, 0x3f9bff, X - 13, TOP + 2, B0 + 5, g2, 16); cyl(2.1, 2.1, 0.3, 0x2f6f8f, X - 13, TOP + 3.6, B0 + 5, g2, 16);
  // glass-block windows on both floors
  const gblock = mat(0xcfe9f2, { emissive: 0x4a6f7a });
  for (const y of [8, 16.5]) {
    for (const sx of [W0 - 0.08, W1 + 0.08]) for (const z of [Z - 13, Z - 6, Z + 1, Z + 8]) box(0.12, 2, 3.6, gblock, sx, y, z, y > H ? g2 : g, false);
    for (const x of [X - 14, X - 5, X + 5, X + 14]) box(3.6, 2, 0.12, gblock, x, y, B0 - 0.08, y > H ? g2 : g, false);
  }
  for (const x of [X - 14, X - 8, X + 8, X + 14]) box(3.6, 2, 0.12, gblock, x, 16.5, F1 + 0.08, g2, false);
  // entrance: frame, canopy, a glass door slid open, doormat
  box(DW + 0.8, 0.4, 0.8, trim, X, DH + 0.15, F1, g, false);
  for (const s2 of [-1, 1]) box(0.35, DH, 0.8, trim, X + s2 * (DW / 2 + 0.12), DH / 2, F1, g, false);
  const canopy = box(DW + 5, 0.35, 3.2, mat(0xc0392b), X, DH + 1.2, F1 + 1.6, g); canopy.rotation.x = -0.12;
  { const gp = box(2.6, DH - 0.4, 0.12, mat(0xbfe3f2, { transparent: true, opacity: 0.45 }), X - (DW / 2 + 1.4), (DH - 0.4) / 2, F1 - 0.75, g, false); gp.userData.dyn = true; }
  box(4.5, 0.06, 2.2, 0x7a4b2e, X, 0.17, F1 + 1.6, scene, false);
  // signs: 골든탕 over the door, 찜질방 upstairs, ♨ marks (drawn by hand, no font needed)
  signBoard('골든탕', 14, 3.2, X, 8.8, F1 + 0.32, 0, '#c0392b', '#ffffff', { border: '#ffe34d', shadow: '#6b1a12', size: 0.7 }, g);
  BATH.sign = signBoard('24시 찜질방', 13, 2.4, X, 14, F1 + 0.32, 0, '#ff8f3f', '#ffffff', { border: '#ffffff', shadow: '#7a3a10', size: 0.62 }, g2);
  const onsen = (fg, bg) => canvasTex(256, 256, (x, w, h) => {
    if (bg) { x.fillStyle = bg; x.beginPath(); x.arc(w / 2, h / 2, w / 2 - 4, 0, 7); x.fill(); }
    x.strokeStyle = fg; x.lineWidth = 16; x.lineCap = 'round';
    x.beginPath(); x.ellipse(w / 2, h * 0.68, w * 0.3, h * 0.13, 0, 0.15, Math.PI - 0.15); x.stroke();
    for (const k of [-1, 0, 1]) { x.beginPath(); const cx = w / 2 + k * w * 0.16; x.moveTo(cx, h * 0.6); x.bezierCurveTo(cx - 26, h * 0.48, cx + 26, h * 0.4, cx, h * 0.2); x.stroke(); }
  });
  const onsenM = new THREE.MeshLambertMaterial({ map: onsen('#c0392b', '#ffffff'), transparent: true, side: THREE.DoubleSide, emissive: 0x331111 });
  for (const s2 of [-1, 1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(3, 3), onsenM); m.position.set(X + s2 * 9.2, 8.8, F1 + 0.34); g.add(m); }
  // ---- the chimney: on the roof, tall brick with white bands, ♨ and 목욕탕 down its sides ----
  { const CX = X + 15, CZ = B0 + 4, CB = TOP + 0.5, CH = 22;
    cyl(1.35, 1.8, CH, brick, CX, CB + CH / 2, CZ, g2, 14);
    for (const y of [CB + CH - 1.2, CB + CH - 4]) cyl(1.45, 1.45, 0.7, 0xffffff, CX, y, CZ, g2, 14);
    cyl(1.55, 1.55, 0.6, brickD, CX, CB + CH, CZ, g2, 14);
    const vt = canvasTex(128, 640, (x, w, h) => {
      x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h); x.fillStyle = '#c0392b'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = `100px ${SIGN_FONT}`;
      ['목', '욕', '탕'].forEach((c, i) => x.fillText(c, w / 2, 220 + i * 150));
      x.strokeStyle = '#c0392b'; x.lineWidth = 9; x.lineCap = 'round';
      x.beginPath(); x.ellipse(w / 2, 110, 44, 18, 0, 0.15, Math.PI - 0.15); x.stroke();
      for (const k of [-1, 0, 1]) { x.beginPath(); const cx = w / 2 + k * 24; x.moveTo(cx, 98); x.bezierCurveTo(cx - 14, 80, cx + 14, 66, cx, 38); x.stroke(); }
    });
    for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 11), new THREE.MeshLambertMaterial({ map: vt, emissive: 0x332222 }));
      m.position.set(CX + Math.sin(a) * 1.6, CB + CH - 9.5, CZ + Math.cos(a) * 1.6); m.rotation.y = a; g2.add(m);
    }
    for (let k = 0; k < 7; k++) bathSteam.push({ x: CX, y: CB + CH + 0.5, z: CZ, r: 1.3, top: 9, k: k / 7, big: 1 });
  }

  // ---- inside, ground floor ----
  const IX0 = W0 + T, IX1 = W1 - T, IZ0 = B0 + T, IZ1 = F1 - T, PZ = Z + 4;   // lobby is PZ..IZ1, the baths IZ0..PZ
  // the stairs up: along the front wall, bottom by the right wall, top near the door
  // bottom step by the door (S0), climbing toward the right wall, a landing upstairs past S1
  const S0 = X + 4, S1 = X + 17, SZa = F1 - 3, SZb = IZ1, rampH = x => clamp((x - S0) / (S1 - S0), 0, 1) * (H + 0.2);
  const hole = { x0: S0, x1: S1, z0: SZa - 0.1, z1: IZ1 };
  // ceiling of the ground floor (lit panels), with the stairwell left open
  for (const f of cut([{ x0: IX0, x1: IX1, z0: IZ0, z1: IZ1 }], hole)) box(f.x1 - f.x0, 0.3, f.z1 - f.z0, mat(0xf4f1ea, { emissive: 0xbcb8ae }), (f.x0 + f.x1) / 2, H - 0.25, (f.z0 + f.z1) / 2, g);
  // lobby: wooden floor, cream walls
  box(IX1 - IX0, 0.12, F1 - PZ + 0.15, lit(0xc8955f), X, 0.06, (PZ - 0.18 + F1 - 0.03) / 2, g, false); // (ends inside the walls, not flush with them)
  const cream = lit(0xfff4dc);
  for (const sx of [IX0 + 0.08, IX1 - 0.08]) box(0.05, H - 0.4, IZ1 - PZ, cream, sx, (H - 0.4) / 2, (PZ + IZ1) / 2, g, false);
  for (const s2 of [-1, 1]) { const a = X + s2 * DW / 2, b = s2 < 0 ? IX0 : IX1; box(Math.abs(b - a), H - 0.4, 0.05, cream, (a + b) / 2, (H - 0.4) / 2, IZ1 - 0.08, g, false); }
  // the stairs: steps, a solid block under them, a rail on the open side
  { const n = 18, sw = SZb - SZa, stairM = lit(0xa86c3a), treadM = lit(0xe0b07a);
    for (let k = 0; k < n; k++) { const x0 = S0 + (S1 - S0) * k / n, x1 = S0 + (S1 - S0) * (k + 1) / n, y = (H + 0.2) * (k + 0.5) / n;
      box(x1 - x0, y, sw, stairM, (x0 + x1) / 2, y / 2, (SZa + SZb) / 2, g);
      box(x1 - x0 + 0.08, 0.14, sw + 0.08, treadM, (x0 + x1) / 2 - 0.04, y - 0.05, (SZa + SZb) / 2 - 0.04, g); }
    bathWalk.push({ x0: S0 - 0.6, x1: S1 + 0.6, z0: SZa - 0.2, z1: SZb, h: x => rampH(x) });
    // a sloped wall under the open side so you walk up them, not under them
    addCol((S0 + S1) / 2, (SZa + SZb) / 2, S1 - S0, sw, H); colliders[colliders.length - 1].hf = (z, x) => rampH(x ?? S0) - 1.2; colliders[colliders.length - 1].ghost = true;
    const rail = box(Math.hypot(S1 - S0, H), 0.2, 0.2, lit(0x8a5a3c), (S0 + S1) / 2, H / 2 + 1.6, SZa + 0.05, g, false); rail.rotation.z = Math.atan2(H, S1 - S0);
    // the rail is solid from both sides (you can still jump over it)
    addCol((S0 + S1) / 2, SZa + 0.05, S1 - S0, 0.2, H); Object.assign(colliders[colliders.length - 1], { ghost: true, pr: 0.85, hf: (z, x) => rampH(x ?? S0) + 1.5 });
    for (let k = 1; k < 6; k++) { const px = S0 + (S1 - S0) * k / 6; cyl(0.08, 0.08, 1.6, 0x8a5a3c, px, rampH(px) + 0.8, SZa + 0.05, g, 6); }
    signBoard('2층 찜질방 ↑', 4.6, 1, S0 + 2.6, 7.6, SZa - 0.12, Math.PI, '#ff8f3f', '#ffffff', {}, g);
  }
  // partition with a doorway into each 남탕, 남탕 curtains
  const PD = 5.2, PH = 7, DOORS = [X - 10, X + 10];
  { const edges = [IX0, DOORS[0] - PD / 2, DOORS[0] + PD / 2, DOORS[1] - PD / 2, DOORS[1] + PD / 2, IX1];
    for (let k = 0; k < 6; k += 2) { const a = edges[k], b = edges[k + 1], cx = (a + b) / 2; box(b - a, H, 0.4, cream, cx, H / 2, PZ, g); wallC(cx, PZ, b - a, 0.4); } }
  const nt = canvasTex(512, 256, (x, w, h) => {
    x.fillStyle = '#1f4e8c'; x.fillRect(0, 0, w, h); x.fillStyle = '#ffffff'; x.font = `130px ${SIGN_FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('남탕', w / 2, h / 2 + 6);
    x.fillStyle = '#163a69'; x.fillRect(w / 2 - 3, h * 0.72, 6, h * 0.28);
  });
  for (const dx of DOORS) {
    box(PD, H - PH, 0.4, cream, dx, PH + (H - PH) / 2, PZ, g);
    for (const [zz, ry] of [[PZ + 0.25, 0], [PZ - 0.25, Math.PI]]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(PD, 1.8), new THREE.MeshLambertMaterial({ map: nt, emissive: 0x111a2a })); m.position.set(dx, PH - 0.9, zz); m.rotation.y = ry; g.add(m); }
  }
  // counter on the left with the towel shelf behind
  { const cx = X - 12.5, cz = Z + 8.2;
    box(1.2, 2.4, 6, lit(0x8a5a3c), cx, 1.2, cz, g); box(1.6, 0.2, 6.4, lit(0xd9a066), cx, 2.5, cz, g); wallC(cx, cz, 1.4, 6.2, 2.6);
    box(0.08, 1.8, 5.4, mat(0xcfe9f2, { emissive: 0x4a6f7a }), cx + 0.3, 3.5, cz, g, false);
    signBoard('카운터', 3, 0.8, cx + 0.65, 3.3, cz, Math.PI / 2, '#ffffff', '#8a5a3c', { border: '#8a5a3c' }, g);
    box(0.8, 4, 4.4, lit(0x8a5a3c), IX0 + 0.45, 2, cz, g); wallC(IX0 + 0.45, cz, 0.9, 4.4, 4);
    for (let k = 0; k < 3; k++) for (let j = 0; j < 5; j++) box(0.6, 0.45, 0.7, lit(k === 1 ? 0xff8fb1 : 0xffffff), IX0 + 0.62, 0.9 + k * 1.2, cz - 1.7 + j * 0.85, g, false);
  }
  // banana milk fridge against the front wall
  { const fx = X - 8, fz = IZ1 - 0.75;
    box(3.2, 4.4, 1.4, lit(0xffffff), fx, 2.2, fz, g); wallC(fx, fz, 3.2, 1.4, 4.4);
    box(2.8, 3.4, 0.08, mat(0xcfe9f2, { emissive: 0x5a8090 }), fx, 2.4, fz - 0.72, g, false);
    for (let k = 0; k < 3; k++) for (let j = 0; j < 5; j++) { const b = cyl(0.2, 0.24, 0.6, lit(k === 2 ? 0xffffff : 0xffe066), fx - 1.1 + j * 0.55, 1.2 + k * 1.1, fz - 0.35, g, 8); b.castShadow = false; }
    signBoard('바나나우유', 3, 0.7, fx, 4.75, fz - 0.72, Math.PI, '#ffe066', '#7a4b00', {}, g);
  }
  // lockers along the right wall (short of the stairs)
  for (let k = 0; k < 3; k++) {
    const lz = PZ + 1 + k * 1.1;
    box(0.9, 5.6, 1.05, lit(0x7fb3d5), IX1 - 0.5, 2.8, lz, g);
    for (let r = 0; r < 3; r++) { box(0.06, 0.12, 0.3, 0xffd23f, IX1 - 0.97, 1.4 + r * 1.8, lz + 0.25, g, false); box(0.05, 0.25, 0.6, lit(0x5e8fb0), IX1 - 0.97, 1.9 + r * 1.8, lz - 0.05, g, false); }
  }
  wallC(IX1 - 0.5, PZ + 0.5 + 1.65, 1, 3.3, 5.6);
  // a TV between the doors, a scale
  box(3.4, 2, 0.2, 0x15171c, X, 6.5, PZ + 0.35, g); box(3.1, 1.7, 0.05, mat(0x3a7bd5, { emissive: 0x1d4f8f }), X, 6.5, PZ + 0.47, g, false);
  box(1.2, 0.2, 1.2, lit(0xeeeeee), X + 1.8, 0.2, PZ + 1.2, g); box(0.5, 0.3, 0.3, 0xff4f4f, X + 1.8, 0.4, PZ + 0.77, g, false);

  // ---- the two 남탕 ----
  const floorT = tileMat('#e8f4fa', '#b9d3df', 8, 0.3), wallT = tileMat('#d7f0fb', '#9ccbe0', 8, 0.42);
  let floors = [{ x0: IX0, x1: IX1, z0: IZ0, z1: PZ - 0.18 }];
  for (const q of POOLS) if (q.bath) floors = cut(floors, { x0: q.x0 - 1.4, x1: q.x1 + 1.4, z0: q.z0 - 1.4, z1: q.z1 + 1.4 });
  for (const f of floors) tiled(floorT, f.x1 - f.x0, 0.12, f.z1 - f.z0, (f.x0 + f.x1) / 2, 0.06, (f.z0 + f.z1) / 2, (f.x1 - f.x0) / 3, (f.z1 - f.z0) / 3);
  for (const sx of [IX0 + 0.08, IX1 - 0.08]) tiled(wallT, 0.05, H - 0.4, PZ - IZ0, sx, (H - 0.4) / 2, (IZ0 + PZ) / 2, (PZ - IZ0) / 3, (H - 0.4) / 3);
  { const edges = [IX0, DOORS[0] - PD / 2, DOORS[0] + PD / 2, DOORS[1] - PD / 2, DOORS[1] + PD / 2, IX1];
    for (let k = 0; k < 6; k += 2) { const a = edges[k], b = edges[k + 1]; tiled(wallT, b - a, H - 0.4, 0.05, (a + b) / 2, (H - 0.4) / 2, PZ - 0.3, (b - a) / 3, (H - 0.4) / 3); } }
  // the wall between the two 남탕
  box(0.4, H, PZ - IZ0, cream, X, H / 2, (IZ0 + PZ) / 2, g); wallC(X, (IZ0 + PZ) / 2, 0.4, PZ - IZ0);
  for (const sx of [X - 0.3, X + 0.3]) tiled(wallT, 0.05, H - 0.4, PZ - IZ0, sx, (H - 0.4) / 2, (IZ0 + PZ) / 2, (PZ - IZ0) / 3, (H - 0.4) / 3);
  // the mural on the back wall (one per 남탕)
  const mt = canvasTex(1024, 320, (x, w, h) => {
    const sky = x.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#7fc8ff'); sky.addColorStop(1, '#dff3ff'); x.fillStyle = sky; x.fillRect(0, 0, w, h);
    x.fillStyle = '#ff9f43'; x.beginPath(); x.arc(w * 0.78, h * 0.28, 40, 0, 7); x.fill();
    const mount = (c, pts) => { x.fillStyle = c; x.beginPath(); x.moveTo(0, h); pts.forEach(([a, b]) => x.lineTo(a * w, b * h)); x.lineTo(w, h); x.fill(); };
    mount('#5a9a6e', [[0, 0.55], [0.12, 0.3], [0.25, 0.5], [0.4, 0.2], [0.55, 0.48], [0.7, 0.32], [0.85, 0.55], [1, 0.4]]);
    mount('#3f7d55', [[0, 0.8], [0.18, 0.55], [0.32, 0.75], [0.5, 0.5], [0.66, 0.78], [0.82, 0.6], [1, 0.75]]);
    x.fillStyle = '#ffffff'; x.fillRect(w * 0.47, h * 0.5, 26, h * 0.42);
    x.fillStyle = '#bfe8ff'; x.beginPath(); x.ellipse(w * 0.48, h * 0.94, 90, 18, 0, 0, 7); x.fill();
    x.strokeStyle = '#ffffff'; x.lineWidth = 3; for (let k = 0; k < 5; k++) { x.beginPath(); x.moveTo(w * 0.1 + k * 30, h * 0.18); x.quadraticCurveTo(w * 0.1 + k * 30 + 10, h * 0.14, w * 0.1 + k * 30 + 20, h * 0.18); x.stroke(); }
  });
  for (const s2 of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(19, 7.4), new THREE.MeshLambertMaterial({ map: mt, emissive: 0x2a3a40 }));
    m.position.set(X + s2 * 9.85, 6.3, IZ0 + 0.15); g.add(m);
  }
  tiled(wallT, IX1 - IX0, 2.6, 0.05, X, 1.3, IZ0 + 0.08, (IX1 - IX0) / 3, 1);
  // tub signs, steam, the hot-water spout into each 온탕
  for (const q of POOLS) if (q.bath) {
    const col = { 온탕: '#e67e22', 열탕: '#c0392b', 냉탕: '#2f80ed' }[q.bath], temp = { 온탕: '40℃', 열탕: '43℃', 냉탕: '18℃' }[q.bath];
    signBoard(q.bath + ' ' + temp, 3.4, 0.9, (q.x0 + q.x1) / 2, 2.3, q.z1 + 1.35, 0, col, '#ffffff', {}, g);
    for (const s2 of [-1.4, 1.4]) box(0.15, 1.9, 0.15, 0xcfcfcf, (q.x0 + q.x1) / 2 + s2, 0.95, q.z1 + 1.33, g, false);
    if (q.bath !== '냉탕') for (let k = 0; k < (q.bath === '열탕' ? 4 : 7); k++) bathSteam.push({ x0: q.x0 + 1, x1: q.x1 - 1, z0: q.z0 + 1, z1: q.z1 - 1, y: q.water + 0.2, r: 1.1, top: 5, k: k / 7 });
    if (q.bath === '온탕') { const sx = q.x0 < X ? q.x0 + 2 : q.x1 - 2; cyl(0.35, 0.35, 1.6, 0xd4d9de, sx, 1.6, q.z0 - 0.4, g, 10).rotation.x = Math.PI / 2; const fall = box(0.4, 1.9, 0.4, mat(0xbfe8ff, { transparent: true, opacity: 0.55 }), sx, 0.5, q.z0 + 0.45, g, false); fall.userData.dyn = true; }
  }
  // wash stations along the partition: mirror, tap, shower, pink stool, yellow basin
  for (const sx of [-18, -15.4, -5, 5, 15.4, 18]) {
    const wx = X + sx, wz = PZ - 0.45;
    box(1.9, 1.3, 0.06, mat(0xe8f6ff, { emissive: 0x6d8794 }), wx, 3.6, wz + 0.15, g, false);
    box(2.2, 0.18, 0.7, lit(0xe8e8e8), wx, 1.8, wz - 0.1, g, false);
    cyl(0.08, 0.08, 2.2, 0xc9ced3, wx + 0.7, 3.8, wz + 0.05, g, 6); cyl(0.25, 0.18, 0.3, 0xc9ced3, wx + 0.7, 4.9, wz - 0.15, g, 10);
    box(0.18, 0.18, 0.33, 0xc9ced3, wx - 0.3, 1.55, wz, g, false);
    cyl(0.5, 0.35, 0.55, lit(0xffd23f), wx - 0.5, 2.15, wz - 0.1, g, 12);
    cyl(0.5, 0.5, 0.75, lit(0xff8fb1), wx, 0.38, wz - 1.6, g, 12);
    wallC(wx, wz - 0.2, 2.2, 0.8, 1.9);
  }
  // the scrub table in the left 남탕
  { const tx = X - 2.6, tz = Z - 13.5;
    box(2.4, 1.6, 5.6, lit(0x7f8c8d), tx, 0.8, tz, g); box(2.6, 0.2, 5.8, lit(0x4fc3a1), tx, 1.7, tz, g); wallC(tx, tz, 2.5, 5.7, 1.8);
    signBoard('세신', 2.2, 0.7, tx, 2.9, tz + 3.05, 0, '#4fc3a1', '#ffffff', {}, g); }
  // a small sauna in the right 남탕
  { const s0 = X + 0.2, s1 = X + 5.4, z0 = IZ0, z1 = Z - 8.5, wood = lit(0xb5793d), woodD = lit(0x8a5a2b), SH = 7.5, cx = (s0 + s1) / 2, dw = 2;
    box(0.35, SH, z1 - z0, wood, s1, SH / 2, (z0 + z1) / 2, g); wallC(s1, (z0 + z1) / 2, 0.35, z1 - z0);
    for (const sd of [-1, 1]) { const a = sd < 0 ? s0 : cx + dw / 2, b = sd < 0 ? cx - dw / 2 : s1; box(b - a, SH, 0.35, wood, (a + b) / 2, SH / 2, z1, g); wallC((a + b) / 2, z1, b - a, 0.35); }
    box(dw, SH - 5.4, 0.35, wood, cx, 5.4 + (SH - 5.4) / 2, z1, g);
    box(s1 - s0, 0.3, z1 - z0, woodD, cx, SH, (z0 + z1) / 2, g);
    signBoard('사우나', 3, 0.9, cx, 6.3, z1 + 0.2, 0, '#8a5a2b', '#ffe9b0', {}, g);
    box(s1 - s0 - 0.2, 0.25, 2.2, woodD, cx, 1, z0 + 1.2, g); wallC(cx, z0 + 1.2, s1 - s0 - 0.2, 2.2, 1.2);
    box(1.2, 1.1, 1.2, 0x444a55, s1 - 1, 0.55, z1 - 1.2, g); for (let k = 0; k < 4; k++) { const st = new THREE.Mesh(leafG, mat(0x6b6b6b, { flatShading: true })); st.scale.setScalar(0.28); st.position.set(s1 - 1.25 + (k % 2) * 0.5, 1.25, z1 - 1.45 + Math.floor(k / 2) * 0.5); g.add(st); }
    wallC(s1 - 1, z1 - 1.2, 1.2, 1.2, 1.3); }

  // ---- upstairs: the 찜질방 ----
  const FY = H + 0.2;   // the upstairs floor level
  const ochre = tileMat('#e9a35a', '#c9803c', 4, 0.35);
  for (const f of cut([{ x0: IX0, x1: IX1, z0: IZ0, z1: IZ1 }], hole)) {
    tiled(ochre, f.x1 - f.x0, 0.2, f.z1 - f.z0, (f.x0 + f.x1) / 2, H + 0.1, (f.z0 + f.z1) / 2, (f.x1 - f.x0) / 4, (f.z1 - f.z0) / 4);
    bathWalk.push({ ...f, h: () => FY });
  }
  // a rail round the stairwell
  box(S1 - S0 + 0.2, 1.2, 0.2, lit(0x8a5a3c), (S0 + S1) / 2 - 0.1, FY + 0.6, SZa - 0.2, g, false); col2((S0 + S1) / 2 - 0.1, SZa - 0.2, S1 - S0 + 0.2, 0.3, 1.6);
  box(0.2, 1.2, IZ1 - SZa + 0.1, lit(0x8a5a3c), S0 - 0.1, FY + 0.6, (SZa - 0.1 + IZ1) / 2, g, false); col2(S0 - 0.1, (SZa - 0.1 + IZ1) / 2, 0.3, IZ1 - SZa + 0.1, 1.6);
  const col0 = colliders.length; // everything solid from here on goes when the storey does
  signBoard('찜질방', 4, 1.1, (S0 + S1) / 2, FY + 3.5, SZa - 0.3, Math.PI, '#ff8f3f', '#ffffff', {}, g2);
  // warm wood walls and a lit ceiling
  const woodW = lit(0xd9a066);
  for (const sx of [IX0 + 0.08, IX1 - 0.08]) box(0.05, TOP - H - 0.6, IZ1 - IZ0 - 0.04, woodW, sx, H + (TOP - H) / 2, (IZ0 + IZ1) / 2, g2, false);
  for (const z of [IZ0 + 0.08, IZ1 - 0.08]) box(IX1 - IX0 - 0.3, TOP - H - 0.6, 0.05, woodW, X, H + (TOP - H) / 2, z, g2, false);
  box(IX1 - IX0, 0.3, IZ1 - IZ0, mat(0xfff1dc, { emissive: 0xc8b8a0 }), X, TOP - 0.25, (IZ0 + IZ1) / 2, g2);
  // 불가마: a clay kiln dome you can walk into (an arched doorway in front, hot stones inside)
  { const kx = X - 12, kz = Z - 11, R = 6.6, SY = 1.12, GAP = 0.62, DOORY = 4.9;
    const th = Math.acos(DOORY / (R * SY)), clay = new THREE.MeshLambertMaterial({ color: 0xa0522d });
    const inside = new THREE.MeshLambertMaterial({ color: 0x6b2a12, emissive: 0x5a1a06, side: THREE.BackSide });
    for (const [t0, t1, p0, pl] of [[0, th, 0, Math.PI * 2], [th, Math.PI / 2 - th, Math.PI / 2 + GAP / 2, Math.PI * 2 - GAP]]) {
      const geo = new THREE.SphereGeometry(R, 28, 14, p0, pl, t0, t1);
      const outer = new THREE.Mesh(geo, clay), inner = new THREE.Mesh(geo, inside);
      for (const m of [outer, inner]) { m.scale.y = SY; m.position.set(kx, FY, kz); m.userData.dyn = true; g2.add(m); BATH.inner.push(m); }
      inner.scale.set(0.985, SY * 0.985, 0.985); outer.castShadow = true;
    }
    // a wooden arch round the doorway
    const dw = 2 * R * Math.sin(GAP / 2), fz = kz + R * Math.cos(GAP / 2);
    for (const s2 of [-1, 1]) box(0.45, DOORY, 0.6, lit(0x5a2e14), kx + s2 * (dw / 2 + 0.1), FY + DOORY / 2, fz - 0.1, g2);
    box(dw + 0.9, 0.5, 0.6, lit(0x5a2e14), kx, FY + DOORY + 0.1, fz - 0.1, g2);
    signBoard('불가마 890℃', 4.4, 1, kx, FY + DOORY + 1.1, fz + 0.25, 0, '#5a1a0a', '#ffb347', {}, g2);
    // inside: glowing hot stones round the wall, straw mats on the floor
    const stone = mat(0x3a1a0e, { emissive: 0xff4a10, flatShading: true });
    const stones = new THREE.InstancedMesh(leafG, stone, 22); stones.userData.dyn = true; g2.add(stones); BATH.inner.push(stones);
    for (let k = 0; k < 22; k++) { const a = Math.PI / 2 + GAP / 2 + 0.15 + (Math.PI * 2 - GAP - 0.3) * k / 21; stones.setMatrixAt(k, new THREE.Matrix4().makeScale(0.55, 0.55, 0.55).setPosition(kx + Math.cos(a) * (R - 0.9), FY + 0.35, kz + Math.sin(a) * (R - 0.9))); }
    box(2.4, 0.08, 4, lit(0xd9b26f), kx - 1.6, FY + 0.06, kz - 0.5, g2, false); box(2.4, 0.08, 4, lit(0xd9b26f), kx + 1.6, FY + 0.06, kz - 0.5, g2, false);
    // the wall: a ring of short blocks, open at the door
    const N = 20;
    for (let k = 0; k < N; k++) {
      const a = (k + 0.5) / N * Math.PI * 2, dA = Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2));
      if (Math.abs(dA) < GAP / 2 + 0.12) continue;
      col2(kx + Math.cos(a) * (R - 0.15), kz + Math.sin(a) * (R - 0.15), 2.1, 2.1, 7); BATH.ring.push(colliders[colliders.length - 1]);
    }
    // how high your feet may go at distance d from the middle before your head meets the clay
    const lid = d => FY + Math.max(0, SY * Math.sqrt(Math.max(0, (R * 0.985) ** 2 - (d + 0.4) ** 2)) - 5.2);
    BATH.kiln = { x: kx, z: kz, r: R - 1, R, lid };
  }
  // the snack bar: 식혜, 맥반석 계란
  { const cx = X + 11, cz = Z - 14;
    box(10, 2.4, 1.6, lit(0x8a5a3c), cx, FY + 1.2, cz + 2.6, g2); box(10.4, 0.2, 2, lit(0xd9a066), cx, FY + 2.5, cz + 2.6, g2); col2(cx, cz + 2.6, 10, 1.6, 2.6);
    signBoard('매점 · 식혜 · 맥반석계란', 9, 1.2, cx, FY + 6, IZ0 + 0.35, 0, '#ffffff', '#c0392b', { border: '#c0392b' }, g2);
    for (let k = 0; k < 9; k++) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), lit(k % 3 ? 0xc68642 : 0xe8c49a)); e.scale.y = 1.25; e.position.set(cx - 3.5 + (k % 3) * 0.5, FY + 2.9, cz + 2.4 + Math.floor(k / 3) * 0.4); g2.add(e); }
    cyl(1, 0.8, 0.4, lit(0x8a5a3c), cx - 3, FY + 2.7, cz + 2.8, g2, 12);
    for (let k = 0; k < 4; k++) cyl(0.3, 0.25, 0.6, lit(0xf3e2b8), cx + 1 + k * 0.8, FY + 2.9, cz + 2.6, g2, 10);
    box(8, 3.2, 0.6, lit(0xffffff), cx, FY + 3.4, IZ0 + 0.5, g2); }
  // massage chairs by the windows
  for (const k of [0, 1]) { const mx = IX1 - 1.4, mz = Z - 2 + k * 3.4;
    box(2.2, 1.2, 2.2, lit(0x2b2b38), mx, FY + 0.6, mz, g2); box(0.7, 3, 2.9, lit(0x2b2b38), mx + 0.8, FY + 1.6, mz, g2);
    for (const s2 of [-1, 1]) box(1.9, 1.6, 0.4, lit(0xc0392b), mx, FY + 1.4, mz + s2 * 1.1, g2); col2(mx, mz, 2.2, 2.4, 2.2); }
  // a big TV on the left wall and mats on the floor
  box(0.2, 3.2, 5.4, 0x15171c, IX0 + 0.2, FY + 4, Z + 4, g2); box(0.05, 2.8, 5, mat(0x3a7bd5, { emissive: 0x1d4f8f }), IX0 + 0.37, FY + 4, Z + 4, g2, false);
  for (const [mx, mz] of [[-15.5, 0], [-15.5, 6], [-9, 0], [-9, 6], [-2.5, -4], [3.5, -4]]) box(3, 0.08, 5.2, lit(mx < -5 ? 0xffd6a5 : 0xbde0fe), X + mx, FY + 0.06, Z + mz, g2, false);

  BATH.furniture = colliders.slice(col0).filter(c => !BATH.ring.includes(c));
  g2.traverse(o => { if (o.isMesh) { camBlockers.push(o); o.receiveShadow = false; } });
  g.traverse(o => { if (o.isMesh) { camBlockers.push(o); o.receiveShadow = false; } });
  // one room for the lines when you walk in; not a house footprint, so villagers come and go like customers
  houseRooms.push({ x0: IX0, x1: IX1, z0: IZ0, z1: IZ1, door: [X, F1 + 3], face: 0, bath: true });
  // ceilings, for jumping: upstairs and over the stairwell / downstairs / the little sauna
  BATH.ceil = (x, z, y) => y > H - 1 || (x > S0 && x < S1 && z > SZa) ? (BATH.top ? TOP - 0.4 : Infinity) : x > X + 0.2 && x < X + 5.4 && z < Z - 8.5 ? 7.35 : H - 0.4;
  BATH.up = { x0: IX0, x1: IX1, z0: IZ0, z1: IZ1, hx: S0, hx1: S1, hz: SZa - 0.1, y: FY };
  BATH.fp = { x0: W0, x1: W1, z0: B0, z1: F1, open: true, top: TOP + 0.6 }; footprints.push(BATH.fp);
}
// rising puffs of steam: over the hot tubs inside and out of the chimney
{
  const st = canvasTex(64, 64, (x, w, h) => { const gr = x.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, w, h); });
  for (const s of bathSteam) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: st, transparent: true, depthWrite: false, opacity: 0 }));
    s.m = m; s.t = s.k; s.reset = () => { s.px = s.x ?? s.x0 + Math.random() * (s.x1 - s.x0); s.pz = s.z ?? s.z0 + Math.random() * (s.z1 - s.z0); };
    s.reset(); scene.add(m); if (!s.big) BATH.inner.push(m);
  }
}
const KILN_LINES = ['예? 890도?!! 앗 뜨거!!! 줴줴이야', '엄... 숨 막혀 근데 좋아 줴줴이야', '요이 땀 쭉쭉 빠진다 줴줴이야', '엄... 10초만 버텨보자 줴줴이야'];
let inKiln = false, kilnN = 0, sizzleT = 0, steamLineT = 0;
// 890℃: pee in the kiln flashes straight to steam
const KILN_STEAM = ['예? 오줌이 바로 증발했어?!! 줴줴이야', '엄... 890도라 닿기도 전에 김 됐어 줴줴이야', '요이 치익!!! 사우나 완성 줴줴이야'];
const kilnSteam = []; let kilnSteamI = 0;
{
  const st = canvasTex(64, 64, (x, w, h) => { const gr = x.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, w, h); });
  for (let k = 0; k < 48; k++) { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: st, transparent: true, depthWrite: false, opacity: 0 })); m.visible = false; scene.add(m); kilnSteam.push({ m, t: 1 }); }
}
function kilnPuff(x, y, z) {
  const s = kilnSteam[kilnSteamI++ % kilnSteam.length];
  Object.assign(s, { t: 0, x, y, z, vx: rand(-1.2, 1.2), vz: rand(-1.2, 1.2), r: rand(0.5, 0.9) }); s.m.visible = true;
}
function inKilnAt(x, y, z) { const K = BATH.kiln, U = BATH.up; return !!K && y > U.y - 0.3 && y < U.y + 7.6 && (x - K.x) ** 2 + (z - K.z) ** 2 < (K.r + 0.7) ** 2; }
function updateBath(dt) {
  sizzleT -= dt; steamLineT -= dt;
  for (const s of kilnSteam) {
    if (s.t >= 1) continue;
    s.t += dt / 1.1; if (s.t >= 1) { s.m.visible = false; continue; }
    s.x += s.vx * dt; s.z += s.vz * dt; s.y += dt * 3.2;
    const r = s.r * (1 + s.t * 2.2); s.m.position.set(s.x, s.y, s.z); s.m.scale.set(r * 2, r * 2, 1); s.m.material.opacity = Math.sin(s.t * Math.PI) * 0.45;
  }
  const K = BATH.kiln, U = BATH.up;
  if (K && U) {
    const now = Math.hypot(player.pos.x - K.x, player.pos.z - K.z) < K.r && Math.abs(player.pos.y - U.y) < 2;
    if (now && !inKiln) { sayMe(KILN_LINES[kilnN++ % KILN_LINES.length], 2.5); play('sizzle', { vol: 0.25, rate: 0.7 }); }
    inKiln = now;
  }
  for (const s of bathSteam) {
    s.t += dt / (s.big ? 4.5 : 3.2); if (s.t >= 1) { s.t -= 1; s.reset(); }
    const t = s.t, r = s.r * (1 + t * (s.big ? 3 : 1.6));
    s.m.position.set(s.px + Math.sin(t * 4 + s.k * 9) * 0.4 + (s.big ? t * 4 : 0), s.y + t * s.top, s.pz);
    s.m.scale.set(r * 2, r * 2, 1); s.m.material.opacity = Math.sin(t * Math.PI) * (s.big ? 0.55 : 0.32);
  }
}

// ---------- the festival square ----------
const festLights = [];
{
  const { x: X, z: Z } = FEST, H = 17;
  box(2 * H, 0.08, 2 * H, 0xe9dcc0, X, 0.04, Z, scene, false);
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) if ((i + j) % 2 === 0) box(4.4, 0.02, 4.4, 0xdcc9a3, X + i * 4.8, 0.09, Z + j * 4.8, scene, false);
  // stage at the back (north side is -z here: the road is on the +z side)
  const SZ = Z - 11;
  box(17, 1.5, 8, 0x8a5a3c, X, 0.75, SZ); addCol(X, SZ, 17.4, 8.4, 1.65);
  colliders[colliders.length - 1].hf = (z, x) => z > SZ && Math.abs(x - X) < 2.3 ? 0 : 1.65; // open where the steps come up
  box(17.4, 0.2, 8.4, 0x6b4428, X, 1.55, SZ);
  for (let k = 0; k < 3; k++) { const h = (3 - k) * 0.5; box(4, h, 1, 0x8a5a3c, X, h / 2, SZ + 4.5 + k); }
  { // walking up the steps; from the side they are solid
    const up = z => clamp((SZ + 7 - z) / 2.8 * 1.65 + 0.15, 0, 1.65);
    bathWalk.push({ x0: X - 2, x1: X + 2, z0: SZ + 4, z1: SZ + 7, h: (x, z) => up(z) });
    addCol(X, SZ + 5.5, 4, 3, 1.5); Object.assign(colliders[colliders.length - 1], { ghost: true, pr: 0.35, hf: z => up(z) - 0.8 });
  }
  box(17, 8, 0.4, 0x3a2f5b, X, 5.5, SZ - 3.9); addCol(X, SZ - 3.9, 17, 0.6);
  signBoard('골든마을 축제', 13, 2.6, X, 7.2, SZ - 3.65, 0, '#ff4f6d', '#ffffff', { border: '#ffe34d', shadow: '#9b1d33', size: 0.62 });
  for (const s2 of [-1, 1]) {
    box(0.6, 10, 0.68, 0x2b2f38, X + s2 * 8.6, 5, SZ - 3.9);
    box(2, 3, 1.6, 0x15171c, X + s2 * 7.2, 3, SZ + 2.6); addCol(X + s2 * 7.2, SZ + 2.6, 2, 1.6, 4.5);
    for (const y of [2.2, 3.6]) { const sp = cyl(0.55, 0.55, 0.1, 0x444a55, X + s2 * 7.2, y, SZ + 3.42, scene, 16); sp.rotation.x = Math.PI / 2; }
  }
  box(17.6, 0.6, 0.6, 0x2b2f38, X, 10, SZ - 3.9);
  for (let k = 0; k < 5; k++) { const c = [0xff4f6d, 0xffd23f, 0x3f9bff, 0x5ad17a, 0xb07cff][k]; cyl(0.35, 0.5, 0.8, mat(c, { emissive: c }), X - 6 + k * 3, 9.4, SZ - 3.9, scene, 10); }
  // poles with strings of lights and bunting criss-crossing the square
  const poles = [[-H + 1, -H + 9], [H - 1, -H + 9], [-H + 1, 0], [H - 1, 0], [-H + 1, H - 1], [H - 1, H - 1]];
  for (const [px, pz] of poles) { cyl(0.18, 0.22, 12, 0x6b4428, X + px, 6, Z + pz, scene, 8); addCol(X + px, Z + pz, 0.6, 0.6); }
  const bulbG = new THREE.SphereGeometry(0.22, 8, 6), flagG = new THREE.BufferGeometry();
  flagG.setAttribute('position', new THREE.Float32BufferAttribute([-0.45, 0, 0, 0.45, 0, 0, 0, -0.9, 0], 3)); flagG.computeVertexNormals();
  const BUL = [0xffe38a, 0xff9f6b, 0x9fe0ff, 0xffb3d9, 0xc9ffb0], FLG = [0xff4f6d, 0xffd23f, 0x3f9bff, 0x5ad17a, 0xb07cff, 0xff8f3f];
  const string = (a, b, kind) => {
    const n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 1.4);
    for (let k = 1; k < n; k++) {
      const t = k / n, sag = Math.sin(t * Math.PI) * 1.2;
      const x = X + a[0] + (b[0] - a[0]) * t, z = Z + a[1] + (b[1] - a[1]) * t, y = 11.6 - sag;
      if (kind === 'light') festLights.push([x, y - 0.25, z, BUL[k % BUL.length]]);
      else {
        const m = new THREE.Mesh(flagG, mat(FLG[k % FLG.length], { side: THREE.DoubleSide })); m.position.set(x, y, z); m.rotation.y = Math.atan2(b[0] - a[0], b[1] - a[1]) + Math.PI / 2; scene.add(m);
      }
    }
  };
  string(poles[0], poles[3], 'light'); string(poles[1], poles[2], 'light'); string(poles[2], poles[5], 'light'); string(poles[3], poles[4], 'light');
  string(poles[0], poles[1], 'flag'); string(poles[2], poles[3], 'flag'); string(poles[4], poles[5], 'flag');
  // all the bulbs in one instanced mesh (one draw call); they twinkle in updateFestival
  const bulbs = new THREE.InstancedMesh(bulbG, new THREE.MeshBasicMaterial({ color: 0xffffff }), festLights.length);
  festLights.forEach(([x, y, z, c], i) => { bulbs.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y, z)); bulbs.setColorAt(i, new THREE.Color(c)); });
  bulbs.userData.dyn = true; scene.add(bulbs); festLights.mesh = bulbs;
  // entrance arch on the road side
  for (const s2 of [-1, 1]) { box(1.2, 7, 1.2, 0xff4f6d, X + s2 * 5, 3.5, Z + H + 0.5); addCol(X + s2 * 5, Z + H + 0.5, 1.2, 1.2); }
  box(11.6, 1.6, 0.6, 0xffd23f, X, 7.4, Z + H + 0.5);
  signBoard('어서 오세요! 마을 축제', 10.6, 1.3, X, 7.4, Z + H + 0.85, 0, '#ffd23f', '#d6304e', { size: 0.66 });
  // food stalls along both sides
  const stalls = [['떡볶이', 0xff4f6d], ['어묵', 0x3f9bff], ['솜사탕', 0xff8fd0], ['호떡', 0xff8f3f]];
  stalls.forEach(([name, col], k) => {
    const side = k < 2 ? -1 : 1, sz = Z - 1 + (k % 2) * 9, sx = X + side * (H - 3);
    const ry = side < 0 ? Math.PI / 2 : -Math.PI / 2;
    const g = new THREE.Group(); g.position.set(sx, 0, sz); g.rotation.y = ry; scene.add(g);
    box(5, 1.8, 1.6, 0xf3ead8, 0, 0.9, 0, g); box(5.2, 0.2, 1.8, 0x8a5a3c, 0, 1.9, 0, g);
    for (const s2 of [-2.4, 2.4]) box(0.25, 4.4, 0.25, 0x8a5a3c, s2, 2.2, -1.2, g), box(0.25, 4.4, 0.25, 0x8a5a3c, s2, 2.2, 0.8, g);
    for (let j = 0; j < 6; j++) { const a = box(0.9, 0.18, 2.8, j % 2 ? 0xffffff : col, -2.25 + j * 0.9, 4.5, -0.2, g); a.rotation.x = 0.25; }
    signBoard(name, 3, 0.8, 0, 3.6, 0.85, 0, '#ffffff', '#' + new THREE.Color(col).getHexString(), { border: '#' + new THREE.Color(col).getHexString() }, g);
    // something on the counter
    if (name === '솜사탕') for (let j = 0; j < 3; j++) { const b = new THREE.Mesh(leafG, mat(0xffb3e0, { flatShading: true })); b.scale.setScalar(0.4); b.position.set(-1 + j, 2.55, 0.1); g.add(b); }
    else for (let j = 0; j < 2; j++) cyl(0.6, 0.5, 0.5, name === '어묵' ? 0xcfd6de : 0x2b2f38, -1 + j * 2, 2.25, 0, g, 14);
    addCol(sx, sz, 1.8, 5.2, 2);
  });
  // picnic tables near the entrance
  for (const tx of [-7, 7]) {
    box(5, 0.25, 2.2, 0xd9a066, X + tx, 1.6, Z + 10); for (const s2 of [-1, 1]) box(5, 0.2, 0.7, 0xb8763f, X + tx, 0.9, Z + 10 + s2 * 1.6);
    for (const s2 of [-2, 2]) box(0.25, 1.6, 0.25, 0x8a5a3c, X + tx + s2, 0.8, Z + 10);
    addCol(X + tx, Z + 10, 5, 3.6, 1.8);
  }
  // balloons tied to the stage corners
  for (const s2 of [-1, 1]) for (let k = 0; k < 3; k++) {
    const c = FLG[(k + (s2 > 0 ? 3 : 0)) % FLG.length];
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 10), mat(c)); b.scale.y = 1.2; b.position.set(X + s2 * (9.5 + k * 0.5), 6 + k * 0.7, SZ + 4 - k * 0.6); scene.add(b);
  }
}

// ---------- pee mixing into water (fountain, pools, bath tubs) ----------
// Each body of water keeps a small dye grid. Pee lands as a strong yellow cloud, drifts with the current, spreads and
// thins out, while the water as a whole (base) slowly catches up with how much has gone in.
const dyeTimeU = { value: 0 };
function dyeWater(m, cx, cz, w, d, o = {}) {
  const cell = Math.max(0.4, Math.max(w, d) / 44), nx = Math.ceil(w / cell), nz = Math.ceil(d / cell), px = new Uint8Array(nx * nz);
  const tex = new THREE.DataTexture(px, nx, nz, THREE.RedFormat, THREE.UnsignedByteType); tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.unpackAlignment = 1; tex.needsUpdate = true;
  const D = { x0: cx - w / 2, z0: cz - d / 2, w, d, nx, nz, px, tex, a: new Float32Array(nx * nz), b: new Float32Array(nx * nz), base: { value: 0 }, live: false, acc: 0, round: !!o.round, slow: o.slow || 2.5 };
  const box4 = new THREE.Vector4(D.x0, D.z0, w, d), glow = { value: o.round ? 1 : 0 };
  m.onBeforeCompile = sh => {
    sh.uniforms.uDye = { value: tex }; sh.uniforms.uDyeBox = { value: box4 }; sh.uniforms.uDyeBase = D.base; sh.uniforms.uDyeT = dyeTimeU; sh.uniforms.uDyeRound = glow;
    sh.vertexShader = 'varying vec3 vDyeW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vDyeW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vDyeW; uniform sampler2D uDye; uniform vec4 uDyeBox; uniform float uDyeBase, uDyeT, uDyeRound; float dyeK = 0.0;\n' + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      {
        vec2 q = vDyeW.xz;
        // wispy edges: bend the lookup with a few slow swirls
        vec2 e = vec2(sin(q.y * 1.9 + uDyeT * 0.9) + 0.6 * sin(q.y * 4.3 - q.x * 1.7 + uDyeT * 1.3), cos(q.x * 2.1 - uDyeT * 0.8) + 0.6 * cos(q.x * 3.9 + q.y * 2.3 - uDyeT * 1.1)) * 0.2;
        float pl = texture2D(uDye, (q + e - uDyeBox.xy) / uDyeBox.zw).r;
        dyeK = 1.0 - (1.0 - pl) * (1.0 - uDyeBase);
        float tone = dot(diffuseColor.rgb / max(diffuse, vec3(0.01)), vec3(0.3, 0.59, 0.11));
        // a trace of pee turns the water fresh green, more makes it lemon, a lot deep yellow (going straight from blue to yellow would pass through grey)
        vec3 thin = mix(mix(diffuseColor.rgb, vec3(0.30, 0.80, 0.50) * tone, smoothstep(0.0, 0.2, dyeK) * 0.8), vec3(0.82, 0.80, 0.13) * tone, smoothstep(0.06, 0.42, dyeK) * 0.96);
        diffuseColor.rgb = mix(thin, vec3(0.90, 0.56, 0.02) * tone, smoothstep(0.3, 1.0, dyeK));
        diffuseColor.a = mix(diffuseColor.a, max(diffuseColor.a, 0.92), smoothstep(0.0, 0.6, dyeK));
        if (uDyeRound > 0.5) { // rings running out from the fountain's jet
          float r = length(q), f = 1.0 / (1.0 + length(vViewPosition) * 0.03);
          diffuseColor.rgb *= 1.0 + (sin(r * 5.5 - uDyeT * 4.5 + sin(atan(q.y, q.x) * 3.0) * 0.5) * 0.07 + sin(q.x * 3.1 + uDyeT * 1.7) * sin(q.y * 2.7 - uDyeT * 1.4) * 0.05) * f;
        }
      }`).replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(0.069, 0.037, 0.0) * uDyeRound, min(1.0, dyeK * 1.4));');
  };
  // the current: the fountain pushes outwards and turns, pools turn slowly in two loops
  D.flow = new Float32Array(nx * nz * 2);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const u = (i + 0.5) / nx, v = (j + 0.5) / nz, x = (u - 0.5) * w, z = (v - 0.5) * d, r = Math.hypot(x, z) || 1, o = 0.55 * Math.max(0, 1 - r / (w * 0.5));
    D.flow.set(D.round ? [x / r * o - z * 0.16, z / r * o + x * 0.16] : [Math.sin(Math.PI * u) * Math.cos(Math.PI * 2 * v) * 0.7, -Math.cos(Math.PI * u) * Math.sin(Math.PI * 2 * v) * 0.7], (j * nx + i) * 2);
  }
  return D;
}
function dyeDrop(D, x, z, R = 0.75, k = 0.09) {
  const cw = D.w / D.nx, ch = D.d / D.nz, i = (x - D.x0) / cw - 0.5, j = (z - D.z0) / ch - 0.5, ri = R / cw, rj = R / ch; R = Math.max(R, cw * 1.2);
  for (let b = Math.max(0, Math.floor(j - rj - 1)); b <= Math.min(D.nz - 1, Math.ceil(j + rj + 1)); b++) for (let a = Math.max(0, Math.floor(i - ri - 1)); a <= Math.min(D.nx - 1, Math.ceil(i + ri + 1)); a++) {
    const f = 1 - (((a - i) * cw) ** 2 + ((b - j) * ch) ** 2) / (R * R); if (f <= 0) continue;
    const n = b * D.nx + a; D.a[n] += (1 - D.a[n]) * k * f;
  }
  D.live = true;
}
function stepDye(D, h) {
  const { nx, nz, a, b, px } = D, cw = D.w / nx, ch = D.d / nz, keep = Math.exp(-h / (D.slow * 2.2)), mix = Math.min(0.8, 1.1 * h / (cw * ch)), sw = D.round ? 1 : Math.sin(D.x0 + dyeTimeU.value * 0.15) * 0.25 + 0.75; let top = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const f0 = (j * nx + i) * 2, vx = D.flow[f0] * sw, vz = D.flow[f0 + 1] * sw; // where did this bit of water come from?
    const x = clamp(i - vx * h / cw, 0, nx - 1.001), z = clamp(j - vz * h / ch, 0, nz - 1.001), i0 = x | 0, j0 = z | 0, fx = x - i0, fz = z - j0, n = j0 * nx + i0;
    b[j * nx + i] = (a[n] * (1 - fx) + a[n + 1] * fx) * (1 - fz) + (a[n + nx] * (1 - fx) + a[n + nx + 1] * fx) * fz;
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const n = j * nx + i, c = b[n], av = (b[i ? n - 1 : n] + b[i < nx - 1 ? n + 1 : n] + b[j ? n - nx : n] + b[j < nz - 1 ? n + nx : n]) / 4;
    const k = (c + (av - c) * mix) * keep; a[n] = k; px[n] = k * 255; if (k > top) top = k;
  }
  if (top < 0.004) { D.live = false; a.fill(0); px.fill(0); }
  D.tex.needsUpdate = true;
}
function updateDye(D, stain, dt) {
  if (D.base.value < stain) D.base.value = Math.min(stain, D.base.value + (stain - D.base.value) * (1 - Math.exp(-dt / D.slow)) + dt * 0.002);
  if (!D.live) return;
  D.acc += dt; if (D.acc < 0.05) return;
  stepDye(D, Math.min(D.acc, 0.1)); D.acc = 0;
}
// ---------- park in the middle ----------
const fountainWater = [];
const fountain = { stain: 0, water: null, spout: null, group: null, cols: [], gone: false };
const flowerBeds = [];
{
  const stone = mat(0xd6d0c4), path = mat(0xe8dcc0);
  box(47.94, 0.1, 5, path, 0, 0.1, 0, scene, false);
  box(5, 0.1, 47.94, path, 0, 0.1, 0, scene, false);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 0.12, 40), path); ring.position.y = 0.11; ring.receiveShadow = true; scene.add(ring);
  // the fountain lives in its own group (kept out of the static merge) so it can sink into the ground later
  const fg = new THREE.Group(); scene.add(fg); fountain.group = fg;
  cyl(5, 5.3, 1.4, stone, 0, 0.7, 0, fg, 32);
  const water = cyl(4.4, 4.4, 1.45, new THREE.MeshLambertMaterial({ color: 0x5ab4f0, emissive: 0x0d3550 }), 0, 0.75, 0, fg, 32); water.castShadow = false; fountain.water = water; fountain.dye = dyeWater(water.material, 0, 0, 9, 9, { round: true, slow: 2.2 });
  cyl(0.8, 1.1, 3.6, stone, 0, 2, 0, fg, 16);
  cyl(2.2, 1.4, 0.6, stone, 0, 3.8, 0, fg, 24);
  const spout = cyl(0.25, 0.6, 2.2, new THREE.MeshLambertMaterial({ color: 0xbfe6ff, emissive: 0x335577, transparent: true, opacity: 0.8 }), 0, 5, 0, fg, 12); fountain.spout = spout;
  spout.castShadow = false; fountainWater.push(spout);
  fg.traverse(o => { o.userData.dyn = true; });
  addCol(0, 0, 10, 10, 1.5); fountain.cols = [colliders[colliders.length - 1]];
  addCol(0, 0, 2.4, 2.4, 6.4); fountain.cols.push(colliders[colliders.length - 1]); // centre pillar and bowl: solid, too tall to climb
  // benches & flower beds
  const flowers = [0xff6b8b, 0xffd23f, 0xffffff, 0xb07cff, 0xff8f3f];
  for (const [x, z, ry] of [[12, 4.5, 0], [-12, 4.5, 0], [12, -4.5, Math.PI], [-12, -4.5, Math.PI], [4.5, 13, Math.PI / 2], [-4.5, -13, -Math.PI / 2]]) {
    const g = new THREE.Group();
    box(4, 0.3, 1.3, 0xb8763f, 0, 1.3, 0, g); box(4, 1.2, 0.25, 0xb8763f, 0, 2.1, -0.6, g);
    for (const s of [-1.6, 1.6]) box(0.25, 1.3, 1.2, 0x2f3540, s, 0.65, 0, g);
    g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    addCol(x, z, ry % Math.PI ? 1.6 : 4.2, ry % Math.PI ? 4.2 : 1.6, 2.7);
  }
  for (const [x, z] of [[14, 14], [-14, 14], [14, -14], [-14, -14]]) {
    const bed = { x, z, n: 0, buds: [] };
    flowerBeds.push(bed);
    box(8, 0.6, 8, 0x7a5236, x, 0.3, z, scene, false);
    // small flowers to start with (set up with the bloom system below); watering grows them big
    for (let i = 0; i < 26; i++) bed.buds.push([x + rand(-3.3, 3.3), z + rand(-3.3, 3.3)]);
    tree(x + (x > 0 ? 6 : -6), z + (z > 0 ? 6 : -6), 1.2);
    addCol(x, z, 8, 8, 0.7);
  }
  // ice cream cart with a striped umbrella
  const g = new THREE.Group();
  box(3.2, 1.8, 1.8, 0xfff3f8, 0, 1.5, 0, g);
  box(3.3, 0.25, 1.9, 0xff8fbf, 0, 2.5, 0, g);
  box(3.24, 0.4, 1.84, 0x7fd1e8, 0, 0.9, 0, g);
  for (const s2 of [-1, 1]) { const w = cyl(0.45, 0.45, 0.25, 0x333333, s2 * 1.1, 0.45, 1, g, 14); w.rotation.x = Math.PI / 2; }
  for (const [c, x] of [[0xffe08a, -0.8], [0xff9ec4, 0], [0x9be38f, 0.8]]) {
    cyl(0.18, 0.05, 0.5, 0xd9a25e, x, 2.85, 0, g, 8);
    const sc = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), new THREE.MeshLambertMaterial({ color: c })); sc.position.set(x, 3.2, 0); g.add(sc);
  }
  cyl(0.07, 0.07, 3.4, 0x888888, 1.3, 3.6, 0, g, 6);
  for (let k = 0; k < 8; k++) {
    const seg = new THREE.Mesh(new THREE.ConeGeometry(2.2, 0.9, 8, 1, true, k * Math.PI / 4, Math.PI / 4), new THREE.MeshLambertMaterial({ color: k % 2 ? 0xffffff : 0xff6fa8, side: THREE.DoubleSide }));
    seg.position.set(1.3, 5.6, 0); seg.castShadow = true; g.add(seg);
  }
  g.position.set(20, 0, -20); g.rotation.y = -Math.PI * 0.75; scene.add(g);
  addCol(20, -20, 3.4, 3.4);
}

// ---------- the water park (골든 워터파크) ----------
// a big wave pool, a kiddie pool, a slide tower with a yellow wave slide and a blue spiral slide
const waterPark = { stain: 0, shown: -1, waters: [], rideA: null, rideB: null, stairs: { x: 138.5, z: 47.5 }, walk: [], starts: [] };
function halfPipe(path, r, segs, inner, rim, taper = 3) {
  // a U-shaped chute following the rider's path (the path is the bottom of the chute)
  const up = new THREE.Vector3(0, 1, 0), pos = [], col = [], idx = [], RAD = 12, cA = new THREE.Color(inner), cB = new THREE.Color(rim);
  const t = new THREE.Vector3(), side = new THREE.Vector3(), down = new THREE.Vector3(), c = new THREE.Vector3();
  const L = path.getLength();
  for (let i = 0; i <= segs; i++) {
    const u = i / segs; path.getTangentAt(u, t); path.getPointAt(u, c);
    const k = Math.min(1, u * L / taper), span = 1.9 + (Math.PI + 0.7 - 1.9) * k * k * (3 - 2 * k);
    side.crossVectors(t, up).normalize(); down.crossVectors(side, t).normalize().negate();
    c.addScaledVector(down, -r * 0.92);   // centre of the chute's circle, above the rider's path
    for (let j = 0; j <= RAD; j++) {
      const th = Math.PI / 2 - span / 2 + span * j / RAD;
      pos.push(c.x + (Math.cos(th) * side.x + Math.sin(th) * down.x) * r, c.y + (Math.cos(th) * side.y + Math.sin(th) * down.y) * r, c.z + (Math.cos(th) * side.z + Math.sin(th) * down.z) * r);
      const k = j < 2 || j > RAD - 2 ? cB : cA; col.push(k.r, k.g, k.b);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < RAD; j++) {
    const a = i * (RAD + 1) + j, b = a + RAD + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  m.castShadow = true; m.receiveShadow = true; m.userData.dyn = true; scene.add(m);
  return m;
}
{
  const { x0: X0, x1: X1, z0: Z0, z1: Z1 } = WP;
  // deck tiles everywhere except the pools (and the coping round them)
  const sub = (rects, h) => {
    const out = [];
    for (const r of rects) {
      if (h.x0 >= r.x1 || h.x1 <= r.x0 || h.z0 >= r.z1 || h.z1 <= r.z0) { out.push(r); continue; }
      if (h.x0 > r.x0) out.push({ x0: r.x0, x1: h.x0, z0: r.z0, z1: r.z1 });
      if (h.x1 < r.x1) out.push({ x0: h.x1, x1: r.x1, z0: r.z0, z1: r.z1 });
      const xa = Math.max(r.x0, h.x0), xb = Math.min(r.x1, h.x1);
      if (h.z0 > r.z0) out.push({ x0: xa, x1: xb, z0: r.z0, z1: h.z0 });
      if (h.z1 < r.z1) out.push({ x0: xa, x1: xb, z0: h.z1, z1: r.z1 });
    }
    return out;
  };
  let deck = [{ x0: X0, x1: X1, z0: Z0, z1: Z1 }];
  for (const q of POOLS) deck = sub(deck, { x0: q.x0 - 1.4, x1: q.x1 + 1.4, z0: q.z0 - 1.4, z1: q.z1 + 1.4 });
  const deckM = mat(0xf3e9d6), deckM2 = mat(0xe8dcc4);
  for (const r of deck) box(r.x1 - r.x0, 0.12, r.z1 - r.z0, deckM, (r.x0 + r.x1) / 2, 0, (r.z0 + r.z1) / 2, scene, false);
  // a darker path from the gate to the pools
  box(30, 0.02, 6, deckM2, X0 + 15, 0.07, WP.gate, scene, false);
  // the pools: tiled walls and floor, white coping, see-through water
  const wallM = mat(0x86d8f2), floorM = mat(0x5cc0ea), copeM = mat(0xffffff), laneM = mat(0x2f86c9);
  const rippleTex = canvasTex(256, 256, (x, w, h) => {
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
    x.strokeStyle = 'rgba(170,230,255,1)'; x.lineWidth = 5;
    for (let k = 0; k < 14; k++) { x.beginPath(); const y0 = rand(0, h); x.moveTo(-10, y0); for (let q = 0; q <= 8; q++) x.lineTo(q * w / 8, y0 + Math.sin(q * 1.7 + k) * 14); x.stroke(); }
  });
  rippleTex.wrapS = rippleTex.wrapT = THREE.RepeatWrapping;
  for (const q of POOLS) {
    const w = q.x1 - q.x0, d = q.z1 - q.z0, cx = (q.x0 + q.x1) / 2, cz = (q.z0 + q.z1) / 2, wh = -0.18 - q.floor;
    box(w + 1.2, 0.4, d + 1.2, floorM, cx, q.floor - 0.2, cz, scene, false);
    box(0.6, wh, d + 1.2, wallM, q.x0 - 0.3, q.floor + wh / 2, cz, scene, false); box(0.6, wh, d + 1.2, wallM, q.x1 + 0.3, q.floor + wh / 2, cz, scene, false);
    box(w, wh, 0.6, wallM, cx, q.floor + wh / 2, q.z0 - 0.3, scene, false); box(w, wh, 0.6, wallM, cx, q.floor + wh / 2, q.z1 + 0.3, scene, false);
    box(w + 2.8, 0.3, 1.4, copeM, cx, -0.03, q.z0 - 0.7, scene, false); box(w + 2.8, 0.3, 1.4, copeM, cx, -0.03, q.z1 + 0.7, scene, false);
    box(1.4, 0.3, d, copeM, q.x0 - 0.7, -0.03, cz, scene, false); box(1.4, 0.3, d, copeM, q.x1 + 0.7, -0.03, cz, scene, false);
    if (q.kind === 'main') for (let k = 1; k < 5; k++) box(0.5, 0.04, d - 4, laneM, q.x0 + w * k / 5, q.floor + 0.02, cz, scene, false);
    const tex = rippleTex.clone(); tex.needsUpdate = true; tex.repeat.set(w / 12, d / 12);
    const wm = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshPhongMaterial({ map: tex, color: 0x3cc4f2, transparent: true, opacity: 0.72, shininess: 120, specular: 0xffffff, depthWrite: false }));
    wm.rotation.x = -Math.PI / 2; wm.position.set(cx, q.water, cz); wm.userData.dyn = true; wm.renderOrder = 1; scene.add(wm);
    waterPark.waters.push(wm); q.wm = wm; q.stain = 0; if (q.bath) BATH.inner.push(wm); q.dye = dyeWater(wm.material, cx, cz, w, d, { slow: q.kind === 'main' ? 4.5 : 2.5 });
    // ladders out of the big pool
    if (q.kind === 'main') for (const lz of [q.z0 + 6, q.z1 - 10]) for (const s2 of [-0.5, 0.5]) {
      const lx = q.x0 + 0.25;
      cyl(0.09, 0.09, 3.6, 0xdddddd, lx + 0.2, q.floor + 2.6, lz + s2, scene, 6);
    }
  }
  // kiddie pool: a big mushroom that rains water
  { const q = POOLS[1], cx = (q.x0 + q.x1) / 2, cz = (q.z0 + q.z1) / 2;
    cyl(0.6, 0.8, 4.4, 0xfff3d6, cx, q.floor + 2.2, cz, scene, 12);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(3.2, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat(0xff5a7a)); cap.scale.y = 0.55; cap.position.set(cx, q.floor + 4.3, cz); cap.castShadow = true; scene.add(cap);
    for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; const dot = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), mat(0xffffff)); dot.position.set(cx + Math.cos(a) * 2.2, q.floor + 5.2, cz + Math.sin(a) * 2.2); scene.add(dot); }
    addCol(cx, cz, 1.4, 1.4); }

  // fence all round, with the gate where the cross street ends
  const fenceM = mat(0xffffff), fenceC = mat(0x3fb6e8);
  const fence = (ax, az, bx, bz) => {
    const L = Math.hypot(bx - ax, bz - az), along = Math.abs(bx - ax) > Math.abs(bz - az);
    for (let t = 0; t <= L; t += 3) { const k = t / L; box(0.3, 1.6, 0.3, fenceM, ax + (bx - ax) * k, 0.8, az + (bz - az) * k); }
    for (const y of [0.7, 1.4]) box(along ? L : 0.14, 0.18, along ? 0.14 : L, fenceC, (ax + bx) / 2, y, (az + bz) / 2, scene, false);
    addCol((ax + bx) / 2, (az + bz) / 2, along ? L : 0.4, along ? 0.4 : L, 1.8); // low: you can hop over it
  };
  const fx0 = X0 + 0.3, fx1 = X1 - 0.3, fz0 = Z0 + 0.3, fz1 = Z1 - 0.3;
  fence(fx0, fz0, fx1, fz0); fence(fx0, fz1, fx1, fz1); fence(fx1, fz0, fx1, fz1);
  fence(fx0, fz0, fx0, WP.gate - 5.5); fence(fx0, WP.gate + 5.5, fx0, fz1);
  // the gate: two striped towers and the park's name
  for (const s2 of [-1, 1]) {
    box(1.6, 9, 1.6, 0x3fb6e8, fx0, 4.5, WP.gate + s2 * 6.3); addCol(fx0, WP.gate + s2 * 6.3, 1.6, 1.6, 12);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(1.2, 14, 10), mat(0xffd23f)); ball.position.set(fx0, 10.2, WP.gate + s2 * 6.3); ball.castShadow = true; scene.add(ball);
  }
  box(1, 1.8, 14.4, 0xffffff, fx0, 8.2, WP.gate);
  signBoard('골든 워터파크', 13.4, 1.6, fx0 - 0.55, 8.2, WP.gate, -Math.PI / 2, '#3fb6e8', '#ffffff', { border: '#ffd23f', shadow: '#1d6fa8', size: 0.66 });
  signBoard('골든 워터파크', 13.4, 1.6, fx0 + 0.55, 8.2, WP.gate, Math.PI / 2, '#3fb6e8', '#ffffff', { border: '#ffd23f', shadow: '#1d6fa8', size: 0.66 });

  // slide tower: platform at 12 with a striped roof, stairs on the east side
  const PY = 12, TX0 = 126, TX1 = 134, TZ0 = 20, TZ1 = 28;
  const towerM = mat(0xff8f3f), postM = mat(0xffffff);
  for (const [px, pz] of [[TX0 + 0.5, TZ0 + 0.5], [TX1 - 0.5, TZ0 + 0.5], [TX0 + 0.5, TZ1 - 0.5], [TX1 - 0.5, TZ1 - 0.5]]) {
    cyl(0.45, 0.5, PY - 0.6, postM, px, (PY - 0.6) / 2, pz, scene, 10); addCol(px, pz, 1, 1, 14);
    cyl(0.18, 0.18, 7.25, postM, px, PY + 3.66, pz, scene, 6);
  }
  box(TX1 - TX0, 0.6, TZ1 - TZ0, towerM, (TX0 + TX1) / 2, PY - 0.3, (TZ0 + TZ1) / 2);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(6.6, 2.6, 4), mat(0x3fb6e8)); roof.rotation.y = Math.PI / 4; roof.position.set((TX0 + TX1) / 2, PY + 8.75, (TZ0 + TZ1) / 2); roof.castShadow = true; scene.add(roof);
  box(9.2, 0.3, 9.2, 0x2f9fd6, (TX0 + TX1) / 2, PY + 7.35, (TZ0 + TZ1) / 2, scene, false); // ceiling the posts hold up
  // railings (gaps where the slides start and the stairs arrive)
  // (the railings themselves are built further down, once the landing is known)
  signBoard('워터 슬라이드', 6, 1.1, (TX0 + TX1) / 2, PY + 1.98, TZ1 + 0.02, 0, '#ffd23f', '#e0453a', { size: 0.62 });
  signBoard('워터 슬라이드', 6, 1.1, (TX0 + TX1) / 2, PY + 1.98, TZ1 - 0.22, Math.PI, '#ffd23f', '#e0453a', { size: 0.62 });
  // stairs (x 137..140, from z 45 down at the bottom to z 29 at the top) and the landing
  const SX = 138.5, SZ0 = 29, SZ1 = 45, NST = 24;
  for (let k = 0; k < NST; k++) {
    const y = (k + 1) * PY / NST, z = SZ1 - (k + 0.5) * (SZ1 - SZ0) / NST;
    const dz = (SZ1 - SZ0) / NST + (k === NST - 1 ? -0.02 : 0.05);
    box(3, 0.22, dz, 0xd9d0c0, SX, y - 0.11, k === NST - 1 ? SZ0 + 0.01 + dz / 2 : z, scene, false);
  }
  const sl = Math.hypot(SZ1 - SZ0, PY), ang = Math.atan2(PY, SZ1 - SZ0);
  for (const s2 of [-1.6, 1.6]) {
    const st = box(0.25, 0.7, sl, towerM, SX + s2, PY / 2, (SZ0 + SZ1) / 2); st.rotation.x = ang;
    const rail = box(0.12, 0.12, sl, postM, SX + s2, PY / 2 + 1.34, (SZ0 + SZ1) / 2, scene, false); rail.rotation.x = ang;
  }
  box(6.5, 0.6, 5.5, towerM, 137.25, PY - 0.3, 26.25); // one wide landing from the stairs to the platform
  for (const pz of [SZ0 + 4, SZ0 + 10]) { const y = PY * (1 - (pz - SZ0) / (SZ1 - SZ0)); for (const s2 of [-1.4, 1.4]) cyl(0.2, 0.2, y - 0.3, postM, SX + s2, (y - 0.3) / 2, pz, scene, 6); }
  for (const s2 of [-1.4, 1.4]) cyl(0.2, 0.2, PY - 0.6, postM, SX + s2, (PY - 0.6) / 2, 26.5, scene, 6);
  // walkable: the stairs (a ramp under the steps), the two landings and the platform; side rails keep you on them
  waterPark.walk.push({ x0: SX - 1.5, x1: SX + 1.5, z0: SZ0, z1: SZ1, h: (x, z) => Math.min(PY, (SZ1 - z) / (SZ1 - SZ0) * PY + 0.5) });
  for (const [x0, x1, z0, z1] of [[TX0, TX1, TZ0, TZ1], [133.4, 140.5, 23.5, SZ0 + 0.01]]) waterPark.walk.push({ x0, x1, z0, z1, h: () => PY });
  const railCol = (cx, cz, w, d, y0, h) => { addCol(cx, cz, w, d, h); colliders[colliders.length - 1].y0 = y0; };
  for (const s2 of [-2, 2]) { railCol(SX + s2, (SZ0 + SZ1) / 2 + 0.5, 0.2, SZ1 - SZ0 + 1, 0, PY + 1.3); colliders[colliders.length - 1].hf = z => clamp((SZ1 - z) / (SZ1 - SZ0) * PY + 0.5, 0, PY) + 1.5; }
  railCol(SX, SZ0 - 0.1, 3.2, 0.2, 0, PY - 2.5);                   // no sneaking in under the stairs
  // one railing outline round the platform + landing: pieces butt end to end (no overlaps), openings at
  // the yellow mouth (south), the blue mouth (west) and where the stairs arrive (north of the landing)
  const RH = 1.4;
  for (const [x0, x1, z0, z1] of [
    [TX0, 128.4, TZ0, TZ0 + 0.2], [131.6, TX1, TZ0, TZ0 + 0.2],          // platform south, either side of the yellow mouth
    [TX1 - 0.2, TX1, TZ0 + 0.2, 23.5],                                    // platform east, up to the landing
    [TX1 - 0.2, 140.5, 23.5, 23.7],                                       // landing south
    [140.3, 140.5, 23.7, 28.8],                                           // landing east
    [140.1, 140.5, 28.8, SZ0], [TX1, 136.9, 28.8, SZ0],                   // landing north, either side of the stairs
    [TX1, TX1 + 0.2, TZ1, 28.8],                                          // the step between landing and platform
    [TX0, TX1 + 0.2, TZ1 - 0.2, TZ1],                                     // platform north
    [TX0, TX0 + 0.2, TZ0 + 0.2, 23.6], [TX0, TX0 + 0.2, 27.3, TZ1 - 0.2]  // platform west, either side of the blue mouth
  ]) {
    const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    box(w, RH, d, postM, cx, PY + RH / 2, cz, scene, false); railCol(cx, cz, w, d, PY - 0.5, PY + RH);
  }
  // "ride here" mat at the bottom of the stairs
  box(3.2, 0.04, 2.6, 0xffd23f, SX, 0.08, SZ1 + 1.8, scene, false);
  for (const s2 of [-1, 1]) signBoard('계단 올라가서 슬라이드 ↑', 4.6, 1, SX + 1.95 + s2 * 0.06, 2.2, SZ1 + 1.6, s2 * Math.PI / 2, '#ffffff', '#e0453a', { border: '#e0453a', size: 0.55 });
  cyl(0.1, 0.1, 2.2, postM, SX + 1.95, 1.1, SZ1 + 1.6, scene, 6);

  // the slides. Each is the path the rider's bottom follows.
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const yellow = new THREE.CatmullRomCurve3([V(130, PY + 0.03, TZ0), V(130, PY - 0.05, 18.4), V(130, PY - 0.6, 16.6), V(128.5, 9.6, 13), V(131.5, 7.3, 8.5), V(129, 4.9, 4.8), V(130.5, 2.1, 1), V(130, 0.1, -3), V(130, -0.3, -6)], false, 'centripetal');
  const sp = [V(TX0, PY + 0.03, 25.4), V(124.5, PY - 0.05, 25.45), V(122.4, PY - 0.3, 26.7), V(120.3, PY - 0.55, 29.3)];
  for (let k = 0; k <= 26; k++) { const a = Math.PI / 2 + k / 26 * Math.PI * 2.5, y = PY - 0.8 - k / 26 * 8.2; sp.push(V(117 + Math.cos(a) * 7, y, 24 + Math.sin(a) * 7)); }
  sp.push(V(110.2, 2.4, 16), V(110.6, 0.9, 8), V(111, -0.1, 0), V(111, -0.3, -4));
  const blue = new THREE.CatmullRomCurve3(sp, false, 'centripetal');
  halfPipe(yellow, 1.5, 120, 0xffd23f, 0xffffff);
  // the chutes are solid: a run of small blocks along each one (from just past the mouth to just before the
  // splash-down). Each has a bottom, so you can still walk underneath where the chute is high enough.
  for (const [curve, r] of [[yellow, 1.5], [blue, 1.6]]) {
    const L = curve.getLength(), n = Math.ceil(L);
    for (let i = 0; i <= n; i++) {
      const sl = i / n * L; if (sl < 2.5 || sl > L - 3) continue;
      const q = curve.getPointAt(sl / L);
      railCol(q.x, q.z, r * 1.6, r * 1.6, q.y - 0.3, q.y + r * 1.8); colliders[colliders.length - 1].chute = true;
    }
  }
  // start pads on the platform floor, so each mouth reads as 'sit here and go'
  box(3, 0.1, 1.4, 0xffd23f, 130, PY + 0.03, TZ0 + 0.9, scene, false);
  box(1.4, 0.1, 3.2, 0x2f80ed, TX0 + 0.9, PY + 0.03, 25.4, scene, false);
  halfPipe(blue, 1.6, 260, 0x2f80ed, 0xffffff);
  // supports under the chutes (not where another part of the slide is underneath)
  for (const [curve, n] of [[yellow, 9], [blue, 22]]) {
    const pts = curve.getSpacedPoints(200);
    for (let i = 3; i < n; i++) {
      const p = curve.getPointAt(i / n);
      if (p.y < 1.5 || poolAt(p.x, p.z)) continue;
      if (pts.some(q => q.y < p.y - 2 && Math.hypot(q.x - p.x, q.z - p.z) < 2.6)) continue;
      cyl(0.22, 0.26, p.y - 0.2, postM, p.x, (p.y - 0.2) / 2, p.z, scene, 8); addCol(p.x, p.z, 0.6, 0.6, 2);
    }
  }
  // the spiral's centre pole
  cyl(0.5, 0.6, PY - 1, postM, 117, (PY - 1) / 2, 24, scene, 10); addCol(117, 24, 1.2, 1.2, 14);
  // the way up: from the mat to the top of the stairs, then across the platform to the chosen slide
  const climb = end => new THREE.CatmullRomCurve3([V(SX, 0.06, SZ1 + 2), V(SX, 0.3, SZ1 - 0.3), V(SX, PY, SZ0 + 0.6), V(SX - 1.2, PY, 27), V(133, PY, 25.5), end], false, 'centripetal');
  waterPark.rideA = { name: '노란 파도 슬라이드', climb: climb(V(130, PY, 22.2)), slide: yellow, at: V(130, PY, 21.2) };
  waterPark.rideB = { name: '파란 회오리 슬라이드', climb: climb(V(127.4, PY, 25.4)), slide: blue, at: V(127.2, PY, 25.4) };
  for (const r of [waterPark.rideA, waterPark.rideB]) { r.climbL = r.climb.getLength(); r.slideL = r.slide.getLength(); }

  // sun loungers and umbrellas on the south deck, a snack bar, lifeguard chair, palms
  const stripes = [[0xff5a5a, 0xffffff], [0x3f9bff, 0xffffff], [0xffd23f, 0xff8f3f], [0x5ad17a, 0xffffff]];
  const umbrella = (x, z, k) => {
    const g = new THREE.Group(), [c1, c2] = stripes[k % stripes.length];
    cyl(0.12, 0.12, 4.6, 0xeeeeee, 0, 2.3, 0, g, 6);
    for (let q = 0; q < 8; q++) { const seg = new THREE.Mesh(new THREE.ConeGeometry(3, 1.2, 8, 1, true, q * Math.PI / 4, Math.PI / 4), mat(q % 2 ? c1 : c2, { side: THREE.DoubleSide })); seg.position.y = 4.6; seg.castShadow = true; g.add(seg); }
    g.position.set(x, 0, z); scene.add(g); addCol(x, z, 0.5, 0.5);
  };
  const lounger = (x, z, c) => {
    box(1.6, 0.5, 4, 0xffffff, x, 0.35, z); box(1.4, 0.12, 2.6, c, x, 0.66, z + 0.5, scene, false);
    const back = box(1.6, 0.25, 1.6, 0xffffff, x, 1.05, z - 1.7); back.rotation.x = -0.6;
    addCol(x, z, 1.6, 4, 1);
  };
  const LC = [0xff8fb1, 0x7fc8ff, 0xffe066, 0x7fd18b];
  for (let i = 0; i < 6; i++) for (const zz of [-56, -68]) { const x = 104 + i * 5.4; lounger(x, zz, LC[(i + (zz < -60)) % 4]); if (i % 2 === 0) umbrella(x + 2.7, zz + 0.5, i + (zz < -60)); }
  // snack bar
  { const x = 134, z = -66;
    box(8, 3, 4, 0xfff3d6, x, 1.5, z); addCol(x, z, 8, 4, 3.2);
    box(8.6, 0.3, 5, 0xff5a7a, x, 5.6, z + 0.4);
    for (const s2 of [-3.8, 3.8]) cyl(0.15, 0.15, 2.6, 0xffffff, x + s2, 4.3, z + 2.6, scene, 6);
    signBoard('매점', 3, 1, x, 4.2, z - 2.05, Math.PI, '#ff5a7a', '#ffffff', { size: 0.62 });
    for (let k = 0; k < 3; k++) { const ice = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.7, 8), mat(0xe0a040)); ice.rotation.x = Math.PI; ice.position.set(x - 1.5 + k * 1.5, 3.4, z - 1.6); scene.add(ice);
      const sc = new THREE.Mesh(new THREE.SphereGeometry(0.3, 8, 6), mat([0xff8fb1, 0xffffff, 0x8b5e3c][k])); sc.position.set(x - 1.5 + k * 1.5, 3.85, z - 1.6); scene.add(sc); } }
  // lifeguard chair by the big pool
  { const x = 139, z = -18;
    for (const [a, b] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) box(0.2, 4, 0.2, 0xffffff, x + a, 2, z + b, scene, false);
    box(1.8, 0.3, 1.8, 0xff3b30, x, 4.1, z); box(1.8, 1.4, 0.25, 0xff3b30, x + 0.8, 4.9, z); addCol(x, z, 1.8, 1.8, 4.3);
    signBoard('안전요원', 2.4, 0.7, x - 0.92, 3, z, -Math.PI / 2, '#ff3b30', '#ffffff', { size: 0.6 }); }
  // palms in the corners and along the fence
  for (const [x, z] of [[102, -78], [138, -78], [102, 78], [138, 78], [102, 12], [138, 12], [102, 40], [138, 66], [120, 74]]) { palm(x, z, rand(0.8, 1.05)); addCol(x, z, 0.9, 0.9); }
  // beach balls and rings lying about
  for (let k = 0; k < 6; k++) {
    const bb = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 8), mat([0xff5a5a, 0xffd23f, 0x3f9bff][k % 3])); bb.position.set(rand(103, 137), 0.66, rand(-46, -80) * (k % 2 ? 1 : 1)); bb.position.z = rand(-79, -46); bb.castShadow = true; scene.add(bb);
  }
  for (let k = 0; k < 4; k++) { const ring = new THREE.Mesh(ringG, mat([0xff5a7a, 0xffd23f, 0x5ad17a, 0x3f9bff][k])); ring.scale.setScalar(1.1); ring.rotation.x = Math.PI / 2; ring.position.set(108 + k * 7, -0.3, -12 - k * 6); ring.userData.dyn = true; scene.add(ring); waterPark.rings = (waterPark.rings || []).concat(ring); }
}

// ---------- the sea around the island ----------
const SEA_N = 128, SEA_C = 10, SEA_R = 390; // stain map: cells and their size; how far out a giant can wade
const sea = { mat: null, foam: null, boat: null, map: new Uint8Array(SEA_N * SEA_N * 2), gotG: 0, allG: 0, doneG: false, tex: null, need: 0, got: 0, all: 0, done: false, dirty: false, t: 0 };
sea.view = new Uint8Array(sea.map.length); // what is drawn: eases towards the map, so patches soak in instead of popping up
sea.tex = new THREE.DataTexture(sea.view, SEA_N, SEA_N, THREE.RGFormat); sea.tex.magFilter = sea.tex.minFilter = THREE.LinearFilter; sea.tex.needsUpdate = true;
const seaCell = i => (i - SEA_N / 2 + 0.5) * SEA_C;
const seaCounts = new Uint8Array(SEA_N * SEA_N); // the cells that make up "the whole sea"
for (let j = 0; j < SEA_N; j++) for (let i = 0; i < SEA_N; i++) { const x = seaCell(i), z = seaCell(j); if (shoreDist(x, z) > 4 && Math.hypot(x, z) < SEA_R + 10) { seaCounts[j * SEA_N + i] = 1; sea.need++; } }
const seaBox = [SEA_N, 0, SEA_N, 0]; // the part of the map still soaking in: x0, x1, z0, z1
function stainSea(x, z, R, k, gold) {
  const c = SEA_N / 2, i0 = Math.max(1, Math.floor((x - R) / SEA_C + c)), i1 = Math.min(SEA_N - 2, Math.ceil((x + R) / SEA_C + c)), j0 = Math.max(1, Math.floor((z - R) / SEA_C + c)), j1 = Math.min(SEA_N - 2, Math.ceil((z + R) / SEA_C + c));
  seaBox[0] = Math.max(2, Math.min(seaBox[0], i0 - 2)); seaBox[1] = Math.min(SEA_N - 3, Math.max(seaBox[1], i1 + 2)); seaBox[2] = Math.max(2, Math.min(seaBox[2], j0 - 2)); seaBox[3] = Math.min(SEA_N - 3, Math.max(seaBox[3], j1 + 2));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const d = Math.hypot(seaCell(i) - x, seaCell(j) - z); if (d > R) continue;
    const n = j * SEA_N + i, add = k * Math.min(1, (1 - d / R) * 2.2);
    for (let c = 0; c < (gold ? 2 : 1); c++) { // golden pee does both; plain pee leaves gold alone
      const q = n * 2 + c, was = sea.map[q], v = Math.min(255, was + add); if (v === was) continue;
      sea.map[q] = v; sea.dirty = true; if (seaCounts[n] && was < 110 && sea.map[q] >= 110) { if (c) sea.gotG++; else sea.got++; }
    }
  }
}
{
  // gently waving water, turquoise in the shallows and deep blue further out
  const N = 100, S = 1800, g = new THREE.PlaneGeometry(S, S, N, N); g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
  // the outermost cells are stretched far out, so there's no edge to see even from out at sea
  const far = v => Math.abs(v) > 720 ? Math.sign(v) * (720 + (Math.abs(v) - 720) * 5) : v;
  for (let i = 0; i < pos.count; i++) { pos.setX(i, far(pos.getX(i))); pos.setZ(i, far(pos.getZ(i))); }
  g.computeBoundingSphere();
  const shallow = new THREE.Color(0x46d6cf), mid = new THREE.Color(0x2a9be0), deep = new THREE.Color(0x1d6fc4);
  for (let i = 0; i < pos.count; i++) {
    const d = shoreDist(pos.getX(i), pos.getZ(i));
    if (d < -30) pos.setY(i, -40);   // under the island: out of the way of the pools
    if (d < 60) c.copy(shallow).lerp(mid, clamp(d / 60, 0, 1)); else c.copy(mid).lerp(deep, clamp((d - 60) / 220, 0, 1));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 90, specular: 0x9fd8ff, transparent: true, opacity: 0.9 });
  m.onBeforeCompile = sh => {
    sh.uniforms.uT = { value: 0 }; sh.uniforms.uStain = { value: sea.tex }; sh.uniforms.uAll = { value: 0 }; sh.uniforms.uAllG = { value: 0 }; sh.uniforms.uGoldCap = { value: goldCap }; sea.mat = sh;
    // where a giant has been at it the water turns yellow (still darker where it's deep)
    sh.fragmentShader = 'uniform sampler2D uStain, uGoldCap; uniform float uAll, uAllG, uT; varying vec2 vSea;\n' + sh.fragmentShader.replace('#include <color_fragment>',
      `#include <color_fragment>
      vec2 sw = vSea + vec2(sin(vSea.y * 0.11 + uT * 0.7) + 0.5 * sin(vSea.y * 0.31 + vSea.x * 0.12 + uT * 1.1), cos(vSea.x * 0.13 + uT * 0.6) + 0.5 * cos(vSea.x * 0.27 - vSea.y * 0.16 + uT * 0.9)) * 3.4;
      vec2 sm = texture2D(uStain, sw / ${(SEA_N * SEA_C).toFixed(1)} + 0.5).rg;
      float st = max(smoothstep(0.06, 0.72, sm.r), uAll), sg = max(smoothstep(0.2, 0.6, sm.g), uAllG); st = max(st, smoothstep(0.0, 0.5, sg)); // (yellow leads, so blue never blends to grey)
      float sl = 0.72 + 0.7 * diffuseColor.g; diffuseColor.rgb = mix(mix(mix(diffuseColor.rgb, vec3(0.16, 0.66, 0.42) * sl, smoothstep(0.0, 0.25, st) * 0.8), vec3(0.80, 0.80, 0.12) * sl, smoothstep(0.08, 0.5, st)), vec3(1.0, 0.62, 0.015) * sl, smoothstep(0.25, 1.0, st) * 0.97); diffuseColor.a = mix(diffuseColor.a, 0.97, max(st, sg));`).replace('#include <opaque_fragment>',
      `if (sg > 0.0) { // molten gold: the same metal as gilded houses, with waves rolling through the shine
        float fd = 1.0 / (1.0 + length(vViewPosition) * 0.006);
        vec3 wn = vec3(sin(vSea.x * 0.09 + vSea.y * 0.05 + uT * 1.1) * 0.22 + sin(vSea.x * 0.31 - vSea.y * 0.17 + uT * 1.9) * 0.12 * fd, 1.0, cos(vSea.y * 0.08 - vSea.x * 0.04 + uT * 0.9) * 0.22 + cos(vSea.y * 0.27 + vSea.x * 0.21 + uT * 1.6) * 0.12 * fd);
        vec3 gn = normalize((viewMatrix * vec4(wn, 0.0)).xyz), vd = normalize(vViewPosition), ax = normalize(vec3(vd.z, 0.0, -vd.x)), ay = cross(vd, ax);
        float gl = dot(texture2D(uGoldCap, vec2(dot(ax, gn), dot(ay, gn)) * 0.495 + 0.5).rgb, vec3(0.3, 0.59, 0.11));
        float sd = clamp(dot(outgoingLight, vec3(0.3, 0.59, 0.11)) / max(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)), 0.02), 0.6, 1.05);
        vec3 gc = min(vec3(0.8, 0.5, 0.09) * (0.38 + 1.0 * gl) * sd, vec3(1.0, 0.74, 0.26));
        gc += pow(max(0.0, sin(vSea.x * 0.05 + vSea.y * 0.075 + sin(vSea.x * 0.09) * 0.8 - uT * 1.3)), 24.0) * vec3(1.0, 0.85, 0.5) * 0.45;
        outgoingLight = mix(outgoingLight, gc, sg);
      }
      #include <opaque_fragment>`);
    sh.vertexShader = 'uniform float uT; varying vec2 vSea;\n' + sh.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n vSea = position.xz;\n transformed.y += sin(position.x * 0.045 + uT * 1.1) * 0.22 + cos(position.z * 0.06 + uT * 0.8) * 0.18 + sin((position.x + position.z) * 0.12 + uT * 2.0) * 0.06;');
  };
  const w = new THREE.Mesh(g, m); w.position.y = -0.62; w.receiveShadow = true; w.userData.dyn = true; w.userData.noGold = true; w.renderOrder = 1; scene.add(w);
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(S, S), new THREE.MeshLambertMaterial({ color: 0x1b5f8f })); bed.rotation.x = -Math.PI / 2; bed.position.y = -10; bed.userData.noGold = true; scene.add(bed);
  // white foam where the waves meet the sand
  const fs = roundRect(BEACH + 4.6, 48.6); fs.holes.push(roundRect(BEACH + 1.4, 45.4));
  const fg = new THREE.ShapeGeometry(fs, 16); fg.rotateX(-Math.PI / 2);
  const foam = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false }));
  foam.position.y = -0.5; foam.userData.dyn = true; foam.renderOrder = 2; scene.add(foam); sea.foam = foam;
}
// palm trees, beach umbrellas and a little pier
function palm(x, z, s = 1, parent = scene) {
  const g = new THREE.Group(), lean = rand(-0.35, 0.35), dir = rand(0, Math.PI * 2);
  let px = 0, py = 0;
  for (let k = 0; k < 7; k++) {
    const seg = cyl(0.42 - k * 0.03, 0.48 - k * 0.03, 1.5, 0x9c7a4e, px, py + 0.75, 0, g, 8);
    seg.rotation.z = -lean * 0.5; px += Math.sin(lean) * 0.5; py += 1.45;
  }
  const lm = mat(0x3fae4a, { flatShading: true });
  for (let k = 0; k < 8; k++) {
    const a = k / 8 * Math.PI * 2, f = new THREE.Group(); f.position.set(px, py + 0.2, 0); f.rotation.y = a; g.add(f);
    const leaf = box(0.9, 0.12, 4.2, lm, 0, 0, 2, f); leaf.rotation.x = 0.45 + rand(-0.1, 0.15);
  }
  for (let k = 0; k < 3; k++) { const c2 = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 6), mat(0x6b4a2a)); c2.position.set(px + Math.cos(k * 2.1) * 0.4, py - 0.2, Math.sin(k * 2.1) * 0.4); g.add(c2); }
  g.position.set(x, 0, z); g.rotation.y = dir; g.scale.setScalar(s); parent.add(g);
  return g;
}
{
  // palms all round the beach
  for (let k = 0; k < 64; k++) {
    const side = k % 4, t = rand(-EXT + 2, EXT - 2), o = rand(ISL + 3, ISL + 11) * (side < 2 ? 1 : -1);
    const [x, z] = side % 2 ? [o, t] : [t, o];
    if (shoreDist(x, z) > -4) continue;
    palm(x, z, rand(0.9, 1.3)); addCol(x, z, 0.9, 0.9);
  }
  // beach umbrellas with towels
  const stripes = [[0xff5a5a, 0xffffff], [0x3f9bff, 0xffffff], [0xffd23f, 0xff8f3f], [0x5ad17a, 0xffffff]];
  for (let k = 0; k < 20; k++) {
    const side = k % 4, t = rand(-EXT + 20, EXT - 20), o = rand(ISL + 5, ISL + 10) * (side < 2 ? 1 : -1);
    const [x, z] = side % 2 ? [o, t] : [t, o];
    const g = new THREE.Group(), [c1, c2] = stripes[k % stripes.length];
    cyl(0.12, 0.12, 4.6, 0xeeeeee, 0, 2.3, 0, g, 6);
    for (let q = 0; q < 8; q++) {
      const seg = new THREE.Mesh(new THREE.ConeGeometry(3, 1.2, 8, 1, true, q * Math.PI / 4, Math.PI / 4), mat(q % 2 ? c1 : c2, { side: THREE.DoubleSide }));
      seg.position.y = 4.6; seg.castShadow = true; g.add(seg);
    }
    box(2, 0.06, 3.6, pick([0xff8fb1, 0x7fc8ff, 0xffe066, 0xb07cff]), 1.8, 0.04 + k * 0.007, 0, g, false); // each towel a hair higher: overlapping ones don't flicker
    g.position.set(x, 0, z); g.rotation.y = rand(0, 6.3); scene.add(g);
    addCol(x, z, 0.5, 0.5);
  }
  // wooden pier out into the sea, with a little boat
  const pier = new THREE.Group(), wood = mat(0xa9773f);
  box(5, 0.4, 40, wood, 0, 0.4, 0, pier);
  for (let z = -18; z <= 18; z += 6) for (const s2 of [-1, 1]) cyl(0.3, 0.3, 4, 0x7a5230, s2 * 2.3, -1.6, z, pier, 8);
  pier.position.set(40, 0, BEACH + 14); scene.add(pier);
  const boat = new THREE.Group();
  box(3.4, 1.2, 8, 0xffffff, 0, 0.2, 0, boat); box(3.6, 0.3, 8.2, 0xe53935, 0, 0.85, 0, boat); box(2.2, 1.4, 2.4, 0x2f80ed, 0, 1.6, -1, boat);
  boat.position.set(46.5, -0.4, BEACH + 22); boat.traverse(o => o.userData.dyn = true); scene.add(boat); sea.boat = boat;
  // far-off islands on the horizon
  for (let k = 0; k < 7; k++) {
    const a = k / 7 * Math.PI * 2 + rand(-0.2, 0.2), d = rand(440, 620), x = Math.cos(a) * d, z = Math.sin(a) * d, r = rand(28, 55);
    const isl = new THREE.Group();
    cyl(r, r + 6, 2, 0xf1dca6, 0, -0.4, 0, isl, 24);
    const hill = new THREE.Mesh(new THREE.SphereGeometry(r * 0.8, 18, 10), mat(pick([0x5fb54a, 0x4fa34a, 0x6cc15a]), { flatShading: true }));
    hill.scale.y = rand(0.35, 0.7); hill.position.y = 0; isl.add(hill);
    for (let q = 0; q < 4; q++) palm(rand(-r * 0.7, r * 0.7), rand(-r * 0.7, r * 0.7), rand(1.4, 2), isl).position.y = r * 0.15;
    isl.position.set(x, 0, z); scene.add(isl);
  }
}

// Merge a node's child meshes into as few draws as possible. Plain-coloured ones all share one vertex-coloured material.
// `base` is an optional 6-material box (head / torso): its children's geometry is folded in and its painted front (slot 4) stays a separate group.
const bakeM = new THREE.Matrix4(), bakeN = new THREE.Matrix3(), bakeV = new THREE.Vector3();
const charVC = new THREE.MeshLambertMaterial({ vertexColors: true });
const bakePlain = m => m.isMeshLambertMaterial && !m.map && !m.vertexColors && !m.transparent && !m.flatShading && m.side === THREE.FrontSide && m.emissive.getHex() === 0;
function bakeParts(parts) { // [{ g, mx (Matrix4 | null), i0, n, color }], in the order they should land in the index buffer
  let nv = 0, ni = 0; for (const p of parts) { nv += p.g.attributes.position.count; ni += p.n; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3).fill(1), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0, io = 0; const v = bakeV;
  for (const { g, mx, i0, n, color } of parts) {
    const Q = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, I = g.index;
    if (mx) bakeN.getNormalMatrix(mx);
    for (let i = 0; i < Q.count; i++) {
      const k = (vo + i) * 3;
      v.fromBufferAttribute(Q, i); if (mx) v.applyMatrix4(mx); pos[k] = v.x; pos[k + 1] = v.y; pos[k + 2] = v.z;
      v.fromBufferAttribute(N, i); if (mx) v.applyMatrix3(bakeN).normalize(); nor[k] = v.x; nor[k + 1] = v.y; nor[k + 2] = v.z;
      if (U) { uv[(vo + i) * 2] = U.getX(i); uv[(vo + i) * 2 + 1] = U.getY(i); }
      if (color) { col[k] = color.r; col[k + 1] = color.g; col[k + 2] = color.b; }
    }
    for (let i = 0; i < n; i++) idx[io + i] = I.getX(i0 + i) + vo;
    vo += Q.count; io += n;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere();
  return g;
}
function packNode(node, base = null, keep = []) {
  const groups = new Map(), put = (material, part) => { const key = bakePlain(material) ? charVC : material; if (key === charVC) part.color = material.color; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(part); };
  if (base) put(base.material[0], { g: base.geometry, mx: base === node ? null : (base.updateMatrix(), base.matrix.clone()), i0: 0, n: 24 });
  const gone = [];
  for (const m of node.children) {
    if (m === base || !m.isMesh || m.children.length || Array.isArray(m.material) || keep.includes(m) || !m.geometry.index) continue;
    if (base && !bakePlain(m.material) && m.material !== base.material[0]) continue;
    m.updateMatrix(); put(m.material, { g: m.geometry, mx: m.matrix.clone(), i0: 0, n: m.geometry.index.count }); gone.push(m);
  }
  if (base) {
    // box faces go +x -x +y -y +z -z, six indices each; +z is the painted front
    const F = base.geometry, mx = base === node ? null : base.matrix.clone(), first = [...groups.values()][0];
    first.push({ g: F, mx, i0: 30, n: 6, color: first[0].color });
    const parts = [], list = [...groups], mats6 = Array(6).fill(list[0][0]), spans = []; let at = 0;
    list.forEach(([m, ps], k) => { let n = 0; for (const p of ps) { parts.push(p); n += p.n; } spans.push([at, n, k]); mats6[k] = m; at += n; });
    parts.push({ g: F, mx, i0: 24, n: 6 }); spans.push([at, 6, 4]); mats6[4] = base.material[4];
    base.geometry = bakeParts(parts); for (const [a, n, k] of spans) base.geometry.addGroup(a, n, k);
    base.material = mats6; base.castShadow = base.receiveShadow = true;
    if (base !== node) { base.position.set(0, 0, 0); base.rotation.set(0, 0, 0); base.scale.set(1, 1, 1); }
  } else for (const [material, parts] of groups) {
    const m = new THREE.Mesh(bakeParts(parts), material); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; node.add(m);
  }
  for (const m of gone) node.remove(m);
}
// clouds
const clouds = [];
{
  const cm = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0x9aa7b5 });
  const sg = new THREE.SphereGeometry(1, 14, 10);
  for (let i = 0; i < 14; i++) {
    const g = new THREE.Group();
    const n = 3 + Math.floor(Math.random() * 3);
    for (let k = 0; k < n; k++) {
      const s = new THREE.Mesh(sg, cm); const r = rand(5, 9);
      s.scale.set(r, r * 0.7, r); s.position.set(k * 7 - n * 3.5, rand(-1, 2), rand(-3, 3)); g.add(s);
    }
    packNode(g); for (const o of g.children) o.castShadow = o.receiveShadow = false;
    g.position.set(rand(-320, 320), rand(70, 110), rand(-320, 320));
    g.traverse(o => o.userData.dyn = true);
    scene.add(g); clouds.push(g);
  }
}

// ---------- what the pee stream hits: every solid piece of scenery, as its own oriented box ----------
// Built from the real meshes (before they're merged), so roofs, door tops, ceilings, trees, poles, stalls,
// signs... all stop the stream exactly where you see them, not just the walk-blocking footprints.
const peeBoxes = new Map(), PBG = 8;
{
  scene.updateMatrixWorld(true);
  const wb = new THREE.Box3(), sz = new THREE.Vector3(), inv = new THREE.Matrix4();
  scene.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || o === scene.userData.sky) return;
    let b2 = false; for (let q = o; q; q = q.parent) { if (q.userData.dyn || !q.visible) return; if (q.userData.b2) b2 = true; }
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (m && m.transparent && m.opacity < 0.5) return;
    const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox();
    wb.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
    if (wb.max.y < 0.35 || Math.hypot(wb.min.x + wb.max.x, wb.min.z + wb.max.z) / 2 > 240) return; // ground-level stuff and the horizon
    const e = o.matrixWorld.elements, sc = [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])];
    g.boundingBox.getSize(sz);
    const dims = [sz.x * sc[0], sz.y * sc[1], sz.z * sc[2]].sort((a, b) => a - b);
    if (dims[1] < 0.12) return;                                   // wires, strings, thin rods
    let pad = 0;
    if (dims[0] < 0.05) { if (dims[1] * dims[2] < 1.2) return; pad = 0.08; } // flat: only real signs/boards count
    inv.copy(o.matrixWorld).invert();
    const bx = { b2, i: Float64Array.from(inv.elements), mn: [0, 0, 0], mx: [0, 0, 0], y0: wb.min.y - pad, y1: wb.max.y + pad };
    for (const [k, a] of ['x', 'y', 'z'].entries()) { const p = pad / (sc[k] || 1); bx.mn[k] = g.boundingBox.min[a] - p; bx.mx[k] = g.boundingBox.max[a] + p; }
    for (let gx = Math.floor((wb.min.x - pad) / PBG); gx <= Math.floor((wb.max.x + pad) / PBG); gx++)
      for (let gz = Math.floor((wb.min.z - pad) / PBG); gz <= Math.floor((wb.max.z + pad) / PBG); gz++) {
        const key = gx * 1000 + gz; if (!peeBoxes.has(key)) peeBoxes.set(key, []); peeBoxes.get(key).push(bx);
      }
  });
}

// ---------- merge static scenery (far fewer draw calls on phones) ----------
// Everything plain-coloured is merged per patch of town into a few meshes: colour AND glow are baked per vertex and
// flat shading into the normals, and so is whether shadows fall on it, so all that splits a patch is casting shadows or not. Patches out of view
// (or out of the shadow camera) are skipped entirely; tiny bits go in their own meshes that fade out of the draw list far away.
const detailCells = [];
{
  const CELL = 80, TINY = 0.6;
  scene.updateMatrixWorld(true);
  const buckets = new Map(), victims = [], sph = new THREE.Sphere();
  scene.traverse(o => {
    if (!o.isMesh || o.userData.dyn || Array.isArray(o.material) || o.isInstancedMesh) return;
    const m = o.material;
    if (!m.isMeshLambertMaterial || m.map || m.vertexColors || m.transparent) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    sph.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld);
    const tiny = sph.radius < TINY;
    const cell = sph.radius > 60 ? 'big' : Math.floor(sph.center.x / CELL + 0.5) + ',' + Math.floor(sph.center.z / CELL + 0.5);
    const cast = o.castShadow && !(tiny && sph.radius < 0.25);
    const key = [cell, cast ? 1 : 0, tiny ? 1 : 0, o.parent.userData.b2 ? 1 : 0].join('|');
    if (!buckets.has(key)) buckets.set(key, { cast, tiny, b2: o.parent.userData.b2, parts: [] });
    const g = o.geometry.index && m.flatShading ? o.geometry.toNonIndexed() : o.geometry.clone(); // corners stay shared where they can
    g.applyMatrix4(o.matrixWorld);
    if (m.flatShading) g.computeVertexNormals(); // unshared vertices: one normal per face
    const put = g => buckets.get(key).parts.push([g, m, o.receiveShadow]);
    put(g);
    if (m.side === THREE.DoubleSide) { // seen from behind too: a second copy facing the other way
      const b = g.clone(), N = b.attributes.normal.array, I = b.index ? b.index.array : Uint32Array.from({ length: b.attributes.position.count }, (_, k) => k);
      for (let k = 0; k < N.length; k++) N[k] = -N[k];
      for (let k = 0; k < I.length; k += 3) { const t = I[k]; I[k] = I[k + 1]; I[k + 1] = t; }
      b.setIndex(new THREE.BufferAttribute(I, 1)); put(b);
    }
    victims.push(o);
  });
  const staticMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  staticMat.onBeforeCompile = sh => { // aGlow: rgb = glow, w = do shadows fall on it
    sh.vertexShader = 'attribute vec4 aGlow;\nvarying vec4 vGlow;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vGlow = aGlow;');
    sh.fragmentShader = 'varying vec4 vGlow;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow.rgb;')
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replaceAll('receiveShadow', 'vGlow.w > 0.5'));
  };
  BATH.topMeshes = [];
  for (const { cast, tiny, b2, parts } of buckets.values()) {
    let n = 0, ni = 0; for (const [g] of parts) { n += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
    // small number formats (normals in bytes, colours in 16 bits), each padded to 4 values: phones fetch those fastest
    const pos = new Float32Array(n * 3), nor = new Int8Array(n * 4), cs = new Uint16Array(n * 4), em = new Uint16Array(n * 4), ix = n > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let k = 0, q = 0;
    for (const [g, m, recv] of parts) {
      const cnt = g.attributes.position.count, c = m.color, e = m.emissive, ei = m.emissiveIntensity * 65535, N = g.attributes.normal.array, I = g.index?.array, cr = c.r * 65535, cg = c.g * 65535, cb = c.b * 65535;
      pos.set(g.attributes.position.array, k * 3);
      for (let v = 0, i = k * 4; v < cnt; v++, i += 4) {
        nor[i] = Math.round(N[v * 3] * 127); nor[i + 1] = Math.round(N[v * 3 + 1] * 127); nor[i + 2] = Math.round(N[v * 3 + 2] * 127);
        cs[i] = cr; cs[i + 1] = cg; cs[i + 2] = cb; cs[i + 3] = 65535;
        em[i] = Math.min(65535, e.r * ei); em[i + 1] = Math.min(65535, e.g * ei); em[i + 2] = Math.min(65535, e.b * ei); em[i + 3] = recv ? 65535 : 0;
      }
      if (I) for (let v = 0; v < I.length; v++) ix[q++] = k + I[v]; else for (let v = 0; v < cnt; v++) ix[q++] = k + v;
      k += cnt; g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    geo.setAttribute('color', new THREE.BufferAttribute(cs, 4, true));
    geo.setAttribute('aGlow', new THREE.BufferAttribute(em, 4, true));
    geo.setIndex(new THREE.BufferAttribute(ix, 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, staticMat); mesh.castShadow = cast; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    scene.add(mesh); if (b2) BATH.topMeshes.push(mesh);
    if (tiny) detailCells.push({ m: mesh, x: geo.boundingSphere.center.x, z: geo.boundingSphere.center.z, r: geo.boundingSphere.radius });
  }
  for (const o of victims) o.parent.remove(o);   // removed meshes keep their matrixWorld, so camera raycasts still work
  // the groups those meshes lived in are empty now: drop them, or three.js walks them all every frame
  const prune = o => { for (const c of [...o.children]) prune(c); if (o.type === 'Group' && !o.children.length && !o.userData.dyn && o.parent) o.parent.remove(o); };
  for (const o of [...scene.children]) prune(o);
}

// ---------- blocky characters ----------
function faceTex(o, blink, angry) {
  return canvasTex(256, 256, (x) => {
    x.fillStyle = o.skin; x.fillRect(0, 0, 256, 256);
    const ey = 118, ex = [84, 172];
    x.lineCap = 'round';
    // brows
    x.strokeStyle = o.brow || '#5a3a22'; x.lineWidth = 13;
    if (angry) { // thick brows slammed down toward the nose
      x.lineWidth = 17;
      for (const [i, e] of ex.entries()) { x.beginPath(); x.moveTo(e - 30, ey - 58 + (i ? 22 : -4)); x.lineTo(e + 28, ey - 58 + (i ? -4 : 22)); x.stroke(); }
      x.fillStyle = 'rgba(230,40,40,.35)'; for (const e of ex) { x.beginPath(); x.ellipse(e - 4, ey + 50, 24, 13, 0, 0, 7); x.fill(); }
    } else for (const [i, e] of ex.entries()) { x.beginPath(); x.moveTo(e - 28, ey - 52 + (i ? -4 : 4)); x.lineTo(e + 26, ey - 52 + (i ? 4 : -4)); x.stroke(); }
    if (angry) {
      // narrowed eyes: the top lid cuts across at an angle, small glaring pupils
      for (const [i, e] of ex.entries()) {
        x.save(); x.beginPath(); x.moveTo(e - 34, ey - 8 + (i ? 14 : -8)); x.lineTo(e + 34, ey - 8 + (i ? -8 : 14)); x.lineTo(e + 34, ey + 40); x.lineTo(e - 34, ey + 40); x.clip();
        x.fillStyle = '#fff'; x.strokeStyle = '#111'; x.lineWidth = 8;
        x.beginPath(); x.ellipse(e, ey + 4, 27, 24, 0, 0, 7); x.fill(); x.stroke();
        x.fillStyle = '#111'; x.beginPath(); x.arc(e + (i ? -5 : 5), ey + 10, 9, 0, 7); x.fill(); x.restore();
        x.strokeStyle = '#111'; x.lineWidth = 8; x.beginPath(); x.moveTo(e - 30, ey - 8 + (i ? 14 : -8)); x.lineTo(e + 30, ey - 8 + (i ? -8 : 14)); x.stroke();
      }
    } else if (blink) {
      x.strokeStyle = '#111'; x.lineWidth = 9;
      for (const e of ex) { x.beginPath(); x.moveTo(e - 22, ey + 4); x.quadraticCurveTo(e, ey + 14, e + 22, ey + 4); x.stroke(); }
    } else {
      for (const e of ex) {
        x.fillStyle = '#fff'; x.strokeStyle = '#111'; x.lineWidth = 8;
        x.beginPath(); x.ellipse(e, ey, 27, 31, 0, 0, 7); x.fill(); x.stroke();
        x.fillStyle = '#111'; x.beginPath(); x.ellipse(e + 2, ey + 4, 13, 15, 0, 0, 7); x.fill();
        x.fillStyle = '#fff'; x.beginPath(); x.arc(e + 6, ey - 2, 4, 0, 7); x.fill();
      }
    }
    if (o.glasses) {
      x.strokeStyle = '#151515'; x.lineWidth = 9;
      for (const e of ex) { x.beginPath(); x.arc(e, ey, 40, 0, 7); x.stroke(); }
      x.beginPath(); x.moveTo(ex[0] + 40, ey - 4); x.lineTo(ex[1] - 40, ey - 4); x.stroke();
    }
    if (o.blush) { x.fillStyle = 'rgba(255,120,140,.45)'; for (const e of ex) { x.beginPath(); x.ellipse(e - 6, ey + 52, 20, 11, 0, 0, 7); x.fill(); } }
    if (o.mustache) { x.fillStyle = '#3b2616'; x.beginPath(); x.ellipse(110, 186, 26, 11, 0.2, 0, 7); x.ellipse(146, 186, 26, 11, -0.2, 0, 7); x.fill(); }
    // mouth
    x.strokeStyle = '#2a1a12'; x.lineWidth = 8;
    if (angry) { // gritted teeth
      x.fillStyle = '#fff'; x.beginPath(); x.roundRect(94, 182, 68, 26, 8); x.fill(); x.stroke();
      x.lineWidth = 4; x.beginPath(); x.moveTo(96, 195); x.lineTo(160, 195); for (const tx of [111, 128, 145]) { x.moveTo(tx, 184); x.lineTo(tx, 206); } x.stroke();
    } else if (o.mouth === 'open') {
      x.fillStyle = '#7a1f2b'; x.beginPath(); x.ellipse(128, 202, 22, 16, 0, 0, 7); x.fill(); x.stroke();
      x.fillStyle = '#ff8fa3'; x.beginPath(); x.ellipse(128, 210, 12, 6, 0, 0, 7); x.fill();
    } else { x.beginPath(); x.arc(128, 180, 34, 0.25 * Math.PI, 0.75 * Math.PI); x.stroke(); }
  });
}
function starPattern(base, star) {
  return canvasTex(128, 128, (x) => {
    x.fillStyle = base; x.fillRect(0, 0, 128, 128);
    x.fillStyle = star;
    const st = (cx, cy, r) => { x.beginPath(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r; x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr); } x.fill(); };
    [[20, 24], [84, 18], [52, 60], [110, 70], [18, 96], [76, 108]].forEach(([a, b]) => st(a, b, 11));
  }, true);
}
function torsoFront(o) {
  return canvasTex(256, 256, (x) => {
    if (o.pattern) { x.drawImage(o.pattern.image, 0, 0, 256, 256); }
    else { x.fillStyle = o.shirt; x.fillRect(0, 0, 256, 256); }
    if (o.style === 'suit') {
      x.fillStyle = '#fff'; x.beginPath(); x.moveTo(84, 0); x.lineTo(172, 0); x.lineTo(128, 120); x.fill();
      x.fillStyle = o.tie; x.beginPath(); x.moveTo(116, 10); x.lineTo(140, 10); x.lineTo(146, 120); x.lineTo(128, 150); x.lineTo(110, 120); x.fill();
      x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = 5; x.beginPath(); x.moveTo(84, 0); x.lineTo(128, 130); x.lineTo(172, 0); x.stroke();
      x.fillStyle = '#111'; for (const y of [170, 210]) { x.beginPath(); x.arc(128, y, 7, 0, 7); x.fill(); }
    } else if (o.style === 'shirt') {
      x.fillStyle = o.skin; x.beginPath(); x.moveTo(104, 0); x.lineTo(152, 0); x.lineTo(128, 36); x.fill();
      x.strokeStyle = 'rgba(120,80,0,.55)'; x.lineWidth = 5;
      x.beginPath(); x.moveTo(128, 36); x.lineTo(128, 256); x.stroke();
      for (let y = 66; y < 256; y += 46) { x.fillStyle = '#fff8d8'; x.beginPath(); x.arc(128, y, 9, 0, 7); x.fill(); x.stroke(); }
      x.strokeRect(160, 70, 52, 52);
    } else if (o.style === 'hood') {
      x.strokeStyle = 'rgba(0,0,0,.25)'; x.lineWidth = 6;
      x.strokeRect(70, 150, 116, 70); x.beginPath(); x.moveTo(108, 0); x.lineTo(108, 70); x.moveTo(148, 0); x.lineTo(148, 70); x.stroke();
    }
  });
}
const charHeadG = new THREE.BoxGeometry(1.3, 1.3, 1.3);
function makeChar(o) {
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const skin = mat(o.skin);
  const shirtM = o.pattern ? new THREE.MeshLambertMaterial({ map: o.pattern }) : mat(o.shirt);
  const pantsM = o.pantsPattern ? new THREE.MeshLambertMaterial({ map: o.pantsPattern }) : mat(o.pants);
  // torso
  const torsoMats = [shirtM, shirtM, shirtM, shirtM, new THREE.MeshLambertMaterial({ map: torsoFront(o) }), shirtM];
  const torso = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), torsoMats);
  torso.position.y = 3; torso.castShadow = true; body.add(torso);
  if (o.style === 'shirt') {
    for (const s of [-1, 1]) { const c = box(0.75, 0.16, 0.55, shirtM, s * 0.4, 3.93, 0.45, body); c.rotation.set(0.5, 0, s * 0.45); }
    box(2.04, 0.3, 1.04, 0x6b4428, 0, 2.15, 0, body); box(0.4, 0.32, 0.1, 0xe7c14a, 0, 2.15, 0.53, body, false);
  }
  if (o.style === 'suit') box(2.04, 0.22, 1.04, 0x15171c, 0, 2.12, 0, body);
  // head
  const faceOpen = new THREE.MeshLambertMaterial({ map: faceTex(o) });
  const faceBlink = new THREE.MeshLambertMaterial({ map: faceTex(o, true) });
  const head = new THREE.Mesh(charHeadG, [skin, skin, skin, skin, faceOpen, skin]);
  head.position.y = 4.68; head.castShadow = true; body.add(head);
  const hairM = mat(o.hair);
  if (o.hat === 'beret') {
    const b = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), mat(o.hatColor)); b.scale.set(0.95, 0.38, 0.95); b.position.set(0.12, 0.66, 0); b.rotation.z = -0.2; b.castShadow = true; head.add(b);
    box(1.34, 0.5, 0.3, hairM, 0, 0.1, -0.55, head);
  } else if (o.hat === 'cap') {
    box(1.4, 0.45, 1.4, o.hatColor, 0, 0.8, 0, head); box(1.2, 0.12, 0.9, o.hatColor, 0, 0.62, 1.0, head);
    box(1.36, 0.6, 0.3, hairM, 0, 0.2, -0.56, head);
  } else if (o.hairStyle === 'short') {
    // close-cropped: thin cap of hair, short fringe well above the brows, a few white strands
    box(1.38, 0.3, 1.38, hairM, 0, 0.72, 0, head);
    box(1.38, 0.8, 0.24, hairM, 0, 0.35, -0.6, head);
    for (const s of [-1, 1]) box(0.2, 0.55, 1.0, hairM, s * 0.68, 0.48, -0.1, head);
    box(1.34, 0.16, 0.22, hairM, 0, 0.6, 0.6, head);
    const grey = mat(0xe4e4e4);
    for (const [x, y, z, sx, sy, sz] of [[-0.35, 0.88, 0.1, 0.34, 0.03, 0.1], [0.3, 0.88, -0.25, 0.1, 0.03, 0.38], [0.05, 0.88, 0.42, 0.28, 0.03, 0.08],
      [0.79, 0.55, -0.2, 0.03, 0.08, 0.36], [-0.79, 0.6, 0.15, 0.03, 0.08, 0.3], [0.25, 0.6, 0.72, 0.22, 0.07, 0.03]]) box(sx, sy, sz, grey, x, y, z, head, false);
  } else if (o.hairStyle === 'bun') {
    box(1.4, 0.4, 1.4, hairM, 0, 0.78, 0, head); box(1.4, 1.1, 0.3, hairM, 0, 0.2, -0.56, head);
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 8), hairM); bun.position.set(0, 1.12, -0.35); head.add(bun);
  } else {
    const top = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), hairM);
    top.scale.set(0.82, 0.55, 0.82); top.position.y = 0.55; top.castShadow = true; head.add(top);
    box(1.4, 0.95, 0.3, hairM, 0, 0.25, -0.56, head);
    for (const s of [-1, 1]) box(0.25, 0.75, 1.1, hairM, s * 0.67, 0.35, -0.08, head);
    const fr = box(1.3, 0.35, 0.35, hairM, 0.05, 0.6, 0.55, head); fr.rotation.z = 0.08;
  }
  // arms (pivot at shoulder)
  const arms = [-1, 1].map(s => {
    const p = new THREE.Group(); p.position.set(s * 1.5, 3.9, 0); body.add(p);
    if (o.sleeve === 'long') { box(1, 1.8, 1, shirtM, 0, -0.9, 0, p); box(0.92, 0.3, 0.92, skin, 0, -1.95, 0, p); }
    else { box(1.02, 0.85, 1.02, shirtM, 0, -0.42, 0, p); box(0.96, 1.2, 0.96, skin, 0, -1.4, 0, p); }
    return p;
  });
  const legs = [-1, 1].map(s => {
    const p = new THREE.Group(); p.position.set(s * 0.5, 2, 0); body.add(p);
    box(0.98, 1.75, 1, pantsM, 0, -0.88, 0, p);
    box(1.02, 0.32, 1.18, o.shoes || 0xe6e6e6, 0, -1.84, 0.07, p);
    return p;
  });
  root.traverse(m => { if (m.isMesh) m.castShadow = true; });
  // big round cartoon backside (adults only)
  let butt = null;
  let belly = null;
  if (o.bigBelly) {
    belly = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), shirtM);
    belly.scale.set(1.05, 0.95, 0.85); belly.position.set(0, 2.85, 0.55); belly.castShadow = true; body.add(belly);
  }
  if (o.bigButt) {
    butt = new THREE.Group(); butt.position.set(0, 2.15, -1.0); body.add(butt);
    const bg = new THREE.SphereGeometry(1, 20, 14);
    for (const s of [-1, 1]) { const m = new THREE.Mesh(bg, pantsM); m.scale.set(0.92, 1.0, 0.85); m.position.set(s * 0.5, 0, 0); m.castShadow = true; butt.add(m); }
    const mid = new THREE.Mesh(bg, pantsM); mid.scale.set(1.0, 0.8, 0.6); mid.position.set(0, 0.1, 0.3); mid.castShadow = true; butt.add(mid);
  }
  packNode(body, torso, [head, belly]); packNode(head, head);
  for (const node of [...arms, ...legs, butt]) if (node) packNode(node);
  return { o, root, body, head, arms, legs, butt, belly, faceOpen, faceBlink, phase: Math.random() * 6, blinkT: rand(1, 4) };
}
function animChar(c, dt, speed, air) {
  c.blinkT -= dt;
  if (c.blinkT < 0) { c.head.material[4] = c.faceBlink; if (c.blinkT < -0.13) { c.head.material[4] = c.faceOpen; c.blinkT = rand(2, 5); } }
  const amt = clamp(speed / 10, 0, 1.2);
  c.phase += dt * (4 + speed * 0.55);
  if (air) {
    c.arms[0].rotation.set(0, 0, -2.6); c.arms[1].rotation.set(0, 0, 2.6);
    c.legs[0].rotation.x = 0.5; c.legs[1].rotation.x = -0.3; c.body.position.y = 0; return;
  }
  const sw = Math.sin(c.phase) * 0.85 * amt;
  c.legs[0].rotation.x = sw; c.legs[1].rotation.x = -sw;
  c.arms[0].rotation.set(-sw, 0, 0); c.arms[1].rotation.set(sw, 0, 0);
  c.body.position.y = amt > 0.05 ? Math.abs(Math.cos(c.phase)) * 0.18 * amt : Math.sin(c.phase * 0.5) * 0.03;
  if (c.belly) { const j = Math.sin(c.phase * 2 + 1) * 0.06 * amt; c.belly.scale.set(1.05 - j * 0.4, 0.95 + j, 0.85 - j * 0.3); }
  if (c.butt) { const j = Math.sin(c.phase * 2) * 0.07 * amt; c.butt.scale.set(1 - j * 0.5, 1 + j, 1 - j * 0.3); c.butt.rotation.z = Math.sin(c.phase) * 0.08 * amt; }
  if (amt < 0.05) { c.arms[0].rotation.z = -0.06; c.arms[1].rotation.z = 0.06; }
}

// ---------- player ----------
const P = makeChar({ skin: '#f1c79a', shirt: '#2f7de1', pants: '#1c1c1f', hair: '#141416', brow: '#141416', style: 'shirt', mouth: 'smile', shoes: 0xdedede });
scene.add(P.root);
const player = { pos: new THREE.Vector3(0, 0, 18), vy: 0, ground: true, face: Math.PI, speed: 0 };
P.root.position.copy(player.pos);
let yaw = 0, pitch = 0.32, camDist = 16, fp = true, paused = false;
const opts = { mus: 80, sfx: 80, sens: 1, gfx: 'hi', view: '1' };
try { const o = JSON.parse(localStorage.getItem('golden-opts') || '{}'); if ('vol' in o) { o.mus ??= o.vol; o.sfx ??= o.vol; delete o.vol; } Object.assign(opts, o); } catch (_) {} // (there used to be one volume for everything)
const saveOpts = () => { try { localStorage.setItem('golden-opts', JSON.stringify(opts)); } catch (_) {} };
const pitchRange = () => fp && started ? [-1.2, 1.2] : [0.05, 1.25];

// ---------- NPCs ----------
const NPCS = [
  { name: '안경 아저씨', o: { bigButt: true, skin: '#f0c49a', shirt: '#2c3140', pants: '#232733', hair: '#1c1c1c', style: 'suit', tie: '#1f9d55', glasses: true, sleeve: 'long', shoes: 0x111111 },
    lines: ['엄... 출근길에 벌써 퇴근하고 싶음 줴줴이야', '예? 오늘 회의만 세 개라고? 줴줴이야', '엄... 점심 뭐 먹지 줴줴이야', '엄... 이번 주 금요일만 보고 산다 줴줴이야', '요이 부장님 오늘 기분 좋아 보임 다행 줴줴이야', '요이 넥타이 오늘 좀 괜찮지 줴줴이야'], path: [[-30 - 7.6, -105], [-30 - 7.6, 105]] },
  { name: '별무늬 아줌마', o: { bigButt: true, skin: '#e8b48a', shirt: '#9cc9f0', pants: '#9cc9f0', hair: '#5a3a22', style: 'pj', sleeve: 'long', hat: 'beret', hatColor: 0xf59ab8, mouth: 'open', mustache: true },
    lines: ['엄... 잠옷 입고 마트 가는 중 줴줴이야', '요이 오늘 저녁 김치찌개 확정 줴줴이야', '예? 빨래 널자마자 비가 온다고? 줴줴이야', '요이 우리 집 화분에 새 잎 났어 줴줴이야', '요이 아무 일 없는 하루가 최고야 줴줴이야', '요이 이 잠옷 세일해서 두 벌 샀지 줴줴이야'], path: [[-105, 30 + 7.6], [105, 30 + 7.6]], pj: true },
  { name: '빨간모자 꼬마', o: { skin: '#f6cfa8', shirt: '#ff6b6b', pants: '#3a7bd5', hair: '#3b2616', style: 'tee', hat: 'cap', hatColor: 0xe53935, blush: true, mouth: 'open' },
    lines: ['요이 술래잡기 할 사람 손 줴줴이야', '엄... 분수대 물소리 들으면 잠 와 줴줴이야', '엄... 아이스크림 하나만 사주라 줴줴이야', '요이 오늘 받아쓰기 백 점 맞음 줴줴이야', '요이 우리 반 애가 사탕 줬다 줴줴이야', '요이 나 달리기 진짜 빠름 줴줴이야'], path: [[-16.5, 8.5], [16.5, 8.5], [16.5, -8.5], [-16.5, -8.5]] },
  { name: '초록후드 학생', o: { bigButt: true, skin: '#f1c79a', shirt: '#41b883', pants: '#2b2b2b', hair: '#222', style: 'hood', sleeve: 'long' },
    lines: ['예? 수행평가 세 개가 겹쳤다고? 줴줴이야', '요이 시험 끝나면 바로 노래방 간다 줴줴이야', '엄... 너 MBTI 뭐야 줴줴이야', '예? 매점 빵 또 품절이야? 줴줴이야', '엄... 독서실 가서 폰만 봄 ㅋㅋ 줴줴이야', '엄... 이어폰 한쪽 또 잃어버림 줴줴이야'], path: [[30 + 7.6, -105], [30 + 7.6, 105]] },
  { name: '빵집 할머니', o: { bigButt: true, skin: '#eebd94', shirt: '#b38ad8', pants: '#6d4c8f', hair: '#d9d9d9', hairStyle: 'bun', style: 'tee', sleeve: 'long', blush: true },
    lines: ['요이 우리 강아지 왔니 줴줴이야', '요이 빵 방금 나왔다 따끈할 때 먹어 줴줴이야', '엄... 밥은 먹고 다니니? 줴줴이야', '요이 오늘은 단팥빵이 잘 나가네 줴줴이야', '요이 하나 더 넣었다 비밀이야 줴줴이야', '엄... 할미가 옛날엔 달리기 1등이었다 줴줴이야'], path: [[105, -30 - 7.6], [-105, -30 - 7.6]] },
  { name: '조깅맨', o: { bigButt: true, skin: '#d9a273', shirt: '#ffffff', pants: '#e53935', hair: '#2a1a10', style: 'tee', shoes: 0x2f80ed },
    lines: ['요이 오늘 7km 뛰었음 줴줴이야', '요이 같이 뛸래? 줴줴이야', '엄... 숨차서 말 못 해 헥헥 줴줴이야', '요이 운동화 새로 샀는데 발이 편함 줴줴이야', '요이 뛰고 나면 머리가 맑아짐 줴줴이야', '요이 이 동네 한 바퀴 딱 좋음 줴줴이야'], path: [[-37.6, -37.6], [37.6, -37.6], [37.6, 37.6], [97.6, 37.6], [97.6, 97.6], [-97.6, 97.6], [-97.6, 37.6], [-37.6, 37.6]], fast: true },
  { name: '우체부 아저씨', o: { bigButt: true, skin: '#e8b48a', shirt: '#2e6fd8', pants: '#1f3d7a', hair: '#2a1a10', style: 'shirt', hat: 'cap', hatColor: 0x1f3d7a, mustache: true },
    lines: ['엄... 택배 왔어요 줴줴이야', '예? 오늘 등기만 서른 개라고? 줴줴이야', '엄... 이 집 강아지 나만 보면 짖음 줴줴이야', '예? 아직도 손편지 쓰는 사람이 있어? 줴줴이야', '엄... 비 오는 날 배달은 쉽지 않음 줴줴이야', '엄... 문 앞에 두고 갈게요 줴줴이야'], path: [[-105, -90 - 7.6], [105, -90 - 7.6]] },
  { name: '새치 안경 형', o: { bigButt: true, skin: '#f0c8a0', shirt: '#9aa3ad', pants: '#2f3542', hair: '#1e1e22', hairStyle: 'short', style: 'hood', sleeve: 'long', glasses: true, brow: '#1e1e22', shoes: 0x111111 },
    lines: ['엄... 흰머리 몇 가닥 났는데 그냥 둠 줴줴이야', '요이 안경 바꿨는데 어때 줴줴이야', '엄... 앞머리 너무 짧게 잘림 줴줴이야', '엄... 어제 밤새 게임함 오늘 좀비임 줴줴이야', '요이 라면 먹을 사람 줴줴이야', '요이 안경 닦으니까 세상이 선명함 줴줴이야'], path: [[-22.4, -105], [-22.4, 105]] },
  { name: '강아지 산책 누나', o: { bigButt: true, skin: '#f6cfa8', shirt: '#ff9ec4', pants: '#ffffff', hair: '#6b3a1e', hairStyle: 'bun', style: 'tee', blush: true, mouth: 'open' },
    lines: ['예? 우리 콩이 못 봤어? 줴줴이야', '엄... 산책 한 바퀴만 더 하자는 눈빛임 줴줴이야', '엄... 콩이가 비둘기 보고 얼어버림 ㅋㅋ 줴줴이야', '요이 오늘 산책 날씨 완벽함 줴줴이야', '요이 콩이 사진 보여줄까? 줴줴이야', '엄... 간식 주머니 놓고 옴 줴줴이야'], path: [[90 + 7.6, -105], [90 + 7.6, 105]] },
  { name: '배불뚝이 아줌마', o: { bigButt: true, bigBelly: true, skin: '#f0c49a', shirt: '#ff7eb6', pants: '#e0569a', hair: '#4a2a18', hairStyle: 'bun', style: 'tee', blush: true, mouth: 'open', shoes: 0xff4fa0 },
    lines: ['요이 배는 행복이 쌓인 거야 줴줴이야', '요이 오늘 저녁 삼겹살 어때 줴줴이야', '엄... 다이어트는 진짜 내일부터 줴줴이야', '요이 핑크 원피스 하나 더 샀지 뭐야 줴줴이야', '요이 수다 떨 사람 여기 붙어라 줴줴이야', '요이 배 통통 튕기기는 내가 1등 줴줴이야'], path: [[-105, -90 + 7.6], [105, -90 + 7.6]] },
  { name: '배불뚝이 아줌마', o: { bigButt: true, bigBelly: true, skin: '#eebd94', shirt: '#ff9fcf', pants: '#d94c8f', hair: '#2a1a10', hairStyle: 'bun', style: 'tee', blush: true, mouth: 'open', shoes: 0xff4fa0 },
    lines: ['요이 우리 셋이 계모임 하는 날이야 줴줴이야', '요이 핑크는 못 참지 줴줴이야', '엄... 떡볶이 2인분 혼자 다 먹음 줴줴이야', '엄... 마트 세일 끝나기 전에 가야 함 줴줴이야', '예? 우리 아들 또 게임만 해? 줴줴이야', '엄... 언니들 기다리는 중 줴줴이야'], path: [[22.4, -105], [22.4, 105]] },
  { name: '배불뚝이 아줌마', o: { bigButt: true, bigBelly: true, skin: '#f6cfa8', shirt: '#ff5fa8', pants: '#f29bc4', hair: '#6b3a1e', hairStyle: 'bun', style: 'tee', blush: true, mouth: 'open', shoes: 0xff4fa0 },
    lines: ['예? 언니들 어디 갔어? 줴줴이야', '요이 오늘도 핑크로 맞춰 입음 줴줴이야', '엄... 드라마 결말 말하지 마 줴줴이야', '요이 에어로빅 갔다 와서 개운해 줴줴이야', '요이 노래방 갈 사람 줴줴이야', '요이 오늘 머리 잘 됐지 줴줴이야'], path: [[90 - 7.6, 105], [90 - 7.6, -105]] },
  { name: '편의점 알바생', o: { bigButt: true, skin: '#f6cfa8', shirt: '#2fbf71', pants: '#2b2b2b', hair: '#3b2616', style: 'tee', blush: true },
    lines: ['요이 1+1 행사 중이에요 줴줴이야', '엄... 야간 알바 끝나면 해 뜸 줴줴이야', '엄... 영수증 드릴까요? 줴줴이야', '엄... 컵라면 물 여기 있어요 줴줴이야', '예? 손님이 우유 쏟고 그냥 갔다고? 줴줴이야', '엄... 퇴근까지 두 시간 줴줴이야'], path: [[-90 + 7.6, -105], [-90 + 7.6, 105]] },
  { name: '등산복 아저씨', o: { bigButt: true, skin: '#d9a273', shirt: '#e53935', pants: '#2f3542', hair: '#555555', style: 'hood', sleeve: 'long', hat: 'cap', hatColor: 0x1f3d7a, glasses: true },
    lines: ['요이 이 등산복 방수 완벽함 줴줴이야', '요이 오늘 만 보 넘김 줴줴이야', '요이 주말에 산 갈 사람? 줴줴이야', '요이 정상에서 먹는 컵라면은 못 이김 줴줴이야', '엄... 무릎이 그만하라고 함 줴줴이야', '엄... 이 동네엔 산이 없어서 아쉬움 줴줴이야'], path: [[-105, 90 + 7.6], [105, 90 + 7.6]] },
  { name: '헬스 형', o: { bigButt: true, skin: '#c98b5e', shirt: '#111111', pants: '#7a7a7a', hair: '#111111', style: 'tee', shoes: 0xff4f4f },
    lines: ['엄... 오늘 하체 날이라 계단 무서움 줴줴이야', '요이 단백질 쉐이크는 초코맛이지 줴줴이야', '엄... 닭가슴살 100일째 줴줴이야', '요이 같이 헬스장 갈래? 줴줴이야', '요이 오늘 운동 끝 줴줴이야', '요이 팔 근육 좀 봐봐 줴줴이야'], path: [[-105, -30 + 7.6], [-40, -30 + 7.6]], fast: true },
  { name: '카페 사장님', o: { bigButt: true, skin: '#f0c8a0', shirt: '#8a5a3c', pants: '#e8dcc0', hair: '#6b3a1e', hairStyle: 'bun', style: 'shirt', blush: true },
    lines: ['요이 커피 한 잔 하고 가 줴줴이야', '요이 오늘 원두 향 좋음 줴줴이야', '예? 라떼아트 하트가 감자가 됐어? 줴줴이야', '엄... 손님 없을 때 나도 한 잔 줴줴이야', '요이 도장 열 개면 한 잔 서비스 줴줴이야', '요이 오늘 케이크 새로 구웠어 줴줴이야'], path: [[-90 - 7.6, -105], [-90 - 7.6, 105]] },
  { name: '배달 기사님', o: { bigButt: true, skin: '#e8b48a', shirt: '#2e6fd8', pants: '#222222', hair: '#222222', style: 'hood', sleeve: 'long', hat: 'cap', hatColor: 0xffd23f },
    lines: ['요이 배달 왔어요 줴줴이야', '예? 엘베 점검 중이라고? 줴줴이야', '요이 치킨 식기 전에 도착 성공 줴줴이야', '엄... 비 오는 날은 주문이 폭발함 줴줴이야', '엄... 이 동네 길 이제 눈 감고도 앎 줴줴이야', '요이 다음 집 바로 옆이라 다행 줴줴이야'], path: [[-105, 90 - 7.6], [105, 90 - 7.6]], fast: true },
  { name: '고양이 집사 언니', o: { bigButt: true, skin: '#f6cfa8', shirt: '#b07cff', pants: '#3a3a5a', hair: '#1e1e22', style: 'tee', glasses: true, mouth: 'open' },
    lines: ['엄... 우리 치즈 간식 먹는 중 줴줴이야', '요이 고양이 사진 볼래? 백 장 있음 줴줴이야', '요이 냥펀치 맞았는데 행복함 줴줴이야', '엄... 치즈가 노트북 위에서 잠 줴줴이야', '엄... 고양이 털이 옷에 다 붙음 줴줴이야', '엄... 집에 가서 놀아줘야 함 줴줴이야'], path: [[30 - 7.6, 30 + 7.6], [30 - 7.6, 105]] },
  // the village chief, strolling around inside his own walled yard
  { name: '이장님', o: { bigButt: true, skin: '#e8b48a', shirt: '#6b4f3a', pants: '#3a3f4a', hair: '#cfcfcf', hairStyle: 'short', style: 'suit', tie: '#c0392b', glasses: true, mustache: true, sleeve: 'long', shoes: 0x222222, brow: '#9a9a9a' },
    peeFan: true,
    lines: ['요이 우리 마을 축제 꼭 와 줴줴이야', '요이 마을 방송 들었지? 축제 시작했어 줴줴이야', '요이 분수대 노랗게 된 거 너무 예쁘다 줴줴이야', '요이 이장은 오줌을 제일 좋아해 줴줴이야', '요이 오줌 싸러 왔어? 언제든 환영이야 줴줴이야', '요이 우리 마을 자랑은 노란 분수대야 줴줴이야', '엄... 마을 일은 이장한테 말해 줴줴이야', '엄... 이장 일 하기 쉽지 않다 줴줴이야', '요이 우리 집 마당 구경하고 가 줴줴이야', '요이 축제 떡볶이는 내가 쏜다 줴줴이야', '엄... 마을 회의는 매주 목요일이야 줴줴이야', '엄... 아아 마을 주민 여러분~ 줴줴이야'],
    path: [[-60, 48], [-68, 51], [-69, 57.5], [-63, 58], [-55, 57.5], [-51.5, 49]], yard: true },
  // festival crowd: they dance in front of the stage and wander between the stalls
  { name: '축제 언니', dance: true, o: { skin: '#f6cfa8', shirt: '#ff4f6d', pants: '#ffffff', hair: '#3b2616', hairStyle: 'bun', style: 'tee', blush: true, mouth: 'open' },
    lines: ['요이 축제 너무 신나 줴줴이야', '요이 이 노래 내 최애야 줴줴이야', '요이 무대 앞자리 사수 줴줴이야', '요이 오늘 밤새 놀 거야 줴줴이야'], path: [[56, -62], [58, -57]] },
  { name: '응원봉 학생', dance: true, o: { skin: '#f1c79a', shirt: '#7fc8ff', pants: '#26336b', hair: '#1c1c1c', style: 'hood', sleeve: 'long', mouth: 'open' },
    lines: ['요이 응원봉 챙겨 옴 줴줴이야', '엄... 다음 무대 누구야? 줴줴이야', '요이 춤 같이 출래? 줴줴이야', '엄... 경품 추첨 언제 해? 줴줴이야'], path: [[63, -62], [61, -56]] },
  { name: '흥부자 아저씨', dance: true, o: { bigButt: true, bigBelly: true, skin: '#d9a273', shirt: '#ffd23f', pants: '#2b2b2b', hair: '#2a1a10', style: 'shirt', hat: 'cap', hatColor: 0xff4f6d, mouth: 'open', mustache: true },
    lines: ['요이 내 춤 실력 봤지? 줴줴이야', '요이 노래 한 곡 더! 줴줴이야', '요이 이 맛에 축제 오지 줴줴이야', '엄... 허리가 안 따라온다 줴줴이야'], path: [[59, -60], [66, -59]] },
  { name: '솜사탕 꼬마', dance: true, o: { skin: '#f6cfa8', shirt: '#b07cff', pants: '#3a7bd5', hair: '#6b3a1e', style: 'tee', blush: true, mouth: 'open' },
    lines: ['요이 솜사탕 하나 더! 줴줴이야', '엄... 풍선 갖고 싶어 줴줴이야', '예? 엄마 어디 갔지? 줴줴이야', '요이 무대에서 춤출래 줴줴이야'], path: [[53, -57], [52, -52], [55, -61]] },
  { name: '먹방 형', o: { bigButt: true, skin: '#f0c8a0', shirt: '#41b883', pants: '#2f3542', hair: '#1e1e22', style: 'tee' },
    lines: ['엄... 떡볶이 세 번째 먹는 중 줴줴이야', '엄... 호떡 꿀 흘림 줴줴이야', '요이 어묵 국물 최고 줴줴이야', '엄... 다음은 뭐 먹지 줴줴이야'], path: [[49, -61], [49, -52], [71, -52], [71, -61]] },
  { name: '떡볶이 사장님', vendor: true, o: { bigButt: true, skin: '#eebd94', shirt: '#ffffff', pants: '#ff4f6d', hair: '#3b2616', hairStyle: 'bun', style: 'tee', sleeve: 'long', blush: true },
    lines: ['요이 떡볶이 방금 나왔어요 줴줴이야', '엄... 맵기 조절 돼요 줴줴이야', '엄... 순대도 같이 드릴까? 줴줴이야'], path: [[43.6, -61]] },
  { name: '호떡 사장님', vendor: true, o: { bigButt: true, skin: '#e8b48a', shirt: '#ff8f3f', pants: '#2b2b2b', hair: '#2a1a10', style: 'tee', hat: 'cap', hatColor: 0xffffff, mustache: true },
    lines: ['요이 호떡 두 개 사면 하나 더 줴줴이야', '엄... 꿀 조심해 뜨거워 줴줴이야', '엄... 오늘 반죽 백 개 함 줴줴이야'], path: [[76.4, -52]] },
  // water park: swimmers, a slide addict, the lifeguard, sunbathers
  { name: '슬라이드 언니', slider: true, o: { skin: '#f6cfa8', shirt: '#ff5a7a', pants: '#ff5a7a', hair: '#3b2616', hairStyle: 'bun', style: 'tee', blush: true, mouth: 'open' },
    lines: ['요이 슬라이드 백 번째 탐 줴줴이야', '엄... 회오리가 더 무서워 줴줴이야', '요이 같이 탈래? 줴줴이야'], path: [[138.5, 50]] },
  { name: '수영 꼬마', swim: true, o: { skin: '#f6cfa8', shirt: '#3f9bff', pants: '#3f9bff', hair: '#222222', style: 'tee', mouth: 'open' },
    lines: ['요이 나 잠수 10초 함 줴줴이야', '요이 물이 너무 좋아 줴줴이야', '엄... 손가락 쭈글쭈글해짐 줴줴이야', '엄... 튜브 빌려줄래? 줴줴이야'], path: [[110, -8], [126, -30], [112, -36], [124, -12]] },
  { name: '배영 아저씨', swim: true, o: { bigButt: true, bigBelly: true, skin: '#e8b48a', shirt: '#e8b48a', pants: '#2f80ed', hair: '#2a1a10', style: 'tee', mustache: true },
    lines: ['요이 물에 뜨는 거 하나는 자신 있어 줴줴이야', '요이 배가 튜브야 줴줴이야', '요이 수영장은 역시 여름이지 줴줴이야'], path: [[108, -22], [132, -22]] },
  { name: '물놀이 꼬마', swim: true, o: { skin: '#f1c79a', shirt: '#ffd23f', pants: '#ff8f3f', hair: '#6b3a1e', style: 'tee', blush: true, mouth: 'open' },
    lines: ['예? 버섯에서 비가 와?!! 줴줴이야', '요이 엄마 나 봐봐!!! 줴줴이야', '엄... 큰 수영장은 무서워 줴줴이야'], path: [[108, 48], [120, 58], [109, 59]] },
  { name: '안전요원 형', o: { bigButt: true, skin: '#c98b5e', shirt: '#ff3b30', pants: '#ffd23f', hair: '#111111', style: 'tee', hat: 'cap', hatColor: 0xff3b30 },
    lines: ['엄... 뛰지 마세요!!! 줴줴이야', '엄... 수영장에서 쉬 금지 줴줴이야', '엄... 호루라기 불 거야 줴줴이야', '엄... 슬라이드는 한 명씩 줴줴이야'], path: [[138.6, -40], [138.6, -4]] },
  { name: '선베드 이모', o: { bigButt: true, skin: '#eebd94', shirt: '#b07cff', pants: '#b07cff', hair: '#5a3a22', hairStyle: 'bun', style: 'tee', glasses: true },
    lines: ['엄... 선크림 다시 발라야지 줴줴이야', '요이 여기 그늘 명당이야 줴줴이야', '요이 매점 빙수 맛있어 줴줴이야'], path: [[108, -62], [128, -62]] },  // the bathhouse 골든탕: soakers with sheep-head towels, a kid in the cold tub, the counter lady, the scrub master
  { name: '온탕 아저씨', soak: true, towel: true, faceTo: [-133, 0], o: { bigButt: true, bigBelly: true, skin: '#e8b48a', shirt: '#e8b48a', pants: '#2f80ed', hair: '#2a1a10', style: 'tee', mustache: true, mouth: 'open' },
    lines: ['요이 어 시원하다~ 줴줴이야', '엄... 등 좀 밀어줄래? 줴줴이야', '요이 이 물 온도가 딱이야 줴줴이야', '요이 목욕 끝나고 바나나우유 국룰 줴줴이야'], path: [[-134, -13]] },
  { name: '반신욕 삼촌', soak: true, towel: true, faceTo: [-107, 0], o: { bigButt: true, skin: '#f0c49a', shirt: '#f0c49a', pants: '#ff7a59', hair: '#4a2a18', style: 'tee', blush: true },
    lines: ['요이 땀 쫙 빼는 중 줴줴이야', '요이 피부가 매끈해졌어 줴줴이야', '요이 여기 물 좋다고 소문났어 줴줴이야'], path: [[-106, -13]] },
  { name: '열탕 할아버지', soak: true, towel: true, faceTo: [-126, 6], o: { bigButt: true, skin: '#d9a273', shirt: '#d9a273', pants: '#555555', hair: '#d9d9d9', hairStyle: 'short', style: 'tee', mustache: true, glasses: true },
    lines: ['엄... 열탕은 43도는 돼야지 줴줴이야', '예? 젊은 사람이 열탕도 못 들어가? 줴줴이야', '요이 으어어~ 뜨끈하다 줴줴이야'], path: [[-126, -2.75]] },
  { name: '냉탕 꼬마', swim: true, o: { skin: '#f6cfa8', shirt: '#7fc8ff', pants: '#3f9bff', hair: '#222222', style: 'tee', blush: true, mouth: 'open' },
    lines: ['엄... 냉탕에서 수영 금지래 근데 함 줴줴이야', '엄... 차가워!!! 줴줴이야', '요이 온탕 갔다 냉탕 오면 짜릿해 줴줴이야'], path: [[-106.3, -3.6], [-103.7, -1.9], [-106.3, -1.9], [-103.7, -3.6]] },
  { name: '카운터 이모', vendor: true, faceTo: [-120, 8.2], o: { bigButt: true, skin: '#eebd94', shirt: '#ffffff', pants: '#7a4b2e', hair: '#3b2616', hairStyle: 'bun', style: 'tee', sleeve: 'long', glasses: true },
    lines: ['엄... 어른 한 명? 줴줴이야', '엄... 바나나우유는 목욕 끝나고 줴줴이야', '엄... 수건은 두 장까지 줴줴이야', '엄... 찜질방은 2층이야 줴줴이야'], path: [[-136, 8.2]] },
  { name: '세신사 아저씨', vendor: true, faceTo: [-122.6, -13.5], o: { bigButt: true, skin: '#c98b5e', shirt: '#2b2b2b', pants: '#2b2b2b', hair: '#111111', style: 'tee', mustache: true },
    lines: ['엄... 때 밀어 줄까? 줴줴이야', '예? 때가 국수처럼 나와?!! 줴줴이야', '요이 등 밀기 달인 경력 30년 줴줴이야'], path: [[-122.6, -9]] },
  // upstairs in the 찜질방: guests napping on the mats and the snack bar lady (they stay put up there)
  { name: '찜질 아저씨', fixed: true, lie: true, floorY: 11.2, towel: true, face: 0, o: { bigButt: true, bigBelly: true, skin: '#e8b48a', shirt: '#f4a259', pants: '#f4a259', hair: '#2a1a10', style: 'tee', mustache: true },
    lines: ['엄... 드르렁 쿨 줴줴이야', '요이 여기서 하룻밤 자고 감 줴줴이야', '엄... 등 뜨끈해서 못 일어나 줴줴이야'], path: [[-135.5, 2.3]] },
  { name: '찜질 언니', fixed: true, lie: true, floorY: 11.2, towel: true, face: 0, o: { skin: '#f6cfa8', shirt: '#ff9ec4', pants: '#ff9ec4', hair: '#3b2616', hairStyle: 'bun', style: 'tee', blush: true },
    lines: ['요이 양머리 귀엽지? 줴줴이야', '요이 식혜 한 잔 더 줴줴이야', '엄... 여기 와이파이 비번 뭐야 줴줴이야'], path: [[-129, 8.3]] },
  { name: '찜질 형', fixed: true, lie: true, floorY: 11.2, towel: true, face: 0, o: { bigButt: true, skin: '#f0c8a0', shirt: '#9cc9f0', pants: '#9cc9f0', hair: '#1e1e22', style: 'tee' },
    lines: ['엄... 불가마 세 번 갔다 옴 줴줴이야', '요이 맥반석 계란 다섯 개 먹음 줴줴이야', '요이 이게 진짜 휴식이지 줴줴이야'], path: [[-122.5, -1.7]] },
  { name: '찜질 할머니', fixed: true, lie: true, floorY: 11.2, towel: true, face: 0, o: { bigButt: true, skin: '#eebd94', shirt: '#f4a259', pants: '#f4a259', hair: '#d9d9d9', hairStyle: 'bun', style: 'tee', blush: true },
    lines: ['요이 허리 지지는 데는 여기가 최고야 줴줴이야', '요이 손주야 계란 까 줄까 줴줴이야', '엄... 한숨 자고 가 줴줴이야'], path: [[-116.5, -1.7]] },
  { name: '매점 이모', fixed: true, floorY: 11.2, face: 0, o: { bigButt: true, skin: '#e8b48a', shirt: '#ffffff', pants: '#c0392b', hair: '#3b2616', hairStyle: 'bun', style: 'tee', sleeve: 'long', blush: true },
    lines: ['요이 식혜 시원한 거 있어 줴줴이야', '엄... 맥반석 계란 세 개 천 원 줴줴이야', '요이 미역국 라면도 돼 줴줴이야'], path: [[-109, -14.6]] },
];
const bubbleBox = $('bubbles');
// a hidden villager or car doesn't need its bones recomputed
const skipHidden = o => { const up = o.updateMatrixWorld; o.updateMatrixWorld = function (f) { if (this.visible) up.call(this, f); }; };
const npcs = NPCS.map((d, i) => {
  if (d.pj) { d.o.pattern = starPattern('#9cc9f0', '#ffffff'); d.o.pantsPattern = d.o.pattern; }
  const c = makeChar(d.o);
  if (d.towel) { // 양머리: a towel rolled into little sheep ears
    const tw = mat(0xfff8f0);
    box(1.5, 0.35, 1.5, tw, 0, 0.78, 0, c.head);
    for (const sx of [-1, 1]) { const e = cyl(0.3, 0.3, 0.5, tw, sx * 0.62, 0.72, 0.1, c.head, 10); e.rotation.z = Math.PI / 2; }
    packNode(c.head);
  }
  skipHidden(c.root);
  const start = d.path[0];
  c.root.position.set(start[0], 0, start[1]); scene.add(c.root);
  const el = document.createElement('div'); el.className = 'bub' + (i % 2 ? ' red' : '');
  el.innerHTML = '<b></b><i class="gauge"><u></u></i><span></span>'; el.style.display = 'none'; bubbleBox.appendChild(el);
  el.firstChild.textContent = d.name;
  return { d, c, el, seg: 1, wait: rand(0, 2), line: -1, talking: false, talkT: 0, speed: 0, face: 0 };
});
const meBubble = document.createElement('div'); meBubble.className = 'bub'; meBubble.innerHTML = '<b>나</b><span></span>'; meBubble.style.display = 'none'; bubbleBox.appendChild(meBubble);
let meBubbleT = 0, seaSayT = -99;
const SEA_LINES = ['엄... 아직 부족하다 더 강한 힘이 필요해 줴줴이야', '엄... 바다를 이기려면 더 강한 힘이 필요해 줴줴이야', '엄... 아직 힘이 부족하다 줴줴이야', '예? 이 정도 힘으론 바다한테 안 된다고? 줴줴이야', '엄... 더 강해져야 돼 아직 부족해 줴줴이야'];
function sayMe(t, secs = 2.5) { meBubble.lastChild.textContent = t; meBubbleT = secs; }

// ---------- cars ----------
const CAR_S = 1.4; // cars are built at 1 and scaled up to fit a full-size driver
function makeCar(color) {
  const g = new THREE.Group(), k = new THREE.Group(); k.scale.setScalar(CAR_S); g.add(k);
  box(3.6, 1.4, 7, color, 0, 1.2, 0, k);
  box(3.2, 1.4, 3.6, color, 0, 2.6, -0.5, k);
  box(3.25, 1.0, 3.3, 0x2a4766, 0, 2.6, -0.5, k, false);
  box(3.0, 0.96, 0.2, 0x9fd3f2, 0, 2.6, 1.33, k, false);
  for (const s of [-1, 1]) {
    box(0.7, 0.4, 0.1, 0xfff6c8, s * 1.2, 1.4, 3.52, k, false);
    box(0.7, 0.4, 0.1, 0xff3b30, s * 1.2, 1.4, -3.52, k, false);
    for (const z of [-2.2, 2.2]) { const w = cyl(0.75, 0.75, 0.6, 0x1b1b1b, s * 1.7, 0.75, z, k, 14); w.rotation.z = Math.PI / 2; }
  }
  packNode(k);
  // the driver: a proper villager, sitting, leaning out of the window with an arm on the sill
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const hat = Math.random() < 0.3;
  const ch = makeChar({
    skin: pick(['#f1c79a', '#e8b48a', '#d9a273', '#f6cfa8', '#c98b5e', '#f0c8a0']),
    shirt: pick(['#ffffff', '#2f80ed', '#e53935', '#41b883', '#ffc93c', '#8e5aa8', '#ff8fb1', '#2b2f38']),
    pants: pick(['#26336b', '#2b2b2b', '#5a4a3a']),
    hair: pick(['#1c1c1c', '#3b2616', '#6b3a1e', '#8a8a8a', '#2a1a10']),
    hairStyle: Math.random() < 0.25 ? 'bun' : 'short',
    style: pick(['tee', 'shirt', 'hood', 'tee']), sleeve: Math.random() < 0.3 ? 'long' : undefined,
    hat: hat ? pick(['cap', 'beret']) : undefined, hatColor: pick([0xe53935, 0x1f3d7a, 0xffd23f, 0x111111]),
    glasses: Math.random() < 0.3, mustache: Math.random() < 0.3, blush: Math.random() < 0.3,
    mouth: pick(['smile', 'open', 'smile']),
  });
  const dr = ch.root; dr.scale.setScalar(0.9); dr.position.set(1.2, -0.36, 0.2);
  ch.body.rotation.z = -0.2; // lean toward the window
  for (const l of ch.legs) l.rotation.x = -Math.PI / 2; // sitting
  ch.arms[1].rotation.set(0, 0, 1.4);  // elbow out over the sill
  ch.arms[0].rotation.set(-1.2, 0, 0.2); // hand on the wheel
  for (const l of ch.legs) l.visible = false; ch.arms[0].visible = false; if (ch.butt) ch.butt.visible = false; // hidden inside the car anyway
  g.add(dr);
  g.drv = { root: dr, head: ch.head, ch }; // plain property: Object3D.clone() JSON-copies userData
  skipHidden(g); scene.add(g); return g;
}
const CAR_SHIRTS = [0xffffff, 0x2f80ed, 0xe53935, 0x41b883, 0xffc93c, 0x8e5aa8];
function loopPath(half, r, cw) {
  const pts = [];
  const corners = [[half, half, 0], [-half, half, Math.PI / 2], [-half, -half, Math.PI], [half, -half, Math.PI * 1.5]];
  for (const [cx, cz, a0] of corners) {
    const ox = cx - Math.sign(cx) * r, oz = cz - Math.sign(cz) * r;
    for (let k = 0; k <= 8; k++) { const a = a0 + (k / 8) * Math.PI / 2; pts.push(new THREE.Vector2(ox + Math.cos(a) * r, oz + Math.sin(a) * r)); }
  }
  if (cw) pts.reverse();
  const lens = [0];
  for (let i = 1; i <= pts.length; i++) lens.push(lens[i - 1] + pts[i % pts.length].distanceTo(pts[i - 1]));
  return { pts, lens, total: lens.at(-1) };
}
function samplePath(p, s) {
  s = ((s % p.total) + p.total) % p.total;
  let i = 1; while (p.lens[i] < s) i++;
  const a = p.pts[i - 1], b = p.pts[i % p.pts.length], t = (s - p.lens[i - 1]) / (p.lens[i] - p.lens[i - 1]);
  return { x: a.x + (b.x - a.x) * t, z: a.y + (b.y - a.y) * t, dx: b.x - a.x, dz: b.y - a.y };
}
const loops = [loopPath(27, 5, false), loopPath(33, 9, true), loopPath(87, 7, false), loopPath(93, 10, true), loopPath(147, 8, false), loopPath(153, 11, true)];
const CAR_COLORS = [0xe53935, 0x2f80ed, 0xffffff, 0x58c9a0, 0xffc93c, 0xff8fb1, 0x8e5aa8, 0x2b2f38, 0xff8f3f, 0x9fd3f2, 0xd9d9d9, 0x4f8a6e];
const cars = [];
loops.forEach((p, li) => { for (let k = 0; k < 3; k++) cars.push({ g: makeCar(CAR_COLORS[(li * 3 + k) % CAR_COLORS.length]), color: CAR_COLORS[(li * 3 + k) % CAR_COLORS.length], p, li, s: p.total * k / 3 + li * 20, v: 20, max: rand(24, 30), dead: 0, hx: 0, hy: 0, hz: 0 }); });


// ---------- flying villagers, explosions ----------
const tmpH = new THREE.Vector3();
const FOUNT_Y2 = new THREE.Color(0xffe680), FOUNT_YE = new THREE.Color(0x4a3600);
let shake = 0;
function launch(n, vx, vy, vz) {
  const c = n.c;
  n.fly = { vx, vy, vz, spin: rand(8, 14) * (Math.random() < 0.5 ? -1 : 1), yspin: rand(-6, 6), bounced: false };
  if (n.avenge) n.avenge.peeing = false;
  n.hitCool = 1.2; n.freak = 0; n.down = 0; n.flee = 0; n.push = null; n.route = null; n.home = null;
  c.body.rotation.set(0, 0, 0); c.body.position.set(0, 0, 0);
  lastVictim = n.d.name; lastVictimT = time;
}
const fx = [];
const fxSphere = new THREE.SphereGeometry(1, 14, 10), fxBox = new THREE.BoxGeometry(1, 1, 1), fxWheel = new THREE.CylinderGeometry(0.75, 0.75, 0.6, 12);
const scorchTex = canvasTex(128, 128, (x, w, h) => { const g = x.createRadialGradient(64, 64, 4, 64, 64, 62); g.addColorStop(0, 'rgba(20,16,12,0.9)'); g.addColorStop(0.6, 'rgba(30,24,18,0.6)'); g.addColorStop(1, 'rgba(30,24,18,0)'); x.fillStyle = g; x.fillRect(0, 0, w, h); });
function addFx(mesh, o) { mesh.userData.dyn = true; scene.add(mesh); fx.push(Object.assign({ m: mesh, t: 0 }, o)); }
function boom(at, name = 'boom', vol = 1, delay = 0) { play(name, { at, up: 2, vol, near: 22, delay, rate: rand(0.92, 1.06) }); }
function explodeCar(c) {
  const q = c.g.position, x = q.x, z = q.z, ry = c.g.rotation.y;
  c.dead = 7; c.g.visible = false; c.v = 0;
  boom({ x, y: 0, z }); shake = 0.3;
  // fireball
  for (let k = 0; k < 9; k++) {
    const m = new THREE.Mesh(fxSphere, new THREE.MeshBasicMaterial({ color: [0xfff2a0, 0xffb020, 0xff6a10, 0xff3a00][k % 4], transparent: true, depthWrite: false }));
    m.position.set(x + rand(-1.5, 1.5), rand(1, 3.5), z + rand(-2, 2)); m.scale.setScalar(0.1);
    addFx(m, { kind: 'fire', life: rand(0.6, 0.9), size: rand(2.2, 3.6), vy: rand(2, 5) });
  }
  // smoke
  for (let k = 0; k < 10; k++) {
    const m = new THREE.Mesh(fxSphere, new THREE.MeshLambertMaterial({ color: [0x3a3a3a, 0x555555, 0x2a2a2a][k % 3], transparent: true, opacity: 0.85, depthWrite: false }));
    m.position.set(x + rand(-2, 2), rand(2, 4), z + rand(-2, 2)); m.scale.setScalar(0.5);
    addFx(m, { kind: 'smoke', life: rand(2.2, 3.4), size: rand(2, 3.2), vy: rand(2.5, 5), vx: rand(-1, 1), vz: rand(-1, 1), delay: rand(0.05, 0.3) });
  }
  // flying wheels, panels and the poor driver
  const fxr = Math.sin(ry), fzr = Math.cos(ry);
  for (const [lx, lz] of [[-1.7 * CAR_S, -2.2 * CAR_S], [1.7 * CAR_S, -2.2 * CAR_S], [-1.7 * CAR_S, 2.2 * CAR_S], [1.7 * CAR_S, 2.2 * CAR_S]]) {
    const m = new THREE.Mesh(fxWheel, mat(0x1b1b1b)); m.castShadow = true; m.scale.setScalar(CAR_S);
    m.position.set(x + lx * fzr + lz * fxr, 0.8, z - lx * fxr + lz * fzr); m.rotation.z = Math.PI / 2;
    addFx(m, { kind: 'debris', life: 5, vx: lx * rand(3, 6), vy: rand(12, 20), vz: lz * rand(2, 4), sx: rand(-8, 8), sz: rand(-8, 8) });
  }
  for (let k = 0; k < 7; k++) {
    const m = new THREE.Mesh(fxBox, mat(k < 5 ? c.color : 0x2a4766)); m.castShadow = true;
    m.scale.set(rand(0.8, 2), rand(0.3, 0.9), rand(0.8, 2)); m.position.set(x + rand(-1.5, 1.5), rand(1, 3), z + rand(-2, 2));
    addFx(m, { kind: 'debris', life: 5, vx: rand(-9, 9), vy: rand(10, 22), vz: rand(-9, 9), sx: rand(-10, 10), sz: rand(-10, 10) });
  }
  const head = c.g.drv.root.clone(); head.position.set(c.hx, c.hy - 4, c.hz); head.rotation.y = ry;
  addFx(head, { kind: 'debris', life: 5, vx: rand(-3, 3), vy: 26, vz: rand(-3, 3), sx: rand(-6, 6), sz: rand(-6, 6), driver: true });
  const sc = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false }));
  sc.rotation.x = -Math.PI / 2; sc.position.set(x, groundAt(x, z) + 0.04, z);
  addFx(sc, { kind: 'scorch', life: 10 });
  // the blast throws people around
  for (const n of npcs) {
    const p = n.c.root.position, dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
    if (d < 13 && !n.fly) { const k = (13 - d) / 13; launch(n, dx / (d || 1) * 18 * k, 10 + 14 * k, dz / (d || 1) * 18 * k); n.el.lastChild.textContent = pickFrom(['예? 차가 터졌어?!! 줴줴이야', '엄... 귀가 멍해!!! 줴줴이야', '예? 이게 무슨 일이야?!! 줴줴이야'], ''); }
  }
  const dx = player.pos.x - x, dz = player.pos.z - z, d = Math.hypot(dx, dz);
  if (isBig()) return;
  if (d < 12) { const k = (12 - d) / 12; player.vy = 3 + 4 * k; player.ground = false; player.kx = dx / (d || 1) * 6 * k; player.kz = dz / (d || 1) * 6 * k; }
  sayMe(pickFrom(['예? 차가 터졌다고?!! 줴줴이야', '예? 이거 내 탓이야? 줴줴이야', '엄... 운전자 아저씨 날아갔어 줴줴이야'], ''), 3);
}
function updateFx(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i], m = f.m;
    if (f.delay > 0) { f.delay -= dt; continue; }
    f.t += dt; const u = f.t / f.life;
    if (f.kind === 'fire') {
      m.scale.setScalar(f.size * Math.min(1, u * 4)); m.position.y += f.vy * dt;
      m.material.opacity = Math.max(0, 1 - Math.max(0, u - 0.3) / 0.7);
    } else if (f.kind === 'smoke') {
      m.scale.setScalar(f.size * (0.5 + u)); m.position.x += f.vx * dt; m.position.y += f.vy * dt * (1 - u * 0.6); m.position.z += f.vz * dt;
      m.material.opacity = 0.85 * (1 - u);
    } else if (f.kind === 'debris') {
      f.vy -= 32 * dt; m.position.x += f.vx * dt; m.position.y += f.vy * dt; m.position.z += f.vz * dt;
      m.rotation.x += f.sx * dt; m.rotation.z += f.sz * dt;
      const gy = groundAt(m.position.x, m.position.z) + (f.driver ? 0.5 : 0.35);
      if (m.position.y < gy) { m.position.y = gy; if (f.vy < -4) { f.vy *= -0.35; f.vx *= 0.6; f.vz *= 0.6; f.sx *= 0.5; f.sz *= 0.5; } else { f.vy = 0; f.vx *= 0.9; f.vz *= 0.9; f.sx *= 0.9; f.sz *= 0.9; } }
      if (u > 0.8) m.scale.multiplyScalar(0.94);
    } else if (f.kind === 'scorch') {
      m.material.opacity = Math.min(1, (1 - u) * 3);
    }
    if (u >= 1) { scene.remove(m); if (m.material && m.material.dispose && f.kind !== 'debris') m.material.dispose(); fx.splice(i, 1); }
  }
}

// ---------- villagers peeing back ----------
const REVENGE_CHANCE = 0.4, GAUGE_PER_DROP = 1 / 450; // a few seconds of solid hits empties their gauge
const BACK_TO_MAT = ['엄... 다시 눕자 줴줴이야', '엄... 잠 다 깼잖아 줴줴이야', '요이 찜질이나 마저 해야지 줴줴이야'];
const AVENGE_START = ['요이 너도 당해봐라 줴줴이야', '엄... 복수다 줴줴이야', '요이 받은 만큼 돌려준다 줴줴이야', '요이 이번엔 내 차례야 줴줴이야', '엄... 거기 서 줴줴이야'];
const AVENGE_MID = ['요이 시원하지? 줴줴이야', '엄... 피하지 마 줴줴이야', '요이 맞혀봐라 줴줴이야', '엄... 도망가도 소용없어 줴줴이야'];
const AVENGE_END = ['엄... 졌다... 줴줴이야', '엄... 오늘은 이쯤 해둘게 줴줴이야', '엄... 다음엔 안 진다 줴줴이야', '예? 게이지가 바닥났다고?!! 줴줴이야'];
const PLAYER_WET = ['예? 뭐야 따뜻해!!! 줴줴이야', '예? 나한테 왜 그래!!! 줴줴이야', '엄... 냄새!!! 냄새!!! 줴줴이야', '엄... 내 옷!!! 줴줴이야'];
// 찜질방 guests who got up off their mat: they stay on the upstairs floor
function npcFloor(n, x, z) { return n.up ? n.d.floorY : groundAt(x, z); }
// solid things on the upper floor of the bathhouse (few, so checking them is cheap); rebuilt if something is removed
let upList = null, upListN = -1;
function upCols() {
  if (upListN !== colliders.length) { const U = BATH.up; upListN = colliders.length; upList = colliders.filter(c => c.y0 > 2 && c.x1 > U.x0 && c.x0 < U.x1 && c.z1 > U.z0 && c.z0 < U.z1); }
  return upList;
}
function upBlocked(x, z, r = 0) {
  const U = BATH.up;
  if (x < U.x0 + r || x > U.x1 - r || z < U.z0 + r || z > U.z1 - r) return true;
  if (x > U.hx - r && x < U.hx1 + r && z > U.hz - r) return true; // the stairwell
  for (const c of upCols()) if (x > c.x0 - r && x < c.x1 + r && z > c.z0 - r && z < c.z1 + r) return true;
  return false;
}
function upClear(x0, z0, x1, z1) {
  const L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / 0.5);
  for (let k = 1; k <= n; k++) { const t = k / n; if (upBlocked(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, NR - 0.3)) return false; }
  return true;
}
// the way back to a guest's own spot: how far every bit of floor is from it, worked out once per guest
const UPC = 0.5;
function upField(tx, tz) {
  const U = BATH.up, w = Math.ceil((U.x1 - U.x0) / UPC), h = Math.ceil((U.z1 - U.z0) / UPC), far = new Int16Array(w * h).fill(-1), q = [];
  const free = (i, j) => i >= 0 && j >= 0 && i < w && j < h && !upBlocked(U.x0 + (i + 0.5) * UPC, U.z0 + (j + 0.5) * UPC, NR - 0.15);
  // start from the floor nearest their spot (it may be behind a counter or on a mat)
  let bd = 1e9, b = -1; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const d = Math.hypot(U.x0 + (i + 0.5) * UPC - tx, U.z0 + (j + 0.5) * UPC - tz); if (d < bd && free(i, j)) { bd = d; b = j * w + i; } }
  if (b >= 0) { far[b] = 0; q.push(b); }
  for (let a = 0; a < q.length; a++) { const k = q[a], i = k % w, j = (k / w) | 0; for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const n = (j + dj) * w + i + di; if (free(i + di, j + dj) && far[n] < 0) { far[n] = far[k] + 1; q.push(n); } } }
  return { far, w, h };
}
// where to head next to get to (tx, tz): straight there if nothing's in the way, else as far along the way as they can see
function upWay(n, p, tx, tz) {
  if (upClear(p.x, p.z, tx, tz)) return [tx, tz];
  const F = n.upF ||= upField(tx, tz), U = BATH.up, X = k => U.x0 + (k % F.w + 0.5) * UPC, Z = k => U.z0 + (((k / F.w) | 0) + 0.5) * UPC;
  let k = -1, bd = 1e9; const pi = Math.floor((p.x - U.x0) / UPC), pj = Math.floor((p.z - U.z0) / UPC);
  for (let j = Math.max(0, pj - 5); j <= Math.min(F.h - 1, pj + 5); j++) for (let i = Math.max(0, pi - 5); i <= Math.min(F.w - 1, pi + 5); i++) { const c = j * F.w + i; if (F.far[c] < 0) continue; const d = Math.hypot(X(c) - p.x, Z(c) - p.z); if (d < bd) { bd = d; k = c; } }
  if (k < 0 || F.far[k] === 0) return [tx, tz];
  let see = k;
  for (let s = 0; s < 14 && F.far[k] > 0; s++) {
    const i = k % F.w; let m = k;
    for (const c of [i + 1 < F.w ? k + 1 : k, i ? k - 1 : k, k + F.w, k - F.w]) if (c >= 0 && c < F.far.length && F.far[c] >= 0 && F.far[c] < F.far[m]) m = c;
    if (m === k) break; k = m; if (s && !upClear(p.x, p.z, X(k), Z(k))) break; see = k;
  }
  return [X(see), Z(see)];
}
// running around upstairs: no ground-floor pathfinding, just head for a far-off spot and slide along things
function upFleeStep(n, p, sp, dt, zig) {
  const U = BATH.up;
  n.upT = (n.upT || 0) - dt;
  const stuck = n.lastX !== undefined && Math.hypot(p.x - n.lastX, p.z - n.lastZ) < sp * dt * 0.2;
  n.lastX = p.x; n.lastZ = p.z;
  if (!n.upGoal || n.upT <= 0 || stuck || Math.hypot(n.upGoal[0] - p.x, n.upGoal[1] - p.z) < 1.5) {
    let best = null, bs = -1e9;
    for (let k = 0; k < 24; k++) {
      const cx = rand(U.x0 + 2, U.x1 - 2), cz = rand(U.z0 + 2, U.z1 - 2);
      if (upBlocked(cx, cz, 1.5)) continue;
      const sc = Math.hypot(cx - player.pos.x, cz - player.pos.z) - 0.3 * Math.hypot(cx - p.x, cz - p.z) + (stuck ? rand(0, 20) : 0);
      if (sc > bs) { bs = sc; best = [cx, cz]; }
    }
    n.upGoal = best || [p.x, p.z]; n.upT = rand(0.9, 1.6);
  }
  let dx = n.upGoal[0] - p.x, dz = n.upGoal[1] - p.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  let rx = dx - dz * zig, rz = dz + dx * zig; const rl = Math.hypot(rx, rz) || 1;
  stepNPC(n, p, rx / rl, rz / rl, sp * dt);
  return { rx, rz, rl };
}
const newAvenge = () => ({ ammo: 1, drops: [], emit: 0, t: 0, talkT: 3, peeing: false, replan: 0 });
function startAvenge(n) {
  const c = n.c;
  n.revenge = false; n.freak = 0; n.flee = 0; n.route = null; n.home = null;
  n.avenge = n.avenge && !n.avenge.over ? n.avenge : newAvenge();
  c.faceCalm ??= c.faceOpen; c.faceAngry ??= new THREE.MeshLambertMaterial({ map: faceTex(c.o, false, true) }); c.faceOpen = c.faceAngry; if (n.goldU) patchGold(c.faceAngry, n.goldU);
  c.body.position.set(0, 0, 0); c.body.rotation.set(0, 0, 0); c.head.rotation.set(0, 0, 0); c.head.material[4] = c.faceOpen;
  n.el.lastChild.textContent = pickFrom(AVENGE_START, ''); n.el.classList.add('angry');
  n.talking = true; n.talkT = 3; n.el.style.display = '';
}
function endAvenge(n, beaten) {
  n.el.lastChild.textContent = pickFrom(AVENGE_END, ''); n.el.classList.remove('angry');
  n.avenge.over = true; // keeps its drops flying until they land
  const c = n.c; if (c.faceCalm) c.faceOpen = c.faceCalm;
  // beaten: flat on their back for a moment, then up and away (the "down" state does the falling)
  if (beaten && n.down > 0) { n.downT = Math.max(n.downT, 2.4); n.downTime = 0; } // already on the ground: just stay down
  else if (beaten) { n.down = 1; n.fallP = 0; n.downT = 2.4; n.downTime = 0; n.freak = 0; n.route = null; }
  else { n.flee = 1.2; n.wait = 0; }
}
function updateAvenger(n, dt) {
  const c = n.c, p = c.root.position, A = n.avenge;
  A.t += dt; A.talkT -= dt;
  const dx = player.pos.x - p.x, dz = player.pos.z - p.z, dist = Math.hypot(dx, dz);
  const upstairs = Math.abs(player.pos.y - (n.up ? n.d.floorY : p.y)) < 4;
  const room = roomAt(p.x, p.z);
  const canSee = dist < 15 && (n.up ? upstairs : losClear(p.x, p.z, player.pos.x, player.pos.z) || (room === roomAt(player.pos.x, player.pos.z) && ((room && !room.bath) || seenFrom(p.x, p.z, player.pos.x, player.pos.z)))); // (same room, or through an open door)
  n.talking = true; n.talkT = 1.5; n.el.style.display = '';
  n.el.querySelector('.gauge u').style.width = (A.ammo * 100).toFixed(0) + '%';
  A.peeing = canSee && dist > 3.5;
  let spd = 0;
  if (!A.peeing || dist > 11) {
    // close in: walk straight if the way is clear, otherwise path around the houses
    spd = 12;
    let mx = dx / (dist || 1), mz = dz / (dist || 1);
    A.replan -= dt;
    if (!n.up && !losClear(p.x, p.z, player.pos.x, player.pos.z)) {
      if (!n.route || A.replan <= 0) { n.route = findPath(p.x, p.z, player.pos.x, player.pos.z); n.ri = 0; A.replan = 0.8; }
      const st = followPath(n, p, spd, dt);
      if (st) { mx = st[0]; mz = st[1]; }
    } else n.route = null;
    if (dist > 6 || (!canSee && dist > 2.6)) { const [ax, az] = avoidDir(n, p, mx, mz); stepNPC(n, p, ax, az, spd * dt * (A.peeing ? 0.4 : 1)); n.face = Math.atan2(ax, az); }
    else if (canSee) { spd = 5; stepNPC(n, p, -dx / (dist || 1), -dz / (dist || 1), 5 * dt); n.face = Math.atan2(dx, dz); } // too close to aim: back up a little
  } else if (dist < 5) { stepNPC(n, p, -dx / dist, -dz / dist, 4 * dt); }
  if (A.peeing) n.face = Math.atan2(dx, dz);
  let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
  c.root.rotation.y += df * Math.min(1, dt * 10);
  p.y = npcFloor(n, p.x, p.z);
  animChar(c, dt, spd * (A.peeing ? 0.4 : 1), false);
  if (A.peeing) {
    c.body.rotation.x = -0.12; // lean back and let it fly
    if (A.talkT < 0) { n.el.lastChild.textContent = pickFrom(AVENGE_MID, n.el.lastChild.textContent); A.talkT = rand(2.5, 4); }
    // aim a lob at the player's chest; a little wobble so it isn't a laser
    const fx = Math.sin(c.root.rotation.y), fz = Math.cos(c.root.rotation.y);
    const ox = p.x + fx * NOZ, oy = p.y + 2.05, oz = p.z + fz * NOZ;
    const tx = player.pos.x + (player.kx || 0) * 0.1, tz = player.pos.z + (player.kz || 0) * 0.1, ty = player.pos.y + 2.6;
    const hd = Math.hypot(tx - ox, tz - oz) || 1, sp = 24, tt = hd / sp;
    const wob = Math.sin(A.t * 3.3) * 0.04 + Math.sin(A.t * 9.1) * 0.015;
    let ax = (tx - ox) / hd, az = (tz - oz) / hd; const ax2 = ax * Math.cos(wob) + az * Math.sin(wob); az = az * Math.cos(wob) - ax * Math.sin(wob); ax = ax2;
    const vy = (ty - oy + 0.5 * PEE_G * tt * tt) / tt;
    A.emit += dt * 220;
    const nNew = Math.floor(A.emit); A.emit -= nNew;
    for (let k = 0; k < nNew && A.drops.length < 340; k++) {
      const age = dt * (nNew - k - 1) / nNew;
      A.drops.push({ x: ox + ax * sp * age, y: oy + vy * age - PEE_G / 2 * age * age, z: oz + az * sp * age, vx: ax * sp, vy: vy - PEE_G * age, vz: az * sp, age });
    }
  } else c.body.rotation.x = 0;
  if (A.flinch > 0) { A.flinch -= dt; c.body.rotation.z = Math.sin(A.t * 40) * 0.12; } else c.body.rotation.z = 0;
  // lost you: give up after a while
  A.lostT = dist > 45 || (n.up && !upstairs) ? (A.lostT || 0) + dt : 0;
  if (A.lostT > 6) endAvenge(n);
}
let wetT = 0, wetLineT = 0;
function updateEnemyPee(dt) {
  const lists = [];
  wetLineT -= dt;
  for (const n of npcs) {
    const A = n.avenge; if (!A) continue;
    const L = A.drops;
    for (let i = L.length - 1; i >= 0; i--) {
      const d = L[i];
      d.age += dt; d.vy -= PEE_G * dt;
      const ox = d.x, oy = d.y, oz = d.z;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (d.age > 0.07 && inKilnAt(d.x, d.y, d.z)) { // the kiln boils theirs away too, long before it reaches you
        if (Math.random() < 0.06) kilnPuff(d.x, d.y, d.z);
        if (sizzleT <= 0) { sizzleT = 0.3; play('sizzle', { at: d, up: 0, vol: 0.16, rate: rand(0.85, 1.2) }); }
        L.splice(i, 1); continue;
      }
      if (streamBlock(ox, oy, oz, d.x, d.y, d.z) >= 0) { if (Math.random() < 0.3) splashAt(d.x, d.y, d.z, 1, 0.8); L.splice(i, 1); continue; }
      // splat on the player
      const q = player.pos;
      if (d.y > q.y && d.y < q.y + 5.4 * giant.s && Math.hypot(d.x - q.x, d.z - q.z) < 1.3 * giantK(0.6)) {
        const l = Math.hypot(d.vx, d.vz) || 1;
        if (!isBig()) { player.kx = clamp((player.kx || 0) + d.vx / l * 0.12, -5, 5); player.kz = clamp((player.kz || 0) + d.vz / l * 0.12, -5, 5); }
        wetT = Math.min(1, wetT + 0.012);
        if (Math.random() < 0.5) splashAt(d.x, d.y, d.z, 2, 1);
        if (wetLineT <= 0) { sayMe(pickFrom(PLAYER_WET, ''), 1.6); wetLineT = 2.2; play(pick(['yelM1', 'yelM2']), { vol: 0.3, voice: true, rate: rand(0.95, 1.05) }); }
        L.splice(i, 1); continue;
      }
      const gy = (n.up && oy >= n.d.floorY - 0.1 ? n.d.floorY : groundAt(d.x, d.z)) + 0.02;
      if (d.y <= gy) { if (Math.random() < 0.4) splashAt(d.x, gy, d.z, 1, 1); L.splice(i, 1); continue; }
    }
    // the stream starts right at their body
    if (!A.over && A.peeing && L.length) {
      const c = n.c, p = c.root.position, fx = Math.sin(c.root.rotation.y), fz = Math.cos(c.root.rotation.y);
      L.push({ x: p.x + fx * NOZ, y: p.y + 2.05, z: p.z + fz * NOZ, age: 0, nozzle: true });
    }
    lists.push(L);
    if (A.over && !L.length) n.avenge = null;
  }
  fillTube(ENEMY_TUBE, lists, 0.85);
  for (const L of lists) if (L.length && L[L.length - 1].nozzle) L.pop();
  // yellow drips on the screen while you're getting soaked
  wetT = Math.max(0, wetT - dt * 0.35);
  wetEl.style.opacity = (wetT * 0.7).toFixed(3);
}
const wetEl = document.getElementById('wet');

// ---------- flowers that bloom where you water them ----------
const BLOOM_MAX = 60 * 4;
// model built in Blender (tools/flower_bl.py): petals with a bud -> open morph, calyx, disc, stem with leaves
function flowerGeo(d, morph) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(d.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(d.col, 3));
  g.setIndex(d.idx);
  if (morph) { g.morphAttributes.position = [new THREE.Float32BufferAttribute(d.posOpen, 3)]; g.morphAttributes.normal = [new THREE.Float32BufferAttribute(d.norOpen, 3)]; }
  return g;
}
const vcMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
const blooms = new THREE.InstancedMesh(flowerGeo(FLOWER.head, true), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), BLOOM_MAX);
const calyx = new THREE.InstancedMesh(flowerGeo(FLOWER.base), vcMat, BLOOM_MAX);
const centers = new THREE.InstancedMesh(flowerGeo(FLOWER.disc), vcMat, BLOOM_MAX);
const stems = new THREE.InstancedMesh(flowerGeo(FLOWER.stem), vcMat, BLOOM_MAX);
const FLOWER_MESHES = [blooms, calyx, centers, stems];
const FLOWER_SPH = new THREE.Sphere(); { const b = new THREE.Box3(); for (const q of flowerBeds) b.expandByPoint(new THREE.Vector3(q.x, 1, q.z)); b.getBoundingSphere(FLOWER_SPH); FLOWER_SPH.radius += 7; }
for (const m of FLOWER_MESHES) { m.count = 0; m.userData.dyn = true; m.castShadow = m === blooms; m.receiveShadow = true; m.boundingSphere = FLOWER_SPH; scene.add(m); }
// per-instance open amount: size the morph texture for every slot up front
const morphProxy = { morphTargetInfluences: [0] };
blooms.count = BLOOM_MAX; for (let i = 0; i < BLOOM_MAX; i++) blooms.setMorphAt(i, morphProxy); blooms.count = 0;
const BLOOM_COLORS = [0xff6b8b, 0xffd23f, 0xffffff, 0xb07cff, 0xff8f3f, 0xff4f6d, 0x7fc8ff, 0xffa6d9].map(c => new THREE.Color(c));
const flowerList = [];
let popCool = 0;
function newFlower(x, z, bud) {
  const f = { x, z, h: rand(0.55, 1.1), size: rand(0.85, 1.2), ry: rand(0, 6.3), tilt: rand(-0.12, 0.12),
    t: bud ? 1 : 0, o: 0, hold: !!bud, done: false, i: flowerList.length };
  flowerList.push(f);
  blooms.setColorAt(f.i, BLOOM_COLORS[Math.floor(Math.random() * BLOOM_COLORS.length)]); blooms.instanceColor.needsUpdate = true;
  for (const m of FLOWER_MESHES) m.count = flowerList.length;
  return f;
}
function bloom(bed, x, z) {
  // open the waiting buds first, so every flower in the bed ends up in bloom
  // the bud closest to where the stream landed opens (only if it's actually under the stream)
  let bud = null;
  if (bed.small && bed.small.length) {
    let bi = -1, bd = 2.3 * 2.3;
    bed.small.forEach((f, k) => { const dd = (f.x - x) ** 2 + (f.z - z) ** 2; if (dd < bd) { bd = dd; bi = k; } });
    if (bi >= 0) bud = bed.small.splice(bi, 1)[0];
  }
  if (bud) { bud.hold = false; if (popCool <= 0) { play(Math.random() < 0.35 ? 'bloom' : 'pop', { at: { x, y: 0, z }, up: 0, vol: 0.28, rate: rand(0.9, 1.35) }); popCool = 0.12; } return; }
  if (bed.n >= BLOOM_MAX / 4 || flowerList.length >= BLOOM_MAX) return;
  // a new flower where it landed, but only if there's room (no clumps)
  const fx = clamp(x + rand(-0.6, 0.6), bed.x - 3.4, bed.x + 3.4), fz = clamp(z + rand(-0.6, 0.6), bed.z - 3.4, bed.z + 3.4);
  for (const f of flowerList) if ((f.x - fx) ** 2 + (f.z - fz) ** 2 < 0.8 * 0.8) return;
  bed.n++;
  newFlower(fx, fz, false);
  if (popCool <= 0) { play(Math.random() < 0.35 ? 'bloom' : 'pop', { at: { x, y: 0, z }, up: 0, vol: 0.28, rate: rand(0.9, 1.35) }); popCool = 0.12; }
}
const fq = new THREE.Quaternion(), fe = new THREE.Euler(), fv = new THREE.Vector3(), fsc = new THREE.Vector3(), fmat = new THREE.Matrix4();
const easeBack = x => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2; }; // overshoots a little, then settles
function drawFlower(f) {
  const t = f.t, grow = Math.min(1, t * 1.5);
  const stemH = f.h * grow;
  const m = f.o <= 0 ? 0 : f.o >= 1 ? 1 : easeBack(f.o);
  const s = f.size * clamp((t - 0.1) / 0.6, 0, 1) * (0.85 + 0.15 * Math.min(1, f.o * 1.5));
  fe.set(f.tilt, f.ry, 0); fq.setFromEuler(fe);
  fmat.compose(fv.set(f.x, 0.6, f.z), fq, fsc.set(1, stemH, 1)); stems.setMatrixAt(f.i, fmat);
  fv.set(0, stemH * 0.98, 0).applyQuaternion(fq).add(fsc.set(f.x, 0.6, f.z)); // head sits on the (tilted) stem tip
  fmat.compose(fv, fq, fsc.set(s, s, s)); blooms.setMatrixAt(f.i, fmat); calyx.setMatrixAt(f.i, fmat);
  const ds = s * clamp(m, 0, 1.1);
  fmat.compose(fv, fq, fsc.set(ds, ds, ds)); centers.setMatrixAt(f.i, fmat);
  morphProxy.morphTargetInfluences[0] = m; blooms.setMorphAt(f.i, morphProxy);
}
function updateFlowers(dt) {
  popCool -= dt;
  let changed = false;
  for (const f of flowerList) {
    if (f.done || (f.hold && f.t >= 1)) continue;
    if (f.t < 1) f.t = Math.min(1, f.t + dt * 2.4);           // sprout: stem grows, bud swells
    if (!f.hold && f.t > 0.6) f.o = Math.min(1, f.o + dt * 1.5); // then the petals unfold
    if (f.t >= 1 && f.o >= 1) f.done = true;
    drawFlower(f); changed = true;
  }
  if (changed) { for (const m of FLOWER_MESHES) m.instanceMatrix.needsUpdate = true; blooms.morphTexture.needsUpdate = true; }
}

// every bed starts with closed buds; watering opens them
for (const bed of flowerBeds) {
  bed.small = [];
  for (const [x, z] of bed.buds) {
    if (flowerList.length >= BLOOM_MAX) break;
    const f = newFlower(x, z, true); bed.n++; bed.small.push(f); drawFlower(f);
  }
  bed.buds = [];
}
for (const m of FLOWER_MESHES) m.instanceMatrix.needsUpdate = true;
blooms.morphTexture.needsUpdate = true;
// ---------- festival lights and the chief's flag ----------
let twinkleT = 0;
const twC = new THREE.Color();
const BULB_COLS = [0xffe38a, 0xff9f6b, 0x9fe0ff, 0xffb3d9, 0xc9ffb0];
function updateFestival(dt) {
  twinkleT -= dt;
  const bm = festLights.mesh;
  if (bm && twinkleT <= 0) {
    twinkleT = 0.12;
    for (let k = 0; k < 8; k++) {
      const i = Math.floor(Math.random() * festLights.length);
      twC.setHex(BULB_COLS[Math.floor(Math.random() * BULB_COLS.length)]).multiplyScalar(Math.random() < 0.25 ? 0.35 : 1);
      bm.setColorAt(i, twC);
    }
    bm.instanceColor.needsUpdate = true;
  }
  if (chiefFlag) { chiefFlag.rotation.y = Math.sin(time * 2.2) * 0.25; chiefFlag.scale.x = 1 - Math.abs(Math.sin(time * 2.2)) * 0.12; chiefFlag.position.x = CHIEF.x + 12.1 + 1.5 * chiefFlag.scale.x * Math.cos(chiefFlag.rotation.y); chiefFlag.position.z = CHIEF.z - 12 - 1.5 * Math.sin(chiefFlag.rotation.y); }
}
// polished-gold matcap rendered in Blender Cycles (tools/goldcap_bl.py): the chili, the golden stream and everything it gilds use it
const goldCap = new THREE.TextureLoader().load('./goldcap.jpg'); goldCap.colorSpace = THREE.SRGBColorSpace;
// use only the lit upper half of the matcap (mirror the lower half), so shiny gold never shows the dark floor reflection
function brightMatcap(m) { m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('vec2 uv = vec2( dot( x, normal ), dot( y, normal ) ) * 0.495 + 0.5;', 'vec2 uv = vec2( dot( x, normal ), abs( dot( y, normal ) ) ) * 0.495 + 0.5;'); }; return m; }
// ---------- MIDAS'S GOLDEN CHILI (미다스의 고추): fill the fountain and bloom every bed, and it pops out of the fountain spout ----------
const superItem = { state: 'idle', t: 0, saidFull: false, saidBloom: false, got: false, g: null, vx: 0, vy: 0, vz: 0, ring: null };
let superPee = false;
{
  const g = new THREE.Group(); g.visible = false; scene.add(g); superItem.g = g;
  // MIDAS'S GOLDEN CHILI (미다스의 고추), modelled in Blender (tools/pepper_bl.py): a lobed, curved gold pod with sepals,
  // a curled stem, a little jewelled crown and gems down its front. Gems use a small studio environment map.
  const envTex = canvasTex(256, 128, (x, w, h) => {
    const gr = x.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#9fd2ff'); gr.addColorStop(0.45, '#ffffff'); gr.addColorStop(0.55, '#f3d9a0'); gr.addColorStop(1, '#3b2a10');
    x.fillStyle = gr; x.fillRect(0, 0, w, h);
    x.fillStyle = '#fff'; for (const [cx, cy, rw, rh] of [[40, 30, 26, 14], [150, 22, 34, 10], [215, 48, 16, 20], [95, 60, 12, 6]]) { x.beginPath(); x.ellipse(cx, cy, rw, rh, 0, 0, 7); x.fill(); }
    x.fillStyle = '#5a3c12'; x.fillRect(0, 100, w, 28);
  });
  envTex.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromEquirectangular(envTex).texture; pmrem.dispose(); superItem.env = env;
  const potGeo = d => { const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3)); q.setAttribute('normal', new THREE.Float32BufferAttribute(d.nor, 3)); q.setIndex(d.idx); return q; };
  const potM = {
    gold: brightMatcap(new THREE.MeshMatcapMaterial({ matcap: goldCap })),
    ruby: new THREE.MeshStandardMaterial({ color: 0xe0102e, metalness: 0.1, roughness: 0.05, envMap: env, envMapIntensity: 1.6, emissive: 0x3a0008, flatShading: true }),
    sapphire: new THREE.MeshStandardMaterial({ color: 0x1846e0, metalness: 0.1, roughness: 0.05, envMap: env, envMapIntensity: 1.6, emissive: 0x020a30, flatShading: true }),
    pearl: new THREE.MeshStandardMaterial({ color: 0xfff8ee, metalness: 0, roughness: 0.25, envMap: env, envMapIntensity: 0.9 }),
    velvet: new THREE.MeshStandardMaterial({ color: 0x9a0a22, metalness: 0, roughness: 0.9 }),
  };
  const pot = new THREE.Group(); pot.scale.setScalar(0.95); pot.rotation.y = Math.PI; g.add(pot);
  for (const k in potM) { const m = new THREE.Mesh(potGeo(POT[k]), potM[k]); m.castShadow = true; pot.add(m); }
  // twinkling star sparkles orbiting the pot
  const starTex = canvasTex(64, 64, (x) => {
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 30); gr.addColorStop(0, 'rgba(255,255,240,1)'); gr.addColorStop(0.25, 'rgba(255,230,140,.8)'); gr.addColorStop(1, 'rgba(255,200,60,0)');
    x.fillStyle = gr; x.beginPath(); x.moveTo(32, 0); x.quadraticCurveTo(36, 28, 64, 32); x.quadraticCurveTo(36, 36, 32, 64); x.quadraticCurveTo(28, 36, 0, 32); x.quadraticCurveTo(28, 28, 32, 0); x.fill();
  });
  superItem.sparks = [];
  for (let i = 0; i < 7; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); s.userData.ph = i / 7; g.add(s); superItem.sparks.push(s); }
  // soft golden glow on the ground under it
  const glow = new THREE.Mesh(new THREE.CircleGeometry(2.2, 32), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: canvasTex(128, 128, (x) => {
    const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,210,80,.75)'); gr.addColorStop(1, 'rgba(255,180,40,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  }) }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = -0.85; g.add(glow); superItem.glow = glow;
  const badge = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, map: canvasTex(320, 110, (x, w, h) => {
    x.fillStyle = '#1a1208'; x.beginPath(); x.roundRect(8, 8, w - 16, h - 16, 18); x.fill();
    const gb = x.createLinearGradient(0, 0, w, h); gb.addColorStop(0, '#fff3b0'); gb.addColorStop(0.5, '#d4a017'); gb.addColorStop(1, '#fff3b0');
    x.strokeStyle = gb; x.lineWidth = 6; x.stroke(); x.lineWidth = 2; x.beginPath(); x.roundRect(17, 17, w - 34, h - 34, 12); x.stroke();
    const gt = x.createLinearGradient(0, 25, 0, 85); gt.addColorStop(0, '#fff6c8'); gt.addColorStop(0.5, '#ffd34d'); gt.addColorStop(1, '#b8860b');
    x.fillStyle = gt; x.font = 'bold 50px serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = 'bold 40px serif'; x.fillText('✦ 미다스의 고추 ✦', w / 2, h / 2 + 3);
  }) }));
  badge.scale.set(3.0, 1.03, 1); badge.position.y = 2.75; badge.renderOrder = 5; g.add(badge);
  // sparkly ring around it while it waits to be picked up
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.05, 6, 48), new THREE.MeshBasicMaterial({ color: 0xffd34d, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false })); ring.position.y = -0.8; ring.rotation.x = Math.PI / 2; g.add(ring); superItem.ring = ring;
  g.traverse(o => { o.userData.dyn = true; });
}
// ---------- MIDAS TOUCH: the golden stream gilds whatever it hits ----------
// Scenery: a 512x512 "gold map" over the town (x/z) tells every surface (ground, roads, fountain, flower-bed soil, pools...)
// how golden it is. Hitting a house gilds the whole house; anything else gets a growing golden patch.
// Villagers and cars move around, so each of them gets its own gold amount instead.
const GOLD_N = 512, GOLD_O = -240, GOLD_S = 480; // covers the whole island, beach included
const goldData = new Uint8Array(GOLD_N * GOLD_N);
const goldMapTex = new THREE.DataTexture(goldData, GOLD_N, GOLD_N, THREE.RedFormat, THREE.UnsignedByteType);
goldMapTex.magFilter = goldMapTex.minFilter = THREE.LinearFilter; goldMapTex.needsUpdate = true;
const goldPatched = new WeakSet(), goldTimeU = { value: 0 };
function patchGold(m, amtU) {
  if (!m || goldPatched.has(m) || !(m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshStandardMaterial)) return; goldPatched.add(m);
  const npc = !!amtU, prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r);
    sh.uniforms.uGoldCap = { value: goldCap }; sh.uniforms.uGoldTime = goldTimeU;
    if (npc) sh.uniforms.uGoldAmt = amtU; else sh.uniforms.uGoldMap = { value: goldMapTex };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGoldW;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 gw = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\ngw = instanceMatrix * gw;\n#endif\nvGoldW = (modelMatrix * gw).xyz; }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGoldW;\nuniform sampler2D uGoldCap;\nuniform float uGoldTime;\n' + (npc ? 'uniform float uGoldAmt;' : `uniform sampler2D uGoldMap;\nfloat goldAt(vec2 p) { vec2 uv = (p - ${GOLD_O}.0) / ${GOLD_S}.0; return any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) ? 0.0 : texture2D(uGoldMap, uv).r; }`))
      .replace('#include <opaque_fragment>', `{
  float ga = ${npc ? 'uGoldAmt' : `goldAt(vGoldW.xz)`};
  if (ga > 0.003) {
    vec3 vd = normalize(vViewPosition), ax = normalize(vec3(vd.z, 0.0, -vd.x)), ay = cross(vd, ax);
    vec3 mc = texture2D(uGoldCap, vec2(dot(ax, normal), dot(ay, normal)) * 0.495 + 0.5).rgb;
    float lu = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
    float shade = clamp(dot(outgoingLight, vec3(0.3, 0.59, 0.11)) / max(lu, 0.02), 0.62, 1.1);
    // the matcap gives the light and dark of the metal; the colour is held to a deep gold so big flat
    // bright areas (sand, paving) don't wash out to pale yellow after tone mapping
    float gl = dot(mc, vec3(0.3, 0.59, 0.11)) * shade;
    vec3 gc = vec3(0.8, 0.54, 0.12) * (0.4 + 0.95 * gl);
    gc = min(gc, vec3(1.0, 0.76, 0.3));
    // a slow glint sweeping across gilded things
    gc += pow(max(0.0, sin(dot(vGoldW, vec3(0.09, 0.13, 0.06)) * 2.0 - uGoldTime * 1.8)), 28.0) * vec3(1.0, 0.88, 0.55) * 0.7;
    outgoingLight = mix(outgoingLight, gc, ga);
  }
}
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => (prev ? prev.toString().length + '|' : '') + (npc ? 'goldN' : 'goldS');
  m.needsUpdate = true;
}
{
  // every surface in town, static or not, except things with their own gold (villagers, cars), the player and the pee itself
  const skipObj = new Set(), skipMat = new Set();
  const own = o => o.traverse(k => skipObj.add(k));
  for (const n of npcs) own(n.c.root);
  for (const car of cars) own(car.g);
  own(P.root); own(superItem.g); for (const cl of clouds) own(cl);
  const shared = new Set(); for (const k of skipObj) if (k.isMesh) [].concat(k.material).forEach(m => shared.add(m));
  scene.traverse(o => {
    if (!o.isMesh || skipObj.has(o) || o.userData.noGold || o === scene.userData.sky) return;
    const one = m => { if (!m || skipMat.has(m)) return m; if (shared.has(m)) { const k = m.clone(); patchGold(k); return k; } patchGold(m); return m; };
    o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material);
  });
}
let goldDirty = false, goldT = 0;
function paintGold(x0, x1, z0, z1, v, soft) {
  const k = GOLD_N / GOLD_S, i0 = Math.max(0, Math.floor((x0 - GOLD_O) * k)), i1 = Math.min(GOLD_N - 1, Math.ceil((x1 - GOLD_O) * k));
  const j0 = Math.max(0, Math.floor((z0 - GOLD_O) * k)), j1 = Math.min(GOLD_N - 1, Math.ceil((z1 - GOLD_O) * k));
  const cx = (i0 + i1) / 2, cz = (j0 + j1) / 2, R = (i1 - i0) / 2 || 1;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const f = soft ? Math.max(0, 1 - Math.hypot(i - cx, j - cz) / R) : 1;
    const q = j * GOLD_N + i, nv = soft ? Math.min(255, goldData[q] + v * f * 255) : Math.max(goldData[q], v * 255);
    goldData[q] = nv;
  }
  goldDirty = true;
}
function gildAt(x, z) {
  if (isBig()) return gildWide(x, z);
  const P = 1.6, f = footprints.find(r => x > r.x0 - P && x < r.x1 + P && z > r.z0 - P && z < r.z1 + P);
  if (f) { f.gold = Math.min(1, (f.gold || 0) + 0.006); paintGold(f.x0 - 1.4, f.x1 + 1.4, f.z0 - 1.4, f.z1 + 1.4, f.gold, false); }
  else paintGold(x - 2.6, x + 2.6, z - 2.6, z + 2.6, 0.05, true);
}
// a giant's golden stream gilds everything for a good way round: ground, houses, people, cars
let gildK = 0;
function gildWide(x, z) {
  if (gildK++ % 3) return; // the area is big; a third of the drops is plenty
  const R = 15;
  paintGold(x - R, x + R, z - R, z + R, 0.16, true);
  for (const f of footprints) {
    const dx = Math.max(f.x0 - x, 0, x - f.x1), dz = Math.max(f.z0 - z, 0, z - f.z1); if (dx * dx + dz * dz > R * R * 0.6) continue;
    if (f.gold >= 1) continue;
    f.gold = Math.min(1, (f.gold || 0) + 0.025); paintGold(f.x0 - 1.4, f.x1 + 1.4, f.z0 - 1.4, f.z1 + 1.4, f.gold, false);
  }
  const near = q => (q.x - x) ** 2 + (q.z - z) ** 2 < R * R * 0.6;
  for (const n of npcs) if (!(n.goldU?.value >= 1) && near(n.c.root.position)) gildNpc(n, 0.04);
  for (const c of cars) if (!(c.goldU?.value >= 1) && !(c.dead > 0) && near(c.g.position)) gildCar(c, 0.04);
}
function gildObj(holder, root, faces, k = 0.012) {
  // give a moving thing (villager, car) its own copies of its materials, all reading one gold amount
  if (!holder.goldU) {
    holder.goldU = { value: 0 };
    const own = new Set(faces), clones = new Map();
    const one = m => {
      if (!m || !(m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshStandardMaterial)) return m;
      if (own.has(m)) { patchGold(m, holder.goldU); return m; }
      if (!clones.has(m)) { const k = m.clone(); patchGold(k, holder.goldU); clones.set(m, k); }
      return clones.get(m);
    };
    root.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material); });
  }
  for (const f of faces) patchGold(f, holder.goldU);
  holder.goldU.value = Math.min(1, holder.goldU.value + k);
}
const gildCar = (car, k) => gildObj(car, car.g, [], k);
function gildNpc(n, k) { const c = n.c; gildObj(n, c.root, [c.faceOpen, c.faceBlink, c.faceCalm, c.faceAngry].filter(Boolean), k); }
const SPOUT_TOP = new THREE.Vector3(0, 6.3, 0);
function updateSuperItem(dt) {
  const I = superItem;
  goldTimeU.value = time;
  if (goldDirty && (goldT -= dt) <= 0) { goldMapTex.needsUpdate = true; goldDirty = false; goldT = 0.1; }
  if (I.state === 'idle') {
    const full = fountain.stain >= 1, bloomed = flowerBeds.every(b => b.small && b.small.length === 0);
    if (full && !I.saidFull) { I.saidFull = true; sayMe(bloomed ? '요이 분수대가 꽉 찼어 줴줴이야' : '요이 분수대 꽉 찼다 이제 꽃도 피워볼까 줴줴이야', 3); }
    if (bloomed && !I.saidBloom) { I.saidBloom = true; sayMe(full ? '요이 꽃이 전부 폈어 줴줴이야' : '요이 꽃이 전부 폈다 이제 분수대도 채워볼까 줴줴이야', 3); }
    if (full && bloomed) { I.state = 'rumble'; I.t = 0; sayMe('예? 분수대 꼭지에서 뭐가 나오려고 해 줴줴이야', 3); }
    return;
  }
  I.t += dt;
  const g = I.g;
  if (g.visible) I.sparks.forEach(sp => { const k = (time * 0.35 + sp.userData.ph) % 1, a = sp.userData.ph * 6.283 + time * 0.8; sp.position.set(Math.cos(a) * 1.35, -0.6 + k * 2.6, Math.sin(a) * 1.35); sp.scale.setScalar(0.55 * Math.sin(k * Math.PI) * (0.7 + 0.3 * Math.sin(time * 9 + a))); });
  if (I.state === 'rumble') {
    // the spout bulges and wobbles, then spits the item out
    const k = Math.min(1, I.t / 2);
    fountain.spout.scale.set(1 + Math.sin(I.t * 30) * 0.15 * k + k * 0.6, 1 + k * 0.3, 1 + Math.cos(I.t * 27) * 0.15 * k + k * 0.6);
    if ((I.t * 6 | 0) !== I.beat) { I.beat = I.t * 6 | 0; play('pop', { vol: 0.25, rate: 0.6 + I.beat * 0.05 }); }
    if (k >= 1) {
      I.state = 'fly'; I.t = 0; fountain.spout.scale.set(1, 1, 1);
      g.visible = true; g.position.copy(SPOUT_TOP); g.scale.setScalar(0.3);
      // launch toward the player's side of the fountain
      const a = Math.atan2(player.pos.x, player.pos.z), sp = 4.2;
      I.vx = Math.sin(a) * sp; I.vz = Math.cos(a) * sp; I.vy = 13;
      play('boing', { vol: 0.4 }); play('splash1', { at: { x: 0, y: 5, z: 0 }, vol: 0.5, near: 16 }); for (let k2 = 0; k2 < 6; k2++) splashAt(0, 6.2, 0, 2, 1.4);
    }
    return;
  }
  if (I.state === 'fly') {
    I.vy -= 22 * dt; g.position.x += I.vx * dt; g.position.y += I.vy * dt; g.position.z += I.vz * dt;
    g.scale.setScalar(Math.min(1, 0.3 + I.t * 1.4)); g.rotation.y += dt * 8;
    const r = Math.hypot(g.position.x, g.position.z), floor = (r < 5.4 ? 1.6 : 0.2) + 1.1;
    if (g.position.y < floor && I.vy < 0) {
      if (r < 5.6) { g.position.y = floor; I.vy = 8; } // bounce off the basin rim and keep going outward
      else if (Math.abs(I.vy) > 4) { g.position.y = floor; I.vy *= -0.45; I.vx *= 0.6; I.vz *= 0.6; play('thud1', { at: g.position, up: 0, vol: 0.2, rate: 1.7 }); }
      else { I.state = 'wait'; I.t = 0; I.baseY = floor + 0.4; sayMe('요이 미다스의 고추다!!! 닿는 건 다 금이 된대 줴줴이야', 3); }
    }
    return;
  }
  if (I.state === 'wait') {
    g.position.y = I.baseY + Math.sin(time * 2.4) * 0.3; g.rotation.y += dt * 1.6;
    I.ring.scale.setScalar(1 + Math.sin(time * 4) * 0.12); I.ring.rotation.z += dt * 2;
    I.glow.material.opacity = 0.75 + Math.sin(time * 3) * 0.25;
    const dx = player.pos.x - g.position.x, dz = player.pos.z - g.position.z;
    if (Math.hypot(dx, dz) < 2.4 && Math.abs(player.pos.y + 2 - g.position.y) < 4) {
      I.state = 'got'; I.t = 0; hasGold = true; setGoldPee(true); swapBtn.hidden = false;
      [523, 659, 784, 1047].forEach((f, i) => note(f, i * 0.11));
      sayMe('요이 미다스의 고추 획득!!! 이제 싸는 곳마다 금이다 줴줴이야', 3.5);
    }
    return;
  }
  if (I.state === 'got') {
    // shrink into the player
    const k = Math.min(1, I.t / 0.5);
    g.position.lerp(tmpV.set(player.pos.x, player.pos.y + 3, player.pos.z), k); g.scale.setScalar(1 - k); g.rotation.y += dt * 15;
    if (k >= 1) { g.visible = false; I.state = 'done'; }
  }
}
// ---------- audio ----------
// Every effect lives in one file (sfx.mp3, made by tools/sfx.py; sfx.js says where each one sits). Sounds that belong to
// someone follow them around: quieter and duller with distance, left or right of where you look, echoing indoors.
let ac = null, master = null, outVol = null, echo = null, loopBus = null, sfxBuf = null, sfxShift = 0;
const live = [], sfxBytes = fetch('./sfx.mp3').then(r => r.ok ? r.arrayBuffer() : null).catch(() => null);
function wireAudio() {
  // master (everything) -> a limiter, so ten people screaming at once don't crackle -> the volume slider
  master = ac.createGain(); outVol = ac.createGain();
  const lim = ac.createDynamicsCompressor(); lim.threshold.value = -12; lim.knee.value = 10; lim.ratio.value = 6; lim.attack.value = 0.004; lim.release.value = 0.18;
  master.connect(lim).connect(outVol).connect(ac.destination);
  loopBus = ac.createGain(); loopBus.connect(master);
  // a short room: a few early slaps, then a tail that gets duller
  const sr = ac.sampleRate, n = Math.floor(sr * 1.1), ir = ac.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let y = 0; for (let i = 0; i < n; i++) { const t = i / sr; y += ((Math.random() * 2 - 1) - y) * (0.75 - 0.6 * t); d[i] = y * Math.exp(-t / 0.2) * (t < 0.012 ? 0 : 1); } for (let k = 0; k < 7; k++) d[Math.floor(sr * (0.012 + Math.random() * 0.07))] += (Math.random() < 0.5 ? -1 : 1) * 0.6; }
  const conv = ac.createConvolver(); conv.buffer = ir; echo = ac.createGain(); echo.gain.value = 0.1; echo.connect(conv).connect(master);
}
async function loadSfx() {
  const bytes = await sfxBytes; if (!bytes || !ac || sfxBuf) return;
  try {
    const b = await new Promise((ok, no) => { const p = ac.decodeAudioData(bytes, ok, no); p?.then?.(ok, no); });
    // mp3 decoders shift the sound by a few hundredths of a second: the tick at 0.1 s shows by how much
    const d = b.getChannelData(0), m = Math.floor(b.sampleRate * 0.3); let k = 0; for (let i = 1; i < m; i++) if (Math.abs(d[i]) > Math.abs(d[k])) k = i;
    sfxShift = k / b.sampleRate - 0.1; sfxBuf = b;
  } catch (_) {}
}
const sndV = new THREE.Vector3();
// how a sound at p reaches the player: [loudness, left/right, brightness in Hz]
function hear(p, up, near) {
  sndV.set(p.x, p.y + up, p.z); const over = Math.abs(sndV.y - camera.position.y); sndV.applyMatrix4(camera.matrixWorldInverse);
  const d = Math.max(0, sndV.length() / giant.s + (over > 6 && !isBig() ? over : 0) - 3), k = 1 / (1 + (d / near) ** 1.4);
  return [d > near * 9 ? 0 : k, clamp(sndV.x / (Math.hypot(sndV.x, sndV.z) + 3), -1, 1) * 0.8, (2200 + 15000 * k) * (sndV.z > 0 ? 0.75 : 1)];
}
function play(name, { at = null, up = 1, vol = 1, rate = 1, near = 9, delay = 0, loop = false, voice = false } = {}) {
  if (!ac || !sfxBuf || ac.state !== 'running' || (live.length > 40 && !voice)) return null;
  const [t0, len] = SFX[name], h = { name, at, up, vol, near, voice, loop, rate, dead: false, wall: 1 };
  const e = at ? hear(at, up, near) : null; if (e && !loop && e[0] * vol < 0.012) return null;
  if (at && !loop && !seenFrom(player.pos.x, player.pos.z, at.x, at.z) && roomAt(player.pos.x, player.pos.z) !== roomAt(at.x, at.z)) h.wall = 0.45; // a house in between
  const now = ac.currentTime + delay, src = h.src = ac.createBufferSource(), g = h.g = ac.createGain(); src.buffer = sfxBuf; src.playbackRate.value = rate;
  let last = g; src.connect(g);
  if (e) {
    const lp = h.lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.3; lp.frequency.value = Math.min(e[2] * h.wall, ac.sampleRate * 0.45); g.connect(lp); last = lp;
    if (ac.createStereoPanner) { const pan = h.pan = ac.createStereoPanner(); pan.pan.value = e[1]; lp.connect(pan); last = pan; }
  }
  g.gain.value = loop ? 0 : vol * (e ? e[0] * (0.5 + 0.5 * h.wall) : 1);
  last.connect(loop ? loopBus : master); if (!loop) last.connect(echo);
  const off = t0 + sfxShift;
  if (loop) { src.loop = true; src.loopStart = off; src.loopEnd = off + len; src.start(now, off + Math.random() * len); } else src.start(now, off, len);
  live.push(h); src.onended = () => { h.dead = true; const i = live.indexOf(h); if (i >= 0) live.splice(i, 1); last.disconnect(); };
  return h;
}
function hush(h, secs = 0.05) { if (!h || h.dead || h.off) return; h.off = true; h.g.gain.setTargetAtTime(0, ac.currentTime, secs / 3); try { h.src.stop(ac.currentTime + secs * 1.5); } catch (_) {} }
const note = (f, delay = 0, vol = 0.3) => play('note', { rate: f / 523.25, delay, vol });

// people: a man's, a woman's or a child's voice, each a little higher or lower than the next person's
function voiceOf(n) {
  if (n.vc) return n.vc;
  const nm = n.d.name, w = /꼬마/.test(nm) ? 'K' : /아줌마|할머니|누나|언니|이모/.test(nm) ? 'F' : 'M';
  return n.vc = { w, r: (0.9 + ((npcs.indexOf(n) * 7) % 11) / 50) * (/할머니|할아버지/.test(nm) ? 0.88 : /학생|알바생/.test(nm) ? 1.08 : 1) };
}
const CRIES = { scr: { M: ['scrM1', 'scrM2', 'scrM3'], F: ['scrF1', 'scrF2', 'scrF3'], K: ['scrK1', 'scrK2', 'scrK3'].filter(k => SFX[k]) }, yel: { M: ['yelM1', 'yelM2'], F: ['yelF1', 'yelF2'], K: ['yelK1'] } };
function speak(n, what, vol = 0.5, more) {
  const v = voiceOf(n), p = n.c.root.position; let busy = 0; for (const h of live) if (h.voice && !h.off) busy++;
  if (busy >= 7 && Math.hypot(p.x - player.pos.x, p.z - player.pos.z) > 9) return; // a crowd: the far ones are drowned out anyway
  const child = v.w === 'K', set = CRIES[what]?.[v.w]; let name = set ? pick(set) : what + v.w, r = v.r * rand(0.96, 1.05);
  if (!SFX[name]) { name = what + (child ? 'F' : v.w); if (child) r *= 1.25; }
  if (set && set.length > 1) while (name === n.lastCry) name = pick(set);
  n.lastCry = name; hush(n.vo, 0.04); n.vo = play(name, { at: p, up: 4.5, vol, rate: r, near: 20, voice: true, ...more });
}
// everyone starts a sentence with 예? / 엄... / 요이: that much is said out loud
function talkSound(n, vol = 0.34) { const t = n.el.lastChild.textContent; speak(n, t.startsWith('예') ? 'ye' : t.startsWith('요이') ? 'yo' : 'um', vol, { near: 6 }); }

const onRoad = (x, z) => inWP(x, z) || (Math.abs(x) < EXT && isRoadAt(z)) || (Math.abs(z) < EXT && isRoadAt(x));
function floorKind(x, y, z) {
  const q = poolAt(x, z); if (q && y < q.water) return 'wet';
  const r = roomAt(x, z); if (r) return r.bath && y < 5 && z < BATH.z + 2 ? 'wet' : 'wood';
  if (shoreDist(x, z) > -1) return 'wet';
  return y > 0.2 || onRoad(x, z) ? 'hard' : 'grass';
}
function footstep(at, y, vol, rate = 1, who = null) { play('st_' + floorKind(at.x, y, at.z) + (Math.random() * 3 | 0), { at: who ? at : null, up: 0, vol: vol * rand(0.75, 1), rate: rate * rand(0.92, 1.08), near: 7 }); }
// a foot lands each time the legs swap over
function stepped(o, legs) { const a = legs[0].rotation.x, s = a > 0; o.swing = Math.max(o.swing || 0, Math.abs(a)); if (s === o.stepS) return false; o.stepS = s; const big = o.swing > 0.15; o.swing = 0; return big; }

let hornT = 0, birdT = 3, seaLoop = null, wasAir = false, airV = 0;
// once a frame: watch what everybody is up to and give it a sound
function updateSfx(dt) {
  if (!ac || !sfxBuf || ac.state !== 'running') return;
  const now = ac.currentTime, me = player.pos, room = roomAt(me.x, me.z);
  echo.gain.setTargetAtTime(room?.bath ? 0.42 : room ? 0.2 : 0.09, now, 0.15);
  for (const h of live) {
    if (!h.at || h.off) continue;
    const e = hear(h.at, h.up, h.near);
    h.g.gain.setTargetAtTime(h.vol * e[0] * (0.5 + 0.5 * h.wall), now, h.loop ? 0.08 : 0.04); h.lp.frequency.setTargetAtTime(Math.min(e[2] * h.wall, ac.sampleRate * 0.45), now, 0.05); h.pan?.pan.setTargetAtTime(e[1], now, 0.05);
  }
  let steps = 0;
  for (const n of npcs) {
    const p = n.c.root.position, d = Math.hypot(p.x - camera.position.x, p.z - camera.position.z) / giant.s;
    const st = n.stage ? 'stage' : n.fly ? 'fly' : n.freak > 0 ? 'freak' : n.down > 0 ? 'down' : n.avenge && !n.avenge.over ? 'angry' : n.flee > 0 ? 'flee' : 'calm', was = n.sfxS || 'calm';
    if (st !== was) {
      n.sfxS = st;
      if (st === 'freak') { speak(n, Math.random() < 0.8 ? 'scr' : 'yel', 0.95); n.sfxT = rand(1.5, 2.3); }
      else if (st === 'fly') speak(n, 'fly', 0.95);
      else if (st === 'down') { if (was !== 'fly') { speak(n, 'ugh', 0.7); n.thud = true; } n.sfxT = rand(1.2, 1.8); }
      else if (st === 'angry') speak(n, 'hey', 0.9);
      else if (st === 'flee' && was === 'down') speak(n, 'yel', 0.8);
    }
    if (st === 'freak' && (n.sfxT -= dt) <= 0) { speak(n, Math.random() < 0.65 ? 'scr' : 'yel', 0.85); n.sfxT = rand(1.4, 2.8); }
    if (st === 'down') { if (n.thud && n.fallP >= 1) { n.thud = false; play('thud1', { at: p, up: 0, vol: 0.5 }); } if (n.sfxT > 0 && (n.sfxT -= dt) <= 0) speak(n, 'gro', 0.4, { near: 6 }); }
    // running for it: out of breath, and still puffing a while after
    n.pantT = st === 'flee' ? 3 : st === 'calm' ? (n.pantT || 0) - dt : 0;
    if (n.pantT > 0 && d < 32) { const v = voiceOf(n); if (!n.pant || n.pant.dead || n.pant.off) n.pant = play(v.w === 'M' ? 'panM' : 'panF', { at: p, up: 4.5, vol: 0.34, rate: v.r * (v.w === 'K' ? 1.2 : 1), near: 6, loop: true }); if (n.pant) n.pant.vol = 0.34 * Math.min(1, n.pantT / 2); }
    else if (n.pant) { hush(n.pant, 0.25); n.pant = null; }
    if (stepped(n, n.c.legs) && d < 34 && steps < 4 && st !== 'fly' && st !== 'down' && !(st === 'freak' && n.c.belly)) { const run = st === 'freak' || st === 'flee' || st === 'angry' || n.d.fast; if (run || d < 16) { steps++; footstep(p, p.y, run ? 0.5 : 0.18, run ? 1.08 : 0.95, n); } }
  }
  // your own feet
  const air = !player.ground;
  if (stepped(player, P.legs) && !air && !ride.on && !isBig() && !giant.pop && !ending && player.speed > 1.5) footstep(me, me.y, player.speed > 13 ? 0.3 : 0.2);
  if (wasAir && !air && airV < -12 && !isBig() && !ride.on) { footstep(me, me.y, 0.5, 0.85); if (airV < -20) play('thud1', { vol: 0.22 }); }
  wasAir = air; if (air) airV = player.vy;
  hornT -= dt;
  for (const c of cars) {
    const q = c.g.position, d = Math.hypot(q.x - camera.position.x, q.z - camera.position.z), on = !(c.dead > 0) && !c.kick && d < 60;
    if (!on) { if (c.eng) { hush(c.eng, 0.15); c.eng = null; } c.dP = undefined; c.vP = 0; continue; }
    if (!c.eng || c.eng.dead) c.eng = play('engine', { at: q, up: 1, vol: 0.17, near: 5.5, loop: true });
    if (c.eng) { const vr = c.dP === undefined ? 0 : clamp((d - c.dP) / dt, -30, 30); c.dop = (c.dop || 0) + (vr - (c.dop || 0)) * Math.min(1, dt * 6); c.eng.src.playbackRate.setTargetAtTime((0.65 + 0.75 * c.v / c.max) * (1 - c.dop / 130) * (1 + (c.li % 3 - 1) * 0.07), now, 0.08); } // (dop: it drops in pitch as it goes by)
    c.dP = d; c.skT = (c.skT || 0) - dt; c.hornT = (c.hornT || 0) - dt;
    if (dt > 0 && (c.vP - c.v) / dt > 22 && c.v > 5 && c.skT <= 0) { c.skT = 4; play('skid', { at: q, up: 0, vol: 0.3, rate: rand(0.92, 1.08) }); }
    c.vP = c.v;
    if (c.hornT <= 0 && hornT <= 0 && c.v > 6 && d < 45) { // somebody in the way? they don't brake, but they do honk
      c.hornT = 0.25; const fx = Math.sin(c.g.rotation.y), fz = Math.cos(c.g.rotation.y);
      const ahead = o => { const x = o.x - q.x, z = o.z - q.z, al = x * fx + z * fz; return al > 5 && al < 24 && Math.abs(x * fz - z * fx) < 3 && o.y < 3; };
      if ((!isBig() && ahead(me)) || npcs.some(n => !n.fly && !n.up && ahead(n.c.root.position))) { c.hornT = rand(5, 9); hornT = 2.5; play('horn', { at: q, up: 2, vol: 0.42, rate: 0.9 + (c.li * 5 % 4) * 0.07, near: 12 }); }
    }
  }
  // the island itself: surf near the beach, birds in town
  const shore = clamp(1 + shoreDist(me.x, me.z) / 70, 0, 1) ** 2 * (room ? 0.35 : 1);
  if (!seaLoop || seaLoop.dead) seaLoop = play('sea', { vol: 1, loop: true });
  seaLoop?.g.gain.setTargetAtTime(shore * 0.4, now, 0.4);
  if ((birdT -= dt) <= 0) { birdT = rand(3, 9); if (!room && !ending) { const a = rand(0, 6.28), r = rand(12, 34); play(pick(['bird1', 'bird2', 'bird3']), { at: { x: me.x + Math.cos(a) * r, y: me.y + 9, z: me.z + Math.sin(a) * r }, vol: 0.22, rate: rand(0.85, 1.15), near: 16 }); } }
}

// ---------- toast ----------
const toast = $('toast'); let toastT = 0;
function showToast(t, secs = 2.2) { toast.textContent = t; toast.classList.add('on'); toastT = secs; }

// ---------- input ----------
const input = { x: 0, y: 0, run: false, jump: false, pee: false };

// ---------- pee ----------
const PEE_N = 2000, RING = 10, PEE_G = 11, NOZ = 0.55;
// continuous stream: a tube rebuilt every frame along the flying drops
const streamGeo = new THREE.BufferGeometry();
const sPos = new Float32Array(PEE_N * RING * 3), sNor = new Float32Array(PEE_N * RING * 3);
streamGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
streamGeo.setAttribute('normal', new THREE.BufferAttribute(sNor, 3).setUsage(THREE.DynamicDrawUsage));
const sIdx = new Uint32Array((PEE_N - 1) * RING * 6);
streamGeo.setIndex(new THREE.BufferAttribute(sIdx, 1).setUsage(THREE.DynamicDrawUsage));
const peeMat = new THREE.MeshPhongMaterial({ color: 0xffd21f, emissive: 0x4a3600, specular: 0xffffff, shininess: 160, transparent: true, opacity: 0.88, side: THREE.DoubleSide });
const streamMesh = new THREE.Mesh(streamGeo, peeMat);
// after the golden pot, the player's stream turns into the same polished metallic gold as the pot
const goldPeeMat = brightMatcap(new THREE.MeshMatcapMaterial({ matcap: goldCap, side: THREE.DoubleSide })); goldPeeMat.color.setRGB(1.3, 1.1, 0.55);
streamMesh.frustumCulled = false; streamMesh.userData.dyn = true; streamMesh.renderOrder = 2; scene.add(streamMesh);
const PLAYER_TUBE = { geo: streamGeo, pos: sPos, nor: sNor, idx: sIdx, max: PEE_N, mesh: streamMesh };
// drops keep the colour they left with: golden ones get their own tube, so switching never recolours what's already in the air
const GOLD_TUBE = (() => {
  const geo = new THREE.BufferGeometry(), pos = new Float32Array(PEE_N * RING * 3), nor = new Float32Array(PEE_N * RING * 3), idx = new Uint32Array(PEE_N * RING * 6);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(new THREE.BufferAttribute(idx, 1).setUsage(THREE.DynamicDrawUsage));
  const m = new THREE.Mesh(geo, goldPeeMat); m.frustumCulled = false; m.userData.dyn = true; m.renderOrder = 2; scene.add(m);
  return { geo, pos, nor, idx, max: PEE_N, mesh: m };
})();
// a second tube for villagers peeing back at the player
const RCOS = Array.from({ length: RING }, (_, j) => Math.cos(j / RING * Math.PI * 2)), RSIN = Array.from({ length: RING }, (_, j) => Math.sin(j / RING * Math.PI * 2));
const ENEMY_N = 700;
const ENEMY_TUBE = (() => {
  const geo = new THREE.BufferGeometry(), pos = new Float32Array(ENEMY_N * RING * 3), nor = new Float32Array(ENEMY_N * RING * 3), idx = new Uint32Array(ENEMY_N * RING * 6);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(new THREE.BufferAttribute(idx, 1).setUsage(THREE.DynamicDrawUsage));
  const m = new THREE.Mesh(geo, peeMat); m.frustumCulled = false; m.userData.dyn = true; m.renderOrder = 2; scene.add(m);
  return { geo, pos, nor, idx, max: ENEMY_N, mesh: m };
})();
// build a tube along each list of drops (each list is one stream, in emission order)
const near4 = (p, d) => (p.x - d.x) ** 2 + (p.y - d.y) ** 2 + (p.z - d.z) ** 2 < 16;
// only send the part of a dynamic buffer that's in use
const sendN = (attr, n) => { attr.clearUpdateRanges(); attr.addUpdateRange(0, n); attr.needsUpdate = true; };
function fillTube(T, lists, thick) {
  let any = false; for (const L of lists) if (L.length > 1) any = true;
  T.mesh.visible = any; if (!any) return; // nothing in the air: nothing to build, upload or draw
  const sPos = T.pos, sNor = T.nor, sIdx = T.idx;
  let rings = 0, vi = 0, ii = 0;
  for (const L of lists) {
    let prevDrawn = false;
    for (let i = 0; i < L.length && rings < T.max; i++) {
      const d = L[i], prev = i > 0 ? L[i - 1] : null, next = i + 1 < L.length ? L[i + 1] : null;
      const a = prev && near4(prev, d) ? prev : null, b = next && near4(next, d) ? next : null;
      if (!a && !b) { prevDrawn = false; continue; }
      const p0 = (a && i > 2 && L[i - 3]) || a || d, p1 = (b && i + 3 < L.length && L[i + 3]) || b || d;
      // t: along the stream, n = t x up, m = n x t
      let tx = p0.x - p1.x, ty = p0.y - p1.y, tz = p0.z - p1.z; const tl = Math.sqrt(tx * tx + ty * ty + tz * tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      let ax = -tz, az = tx; const al = Math.sqrt(ax * ax + az * az); if (al < 1e-3) { ax = 1; az = 0; } else { ax /= al; az /= al; }
      const mx = -az * ty, my = az * tx - ax * tz, mz = ax * ty;
      // thin at the source, swelling and rippling as it travels, pinched at the ends
      const r = thick * (0.2 + Math.min(d.age, 0.8) * 0.45) * (1 + Math.sin(d.age * 30 + i * 0.4) * 0.06) * (b ? 1 : 0.6) * (a ? 1 : 0.6);
      for (let j = 0; j < RING; j++) {
        const c = RCOS[j], s2 = RSIN[j], nx = ax * c + mx * s2, ny = my * s2, nz = az * c + mz * s2;
        sPos[vi] = d.x + nx * r; sPos[vi + 1] = d.y + ny * r; sPos[vi + 2] = d.z + nz * r;
        sNor[vi] = nx; sNor[vi + 1] = ny; sNor[vi + 2] = nz; vi += 3;
      }
      if (a && prevDrawn) {
        const base = (rings - 1) * RING;
        for (let j = 0; j < RING; j++) {
          const q0 = base + j, q1 = base + (j + 1) % RING, q2 = q0 + RING, q3 = q1 + RING;
          sIdx[ii++] = q0; sIdx[ii++] = q2; sIdx[ii++] = q1; sIdx[ii++] = q1; sIdx[ii++] = q2; sIdx[ii++] = q3;
        }
      }
      rings++; prevDrawn = true;
    }
  }
  T.geo.setDrawRange(0, ii);
  if (!ii) { T.mesh.visible = false; return; }
  sendN(T.geo.index, ii); sendN(T.geo.attributes.position, vi); sendN(T.geo.attributes.normal, vi);
}
// splash droplets
const SPL_N = 450;
const splashMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), peeMat, SPL_N);
splashMesh.frustumCulled = false; splashMesh.count = 0; splashMesh.userData.dyn = true; scene.add(splashMesh);
const goldSplashMesh = new THREE.InstancedMesh(splashMesh.geometry, goldPeeMat, SPL_N);
goldSplashMesh.frustumCulled = false; goldSplashMesh.count = 0; goldSplashMesh.userData.dyn = true; scene.add(goldSplashMesh);
const splashes = [];
let splGold = false; // are the splashes being made right now golden?
// ripple rings where the stream lands
const rippleG = new THREE.RingGeometry(0.82, 1, 28); rippleG.rotateX(-Math.PI / 2);
const ripples = Array.from({ length: 14 }, () => {
  const m = new THREE.Mesh(rippleG, new THREE.MeshBasicMaterial({ color: 0xfff3a0, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; m.renderOrder = 3; m.userData.dyn = true; scene.add(m); return { m, t: 1 };
});
const tintRipple = (r, gold) => r.m.material.color.set(gold ? 0xffc93a : 0xfff3a0);
let rippleI = 0, rippleCool = 0;
const drops = [];
const puddles = [];
// after the chili: shiny liquid-gold puddles
const goldPuddleMat = () => { const m = brightMatcap(new THREE.MeshMatcapMaterial({ matcap: goldCap, alphaMap: pick(puddleTex), transparent: true, opacity: 0.95, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })); m.color.setRGB(1.05, 0.95, 0.8); m.userData.gold = true; return m; }; // the blob shape only (alpha), so it stays gold instead of turning orange
const puddleG = new THREE.PlaneGeometry(2, 2); puddleG.rotateX(-Math.PI / 2);
const puddleTex = Array.from({ length: 3 }, () => canvasTex(128, 128, x => {
  // irregular blob with a soft edge
  const pts = 14, rs = Array.from({ length: pts }, () => rand(0.72, 1));
  x.beginPath();
  for (let i = 0; i <= pts; i++) {
    const a = i / pts * Math.PI * 2, r = rs[i % pts] * 58;
    x[i ? 'lineTo' : 'moveTo'](64 + Math.cos(a) * r, 64 + Math.sin(a) * r);
  }
  x.closePath();
  const g = x.createRadialGradient(64, 64, 8, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,214,40,0.95)'); g.addColorStop(0.75, 'rgba(250,200,30,0.85)'); g.addColorStop(1, 'rgba(230,180,20,0.5)');
  x.fillStyle = g; x.filter = 'blur(2px)'; x.fill();
  x.filter = 'none'; x.fillStyle = 'rgba(255,255,255,0.35)';
  x.beginPath(); x.ellipse(50, 48, 16, 7, -0.5, 0, 7); x.fill();
}));
const pee = { on: false, min: 0, t: 0, pud: [null, null], emit: 0, noise: null };
const HIT = ['아야!!! 차에 치였어!!! 줴줴이야', '예? 나 날아가?!! 으아아아!!! 줴줴이야', '엄... 운전 똑바로 해!!! 줴줴이야', '예? 사람을 왜 쳐?!! 줴줴이야', '아이고 내 허리!!! 줴줴이야', '엄... 번호판 외웠어!!! 줴줴이야'];
const DOWN = ['엄... 나 잠깐 누워있을게 줴줴이야', '엄... 바닥 생각보다 차갑네 줴줴이야', '엄... 오늘은 여기까지인가 봐 줴줴이야', '요이 하늘 예쁘다(누움) 줴줴이야', '엄... 일어날 힘이 없어 줴줴이야', '예? 이거 꿈이지? 줴줴이야'];
const FREAK = ['으악!!! 뭐야 이거!!! 줴줴이야', '예? 따뜻해!!! 왜 따뜻해!!! 줴줴이야', '엄... 이거 새 옷인데!!! 줴줴이야', '엄... 살려줘어어!!! 줴줴이야', '엄... 저리 가!!! 진심이야!!! 줴줴이야', '엄마아아!!! 줴줴이야', '엄... 냄새!!! 냄새!!! 줴줴이야', '예? 왜 나한테 그래!!! 줴줴이야'];
// the village chief loves pee: he comes running to watch, and getting hit just makes his day
const FAN_SEE = ['요이 오줌이다!!! 나도 보러 갈래 줴줴이야', '예? 이 소리는... 오줌 소리?!! 줴줴이야', '요이 이장 출동! 오줌 구경 간다 줴줴이야', '요이 거기 기다려 나 금방 가 줴줴이야', '엄... 오줌 냄새 맡고 왔어 줴줴이야', '요이 오줌 싸는 거 보면 기분 좋아져 줴줴이야'];
const FAN_WATCH = ['요이 오줌 줄기 예술이다 줴줴이야', '요이 저 포물선 봐 감동이야 줴줴이야', '요이 우리 마을 최고의 구경거리 줴줴이야', '엄... 나한테도 좀 쏴주면 안 돼? 줴줴이야', '요이 박수! 박수! 줴줴이야', '요이 이장이 인정한다 줴줴이야'];
const FAN_JOY = ['요이 시원하다!!! 더 줘 줴줴이야', '요이 이 따끈함 최고야 줴줴이야', '요이 오늘 이장 소원 이뤘다 줴줴이야', '요이 나한테 쏴! 나한테! 줴줴이야', '요이 행복해서 눈물 나 줴줴이야', '엄... 마을 이장 오줌 샤워 중 줴줴이야', '요이 이게 바로 이장의 행복이지 줴줴이야'];
const FAN_BYE = ['예? 벌써 끝났어? 아쉽다 줴줴이야', '요이 다음에 또 싸러 와 줴줴이야', '요이 오늘 오줌 최고였어 줴줴이야'];
const REACT = ['엄... 거기서 그러면 안 되지 줴줴이야', '엄... 냄새 여기까지 옴 줴줴이야', '엄... 화장실 저쪽에 있어 줴줴이야', '예? 이 바닥 누가 닦아? 줴줴이야', '엄... 나 쪽으로 오지 마라 진짜 줴줴이야', '예? 동네 사람들 다 보고 있는데? 줴줴이야'];
const FOUNT_LINES = ['예? 분수 물이 왜 노래? 줴줴이야', '예? 분수에 누가 뭘 탔어? 줴줴이야', '엄... 저 분수 이제 못 쓰겠다 줴줴이야', '엄... 분수 앞에서 사진 찍으려다 말았어 줴줴이야', '엄... 분수에서 냄새 나 줴줴이야'];
// small talk anyone in town might say
const SMALLTALK = ['요이 오늘 날씨 진짜 좋다 줴줴이야', '엄... 점심 뭐 먹었어? 줴줴이야', '엄... 주말에 뭐 해? 줴줴이야', '요이 분수대 물 시원해 보인다 줴줴이야', '요이 아이스크림 카트 오늘 문 열었대 줴줴이야', '요이 안녕! 오늘 기분 좋아 보인다 줴줴이야', '엄... 졸려 줴줴이야', '요이 너 옷 잘 어울린다 줴줴이야'];
// gossip about the last villager who got hosed (filled in with their name)
const GOSSIP = [n => `예? 아까 ${n} 엄청 뛰어가던데 무슨 일이야? 줴줴이야`, n => `엄... ${n} 옷 다 젖었대 줴줴이야`, n => `예? ${n} 봤어? 표정 장난 아니었음 줴줴이야`, n => `엄... ${n} 오늘 운 진짜 없다 줴줴이야`];
let lastVictim = null, lastVictimT = -99;
// pick a line without repeating the last few
function pickLine(n) {
  n.recent ??= [];
  let pool = n.d.lines.map(t => t);
  if (Math.random() < 0.3) pool = SMALLTALK;
  if (fountain.stain > 0.35 && Math.hypot(n.c.root.position.x, n.c.root.position.z) < 40 && Math.random() < 0.45) pool = FOUNT_LINES;
  if (lastVictim && lastVictim !== n.d.name && time - lastVictimT < 40 && Math.random() < 0.5) {
    const g = GOSSIP[Math.floor(Math.random() * GOSSIP.length)](lastVictim);
    if (!n.recent.includes(g)) { n.recent.push(g); return g; }
  }
  const fresh = pool.filter(t => !n.recent.includes(t));
  const t = (fresh.length ? fresh : pool)[Math.floor(Math.random() * (fresh.length || pool.length))];
  n.recent.push(t); if (n.recent.length > 4) n.recent.shift();
  return t;
}
const pickFrom = (arr, prev) => { let t; do t = arr[Math.floor(Math.random() * arr.length)]; while (t === prev && arr.length > 1); return t; };
const keys = new Set();
addEventListener('keydown', e => { if (e.target.closest?.('input,textarea')) return; keys.add(e.code); if (e.code === 'Space') { input.jump = true; e.preventDefault(); } });
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

const touchLayer = $('touch'), joy = $('joy'), knob = $('knob');
let joyId = null, joyO = { x: 0, y: 0 }, lookId = null, lookLast = { x: 0, y: 0 };
const JR = 60;
touchLayer.addEventListener('pointerdown', e => {
  e.preventDefault();
  touchLayer.setPointerCapture?.(e.pointerId);
  if (e.pointerType !== 'mouse' && e.clientX < innerWidth * 0.45 && joyId === null) {
    joyId = e.pointerId; joyO = { x: e.clientX, y: e.clientY };
    joy.style.display = 'block'; joy.style.left = e.clientX + 'px'; joy.style.top = e.clientY + 'px';
    knob.style.transform = ''; $('joyhint').style.opacity = 0;
  } else if (lookId === null) { lookId = e.pointerId; lookLast = { x: e.clientX, y: e.clientY }; }
});
touchLayer.addEventListener('pointermove', e => {
  if (e.pointerId === joyId) {
    let dx = e.clientX - joyO.x, dy = e.clientY - joyO.y;
    const L = Math.hypot(dx, dy);
    if (L > JR) { dx *= JR / L; dy *= JR / L; }
    knob.style.transform = `translate(${dx}px,${dy}px)`;
    input.x = dx / JR; input.y = -dy / JR;
  } else if (e.pointerId === lookId) {
    const k = (e.pointerType === 'mouse' ? 0.005 : 0.0075) * opts.sens;
    yaw -= (e.clientX - lookLast.x) * k;
    pitch = clamp(pitch + (e.clientY - lookLast.y) * k * 0.7, ...pitchRange());
    lookLast = { x: e.clientX, y: e.clientY };
  }
});
const endPtr = e => {
  if (e.pointerId === joyId) { joyId = null; joy.style.display = 'none'; input.x = input.y = 0; }
  if (e.pointerId === lookId) lookId = null;
};
touchLayer.addEventListener('pointerup', endPtr);
touchLayer.addEventListener('pointercancel', endPtr);
touchLayer.addEventListener('wheel', e => { camDist = clamp(camDist + e.deltaY * 0.02, 8, 30); }, { passive: true });
// pinch zoom with two non-joystick touches is rare in landscape play; keep a simple pinch using touch events
{
  let pd = 0;
  touchLayer.addEventListener('touchmove', e => {
    const ts = [...e.touches].filter(t => t.clientX >= innerWidth * 0.45);
    if (ts.length === 2) {
      const d = Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
      if (pd) camDist = clamp(camDist - (d - pd) * 0.05, 8, 30);
      pd = d;
    } else pd = 0;
  }, { passive: true });
}
const peeBtn = $('pee');
// tap to start, tap again to stop: the stream never cuts out on its own
const togglePee = () => { input.pee = !input.pee; peeBtn.classList.toggle('on', input.pee); peeBtn.textContent = input.pee ? '멈추기' : superPee ? '황금싸기' : '싸기'; };
// once you have the golden one you can switch between the plain and the golden stream
let hasGold = false;
const swapBtn = $('peeSwap');
function setGoldPee(on) {
  superPee = on;
  peeBtn.classList.toggle('super', on);
  if (!input.pee) peeBtn.textContent = on ? '황금싸기' : '싸기';
  swapBtn.textContent = on ? '⇄ 싸기' : '⇄ 황금';
  swapBtn.classList.toggle('gold', !on);
}
const swapPee = () => { if (!hasGold) return; setGoldPee(!superPee); note(superPee ? 880 : 523, 0, 0.2); note(superPee ? 1319 : 392, 0.08, 0.2); sayMe(superPee ? '요이 황금 모드 줴줴이야' : '엄... 그냥 싸기로 줴줴이야', 1.4); };
swapBtn.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); swapPee(); });
addEventListener('keydown', e => { if (e.code === 'KeyG' && !e.repeat && document.body.classList.contains('playing')) swapPee(); });
peeBtn.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); togglePee(); });
addEventListener('keydown', e => { if (e.target.closest?.('input,textarea')) return; if (e.code === 'KeyP' && !e.repeat && !ending) togglePee(); });
const jumpBtn = $('jump');
jumpBtn.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); input.jump = true; });
document.addEventListener('contextmenu', e => e.preventDefault());

async function goFull() {
  const el = document.documentElement;
  try {
    if (!document.fullscreenElement) await (el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.());
  } catch (_) {}
  try { await screen.orientation?.lock?.('landscape'); } catch (_) {}
}
const viewBtn = $('view');
const setView = v => { fp = v; opts.view = fp ? '1' : '3'; saveOpts(); syncSet(); viewBtn.textContent = fp ? '1인칭' : '3인칭'; const [a, b] = pitchRange(); pitch = fp ? 0 : 0.32; pitch = clamp(pitch, a, b); };
// HUD buttons fire when the finger lifts (pointerup), so they work while another finger is on the joystick:
// a phone won't send a 'click' for a second touch. The mouse still uses click.
function tap(el, fn) {
  el.addEventListener('pointerdown', e => e.stopPropagation());
  el.addEventListener('pointerup', e => { if (e.pointerType === 'mouse') return; e.preventDefault(); e.stopPropagation(); el.tapT = Date.now(); fn(); });
  el.addEventListener('click', () => { if (Date.now() - (el.tapT || 0) > 700) fn(); });
}
tap(viewBtn, () => setView(!fp));
tap($('fs'), () => {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  else goFull();
});

// ---------- collision ----------
const PR = 1.1;
function resolve(p, big = false) {
  if (!big) for (const c of colliders) {
    const R = c.pr ?? PR; if (!(p.x > c.x0 - R && p.x < c.x1 + R && p.z > c.z0 - R && p.z < c.z1 + R)) continue;
    if (p.y >= (c.hf ? c.hf(p.z, p.x) : c.h) - 0.05) continue; // standing on top of it (or jumping over a sloped rail)
    if (c.y0 && p.y + 4.2 < c.y0) continue; // walking underneath it (villagers are tall)
    const dl = p.x - (c.x0 - R), dr = c.x1 + R - p.x, dn = p.z - (c.z0 - R), df = c.z1 + R - p.z;
    const m = Math.min(dl, dr, dn, df);
    if (m === dl) p.x = c.x0 - R; else if (m === dr) p.x = c.x1 + R; else if (m === dn) p.z = c.z0 - R; else p.z = c.z1 + R;
  }
  let hit = false;
  if (big) { const d = Math.hypot(p.x, p.z); if (d > SEA_R) { p.x *= SEA_R / d; p.z *= SEA_R / d; hit = true; } return hit; } // a giant can wade out to sea
  if (Math.abs(p.x) > PBOUND) { p.x = Math.sign(p.x) * PBOUND; hit = true; }
  if (Math.abs(p.z) > PBOUND) { p.z = Math.sign(p.z) * PBOUND; hit = true; }
  if (shoreDist(p.x, p.z) > -3) { // rounded corners of the beach
    for (let k = 0; k < 8 && shoreDist(p.x, p.z) > -3; k++) { p.x *= 0.995; p.z *= 0.995; } hit = true;
  }
  return hit;
}
// ---------- NPC navigation: occupancy grid + A* ----------
// Villagers are wider than the player (big butts). Two grids: a fine one (25cm) that says exactly where a villager
// fits, and 1m cells for A*. Each cell remembers the best spot to stand in it, so even a gap that falls between
// two cell centres (a front door, say) can be walked through.
const NR = 1.35, NW = 360, NOFF = 180, FS = 4, FW = NW * FS;
const padOf = c => c.slim ? 1 : NR; // furniture inside houses: arms can swing over a table
const fine = new Uint8Array(FW * FW), solid = new Uint8Array(NW * NW), inHouseCell = new Uint8Array(NW * NW), spotX = new Float32Array(NW * NW), spotZ = new Float32Array(NW * NW), area = new Int16Array(NW * NW);
const cellOf = (x, z) => { const i = Math.floor(x + NOFF), j = Math.floor(z + NOFF); return (i < 0 || j < 0 || i >= NW || j >= NW) ? -1 : j * NW + i; };
let mainArea = 0;
(() => {
  for (const f of footprints) if (!f.open) for (const c of colliders) if (c.h < 5 && c.x0 > f.x0 && c.x1 < f.x1 && c.z0 > f.z0 && c.z1 < f.z1) c.slim = true;
  const mark = (arr, W, k, c, pad) => { // k: cells per metre
    const lo = v => Math.max(0, Math.ceil((v - pad + NOFF) * k - 0.5 + 1e-6)), hi = v => Math.min(W - 1, Math.floor((v + pad + NOFF) * k - 0.5 - 1e-6));
    for (let j = lo(c.z0), j1 = hi(c.z1), i0 = lo(c.x0), i1 = hi(c.x1); j <= j1; j++) if (i1 >= i0) arr.fill(1, j * W + i0, j * W + i1 + 1);
  };
  for (const c of colliders) if (!(c.y0 > 2)) mark(fine, FW, FS, c, padOf(c));
  for (const f of footprints) if (!f.open) mark(inHouseCell, NW, 1, f, NR);
  const order = []; for (let a = 0; a < FS; a++) for (let b = 0; b < FS; b++) order.push([a, b]);
  const off = v => (v + 0.5) / FS - 0.5; order.sort((a, b) => Math.hypot(off(a[0]), off(a[1])) - Math.hypot(off(b[0]), off(b[1])));
  for (let j = 0; j < NW; j++) for (let i = 0; i < NW; i++) {
    const x = i - NOFF + 0.5, z = j - NOFF + 0.5, k = j * NW + i;
    const s2 = Math.abs(x) > BOUND - 2 || Math.abs(z) > BOUND - 2 ? null : order.find(([a, b]) => !fine[(j * FS + b) * FW + i * FS + a]);
    if (s2) { spotX[k] = x + off(s2[0]); spotZ[k] = z + off(s2[1]); } else solid[k] = 1;
  }
  // which cells hang together? the biggest area is the town; anything else is a pocket (a bath tub, a flower bed...)
  let id = 0, big = 0; const q = [];
  for (let k0 = 0; k0 < NW * NW; k0++) {
    if (solid[k0] || area[k0]) continue;
    id++; let n = 0; area[k0] = id; q.push(k0);
    while (q.length) { const k = q.pop(), i = k % NW; n++; for (const m of [i ? k - 1 : -1, i < NW - 1 ? k + 1 : -1, k - NW, k + NW]) if (m >= 0 && m < NW * NW && !solid[m] && !area[m]) { area[m] = id; q.push(m); } }
    if (n > big) { big = n; mainArea = id; }
  }
})();
// is there a real wall (not just furniture or a hedge) between two spots?
function wallBetween(x0, z0, x1, z1) {
  const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.2);
  for (let s = 1; s < n; s++) { const x = x0 + (x1 - x0) * s / n, z = z0 + (z1 - z0) * s / n; for (const c of wallsNear(x, z)) if (c.h >= 3.4 && x > c.x0 - 0.05 && x < c.x1 + 0.05 && z > c.z0 - 0.05 && z < c.z1 + 0.05) return true; }
  return false;
}
// the nearest cell a villager can walk to from town: on this side of the wall if there is one
function nearestCell(x, z, max = 9) { const k = nearCell(x, z, max, true); return k < 0 ? nearCell(x, z, max, false) : k; }
function nearCell(x, z, max, sameSide) {
  const k0 = cellOf(clamp(x, -NOFF + 1, NOFF - 1), clamp(z, -NOFF + 1, NOFF - 1)); if (area[k0] === mainArea) return k0;
  const ci = k0 % NW, cj = (k0 / NW) | 0; let best = -1, bd = 1e9;
  for (let r = 1; r <= max && r - 1 < bd; r++) for (let j = cj - r; j <= cj + r; j++) for (let i = ci - r; i <= ci + r; i++) {
    if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || i < 0 || j < 0 || i >= NW || j >= NW) continue;
    const k = j * NW + i; if (area[k] !== mainArea) continue;
    const d = Math.hypot(spotX[k] - x, spotZ[k] - z); if (d < bd && !(sameSide && wallBetween(x, z, spotX[k], spotZ[k]))) { bd = d; best = k; }
  }
  return best;
}
const roomAt = (x, z) => houseRooms.find(r => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) || null;
const fitsAt = (x, z) => { const i = Math.floor((x + NOFF) * FS), j = Math.floor((z + NOFF) * FS); return i >= 0 && j >= 0 && i < FW && j < FW && fine[j * FW + i] === 0 && Math.abs(x) < BOUND - 1.5 && Math.abs(z) < BOUND - 1.5; };
// somewhere a villager shouldn't pick to go: solid, or in someone's house
const blockedAt = (x, z, indoors) => { const k = cellOf(x, z); return k < 0 || !fitsAt(x, z) || (!indoors && inHouseCell[k] === 1); };
// can they walk straight there? (front doors are open, walls aren't)
function losClear(x0, z0, x1, z1) {
  const L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / 0.3);
  for (let s = 1; s <= n; s++) { const t = s / n; if (!fitsAt(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) return false; }
  return true;
}
// the same for a villager on their round, remembered for a moment (nothing in town moves that fast)
function openWay(n, p, tx, tz, dt) {
  if (n.owX !== tx || n.owZ !== tz || (n.owT -= dt) <= 0) { n.owX = tx; n.owZ = tz; n.owT = 0.15 + Math.random() * 0.1; n.owOK = losClear(p.x, p.z, tx, tz); }
  return n.owOK;
}
// can the player see this spot? (houses block the view)
function seenFrom(x0, z0, x1, z1) {
  const L = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(L / 1);
  for (let s = 1; s < n; s++) { const t = s / n, k = cellOf(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t); if (k >= 0 && inHouseCell[k]) return false; }
  return true;
}
const gS = new Float32Array(NW * NW), par = new Int32Array(NW * NW), stamp = new Int32Array(NW * NW), shut = new Int32Array(NW * NW);
let stampN = 0;
const heapK = [], heapF = [];
function hpush(k, f) { let i = heapK.length; heapK.push(k); heapF.push(f); while (i > 0) { const p = (i - 1) >> 1; if (heapF[p] <= f) break; heapK[i] = heapK[p]; heapF[i] = heapF[p]; i = p; } heapK[i] = k; heapF[i] = f; }
function hpop() {
  const top = heapK[0], lk = heapK.pop(), lf = heapF.pop(), n = heapK.length;
  if (n) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && heapF[c + 1] < heapF[c]) c++; if (heapF[c] >= lf) break; heapK[i] = heapK[c]; heapF[i] = heapF[c]; i = c; } heapK[i] = lk; heapF[i] = lf; }
  return top;
}
const NBI = [1, -1, 0, 0, 1, 1, -1, -1], NBJ = [0, 0, 1, -1, 1, -1, 1, -1];
// returns a list of [x,z] waypoints, or null. If either end is somewhere nobody fits (the player squeezed against
// a wall, a villager shoved into a hedge) it starts / ends at the closest spot that works.
function findPath(sx, sz, tx, tz, cap = 130000) {
  const start = nearestCell(sx, sz), goal = nearestCell(tx, tz);
  if (start < 0 || goal < 0) return null;
  stampN++; heapK.length = heapF.length = 0;
  const gi = goal % NW, gj = (goal / NW) | 0;
  const h = (i, j) => { const dx = Math.abs(i - gi), dz = Math.abs(j - gj); return (Math.max(dx, dz) + 0.414 * Math.min(dx, dz)) * 1.2; };
  stamp[start] = stampN; gS[start] = 0; par[start] = -1; hpush(start, h(start % NW, (start / NW) | 0));
  let it = 0;
  while (heapK.length && it++ < cap) {
    const k = hpop();
    if (shut[k] === stampN) continue;
    shut[k] = stampN;
    if (k === goal) {
      const out = []; for (let c = k; c !== -1; c = par[c]) out.push([spotX[c], spotZ[c]]);
      out.reverse(); if (fitsAt(tx, tz) && goal === cellOf(tx, tz)) out[out.length - 1] = [tx, tz]; return out;
    }
    const i = k % NW, j = (k / NW) | 0;
    for (let q = 0; q < 8; q++) {
      const ni = i + NBI[q], nj = j + NBJ[q]; if (ni < 0 || nj < 0 || ni >= NW || nj >= NW) continue;
      const nk = nj * NW + ni;
      if (solid[nk] || shut[nk] === stampN) continue;
      if (q > 3 && (solid[j * NW + ni] || solid[nj * NW + i])) continue; // no cutting corners
      const g = gS[k] + (q > 3 ? 1.414 : 1);
      if (stamp[nk] !== stampN || g < gS[nk]) { stamp[nk] = stampN; gS[nk] = g; par[nk] = k; hpush(nk, g + h(ni, nj)); }
    }
  }
  return null;
}
// walk along a path, skipping waypoints we can already see (string pulling)
function followPath(n, p, speed, dt) {
  const r = n.route;
  if (!r || n.ri >= r.length) return null;
  // look ahead for a shortcut a few times a second, not every frame
  if (n.route !== n.fpR) n.boxed = n.ri === 0 && !losClear(p.x, p.z, r[0][0], r[0][1]); // landed in a gap behind the furniture? climb out over it
  if (n.ri > 0) n.boxed = false; else if (n.boxed) n.climbT = time + 0.15;
  if (n.route !== n.fpR || (n.fpT -= dt) <= 0) { n.fpR = n.route; n.fpT = 0.12 + Math.random() * 0.06; while (n.ri + 1 < r.length && losClear(p.x, p.z, r[n.ri + 1][0], r[n.ri + 1][1])) n.ri++; }
  const [tx, tz] = r[n.ri], dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
  if (d < 0.35) { n.ri++; return followPath(n, p, speed, dt); }
  const s = Math.min(d, speed * dt);
  return [dx / d, dz / d, s];
}
// pick somewhere smart to run to: far from the player, out of the jet's line,
// ideally behind a house, and never past the player
function pickFleeSpot(n) {
  const p = n.c.root.position, px = player.pos.x, pz = player.pos.z;
  const fx = Math.sin(player.face), fz = Math.cos(player.face);
  const away = Math.atan2(p.x - px, p.z - pz);
  const cands = [];
  for (let a = 0; a < 24; a++) for (const R of [14, 24, 36]) {
    const ang = away + (a / 24) * Math.PI * 2, cx = clamp(p.x + Math.sin(ang) * R, -BOUND + 6, BOUND - 6), cz = clamp(p.z + Math.cos(ang) * R, -BOUND + 6, BOUND - 6);
    if (blockedAt(cx, cz, false) || area[cellOf(cx, cz)] !== mainArea) continue;
    const dPl = Math.hypot(cx - px, cz - pz), dMe = Math.hypot(cx - p.x, cz - p.z);
    let sc = dPl - 0.3 * dMe;
    // don't run past the player to get there
    const sx = cx - p.x, sz = cz - p.z, sl = sx * sx + sz * sz || 1;
    const t = clamp(((px - p.x) * sx + (pz - p.z) * sz) / sl, 0, 1);
    if (Math.hypot(p.x + sx * t - px, p.z + sz * t - pz) < 6) sc -= 30;
    // get out of the stream's line of fire
    if (pee.on) { const ox = cx - px, oz = cz - pz, ahead = ox * fx + oz * fz, side = Math.abs(ox * fz - oz * fx); if (ahead > 0 && side < 7) sc -= 18; }
    if (!seenFrom(px, pz, cx, cz)) sc += 14;
    if (Math.abs(cx) > BOUND - 14 || Math.abs(cz) > BOUND - 14) sc -= 8; // corners are dead ends
    cands.push([sc, cx, cz]);
  }
  cands.sort((a, b) => b[0] - a[0]);
  // a spot that takes a huge detour isn't much of an escape: quick tries first, and only if none works out a full search for the best one
  const tries = Math.min(4, cands.length);
  for (let i = 0; i <= tries && cands.length; i++) {
    const c = cands[i % tries], path = findPath(p.x, p.z, c[1], c[2], i < tries ? 1500 : undefined);
    if (path) { n.route = path; n.ri = 0; n.replan = 1.1; return true; }
  }
  n.route = null; return false;
}
// walls around a spot, from a padded grid
const wallGrid = new Map(), WG = 8, NO_WALLS = [];
function wallsNear(x, z) {
  if (!wallGrid.size) {
    const pad = NR + 1, put = c => { for (let i = Math.floor((c.x0 - pad) / WG); i <= Math.floor((c.x1 + pad) / WG); i++) for (let j = Math.floor((c.z0 - pad) / WG); j <= Math.floor((c.z1 + pad) / WG); j++) { const k = i * 1000 + j; if (!wallGrid.has(k)) wallGrid.set(k, []); wallGrid.get(k).push(c); } };
    for (const c of colliders) if (!(c.y0 > 2)) put(c); // (what's upstairs or overhead doesn't get in anyone's way down here)
  }
  return wallGrid.get(Math.floor(x / WG) * 1000 + Math.floor(z / WG)) || NO_WALLS;
}
// shove a villager out of obstacles
function resolveNPC(n, p) {
  const r = NR - 0.15;
  if (n.up) {
    const U = BATH.up;
    for (const c of upCols()) { // only the upstairs furniture (the walls are the clamp below)
      if (p.x > c.x0 - r && p.x < c.x1 + r && p.z > c.z0 - r && p.z < c.z1 + r) {
        const dl = p.x - (c.x0 - r), dr = c.x1 + r - p.x, dn = p.z - (c.z0 - r), df = c.z1 + r - p.z;
        const m = Math.min(dl, dr, dn, df);
        if (m === dl) p.x = c.x0 - r; else if (m === dr) p.x = c.x1 + r; else if (m === dn) p.z = c.z0 - r; else p.z = c.z1 + r;
      }
    }
    if (p.x > U.hx - r && p.x < U.hx1 + r && p.z > U.hz - r) { const a = p.x - (U.hx - r), b = U.hx1 + r - p.x, c = p.z - (U.hz - r), m = Math.min(a, b, c); if (m === a) p.x = U.hx - r; else if (m === b) p.x = U.hx1 + r; else p.z = U.hz - r; } // don't fall down the stairwell
    p.x = clamp(p.x, U.x0 + r, U.x1 - r); p.z = clamp(p.z, U.z0 + r, U.z1 - r);
    return;
  }
  const cell = cellOf(p.x, p.z), hop = !!poolAt(p.x, p.z)?.bath || (cell >= 0 && area[cell] !== mainArea && (n.nook || area[cell] > 0)) || n.climbT > time; // in a tub, fenced in or boxed in: they can climb over low things
  for (const c of wallsNear(p.x, p.z)) {
    if (hop && c.h < 3.4) continue;
    const r = padOf(c) - 0.15;
    if (p.x > c.x0 - r && p.x < c.x1 + r && p.z > c.z0 - r && p.z < c.z1 + r) {
      const dl = p.x - (c.x0 - r), dr = c.x1 + r - p.x, dn = p.z - (c.z0 - r), df = c.z1 + r - p.z;
      const m = Math.min(dl, dr, dn, df);
      if (m === dl) p.x = c.x0 - r; else if (m === dr) p.x = c.x1 + r; else if (m === dn) p.z = c.z0 - r; else p.z = c.z1 + r;
    }
  }
  p.x = clamp(p.x, -BOUND + 1, BOUND - 1); p.z = clamp(p.z, -BOUND + 1, BOUND - 1);
}
// nearest open spot to a point, that can be reached from town (for waypoints that sit on a lamp post etc.)
function nearestFree(x, z) {
  const ok = (a, b) => !blockedAt(a, b, false) && area[cellOf(a, b)] === mainArea;
  if (ok(x, z)) return [x, z];
  for (let r = 0.5; r < 12; r += 0.5) for (let a = 0; a < 16; a++) {
    const cx = x + Math.sin(a / 16 * Math.PI * 2) * r, cz = z + Math.cos(a / 16 * Math.PI * 2) * r;
    if (ok(cx, cz)) return [cx, cz];
  }
  return [x, z];
}
// turn each villager's waypoint loop into a route that walks around obstacles
function buildPatrol(n) {
  // some spots are out of reach on purpose (in a tub, behind a counter): leave those where they are
  n.nook = n.d.soak || n.d.path.some(([x, z]) => { const k = cellOf(x, z); return k >= 0 && area[k] && area[k] !== mainArea; });
  const P = n.d.path.map(([x, z]) => n.nook ? [x, z] : nearestFree(x, z)), out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    if (P.length === 1) { out.push({ x: a[0], z: a[1], wp: true }); break; }
    const path = n.nook || losClear(a[0], a[1], b[0], b[1]) ? [a, b] : (findPath(a[0], a[1], b[0], b[1]) || [a, b]);
    // string-pull: keep only the corners
    let k = 0; const keep = [];
    while (k < path.length - 1) { let m = path.length - 1; while (m > k + 1 && !losClear(path[k][0], path[k][1], path[m][0], path[m][1])) m--; keep.push(path[m]); k = m; }
    keep.forEach((q, j) => out.push({ x: q[0], z: q[1], wp: j === keep.length - 1 }));
  }
  n.patrol = out; n.pi = 0;
}
// steer around whoever is standing in the way (player, villagers, cars):
// everybody keeps to their right, so two people walking at each other pass cleanly
function avoidDir(n, p, dx, dz) {
  let sx = 0, sz = 0, worst = 0;
  const consider = (ox, oz, rad) => {
    const rx = ox - p.x, rz = oz - p.z, ahead = rx * dx + rz * dz;
    if (ahead <= 0 || ahead > 5 + rad) return;
    const lat = rx * dz - rz * dx; // >0: obstacle on our left
    const clear = 2.2 + rad - Math.abs(lat);
    if (clear <= 0) return;
    const w = clear * (1 - ahead / (6 + rad));
    const side = Math.abs(lat) < 0.3 ? -1 : -Math.sign(lat); // dead ahead: go right
    sx += side * dz * w; sz += -side * dx * w; worst = Math.max(worst, w);
  };
  consider(player.pos.x, player.pos.z, 0.6);
  if (!(n.squeeze > 0)) for (const m of npcs) if (m !== n) consider(m.c.root.position.x, m.c.root.position.z, m.down > 0 ? 2 : 0.8);
  for (const car of cars) if (!(car.dead > 0)) consider(car.g.position.x, car.g.position.z, 3.5);
  if (!worst) return [dx, dz];
  let ex = dx + sx * 0.9, ez = dz + sz * 0.9, l = Math.hypot(ex, ez) || 1; ex /= l; ez /= l;
  // swerving into a wall? try the other side instead
  if (!fitsAt(p.x + ex * 1.5, p.z + ez * 1.5)) {
    ex = dx - sx * 0.9; ez = dz - sz * 0.9; l = Math.hypot(ex, ez) || 1; ex /= l; ez /= l;
    if (!fitsAt(p.x + ex * 1.5, p.z + ez * 1.5)) return [dx, dz];
  }
  return [ex, ez];
}
// one frame of running away along the planned route (replanned as the player moves)
function fleeStep(n, p, sp, dt, zig) {
  if (n.up) return upFleeStep(n, p, sp, dt, zig);
  n.replan = (n.replan ?? 0) - dt;
  const stuck = n.lastX !== undefined && Math.hypot(p.x - n.lastX, p.z - n.lastZ) < sp * dt * 0.2;
  n.lastX = p.x; n.lastZ = p.z;
  if (!n.route || n.ri >= n.route.length || n.replan <= 0 || (stuck && (n.stuckT = (n.stuckT || 0) + dt) > 0.3)) { n.stuckT = 0; pickFleeSpot(n); }
  let dx, dz;
  const st = followPath(n, p, sp, dt);
  if (st) { dx = st[0]; dz = st[1]; }
  else { dx = p.x - player.pos.x; dz = p.z - player.pos.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; }
  // zig-zag sideways only where there's room for it
  let rx = dx - dz * zig, rz = dz + dx * zig, rl = Math.hypot(rx, rz) || 1;
  if (zig && !fitsAt(p.x + rx / rl * 2, p.z + rz / rl * 2)) { rx = dx; rz = dz; rl = 1; }
  stepNPC(n, p, rx / rl, rz / rl, sp * dt);
  return { rx, rz, rl };
}
// step toward a direction but slide along walls instead of going through them
function updateFan(n, p, dPlayer, dt) {
  const c = n.c;
  n.joyLineT = (n.joyLineT || 0) - dt;
  if (n.joy > 0) {
    // getting hosed: arms up, jumping for joy, facing the stream
    n.joy -= dt; n.fanT = (n.fanT || 0) + dt;
    const t = n.fanT;
    n.face = Math.atan2(player.pos.x - p.x, player.pos.z - p.z);
    let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
    c.root.rotation.y += df * Math.min(1, dt * 8);
    c.body.position.set(0, Math.abs(Math.sin(t * 9)) * 0.9, 0); c.body.rotation.set(-0.15, 0, Math.sin(t * 6) * 0.12);
    c.arms[0].rotation.set(Math.sin(t * 12) * 0.3, 0, -2.7 + Math.sin(t * 12) * 0.3); c.arms[1].rotation.set(-Math.sin(t * 12) * 0.3, 0, 2.7 + Math.cos(t * 12) * 0.3);
    c.legs[0].rotation.x = Math.sin(t * 9) * 0.5; c.legs[1].rotation.x = -Math.sin(t * 9) * 0.5;
    c.head.rotation.set(-0.35, 0, Math.sin(t * 7) * 0.2); c.head.material[4] = c.faceOpen;
    if (c.butt) { const j = Math.sin(t * 18) * 0.06; c.butt.scale.set(1 - j * 0.5, 1 + j, 1 - j * 0.3); }
    p.y = npcFloor(n, p.x, p.z);
    n.speed = 0; n.talking = true; n.talkT = 2.5; n.el.style.display = '';
    if (n.joy <= 0) { c.body.position.set(0, 0, 0); c.body.rotation.set(0, 0, 0); c.head.rotation.set(0, 0, 0); for (const l of c.legs) l.rotation.set(0, 0, 0); }
    return true;
  }
  if (pee.on && dPlayer < 45) {
    // hears the stream and comes running to watch
    if (!n.fanOn) { n.fanOn = true; n.talking = true; n.talkT = 3; n.el.lastChild.textContent = pickFrom(FAN_SEE, n.el.lastChild.textContent); speak(n, 'yo', 0.45); n.fanPathT = 0; }
    n.fanPathT -= dt;
    let spd = 0;
    if (dPlayer > 4.5) {
      spd = 9.5; if (dPlayer > 8) n.fanNear = false;
      if (n.fanPathT <= 0) { n.fanPathT = 0.8; n.route = findPath(p.x, p.z, player.pos.x, player.pos.z); n.ri = 0; }
      const st = followPath(n, p, spd, dt);
      if (st && st[2]) { const [ax, az] = avoidDir(n, p, st[0], st[1]); stepNPC(n, p, ax, az, st[2]); n.face = Math.atan2(ax, az); }
      else { const dx = player.pos.x - p.x, dz = player.pos.z - p.z, s = Math.min(dPlayer - 4.5, spd * dt); stepNPC(n, p, dx / dPlayer, dz / dPlayer, s); n.face = Math.atan2(dx, dz); }
    } else {
      n.face = Math.atan2(player.pos.x - p.x, player.pos.z - p.z);
      if (n.joyLineT <= 0) { n.joyLineT = n.fanNear ? 3.5 : 1.2; n.fanNear = true; n.talking = true; n.talkT = 3; n.el.lastChild.textContent = pickFrom(FAN_WATCH, n.el.lastChild.textContent); }
    }
    n.talking = true; n.talkT = Math.max(n.talkT, 1);
    n.speed += (spd - n.speed) * Math.min(1, dt * 8);
    let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
    c.root.rotation.y += df * Math.min(1, dt * 10);
    p.y = npcFloor(n, p.x, p.z);
    animChar(c, dt, n.speed, false);
    if (spd === 0) { const t = time * 6; c.arms[0].rotation.set(0, 0, -0.5 + Math.sin(t) * 0.4); c.arms[1].rotation.set(0, 0, 0.5 - Math.sin(t) * 0.4); } // clapping-ish
    n.home = true; n.homeT = 0; // afterwards: walk back home around the walls
    return true;
  }
  if (n.fanOn) { n.fanOn = false; n.route = null; n.talking = true; n.talkT = 3; n.el.lastChild.textContent = pickFrom(FAN_BYE, n.el.lastChild.textContent); }
  return false;
}
function stepNPC(n, p, dx, dz, s) {
  const ox = p.x, oz = p.z;
  p.x += dx * s; p.z += dz * s;
  resolveNPC(n, p);
  return Math.hypot(p.x - ox, p.z - oz);
}

// ---------- water park: riding the slides, splashes, the pool turning yellow ----------
const ride = { on: false, r: null, phase: 0, s: 0, v: 0, cool: 0, next: 0, landed: false };
const rideP = new THREE.Vector3(), rideT = new THREE.Vector3();
const SLIDE_LINES = ['요이 개꿀잼!!! 한 번 더 줴줴이야', '엄... 코에 물 들어갔어 줴줴이야', '엄... 심장 떨어질 뻔했어 줴줴이야', '요이 이거 완전 롤러코스터야 줴줴이야', '엄... 수영복 내려갈 뻔 줴줴이야'];
const BATH_GOSSIP = ['예? 탕 물이 왜 노래? 줴줴이야', '예? 누가 탕에서 쌌어?!! 줴줴이야', '엄... 물 갈아야겠다 줴줴이야', '엄... 이래서 샤워 먼저 하라는 거야 줴줴이야', '엄... 사장님!!! 탕 물 이상해요 줴줴이야', '예? 갑자기 더 따뜻해졌는데? 줴줴이야'];
const TUB_LINES = { 온탕: ['요이 어 시원하다~ 줴줴이야', '요이 온탕 딱 좋아 줴줴이야'], 열탕: ['엄... 앗 뜨거!!! 줴줴이야', '엄... 열탕 미쳤다 익는다 줴줴이야'], 냉탕: ['엄... 으아 차가워!!! 줴줴이야', '요이 냉탕 정신 번쩍 든다 줴줴이야'] };
const BATH_ENTER = ['요이 남탕 왔다 줴줴이야', '예? 여기도 남탕 저기도 남탕? 줴줴이야', '요이 목욕탕 왔다 줴줴이야', '요이 목욕탕 냄새 좋다 줴줴이야', '요이 끝나고 바나나우유 먹어야지 줴줴이야'];
const POOL_GOSSIP = ['예? 수영장 물이 왜 노래? 줴줴이야', '예? 물이 왜 갑자기 따뜻해져? 줴줴이야', '예? 누가 수영장에서 쌌어?!! 줴줴이야', '엄... 이 물 마시면 안 되겠다 줴줴이야', '엄... 안전요원 형 어디 갔어!!! 줴줴이야'];
function poolGossip(q) {
  const near = npcs.filter(n => { const p = n.c.root.position; return p.x > q.x0 - 6 && p.x < q.x1 + 6 && p.z > q.z0 - 6 && p.z < q.z1 + 6; }) .filter(n => !n.d.peeFan && !(n.freak > 0) && !(n.down > 0) && !n.fly);
  if (!near.length) return;
  const n = pick(near); n.talking = true; n.talkT = 3.5; n.el.style.display = ''; n.el.lastChild.textContent = pickFrom(q.bath ? BATH_GOSSIP : POOL_GOSSIP, n.el.lastChild.textContent);
}
function startRide(r) {
  Object.assign(ride, { on: true, r, phase: 1, s: 0, v: 6 });
  play('whoosh', { vol: 0.35 });
  player.vy = 0; player.kx = player.kz = 0; // keep peeing all the way down if you already were
  sayMe(`요이 ${r.name} 간다!!! 줴줴이야`, 2.5);
}
// move a rider (the player or a villager) along a ride; returns true when they've splashed down
function rideStep(st, dt) {
  const r = st.r;
  if (st.phase === 0) {
    st.s += 7.5 * dt; const u = Math.min(1, st.s / r.climbL);
    r.climb.getPointAt(u, rideP); r.climb.getTangentAt(u, rideT);
    if (u >= 1) { st.phase = 1; st.s = 0; st.v = 6; }
    return false;
  }
  const u = Math.min(1, st.s / r.slideL);
  r.slide.getPointAt(u, rideP); r.slide.getTangentAt(u, rideT);
  st.v = clamp(st.v + (Math.max(0, -rideT.y) * 40 - 3) * dt, 8, 30);
  st.s += st.v * 1.5 * dt; // 1.5x faster down the chute
  return st.s >= r.slideL;
}
function updateRide(dt) {
  const was = ride.phase, done = rideStep(ride, dt);
  if (was === 0 && ride.phase === 1) play('whoosh', { vol: 0.4, rate: 0.85 });
  player.pos.copy(rideP); player.vy = 0; player.ground = true; player.speed = 0;
  // look where you're going
  const want = Math.atan2(-rideT.x, -rideT.z);
  let d = want - yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); yaw += d * Math.min(1, dt * (ride.phase ? 8 : 4));
  player.face = Math.atan2(rideT.x, rideT.z);
  if (fp) pitch = clamp(0.08 + Math.max(0, -rideT.y) * 0.6, -1.2, 1.2);
  if (done) {
    ride.on = false; ride.cool = 2; ride.landed = true;
    player.vy = 4; player.ground = false; player.pos.y += 0.5;
    player.kx = rideT.x * ride.v * 0.6; player.kz = rideT.z * ride.v * 0.6;
    setTimeout(() => sayMe(pickFrom(SLIDE_LINES, ''), 2.5), 400);
  }
}
// white-blue water splash (separate from the pee splashes)
const wsG = new THREE.SphereGeometry(1, 6, 4), wsM = new THREE.MeshBasicMaterial({ color: 0xd8f6ff, transparent: true, opacity: 0.9 });
const wsplash = [];
function waterSplash(x, y, z, power = 1) {
  for (let k = 0; k < Math.round(10 + power * 10); k++) {
    const m = new THREE.Mesh(wsG, wsM); m.userData.dyn = true; m.scale.setScalar(rand(0.15, 0.35) * (0.7 + power * 0.3));
    const a = rand(0, Math.PI * 2), o = rand(1, 5) * power;
    m.position.set(x, y + 0.1, z); scene.add(m);
    wsplash.push({ m, vx: Math.cos(a) * o, vy: rand(4, 9) * power, vz: Math.sin(a) * o, y0: y });
  }
  for (let k = 0; k < 3; k++) { const r = ripples[rippleI++ % ripples.length]; r.t = -k * 0.15; r.m.position.set(x + rand(-1, 1), y + 0.04, z + rand(-1, 1)); r.m.visible = true; }
  play(power > 1.3 ? 'splash2' : 'splash1', { at: { x, y, z }, up: 0, vol: Math.min(0.75, 0.25 + 0.2 * power), rate: rand(0.92, 1.1), near: 14 });
}
function updateWaterPark(dt) {
  for (let i = wsplash.length - 1; i >= 0; i--) {
    const w = wsplash[i]; w.vy -= 30 * dt; w.m.position.x += w.vx * dt; w.m.position.y += w.vy * dt; w.m.position.z += w.vz * dt;
    if (w.m.position.y < w.y0 && w.vy < 0) { scene.remove(w.m); wsplash.splice(i, 1); }
  }
  // the water sways a little; pee tints it
  for (const [k, wm] of waterPark.waters.entries()) { wm.material.map.offset.set(Math.sin(time * 0.3 + k) * 0.05, time * 0.02); }
  for (const q of POOLS) updateDye(q.dye, Math.min(1, q.stain * 1.2), dt); // each pool turns yellow on its own
  for (const [k, r] of (waterPark.rings || []).entries()) { r.position.y = POOLS[0].water + 0.05 + Math.sin(time * 1.6 + k) * 0.06; r.position.x += Math.sin(time * 0.3 + k * 2) * dt * 0.4; r.rotation.z += dt * 0.1; }
}
// a villager who just keeps going down the slides: walk to the stairs, climb, slide, splash, repeat
function updateSlider(n, p, dt) {
  const c = n.c, st = n.sl ??= { phase: -1, s: 0, v: 0, r: null, k: 0, pathT: 0 };
  if (st.phase >= 0) {
    const was = st.phase, done = rideStep(st, dt);
    p.copy(rideP);
    c.root.rotation.y = Math.atan2(rideT.x, rideT.z);
    if (st.phase === 1) { c.legs[0].rotation.set(-1.45, 0, 0.1); c.legs[1].rotation.set(-1.45, 0, -0.1); c.arms[0].rotation.set(0, 0, -2.6); c.arms[1].rotation.set(0, 0, 2.6); c.body.position.set(0, 0, 0); }
    else animChar(c, dt, 6, false);
    if (was === 0 && st.phase === 1) { n.talking = true; n.talkT = 2.5; n.el.style.display = ''; n.el.lastChild.textContent = pick(['요이 간다아아아!!! 줴줴이야', '요이 이번엔 더 빨리 줴줴이야', '요이 꺄아아아!!! 줴줴이야']); }
    if (done) {
      st.phase = -1; st.pathT = 0; n.route = null;
      waterSplash(p.x, POOLS[0].water, p.z, 1.4);
      for (const l of c.legs) l.rotation.set(0, 0, 0);
      p.y = npcFloor(n, p.x, p.z);
    }
    return true;
  }
  // walk (wade) back to the stairs
  const S = waterPark.stairs, dx = S.x - p.x, dz = S.z - p.z, d = Math.hypot(dx, dz);
  if (d < 1.2) { st.phase = 0; st.s = 0; st.r = st.k++ % 2 ? waterPark.rideB : waterPark.rideA; return true; }
  const spd = poolAt(p.x, p.z) ? 3 : 6;
  st.pathT -= dt;
  if (st.pathT <= 0) { st.pathT = 1.5; n.route = findPath(p.x, p.z, S.x, S.z); n.ri = 0; }
  const step = followPath(n, p, spd, dt);
  if (step && step[2]) { stepNPC(n, p, step[0], step[1], step[2]); n.face = Math.atan2(step[0], step[1]); }
  else { const s = Math.min(d, spd * dt); p.x += dx / d * s; p.z += dz / d * s; n.face = Math.atan2(dx, dz); }
  let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df)); c.root.rotation.y += df * Math.min(1, dt * 8);
  p.y = npcFloor(n, p.x, p.z);
  animChar(c, dt, spd, false);
  return true;
}

// what the player is standing on: the street, or the top of something low enough to jump onto
const CLIMB_H = 3.3;
function playerGround(x, z, y) {
  if (isBig()) return giantGround(x, z);
  let g = groundAt(x, z);
  for (const c of colliders) {
    if (c.ghost || c.h > CLIMB_H || c.h <= g || y < c.h - 0.4) continue;
    if (x > c.x0 - 0.45 && x < c.x1 + 0.45 && z > c.z0 - 0.45 && z < c.z1 + 0.45) g = c.h;
  }
  for (const w of waterPark.walk.concat(bathWalk)) {
    if (x < w.x0 - 0.3 || x > w.x1 + 0.3 || z < w.z0 - 0.3 || z > w.z1 + 0.3) continue;
    const h = w.h(x, z); if (h > g && y >= h - (w.up || 0.8)) g = h;
  }
  return g;
}
const EDGE_LINES = ['요이 바다다 줴줴이야', '엄... 더 가면 빠져 줴줴이야', '예? 여기가 섬 끝이야? 줴줴이야', '요이 바닷바람 시원하다 줴줴이야'];
let edgeCool = 0, edgeN = 0, inHouse = null, enterN = 0;
const ENTER_LINES = ['예? 남의 집 들어와도 돼? 줴줴이야', '요이 집 예쁘다 줴줴이야', '요이 집 구경 잘하고 갑니다 줴줴이야', '요이 침대 푹신해 보임 줴줴이야', '엄... TV 켜져 있네 줴줴이야'];

// ---------- hot reload state ----------
const hot = window.claude?.hot;
function applyState(s) {
  if (!s || typeof s !== 'object') return;
  if (Number.isFinite(s.x) && Number.isFinite(s.z)) { player.pos.set(s.x, 0, s.z); }
  if (Number.isFinite(s.yaw)) yaw = s.yaw;
}
hot?.snapshot?.(() => ({ x: player.pos.x, z: player.pos.z, yaw }));
if (hot?.ready) hot.ready(applyState); else applyState(hot?.data);

// ---------- loop ----------
const tmpV = new THREE.Vector3(), camTarget = new THREE.Vector3(), ray = new THREE.Raycaster();
let started = false, last = performance.now(), time = 0, curDist = camDist;

const dummy = new THREE.Object3D();
// ---------- pee sound: what you hear is the stream landing, so it depends on what it lands on ----------
// Three looping layers, synthesized once: droplets spattering on something hard (asphalt, walls, cars),
// a softer patter (grass, sand, soil, people) and the bubbly tinkle of a stream into water (fountain, pools,
// the sea, a puddle once it's big). Each frame the drops that landed set the mix, the loudness, how far away
// it sounds (quieter and duller) and where (left/right).
const peeAud = { kinds: { hard: 0, soft: 0, water: 0 }, mix: { hard: 0, soft: 0, water: 0 }, n: 0, x: 0, y: 0, z: 0, nodes: null, rate: 0 };
function peeHit(kind, x, y, z, w = 1) { const A = peeAud; A.kinds[kind] += w; A.n += w; A.x += x * w; A.y += y * w; A.z += z * w; }
function peeLayers() {
  const sr = ac.sampleRate, len = Math.floor(sr * 3);
  const mk = fill => { const b = ac.createBuffer(2, len, sr); for (let c = 0; c < 2; c++) fill(b.getChannelData(c)); return b; };
  // one-pole filters, run twice around the loop so the seam is clean
  const lp = (d, cut) => { const a = Math.exp(-2 * Math.PI * cut / sr); let y = 0; for (let k = 0; k < 2; k++) for (let i = 0; i < len; i++) d[i] = y = y * a + d[i] * (1 - a); };
  const hp = (d, cut) => { const a = Math.exp(-2 * Math.PI * cut / sr); let y = 0, x0 = 0; const o = new Float32Array(len); for (let k = 0; k < 2; k++) for (let i = 0; i < len; i++) { y = a * (y + d[i] - x0); x0 = d[i]; o[i] = y; } d.set(o); };
  const norm = (d, v) => { let m = 0; for (let i = 0; i < len; i++) m = Math.max(m, Math.abs(d[i])); for (let i = 0; i < len; i++) d[i] *= v / (m || 1); };
  // tiny droplet impacts: short noise ticks, thousands a second
  const grains = (d, rate, dur0, dur1) => {
    const n = Math.floor(rate * 3);
    for (let g = 0; g < n; g++) {
      const at = Math.floor(Math.random() * len), dl = Math.floor(sr * (dur0 + Math.random() * (dur1 - dur0))), a = Math.random() ** 2.2;
      for (let i = 0; i < dl; i++) d[(at + i) % len] += (Math.random() * 2 - 1) * a * Math.exp(-i / (dl * 0.25));
    }
  };
  const hard = mk(d => {
    grains(d, 2600, 0.0015, 0.007);
    for (let i = 0; i < len; i++) d[i] += (Math.random() * 2 - 1) * 0.18; // the continuous hiss under the spatter
    hp(d, 900); lp(d, 7500); norm(d, 0.9);
  });
  const soft = mk(d => {
    grains(d, 1500, 0.003, 0.012);
    for (let i = 0; i < len; i++) d[i] += (Math.random() * 2 - 1) * 0.08;
    hp(d, 250); lp(d, 2200); lp(d, 3500); norm(d, 0.9);
  });
  const water = mk(d => {
    // bubbles: each one rings at a pitch set by its size and slides up as it rises (that's the "tinkle")
    const n = 3 * 420;
    for (let b = 0; b < n; b++) {
      const at = Math.floor(Math.random() * len), f = 450 * Math.pow(9, Math.random() ** 1.3), tau = (0.0025 + 0.012 * (700 / f)) * (0.6 + Math.random() * 0.8);
      const dl = Math.floor(tau * 5 * sr), a = (0.25 + Math.random() * 0.75) * Math.min(1, 1400 / f + 0.3), rise = 0.25 + Math.random() * 0.5;
      let ph = 0;
      for (let i = 0; i < dl; i++) { const t = i / sr; ph += 2 * Math.PI * f * (1 + rise * t / tau * 0.4) / sr; d[(at + i) % len] += Math.sin(ph) * a * Math.exp(-t / tau) * Math.min(1, i / 12); }
    }
    // the low churn and the splash hiss on top
    const low = new Float32Array(len); for (let i = 0; i < len; i++) low[i] = Math.random() * 2 - 1; lp(low, 260); norm(low, 0.35);
    const hiss = new Float32Array(len); grains(hiss, 900, 0.002, 0.006); hp(hiss, 2500); norm(hiss, 0.25);
    for (let i = 0; i < len; i++) d[i] += low[i] + hiss[i];
    norm(d, 0.9);
  });
  const out = ac.createGain(); out.gain.value = 0;
  const tone = ac.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 12000; tone.Q.value = 0.5;
  const pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
  out.connect(tone); if (pan) tone.connect(pan).connect(loopBus); else tone.connect(loopBus);
  const L = {};
  for (const [k, buf] of Object.entries({ hard, soft, water })) {
    const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
    const g = ac.createGain(); g.gain.value = 0; src.connect(g).connect(out); src.start(0, Math.random() * 3);
    L[k] = { src, g };
  }
  return { out, tone, pan, L };
}
function peeSound(on) {
  if (!ac || peeAud.nodes) return;
  try { peeAud.nodes = peeLayers(); } catch (_) {}
}
// called once a frame after the drops have moved
function updatePeeSound(dt) {
  const A = peeAud, N = A.nodes; if (!N || !ac) { A.kinds.hard = A.kinds.soft = A.kinds.water = A.n = A.x = A.y = A.z = 0; return; }
  const now = ac.currentTime, k = 1 - Math.exp(-dt * 14);
  // landing rate, smoothed: it rises as the stream reaches the ground and dies away as the last drops land
  A.rate += ((dt > 0 ? A.n / dt : 0) - A.rate) * k;
  const tot = A.n || 1;
  for (const key of ['hard', 'soft', 'water']) A.mix[key] += ((A.n ? A.kinds[key] / tot : A.mix[key]) - A.mix[key]) * k;
  if (A.n) {
    // where it lands: distance makes it quieter and duller, and it sits left or right of where you face
    const x = A.x / A.n, y = A.y / A.n, z = A.z / A.n;
    tmpV.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    const dist = Math.hypot(x - player.pos.x, y - player.pos.y - 1, z - player.pos.z);
    A.dist = (A.dist ?? dist) + (dist - (A.dist ?? dist)) * k;
    A.pan = (A.pan || 0) + (clamp(tmpV.x / (Math.abs(tmpV.z) + 6), -0.8, 0.8) - (A.pan || 0)) * k;
  }
  const loud = clamp(A.rate / 260, 0, 1.15), far = 1 / (1 + Math.max(0, (A.dist || 0) - 4) / 9);
  N.out.gain.setTargetAtTime(0.32 * loud * far, now, 0.03);
  N.tone.frequency.setTargetAtTime(1800 + 10000 * far * far, now, 0.05);
  if (N.pan) N.pan.pan.setTargetAtTime(A.pan || 0, now, 0.05);
  // a stronger (golden) stream lands harder: a touch brighter and faster
  const sp = superPee ? 1.12 : 1;
  for (const key of ['hard', 'soft', 'water']) {
    const l = N.L[key]; l.g.gain.setTargetAtTime(A.mix[key] * (key === 'soft' ? 0.85 : key === 'water' ? 1.0 : 0.75), now, 0.04);
    l.src.playbackRate.setTargetAtTime(sp * (1 + (A.rate > 0 ? Math.sin(time * 5) * 0.02 : 0)), now, 0.05);
  }
  A.kinds.hard = A.kinds.soft = A.kinds.water = A.n = A.x = A.y = A.z = 0;
}
const pv = new THREE.Vector3(), lastPos = new THREE.Vector3();
const tA = new THREE.Vector3(), nA = new THREE.Vector3(), bA = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
// static obstacles in a coarse grid so the stream can test against them cheaply
const GRID = 8, grid = new Map();
let gridBuilt = false, hitStamp = 0; // hitStamp: marks what this query has already looked at (no Set per drop)
function buildGrid() {
  for (const c of colliders) for (let gx = Math.floor(c.x0 / GRID); gx <= Math.floor(c.x1 / GRID); gx++) for (let gz = Math.floor(c.z0 / GRID); gz <= Math.floor(c.z1 / GRID); gz++) {
    const k = gx * 1000 + gz; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(c);
  }
  // tallest thing in each cell: a drop flying above it skips the whole cell
  for (const l of grid.values()) { l.top = -Infinity; for (const c of l) l.top = Math.max(l.top, c.h); }
  for (const l of peeBoxes.values()) { l.top = -Infinity; for (const b of l) l.top = Math.max(l.top, b.y1); }
  gridBuilt = true;
}
// first hit (0..1 along the step) of a segment against solid things, or -1
let blockCar = null;
function streamBlock(x0, y0, z0, x1, y1, z1) {
  if (!gridBuilt) buildGrid();
  let best = -1; blockCar = null; hitStamp++;
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, ylo = Math.min(y0, y1), yhi = Math.max(y0, y1);
  const gx0 = Math.floor(Math.min(x0, x1) / GRID), gx1 = Math.floor(Math.max(x0, x1) / GRID), gz0 = Math.floor(Math.min(z0, z1) / GRID), gz1 = Math.floor(Math.max(z0, z1) / GRID);
  for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
    const list = grid.get(gx * 1000 + gz); if (!list || ylo > list.top) continue;
    for (let k = 0; k < list.length; k++) {
      const c = list[k];
      if (c.seen === hitStamp) continue; c.seen = hitStamp;
      if (c.ghost || ylo > c.h || (c.chute && ride.on)) continue; // riding it: the stream goes out over the chute
      // slab test in x/z
      let t0 = 0, t1 = 1;
      if (Math.abs(dx) < 1e-9) { if (x0 < c.x0 || x0 > c.x1) continue; }
      else { const a = (c.x0 - x0) / dx, b = (c.x1 - x0) / dx; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); if (t0 > t1) continue; }
      if (Math.abs(dz) < 1e-9) { if (z0 < c.z0 || z0 > c.z1) continue; }
      else { const a = (c.z0 - z0) / dz, b = (c.z1 - z0) / dz; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); if (t0 > t1) continue; }
      if (y0 + dy * t0 > c.h) continue;
      if (c.y0 && Math.max(y0 + dy * t0, y0 + dy * t1) < c.y0) continue; // passes underneath
      if (best < 0 || t0 < best) best = t0;
    }
  }
  // real scenery shapes (same cell size as the grid above)
  for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
    const list = peeBoxes.get(gx * 1000 + gz); if (!list || ylo > list.top) continue;
    for (let k = 0; k < list.length; k++) {
      const b = list[k];
      if (yhi < b.y0 || ylo > b.y1 || b.seen === hitStamp) continue; b.seen = hitStamp;
      const E = b.i;
      let t0 = 0, t1 = best >= 0 ? best : 1, ok = true;
      for (let q = 0; q < 3; q++) {
        const a = E[q] * x0 + E[q + 4] * y0 + E[q + 8] * z0 + E[q + 12], d = E[q] * dx + E[q + 4] * dy + E[q + 8] * dz, mn = b.mn[q], mx = b.mx[q];
        if (Math.abs(d) < 1e-9) { if (a < mn || a > mx) { ok = false; break; } continue; }
        const u = (mn - a) / d, v = (mx - a) / d;
        t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); if (t0 > t1) { ok = false; break; }
      }
      if (ok && (best < 0 || t0 < best)) best = t0;
    }
  }
  // cars
  if (y1 < 4.6) for (const car of cars) {
    if (car.dead > 0) continue;
    const q = car.g.position, ex = x1 - q.x, ez = z1 - q.z;
    if (ex > 12 || ex < -12 || ez > 12 || ez < -12) continue;
    const end = ex * ex + ez * ez < 3.4 * 3.4, hx = ex - dx / 2, hz = ez - dz / 2;
    if (end || hx * hx + hz * hz < 3.4 * 3.4) { const t = end ? 1 : 0.5; if (best < 0 || t < best) { best = t; blockCar = car; } }
  }
  return best;
}
function splashAt(x, y, z, n, power) {
  for (let k = 0; k < n && splashes.length < SPL_N; k++) {
    const a = rand(0, Math.PI * 2), o = rand(0.8, 3) * power;
    splashes.push({ x, y: y + 0.05, z, vx: Math.cos(a) * o, vy: rand(2, 5.5) * power, vz: Math.sin(a) * o, s: rand(0.04, 0.09) * splK, gold: splGold });
  }
}
const npcX = [], npcZ = [];
let splK = 1; // splash size (bigger for a giant)
// up/down aim follows the view; while bursting out of the bathhouse it sprays down over the street
const peeAim = () => ending ? 1.36 : giant.pop ? -0.5 : clamp(fp ? -pitch : (0.32 - pitch) * 1.5, -1.25, 1.3);
function updatePee(dt) {
  if (dt > 0) {
    tA.subVectors(player.pos, lastPos).divideScalar(dt); tA.y = 0;
    if (tA.length() > 25 * giantK(0.4)) tA.set(0, 0, 0);
    pv.lerp(tA, Math.min(1, dt * 10));
  }
  lastPos.copy(player.pos);
  const GO = ending ? ending.gold : superPee; // golden stream?
  const want = ending ? ending.pee : input.pee || !!giant.pop || (giant.to > 1 && giant.s < giant.to - 0.3); // growing into a giant: always going, button or not
  if (want && !pee.on) {
    pee.on = true; pee.t = 0; pee.pud = [null, null]; pee.last = null; peeSound(true);
  } else if (!want && pee.on) { pee.on = false; peeSound(false); }
  const fx = Math.sin(player.face), fz = Math.cos(player.face);
  // waist-deep in a pool: the stream comes out at the surface instead of drowning at the nozzle
  const big = isBig(), nz = NOZ * giant.s, SP = ending ? 52 : giant.pop ? 28 * giantK(0.1) : (superPee ? 52 : 34) * giantK(0.25), GR = PEE_G * giantK(0.25);
  const pq0 = poolAt(player.pos.x + fx * nz, player.pos.z + fz * nz), noseY = Math.max(player.pos.y + 2.05 * giant.s, pq0 ? pq0.water + 0.3 : -99);
  splK = big ? 2.8 : 1;
  if (pee.on) {
    // ramps up, pulses a little, and the aim wobbles slightly like a real stream
    const power = Math.min(1, pee.t * 3) * (0.95 + Math.sin(pee.t * 5) * 0.035 + Math.sin(pee.t * 17) * 0.015);
    // long airtime (aiming up, peeing off a roof): space the drops out a bit so the whole arc fits
    // in the drop budget instead of the stream running dry and stuttering
    const el0 = peeAim(), vy0 = 2.2 + SP * Math.max(0.3, power) * Math.sin(el0);
    const air = (Math.max(0, vy0) + Math.sqrt(Math.max(0, vy0 * vy0 + 2 * GR * Math.max(0, noseY + 1)))) / GR;
    pee.t += dt; pee.emit += dt * Math.min(GO ? 420 : 320, PEE_N * 0.85 / Math.max(0.5, air));
    if (!Number.isFinite(pee.emit)) pee.emit = 0; // never let a bad frame stop the stream for good
    const nNew = Math.floor(pee.emit);
    const wob = Math.sin(pee.t * 3.1) * 0.025 + Math.sin(pee.t * 11.3) * 0.008;
    const wx = fx * Math.cos(wob) + fz * Math.sin(wob), wz = fz * Math.cos(wob) - fx * Math.sin(wob);
    // spread this frame's drops evenly over the frame so neighbours never share a spot
    // and blend aim/velocity from last frame to this one, so turning bends the stream instead of tearing it
    // aim follows where you look: look up and it shoots up, look down and it goes down
    const el = peeAim();
    const L0 = pee.last || { wx, wz, px: pv.x, pz: pv.z, pw: power, el };
    // still full? let the oldest (far end) go rather than starving the nozzle
    if (drops.length + nNew > PEE_N - 2) drops.splice(0, drops.length + nNew - (PEE_N - 2));
    for (let k = 0; k < nNew; k++) {
      const f = (k + 1) / nNew, age = dt * (nNew - k - 1) / nNew;
      let ax = L0.wx + (wx - L0.wx) * f, az = L0.wz + (wz - L0.wz) * f; const al = Math.hypot(ax, az) || 1; ax /= al; az /= al;
      const pw = L0.pw + (power - L0.pw) * f, e = L0.el + (el - L0.el) * f, sp = SP * pw * Math.cos(e);
      const vx = ax * sp + L0.px + (pv.x - L0.px) * f, vy = 2.2 * pw + SP * pw * Math.sin(e), vz = az * sp + L0.pz + (pv.z - L0.pz) * f;
      drops.push({ x: player.pos.x + fx * nz - pv.x * age + vx * age, y: noseY - player.vy * age + vy * age - GR / 2 * age * age,
        z: player.pos.z + fz * nz - pv.z * age + vz * age, vx, vy: vy - GR * age, vz, age, g: GR, gold: GO });
    }
    pee.emit -= nNew;
    pee.last = { wx, wz, px: pv.x, pz: pv.z, pw: power, el };
  }
  rippleCool -= dt;
  const hitR = 1.4 + (giant.s - 1) * 0.3; // a giant's stream is as wide as a person
  let gone = false, npcTop = -99, poolTop = -99;
  const NN = npcs.length; for (let k = 0; k < NN; k++) { const q = npcs[k].c.root.position; npcX[k] = q.x; npcZ[k] = q.z; if (q.y > npcTop) npcTop = q.y; }
  for (const q of POOLS) if (q.water > poolTop) poolTop = q.water;
  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i];
    d.age += dt;
    d.vy -= d.g * dt; splGold = d.gold;
    const ox = d.x, oy = d.y, oz = d.z;
    d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
    if (inKilnAt(d.x, d.y, d.z)) {
      // 890℃: gone in a puff of steam the moment it's out
      if (Math.random() < 0.035) kilnPuff(d.x, d.y, d.z);
      if (sizzleT <= 0) { sizzleT = 0.3; play('sizzle', { at: d, up: 0, vol: 0.16, rate: rand(0.85, 1.2) }); }
      if (steamLineT <= 0) { steamLineT = 6; sayMe(pickFrom(KILN_STEAM, ''), 2.2); }
      d.gone = true; gone = true; continue;
    }
    let boomed = false;
    for (const car of cars) {
      if (car.dead > 0) continue;
      // closest point of this step to the driver's head
      if (!car.hit) continue;
      if (d.y > 14 && oy > 14) break; // way above any car
      const sx = d.x - ox, sy = d.y - oy, sz = d.z - oz, sl = sx * sx + sy * sy + sz * sz || 1;
      for (const h of car.hit) {
        const t = clamp(((h.x - ox) * sx + (h.y - oy) * sy + (h.z - oz) * sz) / sl, 0, 1);
        if (Math.hypot(ox + sx * t - h.x, oy + sy * t - h.y, oz + sz * t - h.z) < 1.1) { boomed = true; break; }
      }
      if (boomed) { if (d.gold) gildCar(car); explodeCar(car); break; }
    }
    if (boomed) { peeHit('hard', d.x, d.y, d.z); d.gone = true; gone = true; continue; }
    // into a flower bed: flowers pop up where it lands
    if (d.y < 1.7) {
      const bed = flowerBeds.find(b => Math.abs(d.x - b.x) < 4.1 && Math.abs(d.z - b.z) < 4.1);
      if (bed) {
        // only where the stream actually lands on the bed (the soil or the flowers on it)
        const now = performance.now();
        if (now - (bed.lastBloom || 0) > 40) { bed.lastBloom = now; bloom(bed, d.x + rand(-1, 1), d.z + rand(-1, 1)); }
        if (d.gold) gildAt(d.x, d.z);
        if (d.y < 0.8) { peeHit('soft', d.x, d.y, d.z); if (Math.random() < 0.3) splashAt(d.x, 0.62, d.z, 1, 0.7); d.gone = true; gone = true; continue; }
      }
    }
    // into the fountain: the water slowly turns yellow
    const fr = Math.hypot(d.x, d.z);
    if (((d.y < 1.55 && fr < 5.3) || (d.y < 4.1 && fr < 1.15) || (d.y > 3.45 && d.y < 4.15 && fr < 2.25) || (d.y < 6.2 && fr < 0.6)) && !fountain.gone) {
      fountain.stain = Math.min(1, fountain.stain + 0.0007); { const r = Math.max(fr, 1.5); dyeDrop(fountain.dye, fr > 0.01 ? d.x / fr * r : r, fr > 0.01 ? d.z / fr * r : 0, isBig() ? 2.5 : 0.75); } // (hits on the middle run down the column)
      if (d.gold) gildAt(d.x, d.z);
      if (Math.random() < 0.3) splashAt(d.x, Math.min(d.y, 4.1), d.z, 1, 0.8);
      peeHit((d.y < 1.6 && fr < 4.3) || (d.y > 3.45 && fr < 2.25) ? 'water' : 'hard', d.x, d.y, d.z); // into the basins vs on the stone rim / column
      if (rippleCool <= 0 && Math.hypot(d.x, d.z) < 4.3) { const r = ripples[rippleI++ % ripples.length]; tintRipple(r, d.gold); r.t = 0; r.m.position.set(d.x, 1.52, d.z); r.m.visible = true; rippleCool = 0.07; }
      d.gone = true; gone = true; continue;
    }
    const tb = streamBlock(ox, oy, oz, d.x, d.y, d.z);
    if (tb >= 0) {
      // smack into the obstacle: splash back off it and stop
      const hx = ox + (d.x - ox) * tb, hy = oy + (d.y - oy) * tb, hz = oz + (d.z - oz) * tb;
      if (d.gold) { if (blockCar) gildCar(blockCar); else gildAt(hx, hz); }
      peeHit('hard', hx, hy, hz);
      // a little splash bouncing back off the surface
      const L = Math.hypot(d.vx, d.vz) || 1, bx = -d.vx / L, bz = -d.vz / L;
      const n = Math.random() < 0.45 ? 1 + (Math.random() < 0.5) : 0;
      for (let k = 0; k < n && splashes.length < SPL_N; k++) {
        const back = rand(1.5, 4.5), side = rand(-2.5, 2.5);
        splashes.push({ x: hx + bx * 0.08, y: hy, z: hz + bz * 0.08,
          vx: bx * back - bz * side, vy: rand(0.8, 3.5), vz: bz * back + bx * side, s: rand(0.04, 0.09) * splK, gold: splGold });
      }
      d.gone = true; gone = true; continue;
    }
    // a fast jet: also test the midpoint of this step so it can't skip through someone
    let hit = null;
    const mx = d.x - d.vx * dt * 0.5, mz = d.z - d.vz * dt * 0.5;
    if (d.y < npcTop + 5.6) for (let k = 0; k < NN; k++) {
      const ddx = d.x - npcX[k], ddz = d.z - npcZ[k];
      if (ddx > 10 || ddx < -10 || ddz > 10 || ddz < -10) continue; // nowhere near (lying down they reach about 6)
      const nn = npcs[k], q = nn.c.root.position;
      const napping = nn.d.lie && !nn.up;
      if ((nn.down > 0 && nn.fallP > 0.5) || napping) {
        // lying flat: the body stretches out behind their feet, low to the ground
        if (d.y < q.y - (napping ? 1.2 : 0.3) || d.y > q.y + 2.8) continue;
        const r = nn.c.root.rotation.y, bx = -Math.sin(r) * 4.6, bz = -Math.cos(r) * 4.6;
        const seg = (x, z) => { const t = Math.max(0, Math.min(1, ((x - q.x) * bx + (z - q.z) * bz) / 21.16)); return Math.hypot(x - q.x - bx * t, z - q.z - bz * t); };
        if (seg(d.x, d.z) < hitR + 0.1 || seg(mx, mz) < hitR + 0.1) { hit = nn; break; }
        continue;
      }
      if (d.y > q.y && d.y < q.y + 5.6 && ((Math.abs(d.x - q.x) < hitR && Math.abs(d.z - q.z) < hitR) || (Math.abs(mx - q.x) < hitR && Math.abs(mz - q.z) < hitR))) { hit = nn; break; }
    }
    // spray peeling off the jet
    if (Math.random() < 0.03) splashes.length < SPL_N && splashes.push({ x: d.x, y: d.y, z: d.z, vx: d.vx * 0.6 + rand(-3, 3), vy: rand(-1, 3), vz: d.vz * 0.6 + rand(-3, 3), s: rand(0.04, 0.08), gold: splGold });
    if (hit) {
      if (d.gold) gildNpc(hit);
      peeHit('soft', d.x, d.y, d.z, 0.6); peeHit('hard', d.x, d.y, d.z, 0.4); // a wet slap on clothes
      // the jet shoves them along
      const L = Math.hypot(d.vx, d.vz) || 1;
      hit.push = hit.push || { x: 0, z: 0 };
      hit.push.x += d.vx / L * 0.35; hit.push.z += d.vz / L * 0.35;
      const pl = Math.hypot(hit.push.x, hit.push.z); if (pl > 14) { hit.push.x *= 14 / pl; hit.push.z *= 14 / pl; }
      if (hit.sl && hit.sl.phase >= 0) { d.gone = true; gone = true; continue; } // mid-ride: can't be knocked off
      if (hit.d.peeFan) {
        const fresh = !(hit.joy > 0);
        hit.joy = 1.4; hit.joyN = (hit.joyN || 0) + 1;
        if (fresh || !(hit.joyLineT > 0)) { hit.joyLineT = 2.2; hit.talking = true; hit.talkT = 3; hit.el.lastChild.textContent = pickFrom(FAN_JOY, hit.el.lastChild.textContent); speak(hit, 'yo', 0.5); }
        hit.push.x *= 0.85; hit.push.z *= 0.85; // he plants his feet and soaks it up
        if (Math.random() < 0.6) splashAt(d.x, d.y, d.z, 3, 1.2);
        d.gone = true; gone = true; continue;
      }
      if ((hit.avenge && !hit.avenge.over) || (hit.revenge && hit.down > 0)) {
        // fighting back (or about to, lying there plotting it): every drop that lands knocks their pee gauge down
        if (!hit.avenge || hit.avenge.over) hit.avenge = newAvenge();
        const A = hit.avenge; A.ammo -= GAUGE_PER_DROP * (big ? 8 : 1); // a giant's stream finishes them almost at once
        A.flinch = 0.15;
        if (hit.down > 0) { hit.el.classList.add('angry'); hit.el.querySelector('.gauge u').style.width = (Math.max(0, A.ammo) * 100).toFixed(0) + '%'; hit.downT = Math.max(hit.downT, 1.2); }
        if (Math.random() < 0.6) splashAt(d.x, d.y, d.z, 3, 1.2);
        if (A.ammo <= 0) { A.ammo = 0; hit.revenge = false; endAvenge(hit, true); }
        d.gone = true; gone = true; continue;
      }
      if (hit.down > 0) { hit.downT = Math.max(hit.downT, 2); }
      else if (!(hit.freak > 0)) {
        hit.revenge = Math.random() < REVENGE_CHANCE && npcs.filter(m => m.avenge).length < 3;
        hit.ft = 0; hit.el.lastChild.textContent = pickFrom(FREAK, hit.el.lastChild.textContent); lastVictim = hit.d.name; lastVictimT = time;
      }
      if (!(hit.down > 0)) { hit.freak = Math.max(hit.freak || 0, 2.6); hit.hitAcc = (hit.hitAcc || 0) + 1 / 320; }
      if (Math.random() < 0.6) splashAt(d.x, d.y, d.z, 3, 1.2);
      d.gone = true; gone = true; continue;
    }
    const pq = d.y <= poolTop ? poolAt(d.x, d.z) : null;
    if (pq && d.y <= pq.water) {
      peeHit('water', d.x, d.y, d.z);
      pq.stain = Math.min(1, pq.stain + (pq.bath ? 0.0008 : 0.00035)); if (!pq.bath) waterPark.stain = Math.max(waterPark.stain, pq.stain); dyeDrop(pq.dye, d.x, d.z, isBig() ? 4 : 0.8);
      if (d.gold) gildAt(d.x, d.z);
      if (Math.random() < 0.3) splashAt(d.x, pq.water, d.z, 1, 0.8);
      if (rippleCool <= 0) { const r = ripples[rippleI++ % ripples.length]; tintRipple(r, d.gold); r.t = 0; r.m.position.set(d.x, pq.water + 0.04, d.z); r.m.visible = true; rippleCool = 0.07; }
      if (pq.stain > 0.08 && time - (pq.sayT || -99) > 9) { pq.sayT = time; poolGossip(pq); }
      d.gone = true; gone = true; continue;
    }
    if (d.y > GROUND_TOP + 0.02) continue;
    const gy = groundAt(d.x, d.z) + 0.02;
    if (d.y <= gy) {
      if (Math.random() < 0.45) splashAt(d.x, gy, d.z, 1 + (Math.random() < 0.3), 1);
      // into the sea: just ripples (no puddle on water), and a reminder that the sea is a bit big for this
      if (shoreDist(d.x, d.z) > 2.5) {
        peeHit('water', d.x, d.y, d.z);
        if (rippleCool <= 0) { const r = ripples[rippleI++ % ripples.length]; tintRipple(r, d.gold); r.t = 0; r.m.position.set(d.x, gy + 0.04, d.z); r.m.visible = true; rippleCool = 0.07; }
        if ((big || d.gold) && time - sea.t > 0.045) { sea.t = time; stainSea(d.x, d.z, big ? 46 : 17, big ? 130 : 60, d.gold); }
        if (time - seaSayT > 5 && !(d.gold ? sea.doneG || !big : sea.done)) { seaSayT = time; sayMe(pickFrom(big ? GIANT_SEA : SEA_LINES, ''), 2.8); }
        d.gone = true; gone = true; continue;
      }
      if (d.gold) gildAt(d.x, d.z);
      if (rippleCool <= 0) {
        const r = ripples[rippleI++ % ripples.length];
        tintRipple(r, d.gold); r.t = 0; r.m.position.set(d.x, gy + 0.04, d.z); r.m.visible = true; rippleCool = 0.07;
      }
      // what it sounds like: hard paving spatters, grass and sand patter, and once a puddle has grown it starts to sound wet
      {
        const pd = pee.pud[d.gold ? 1 : 0], inP = pd && Math.hypot(pd.m.position.x - d.x, pd.m.position.z - d.z) < pd.r * 0.9;
        const wet = inP ? clamp((pd.r - 0.5) / 1.6, 0, 0.7) : 0;
        const paved = inWP(d.x, d.z) || gy > 0.2 || (Math.abs(d.x) < EXT && isRoadAt(d.z)) || (Math.abs(d.z) < EXT && isRoadAt(d.x));
        if (wet) peeHit('water', d.x, d.y, d.z, wet);
        peeHit(paved ? 'hard' : 'soft', d.x, d.y, d.z, 1 - wet);
      }
      // grow (or start) the puddle where the stream lands
      let p = pee.pud[d.gold ? 1 : 0];
      if (!p || Math.hypot(p.m.position.x - d.x, p.m.position.z - d.z) > p.r + 1.5) {
        const m = new THREE.Mesh(puddleG, d.gold ? goldPuddleMat() : new THREE.MeshPhongMaterial({ map: pick(puddleTex), color: 0xffffff, specular: 0xffffff, shininess: 180, emissive: 0x2a1f00,
          transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
        m.position.set(d.x, gy + 0.01, d.z); m.rotation.y = rand(0, Math.PI * 2); m.scale.setScalar(0.3); m.renderOrder = 1; m.receiveShadow = true; scene.add(m);
        p = pee.pud[d.gold ? 1 : 0] = { m, r: 0.3, life: 25, gold: d.gold };
        puddles.push(p);
        if (puddles.length > 24) { const o = puddles.shift(); scene.remove(o.m); o.m.material.dispose(); }
      }
      p.r = Math.min(big ? 13 : 3.2, p.r + (big ? 0.03 : 0.006)); p.life = 25;
      p.m.position.x += (d.x - p.m.position.x) * 0.01; p.m.position.z += (d.z - p.m.position.z) * 0.01;
      p.m.scale.setScalar(p.r);
      d.gone = true; gone = true; continue;
    }
  }
  splGold = false;
  if (gone) { let w = 0; for (let i = 0; i < drops.length; i++) if (!drops[i].gone) drops[w++] = drops[i]; drops.length = w; }
  updatePeeSound(dt);
  // build the tube: drops are in emission order, so neighbours form the stream.
  // While peeing, a virtual point at the body closes the gap to the newest drop.
  if (pee.on && drops.length < PEE_N && !inKilnAt(player.pos.x + fx * nz, noseY, player.pos.z + fz * nz)) drops.push({ x: player.pos.x + fx * nz, y: noseY, z: player.pos.z + fz * nz, age: 0, nozzle: true, gold: GO });
  const runs = [[], []]; // stretches of one colour, plain and golden
  for (let i = 0, a = 0; i < drops.length; i++) if (i + 1 === drops.length || drops[i + 1].gold !== drops[i].gold) { runs[drops[i].gold ? 1 : 0].push(a || i + 1 < drops.length ? drops.slice(a, i + 1) : drops); a = i + 1; }
  fillTube(PLAYER_TUBE, runs[0], giantK(0.55)); fillTube(GOLD_TUBE, runs[1], 1.7 * giantK(0.55));
  if (drops.length && drops[drops.length - 1].nozzle) drops.pop();
  // splashes
  let n = 0, ng = 0;
  for (let i = splashes.length - 1; i >= 0; i--) {
    const s3 = splashes[i];
    s3.vy -= 30 * dt; s3.x += s3.vx * dt; s3.y += s3.vy * dt; s3.z += s3.vz * dt;
    if (inKilnAt(s3.x, s3.y, s3.z) || s3.y < GROUND_TOP && s3.y < groundAt(s3.x, s3.z)) { splashes[i] = splashes[splashes.length - 1]; splashes.pop(); continue; }
    dummy.position.set(s3.x, s3.y, s3.z); dummy.scale.setScalar(s3.s * 1.6); dummy.updateMatrix();
    if (s3.gold) goldSplashMesh.setMatrixAt(ng++, dummy.matrix); else splashMesh.setMatrixAt(n++, dummy.matrix);
  }
  splashMesh.count = n; splashMesh.visible = n > 0; if (n) sendN(splashMesh.instanceMatrix, n * 16);
  goldSplashMesh.count = ng; goldSplashMesh.visible = ng > 0; if (ng) sendN(goldSplashMesh.instanceMatrix, ng * 16);
  for (const r of ripples) {
    if (!r.m.visible) continue;
    r.t += dt * 2.2;
    if (r.t >= 1) { r.m.visible = false; continue; }
    r.m.scale.setScalar((0.25 + r.t * 1.3) * (isBig() ? 3 : 1)); r.m.material.opacity = 0.7 * (1 - r.t);
  }
  for (let i = puddles.length - 1; i >= 0; i--) {
    const p = puddles[i];
    if (pee.on && p === pee.pud[superPee ? 1 : 0]) continue;
    p.life -= dt;
    p.m.material.opacity = Math.min(0.9, p.life / 6);
    if (p.life <= 0) { scene.remove(p.m); p.m.material.dispose(); puddles.splice(i, 1); }
  }
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w / h < 1.3 ? 65 : 55;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
visualViewport?.addEventListener('resize', resize);
resize();

// ---------- main menu: short cuts around town, filmed like an "in this town..." reel ----------
const MENU_SHOTS = [
  { cap: '애국가도 줴줴이야로 끝난다', orbit: [0, 2, 0, 25, 15, 0.5, 1.3] },
  { cap: '축제를 왜 하는지 아무도 모른다', p0: [60, 9, -26], p1: [60, 7, -38], l0: [60, 3, -64], l1: [60, 3, -66] },
  { cap: '수영장 물이 원래 노랬다고 우긴다', p0: [86, 24, -16], p1: [90, 20, 14], l0: [122, 2, -18], l1: [122, 2, -10] },
  { cap: '이장님 공약이 오줌 무제한이었다', p0: [-48, 10, 25], p1: [-56, 8, 32], l0: [-60, 5, 56], l1: [-60, 5, 58] },
  { cap: '바다한테 지는 게 마을 전통이다', p0: [30, 10, 226], p1: [-30, 10, 226], l0: [10, 2, 165], l1: [-10, 2, 165] },
  { cap: '화장실이 한 칸도 없다', p0: [-135, 80, 135], p1: [-100, 64, 165], l0: [0, 0, 0], l1: [0, 0, 20] },
];
const SHOT_T = 3.6, menuFocus = new THREE.Vector3();
let menuT = 0, menuShotI = -1, menuFill = null;
{
  const bars = $('mBars');
  bars.innerHTML = MENU_SHOTS.map(() => '<i><u></u></i>').join('');
}
function menuCam(dt) {
  menuT = Math.max(0, menuT + dt);
  const k = Math.floor(menuT / SHOT_T), i = k % MENU_SHOTS.length, s = MENU_SHOTS[i];
  const u = (menuT - k * SHOT_T) / SHOT_T, e = u * (2 - u) * 0.5 + u * 0.5; // a slow push that eases out
  if (s.orbit) {
    const [cx, cy, cz, r, h, a0, a1] = s.orbit, a = a0 + (a1 - a0) * e;
    camera.position.set(cx + Math.sin(a) * r, h, cz + Math.cos(a) * r); menuFocus.set(cx, cy, cz);
  } else {
    camera.position.set(...s.p0.map((v, j) => v + (s.p1[j] - v) * e));
    menuFocus.set(...s.l0.map((v, j) => v + (s.l1[j] - v) * e));
  }
  camera.lookAt(menuFocus);
  if (i !== menuShotI) {
    // a hard cut: flash, new caption popping in, progress bars reset on a new loop
    menuShotI = i;
    const fl = $('mFlash');
    fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
    const us = $('mBars').querySelectorAll('u');
    us.forEach((b, j) => { b.style.width = j < i ? '100%' : '0'; });
    menuFill = us[i];
  }
  if (menuFill) menuFill.style.width = (u * 100).toFixed(1) + '%';
}

// ---------- 불가마 → 2층 폭발 → 거인 ----------
// Sit in the 890℃ kiln and you heat up; last a whole minute and the kiln goes off, taking the bathhouse's whole upper
// storey with it, and you land in the street as a giant. Stepping out early lets you cool down again.
const GIANT = 7, HEAT_T = 60;
const giant = { s: 1, to: 1, heat: 0, said: 0, popT: 0, pop: null, unlocked: false, foot: 1, air: false, lineT: 0 };
const isBig = () => giant.s > 1.6;
const giantK = m => 1 + (giant.s - 1) * m; // 1 at normal size, growing with the giant
const HEAT_LINES = [[8, '엄... 몸이 슬슬 뜨끈해진다 줴줴이야'], [18, '예? 귀에서 김 나는 것 같은데? 줴줴이야'], [28, '엄... 나 지금 빨갛게 익는 중이야 줴줴이야'], [38, '예? 몸이 부푸는 느낌인데 이거 맞아? 줴줴이야'], [47, '예? 불가마가 덜컹거리는데?!! 줴줴이야'], [54, '엄... 터진다 터진다 터진다!!! 줴줴이야']];
const GIANT_SEEN = ['예? 저거 사람 맞아?!! 줴줴이야', '예? 하늘에서 발이 내려와?!! 줴줴이야', '엄... 거인이다 다 튀어!!! 줴줴이야', '예? 불가마에 몇 분 있었던 거야? 줴줴이야', '엄... 우리 집 밟지 마!!! 줴줴이야'];
const GIANT_CAR = ['엄... 장난감인 줄 알았어 줴줴이야', '예? 발에 뭐가 차였는데? 줴줴이야', '요이 주차는 하늘에 해둘게 줴줴이야'];
const GIANT_SEA = ['요이 바다가 방금 움찔했어 줴줴이야', '요이 이제 바다도 좀 긴장하네 줴줴이야', '요이 이 덩치면 바다랑 해볼 만하다 줴줴이야'];
const hotEl = $('hot'), heatEl = $('heat'), giantBtn = $('giantBtn'), popFlash = $('popFlash');
// my own copies of my materials, so I can glow without every villager glowing too
const heatMats = [];
{
  const own = new Map(), one = m => { if (!own.has(m)) { const k = m.clone(); own.set(m, k); heatMats.push(k); } return own.get(m); };
  P.root.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material); });
  P.faceOpen = one(P.faceOpen); P.faceBlink = one(P.faceBlink);
}
// wreckage: chunks of wall, roof slabs, bricks and clay thrown out of the bathhouse
const CHUNK_N = 190, chunks = [], flyers = [];
const chunkMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), CHUNK_N);
chunkMesh.count = 0; chunkMesh.visible = false; chunkMesh.frustumCulled = false; chunkMesh.castShadow = true; chunkMesh.userData.dyn = true; patchGold(chunkMesh.material); scene.add(chunkMesh);
// wreckage was made after the town was given its gold, so it gets its own gildable materials
const gildable = root => { const M = new Map(), one = m => { if (!M.has(m)) { const k = m.clone(); patchGold(k); M.set(m, k); } return M.get(m); }; root.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material); }); };
const inBath = (x, z) => x > BATH.fp.x0 && x < BATH.fp.x1 && z > BATH.fp.z0 && z < BATH.fp.z1;
function updateWreck(dt) {
  if (ruin.visible) ruin.userData.soot.material.opacity = 1 - 0.8 * (BATH.fp.gold || 0); // gilding covers the soot
  if (chunks.length) {
    let n = 0;
    for (let i = chunks.length - 1; i >= 0; i--) {
      const c = chunks[i]; c.t += dt; if (c.t > c.life) { chunks[i] = chunks[chunks.length - 1]; chunks.pop(); continue; }
      if (!c.still) {
        c.vy -= 32 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; c.rx += c.w * dt; c.rz += c.w * 0.7 * dt;
        const fl = (inBath(c.x, c.z) && c.y > BATH.up.y - 3 ? BATH.up.y : groundAt(c.x, c.z)) + c.sy * 0.5;
        if (c.y < fl && c.vy < 0) {
          c.y = fl;
          if (c.vy < -7) { c.vy *= -0.3; c.vx *= 0.55; c.vz *= 0.55; c.w *= 0.5; } else { c.still = true; c.rx = Math.round(c.rx / Math.PI) * Math.PI; c.rz = Math.round(c.rz / Math.PI) * Math.PI; }
        }
      }
      const k = Math.min(1, (c.life - c.t) * 1.2);
      dummy.position.set(c.x, c.y, c.z); dummy.rotation.set(c.rx, c.ry, c.rz); dummy.scale.set(c.sx * k, c.sy * k, c.sz * k); dummy.updateMatrix();
      chunkMesh.setMatrixAt(n, dummy.matrix); chunkMesh.setColorAt(n, c.c); n++;
    }
    dummy.rotation.set(0, 0, 0);
    chunkMesh.count = n; chunkMesh.visible = n > 0; if (n) { sendN(chunkMesh.instanceMatrix, n * 16); sendN(chunkMesh.instanceColor, n * 3); }
  }
  // the big recognisable bits: chimney, water tank, sign. Each follows its own arc and comes down flat in the road
  for (let i = flyers.length - 1; i >= 0; i--) {
    const f = flyers[i]; f.t += dt; const k = Math.min(1, f.t / f.T), o = f.o;
    o.position.set(f.a[0] + (f.b[0] - f.a[0]) * k, f.a[1] + (f.b[1] - f.a[1]) * k + 4 * f.up * k * (1 - k), f.a[2] + (f.b[2] - f.a[2]) * k);
    o.rotation.set(f.r[0] * k, f.r[1] * k, (f.r[2] || 0) * k);
    if (k >= 1 && !f.hit) { f.hit = true; play('thud2', { at: o.position, up: 0, vol: 0.7, rate: 0.7, near: 22 }); shake = Math.max(shake, 0.4); }
    if (f.t > f.T + 9) o.scale.multiplyScalar(0.9);
    if (f.t > f.T + 10) { scene.remove(o); flyers.splice(i, 1); }
  }
}
// what's left of the upper storey: ragged wall stumps, a broken kiln, soot and rubble (built up front, shown after the blast)
const ruin = new THREE.Group();
{
  const F = BATH.fp, K = BATH.kiln, y = BATH.up.y, W = [0xf2e6cf, 0xf2e6cf, 0xdccdb0, 0x8f8372];
  const stump = (x, z, w, d, h) => { box(w, h, d, pick(W), x, y + h / 2, z, ruin); if (Math.random() < 0.5) box(w * 0.5, 0.5, d, pick(W), x + (w > d ? rand(-0.3, 0.3) : 0), y + h + 0.2, z + (w > d ? 0 : rand(-0.3, 0.3)), ruin); };
  const hgt = (k, n) => (k === 0 || k === n - 1 ? 3 : rand(0.7, 2)) + 0.4;
  for (const z of [F.z0 + 0.25, F.z1 - 0.25]) for (let k = 0; k < 25; k++) stump(F.x0 + 0.8 + k * 1.6, z, 1.6, 0.49, hgt(k, 25));
  for (const x of [F.x0 + 0.25, F.x1 - 0.25]) for (let k = 0; k < 20; k++) stump(x, F.z0 + 1.3 + k * 1.6, 0.49, 1.6, hgt(k, 20));
  for (let k = 0; k < 26; k++) { const a = k / 26 * Math.PI * 2; if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) < 0.42) continue; const h = rand(0.5, 1.7), b = box(1.6, h, 0.5, pick([0xa0522d, 0x7a3a1c, 0x5a2a14]), K.x + Math.cos(a) * K.R * 0.97, y + h / 2, K.z + Math.sin(a) * K.R * 0.97, ruin); b.rotation.y = Math.PI / 2 - a; }
  for (let k = 0; k < 46; k++) { const x = rand(F.x0 + 1.5, F.x1 - 1.5), z = rand(F.z0 + 1.5, F.z1 - 4.5), q = rand(0.25, 0.8), b = box(q * 1.5, q * 0.6, q, pick([0xf2e6cf, 0xd9d0bf, 0xb5533c, 0x8e3b2a, 0x4a4038, 0xa0522d]), x, y + q * 0.3, z, ruin); b.rotation.y = rand(0, 3); }
  packNode(ruin); gildable(ruin);
  const soot = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), new THREE.MeshBasicMaterial({ map: scorchTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  soot.rotation.x = -Math.PI / 2; soot.position.set(K.x + 5, y + 0.08, K.z + 5); soot.scale.setScalar(0.8); ruin.add(soot); ruin.userData.soot = soot;
  ruin.visible = false; ruin.traverse(o => { o.userData.dyn = true; }); scene.add(ruin);
}
const RUIN_LINES = ['예? 나 자다가 하늘 날았어?!! 줴줴이야', '예? 찜질방 지붕 어디 갔어?! 줴줴이야', '엄... 불가마 온도 좀 낮추라고 했잖아 줴줴이야', '엄... 식혜 아직 남았는데 줴줴이야', '예? 2층이 옥상이 됐어? 줴줴이야'];
function blowBathhouse() {
  if (!BATH.top) return;
  const F = BATH.fp, K = BATH.kiln, U = BATH.up, cx = (F.x0 + F.x1) / 2, cz = (F.z0 + F.z1) / 2;
  // the storey itself: gone from the picture, from the walls you bump into and from what the stream hits
  const sign = BATH.sign; scene.attach(sign);
  scene.remove(BATH.top); for (const m of BATH.topMeshes) { scene.remove(m); m.geometry.dispose(); }
  for (const c of BATH.walls) c.h = U.y + 1.6;
  for (const c of BATH.ring) c.h = U.y + 1.2;
  for (const c of BATH.furniture) { c.x0 = c.x1 = c.z0 = c.z1 = 1e6; c.h = -1e6; }
  for (const l of peeBoxes.values()) for (const b of l) if (b.b2) b.y0 = b.y1 = -1e6;
  for (let i = camBlockers.length - 1; i >= 0; i--) { const m = camBlockers[i]; if (m === sign || m.parent === BATH.top || !m.parent && m.position.y > U.y && inBath(m.position.x, m.position.z)) camBlockers.splice(i, 1); }
  F.top = U.y + 0.2; BATH.top = null; BATH.kiln = null; inKiln = false; ruin.visible = true;
  // the chimney's steam becomes smoke from the hole
  for (const q of bathSteam) if (q.big) { q.x = K.x + 2; q.z = K.z + 3; q.y = U.y + 0.5; q.r = 2.2; q.top = 16; q.m.material.color.set(0x4a4644); q.reset(); }
  // fire and smoke
  for (let k = 0; k < 20; k++) { const m = new THREE.Mesh(fxSphere, new THREE.MeshBasicMaterial({ color: [0xfff2a0, 0xffb020, 0xff6a10, 0xff3a00][k % 4], transparent: true, depthWrite: false }));
    m.position.set(cx + rand(-15, 15), U.y + rand(1, 9), cz + rand(-11, 11)); m.scale.setScalar(0.1); addFx(m, { kind: 'fire', life: rand(0.7, 1.3), size: rand(6, 11), vy: rand(4, 14), delay: k < 7 ? 0 : rand(0, 0.35) }); }
  for (let k = 0; k < 22; k++) { const m = new THREE.Mesh(fxSphere, new THREE.MeshLambertMaterial({ color: [0x3a3a3a, 0x555555, 0x8a7f70][k % 3], transparent: true, opacity: 0.85, depthWrite: false }));
    m.position.set(cx + rand(-17, 17), U.y + rand(1, 8), cz + rand(-13, 13)); m.scale.setScalar(0.5); addFx(m, { kind: 'smoke', life: rand(2.6, 4.2), size: rand(5, 9), vy: rand(3, 10), vx: rand(-4, 4), vz: rand(-4, 4), delay: rand(0.1, 0.6) }); }
  // walls, roof, bricks, clay
  const C = [0xf2e6cf, 0xf2e6cf, 0xd9d0bf, 0xd9d0bf, 0xb5533c, 0x2f6f8f, 0xd9a066, 0xa0522d].map(c => new THREE.Color(c));
  for (let k = 0; k < CHUNK_N; k++) {
    const x = rand(F.x0, F.x1), z = rand(F.z0, F.z1), big = k < 46, dx = x - K.x, dz = z - K.z, d = Math.hypot(dx, dz) || 1, o = rand(8, 26);
    chunks.push({ x, y: U.y + rand(1, 9), z, vx: dx / d * o + rand(-5, 5), vy: rand(12, 40), vz: dz / d * o + rand(-5, 5), sx: big ? rand(3, 6) : rand(0.6, 1.8), sy: big ? rand(0.5, 0.8) : rand(0.4, 1), sz: big ? rand(2.5, 5) : rand(0.6, 1.6),
      rx: 0, ry: rand(0, 6), rz: 0, w: rand(-7, 7), t: 0, life: rand(7, 12), still: false, c: C[big ? k % 4 : k % C.length] });
  }
  const fly = (o, a, b, T, up, r) => { o.position.set(...a); if (o !== sign) gildable(o); o.traverse(q => { q.userData.dyn = true; if (q.isMesh) q.castShadow = true; }); scene.add(o); flyers.push({ o, a, b, T, up, r, t: 0 }); };
  const ch = new THREE.Group(); cyl(1.35, 1.8, 22, 0xb5533c, 0, 0, 0, ch, 14); for (const y of [9.8, 7]) cyl(1.45, 1.45, 0.7, 0xffffff, 0, y, 0, ch, 14); cyl(1.55, 1.55, 0.6, 0x8e3b2a, 0, 11, 0, ch, 14);
  fly(ch, [cx + 15, 31.5, F.z0 + 4], [cx + 22, 1.7, -31], 2.6, 26, [Math.PI * 2, 0.4, -Math.PI / 2]); // ends up lying along the road
  const tank = new THREE.Group(); cyl(2, 2, 3, 0x3f9bff, 0, 0, 0, tank, 16); cyl(2.1, 2.1, 0.3, 0x2f6f8f, 0, 1.6, 0, tank, 16);
  fly(tank, [cx - 13, 22, F.z0 + 5], [cx - 26, 2, 30], 2.4, 34, [Math.PI * 4.5, 1]);
  fly(sign, [cx, 14, F.z1 + 0.32], [cx + 24, 0.45, 31], 2.1, 24, [-Math.PI * 4.5, 0]);
  // everyone who was upstairs goes for a flight and comes down in the street, a regular pedestrian from now on
  let slot = 0;
  for (const n of npcs) {
    if (!n.d.fixed) continue;
    const c = n.c, p = c.root.position, k = slot++, [tx, tz] = nearestFree(cx - 16 + k * 8, F.z1 + 7), vy = rand(24, 32), T = (vy + Math.sqrt(vy * vy + 80 * p.y)) / 40;
    if (n.avenge) endAvenge(n); n.avenge = null; n.revenge = false; n.el.classList.remove('angry');
    n.d = { ...n.d, fixed: false, lie: false, lines: RUIN_LINES, path: [[tx, tz], [tx + (k % 2 ? -14 : 14), F.z1 + 8.4]] };
    n.up = false; n.upGoal = null; n.patrol = null; n.pi = 0; n.wait = 0; c.root.rotation.order = 'XYZ'; c.root.rotation.set(0, 0, 0); c.head.rotation.set(0, 0, 0); p.y = U.y + 1;
    launch(n, (tx - p.x) / T, vy, (tz - p.z) / T); n.fly.free = true;
    n.el.lastChild.textContent = RUIN_LINES[k % RUIN_LINES.length];
  }
}
// what a giant stands on: roofs of houses, the bathhouse and the slide tower (everything smaller just goes between the toes)
const GIANT_TOPS = [{ x0: 126, x1: 134, z0: 20, z1: 28, top: 22 }, { x0: -1.6, x1: 1.6, z0: -1.6, z1: 1.6, top: 6.6 }, { x0: 37.5, x1: 42.5, z0: 204, z1: 244, top: 0.6 }];
function giantGround(x, z) {
  const r = giant.s * 0.55, sd = shoreDist(x, z); let g = groundAt(x, z);
  if (sd > 2.5) g -= Math.min(8, (sd - 2.5) * 0.2); // the seabed slopes away: shin-deep for a giant
  for (const L of [footprints, GIANT_TOPS]) for (const f of L) if (f.top > g && x > f.x0 - r && x < f.x1 + r && z > f.z0 - r && z < f.z1 + r) g = f.top;
  return g;
}
// turning the sea yellow
const seaEl = $('seaBar'), SEA_SAY = [[[25, '예? 바다 색깔이 이상해지는데 줴줴이야'], [50, '요이 바다 반이 노래졌어 줴줴이야'], [75, '엄... 물고기들 미안하다 줴줴이야'], [90, '요이 조금만 더!!! 줴줴이야']],
  [[25, '요이 바다가 반짝거린다 줴줴이야'], [50, '예? 바다 반이 금이야?!! 줴줴이야'], [75, '엄... 물고기도 금붕어 됐겠다 줴줴이야'], [90, '요이 조금만 더 하면 다 금이다!!! 줴줴이야']]];
let seaPct = -1, seaSaid = [0, 0], seaShown = null;
function updateSea(dt) {
  if (sea.dirty && (sea.acc = (sea.acc || 0) + dt) > 0.05) {
    const k = 1 - Math.exp(-sea.acc / 0.45), M = sea.map, V = sea.view, W = SEA_N * 2, bx = [SEA_N, 0, SEA_N, 0]; let more = false; sea.acc = 0;
    for (let j = seaBox[2]; j <= seaBox[3]; j++) for (let i = j * W + seaBox[0] * 2, e = j * W + seaBox[1] * 2 + 2; i < e; i++) {
      // aim for the average of the neighbourhood: the edge of a patch fades out over a few cells
      const c = M[i], t = c === M[i - 4] && c === M[i + 4] && c === M[i - 2 * W] && c === M[i + 2 * W] ? c : (c * 2 + M[i - 2] + M[i + 2] + M[i - W] + M[i + W] + (M[i - 4] + M[i + 4] + M[i - 2 * W] + M[i + 2 * W]) * 0.5) >> 3;
      const d = t - V[i]; if (d) { V[i] += d > 0 ? Math.ceil(d * k) : Math.floor(d * k); more = true; const q = (i - j * W) >> 1; if (q < bx[0]) bx[0] = q; if (q > bx[1]) bx[1] = q; if (j < bx[2]) bx[2] = j; if (j > bx[3]) bx[3] = j; }
    }
    for (let q = 0; q < 4; q++) seaBox[q] = bx[q]; // only what is still changing
    sea.dirty = more; sea.tex.needsUpdate = true;
  }
  // the bar follows whichever stream you're using: yellow or gold
  const gold = superPee, done = gold ? sea.doneG : sea.done, pct = done ? 100 : Math.min(99, Math.floor((gold ? sea.gotG : sea.got) / (sea.need * 0.8) * 100)), key = pct + (gold ? 1000 : 0);
  const show = isBig() && !giant.pop && !done && (pct > 0 || shoreDist(player.pos.x, player.pos.z) > -12);
  if (show !== seaShown) { seaShown = show; seaEl.hidden = !show; }
  if (key !== seaPct) {
    seaPct = key; seaEl.children[0].textContent = gold ? '바다 금칠하기' : '바다 물들이기'; seaEl.children[1].firstChild.style.width = pct + '%'; seaEl.lastChild.textContent = pct + '%';
    const w = gold ? 1 : 0, L = SEA_SAY[w][seaSaid[w]]; if (L && pct >= L[0]) { seaSaid[w]++; if (pct < 100) { seaSayT = time; sayMe(L[1], 3); } }
  }
  const fanfare = () => [262, 330, 392, 523, 659, 784].forEach((f, i) => note(f, i * 0.12, 0.35));
  // the last few patches fill in by themselves
  if (!sea.doneG && sea.gotG >= sea.need * 0.8) { sea.doneG = sea.done = true; endWait = 3.6; endGold = true; showToast('바다가 전부 금이 됐다!!!', 3.2); sayMe('요이 이제 나 바다 부자다!!! 줴줴이야', 4); fanfare(); }
  else if (!sea.done && sea.got >= sea.need * 0.8) { sea.done = true; endWait = 3.6; endGold = false; showToast('바다가 전부 노래졌다!!!', 3.2); sayMe('요이 이제 이 바다는 내 거다!!! 줴줴이야', 4); fanfare(); }
  if (sea.done && sea.all < 1) sea.all = Math.min(1, sea.all + dt * 0.35);
  if (sea.doneG && sea.allG < 1) sea.allG = Math.min(1, sea.allG + dt * 0.35);
  if (sea.mat) { sea.mat.uniforms.uAll.value = sea.all; sea.mat.uniforms.uAllG.value = sea.allG; }
  { const k = sea.done ? 1 : Math.min(1, sea.got / (sea.need * 0.8)); sea.foam.material.color.setRGB(1, 1 - 0.12 * k, 1 - 0.75 * k); }
  // the little boat gets shoved aside
  if (isBig()) { const b = sea.boat.position, dx = b.x - player.pos.x, dz = b.z - player.pos.z, d = Math.hypot(dx, dz) || 1; if (d < 11) { b.x += dx / d * (11 - d); b.z += dz / d * (11 - d); if (shoreDist(b.x, b.z) < 8) b.z = Math.max(b.z, BEACH + 8); } }
}
// a giant foot comes down: thud, dust, and anyone too close gets bounced
function stomp(big) {
  const p = player.pos, R = big ? 24 : 9;
  play('stomp', { vol: big ? 0.9 : 0.4, rate: (big ? 0.85 : 1) * rand(0.94, 1.06) }); shake = Math.max(shake, big ? 0.9 : 0.2);
  for (const n of npcs) {
    const q = n.c.root.position;
    if (n.stage || n.fly || n.d.fixed || n.indoors || n.hitCool > 0 || (n.sl && n.sl.phase >= 0) || Math.abs(q.y - p.y) > 8) continue;
    const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz) || 1; if (d > R) continue;
    const k = 1 - d / R; launch(n, dx / d * (6 + 12 * k), 9 + (big ? 13 : 7) * k, dz / d * (6 + 12 * k));
    n.el.lastChild.textContent = pickFrom(GIANT_SEEN, n.el.lastChild.textContent);
  }
}
function kickCar(c) {
  const q = c.g.position, dx = q.x - player.pos.x, dz = q.z - player.pos.z, d = Math.hypot(dx, dz) || 1;
  c.kick = { vx: dx / d * 34, vy: 30, vz: dz / d * 34, sx: rand(-7, 7), sz: rand(-7, 7) }; c.hit = null; c.v = 0;
  play('bump', { at: q, up: 1, vol: 0.8, rate: 0.8, near: 20 }); play('horn', { at: q, up: 1, vol: 0.4, rate: 1.1, near: 20 }); shake = Math.max(shake, 0.4);
  if (giant.lineT <= 0) { giant.lineT = 4; sayMe(pickFrom(GIANT_CAR, ''), 2.4); }
}
function setGiant(on) {
  if (giant.pop || ending || ride.on || (on ? 1 : 0) === (giant.to > 1 ? 1 : 0)) return;
  if (!on) {
    // never shrink into a wall: come down on the nearest open ground
    const p = player.pos, f = BATH.up;
    if (p.x > f.x0 - 3 && p.x < f.x1 + 3 && p.z > f.z0 - 3 && p.z < f.z1 + 3) { p.x = BATH.x; p.z = f.z1 + 10; }
    else if (shoreDist(p.x, p.z) > -6) while (shoreDist(p.x, p.z) > -6) { p.x *= 0.995; p.z *= 0.995; } // out at sea: back to the beach
    else [p.x, p.z] = nearestFree(p.x, p.z);
    p.y = clamp(p.y, 0, 6); player.vy = 0;
  }
  giant.to = on ? GIANT : 1; play('boing', { vol: 0.5, rate: on ? 0.55 : 1.4 }); play('whoosh', { vol: 0.4, rate: on ? 0.6 : 1.2 });
  sayMe(on ? '요이 다시 거인이다!!! 줴줴이야' : '엄... 원래 크기가 편하네 줴줴이야');
  giantBtn.textContent = on ? '작아지기' : '거인 되기';
}
tap(giantBtn, () => setGiant(giant.to === 1));
addEventListener('keydown', e => { if (e.code === 'KeyH' && !e.repeat && giant.unlocked && document.body.classList.contains('playing') && !e.target.closest?.('input,textarea')) setGiant(giant.to === 1); });
const heatCol = new THREE.Color(0xff2a00);
let heatShown = -1, wasBig = false;
function startPop() {
  giant.pop = { t: 0, x: player.pos.x, y: player.pos.y, z: player.pos.z, landed: false }; giant.heat = 0; giant.said = 0;
  player.kx = player.kz = 0; stopMove();
  boom(null, 'blast', 1); boom(null, 'boom', 0.7, 0.16); shake = 1.8;
  popFlash.classList.remove('go'); void popFlash.offsetWidth; popFlash.classList.add('go');
  showToast('쾅!!!', 1.1);
  blowBathhouse();
  document.body.classList.add('popping');
}
function updateGiant(dt) {
  giant.lineT -= dt;
  const G = giant;
  // --- heating up in the kiln ---
  if (started && !G.pop && !isBig()) {
    const K = BATH.kiln, inside = !!K && Math.hypot(player.pos.x - K.x, player.pos.z - K.z) < K.r && player.pos.y > BATH.up.y - 1 && player.pos.y < BATH.up.y + 6;
    G.heat = clamp(G.heat + (inside ? dt : -dt * 3), 0, HEAT_T);
    if (inside) {
      const L = HEAT_LINES[G.said]; if (L && G.heat >= L[0]) { G.said++; sayMe(L[1], 3); }
      // the kiln rattling, faster and faster towards the end
      if (G.heat > 40 && (G.popT -= dt) <= 0) { G.popT = rand(0.5, 1) * Math.max(0.07, (HEAT_T - G.heat) / 22); play('pop', { vol: 0.35, rate: rand(0.4, 1) }); shake = Math.max(shake, 0.05 + (G.heat - 40) / 20 * 0.13); }
      if (G.heat >= HEAT_T) startPop();
    } else if (G.heat === 0) G.said = 0; else { while (G.said && HEAT_LINES[G.said - 1][0] > G.heat) G.said--; }
  }
  const h = G.heat / HEAT_T, key = Math.round(h * 600);
  if (key !== heatShown) {
    heatShown = key;
    hotEl.style.opacity = (h * 0.95).toFixed(3);
    heatEl.hidden = h <= 0;
    heatEl.children[1].firstChild.style.width = (h * 100).toFixed(1) + '%';
    heatEl.lastChild.textContent = Math.round(36.5 + 853.5 * h) + '℃';
    for (const m of heatMats) m.emissive.copy(heatCol).multiplyScalar(h * 0.75);
  }
  // --- pop! out through the roof, growing all the way, down onto the street ---
  if (G.pop) {
    const A = G.pop, T = 2.3, was = A.t; A.t += dt;
    const k = Math.min(1, A.t / T), e = k * k * (3 - 2 * k);
    player.pos.set(A.x + (BATH.x - A.x) * e, A.y * (1 - k) + 4 * 46 * k * (1 - k), A.z + (BATH.z + 33 - A.z) * e);
    G.s = Math.min(GIANT, 1 + (GIANT - 1) * (1 - (1 - k) ** 3) + Math.sin(A.t * 22) * 0.45 * (1 - k)); G.to = GIANT;
    player.vy = 0; player.speed = 0; player.ground = A.landed; player.face = (1 - k) ** 2 * 16;
    if (k >= 1 && !A.landed) {
      A.landed = true; stomp(true);
      showToast('거인이 됐다!!!', 2.4); sayMe('요이 불가마가 터져서 거인 됐다!!! 줴줴이야', 3.5);
      [262, 330, 392, 523].forEach((f, i) => note(f, 0.2 + i * 0.13, 0.35));
    }
    if (A.t > T + 1.8) {
      document.body.classList.remove('popping');
      G.pop = null; G.s = GIANT; G.unlocked = true; giantBtn.hidden = false; giantBtn.textContent = '작아지기';
      yaw = player.face + Math.PI; pitch = fp ? 0.25 : 0.32; curDist = 40;
    }
  } else if (G.s !== G.to) G.s = Math.abs(G.to - G.s) < 0.03 ? G.to : G.s + (G.to - G.s) * Math.min(1, dt * 5);
  if (isBig() !== wasBig) {
    wasBig = !wasBig; SC = wasBig ? 95 : 42;
    Object.assign(sun.shadow.camera, { left: -SC, right: SC, top: SC, bottom: -SC }); sun.shadow.camera.updateProjectionMatrix();
  }
  // --- walking about as a giant ---
  if (isBig() && !G.pop) {
    if (player.ground && player.speed > 3) { const f = Math.sign(Math.sin(P.phase)); if (f !== G.foot) { G.foot = f; stomp(false); if (shoreDist(player.pos.x, player.pos.z) > 4) waterSplash(player.pos.x + rand(-3, 3), -0.5, player.pos.z + rand(-3, 3), 2); } }
    for (const n of npcs) {
      if (n.stage || n.d.fixed || n.d.peeFan || n.indoors || n.fly || n.freak > 0 || n.down > 0 || n.avenge || (n.sl && n.sl.phase >= 0)) continue;
      const q = n.c.root.position; if ((q.x - player.pos.x) ** 2 + (q.z - player.pos.z) ** 2 > 32 * 32) continue;
      if (!(n.flee > 0.2)) { n.flee = 1; n.wait = 0; }
      if (!(n.giantT > time)) { n.giantT = time + rand(5, 9); n.talking = true; n.talkT = 2.6; n.el.style.display = ''; n.el.lastChild.textContent = pickFrom(GIANT_SEEN, n.el.lastChild.textContent); }
    }
  }
  updateWreck(dt);
  updateSea(dt);
}
// ---------- 엔딩: the whole sea is yellow (or gold) ----------
// Four shots like an "in this town..." reel, then an end card with your record. You can carry on playing afterwards.
const stats = { t: 0, pee: 0 };
let ending = null, endWait = 0, endGold = false;
const endEl = $('end'), endSub = $('endSub'), RAINBOW = new THREE.Group();
{
  [0xff4d4d, 0xff9a3c, 0xffe14d, 0x5fd66a, 0x4aa8ff, 0x5a6cff, 0xb06bff].forEach((c, i) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(128 - i * 5, 133 - i * 5, 72, 1, 0, Math.PI), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, fog: false }));
    m.userData.dyn = true; RAINBOW.add(m);
  });
  RAINBOW.visible = false; scene.add(RAINBOW);
}
const END_LINES = [ // [yellow, gold]
  ['예? 바다 색이 왜 이래?!! 줴줴이야', '엄... 오늘 수영은 쉬자 줴줴이야', '엄... 노을인 줄 알았어 줴줴이야', '요이 파도에서 향기가 난다 줴줴이야', '예? 바다가 레몬에이드가 됐어? 줴줴이야'],
  ['예? 우리 이제 다 부자야?!! 줴줴이야', '요이 바다 한 바가지만 퍼가자 줴줴이야', '엄... 눈부셔서 못 보겠다 줴줴이야', '예? 물고기가 금붕어가 됐어?!! 줴줴이야', '엄... 선글라스 가져올걸 줴줴이야'],
];
// where the crowd stands: the clearest stretch of the beach (palms and umbrellas are scattered at random)
const beachClear = (x, z, r) => !colliders.some(c => c.h > 0 && x > c.x0 - r && x < c.x1 + r && z > c.z0 - r && z < c.z1 + r);
function endingSpot() {
  let best = 0, bn = 1e9;
  for (let x = -120; x <= 10; x += 5) { const n = colliders.filter(c => c.x1 > x - 21 && c.x0 < x + 21 && c.z1 > 186 && c.z0 < 212).length + Math.abs(x + 20) * 0.004; if (n < bn) { bn = n; best = x; } }
  return best;
}
function startEnding(gold) {
  const x0 = endingSpot(), E = ending = { gold, x: x0, shot: -1, t: 0, all: 0, pee: false, cast: [], sayI: 0, tear: 0, rain: 0, card: false,
    prev: { pos: player.pos.clone(), face: player.face, yaw, pitch, s: giant.s, to: giant.to, near: scene.fog.near, far: scene.fog.far } };
  stopMove(); player.kx = player.kz = player.vy = 0; player.speed = 0; meBubbleT = 0; toastT = 0; toast.classList.remove('on');
  for (let i = drops.length - 1; i >= 0; i--) drops.pop();
  giant.s = giant.to = GIANT; player.pos.set(x0, -8.6, 292); player.face = Math.PI + 0.8; // three-quarter view, so the stream doesn't hide the face
  scene.fog.near = 260; scene.fog.far = 900;
  // the chief in the middle, then whoever isn't busy
  const calm = n => !n.d.fixed && !n.fly && !(n.down > 0) && !(n.freak > 0) && !n.avenge && !n.indoors && !(n.sl && n.sl.phase >= 0), chief = npcs.find(n => n.d.peeFan);
  const spots = [[0, 206]]; for (const z of [206, 202.4]) for (let k = 1; k <= 5; k++) for (const s2 of [1, -1]) spots.push([s2 * (k * 3.8 + (z < 205 ? -1.9 : 0)), z]);
  const free = spots.filter(([x, z], i) => !i || beachClear(x0 + x, z, 1.5)), people = [chief, ...npcs.filter(n => n !== chief && calm(n))].slice(0, free.length);
  people.forEach((n, i) => {
    const c = n.c, r = c.root, x = x0 + free[i][0], z = free[i][1];
    n.stage = { x, z, back: r.position.clone(), rot: r.rotation.y, ph: rand(0, 6), cheer: false, talk: 0 };
    n.joy = 0; n.route = null; n.flee = 0; n.talking = false; r.rotation.set(0, 0, 0); c.body.rotation.set(0, 0, 0); c.head.rotation.set(0, 0, 0); c.body.position.set(0, 0, 0);
    E.cast.push(n);
  });
  E.chief = chief;
  document.body.classList.remove('playing'); document.body.classList.add('ending'); endEl.hidden = false; endEl.classList.toggle('gold', gold);
  gameMusic.pause(); applyVol(); menuMusic.currentTime = 0; menuMusic.play().catch(() => {});
}
const endSay = (n, t, secs) => { n.stage.talk = secs; n.el.lastChild.textContent = t; n.el.classList.remove('angry'); talkSound(n, 0.5); };
// len: seconds; cap: what this town does; enter: once on the cut; cam(u, t) sets camera.position and menuFocus
const ease = u => u * u * (3 - 2 * u);
const END_SHOTS = [
  { len: 5.5, cap: g => g ? '바다가 금이다' : '바다가 노랗다',
    cam: (u, t, E) => { const a = -0.5 + u * 0.75; camera.position.set(Math.sin(a) * 350, 185 - u * 35, Math.cos(a) * 350); menuFocus.set(0, -10, 40); } },
  { len: 7.5, cap: () => '주민들이 구경 나온다',
    tick: (t, E) => { const L = END_LINES[E.gold ? 1 : 0]; if (E.sayI < L.length && t > 0.7 + E.sayI * 1.3) { const order = [1, 4, 2, 5, 3], n = E.cast[Math.min(order[E.sayI], E.cast.length - 1)]; if (n && n !== E.chief) endSay(n, L[E.sayI], 2.5); E.sayI++; } },
    cam: (u, t, E) => { camera.position.set(E.x + 13 - 26 * ease(u), 5.4, 223); menuFocus.set(E.x + 5 - 10 * ease(u), 4.6, 204); } },
  { len: 5.5, cap: () => '이장님이 운다',
    enter: E => { E.chief.stage.cheer = false; endSay(E.chief, E.gold ? '예? 황금 바다라니... 내 평생 소원이야 줴줴이야' : '요이 바다가 노래졌어... 내 평생 소원이야 줴줴이야', 5); },
    tick: (t, E, dt) => { // tears of joy, both sides
      if ((E.tear -= dt) > 0) return; E.tear = 0.06; const q = E.chief.c.root.position;
      for (const s2 of [-1, 1]) { const m = new THREE.Mesh(wsG, wsM); m.userData.dyn = true; m.scale.setScalar(rand(0.07, 0.13)); m.position.set(q.x + s2 * 0.55, q.y + 4.6, q.z + 0.95); scene.add(m); wsplash.push({ m, vx: s2 * rand(1.6, 3.6), vy: rand(3.5, 6), vz: rand(0.4, 1.2), y0: q.y + 0.05 }); }
    },
    cam: (u, t, E) => { camera.position.set(E.x + 1.6 - u * 0.8, 4.7, 214.5 - u * 2.2); menuFocus.set(E.x, 4.5, 206); } },
  { len: 9, cap: () => '거인이 전설이 된다',
    enter: E => { E.pee = true; for (const n of E.cast) n.stage.cheer = true; RAINBOW.position.set(E.x, -14, 430); RAINBOW.visible = true; stomp(false); [392, 523, 659, 784, 1047].forEach((f, i) => note(f, 0.5 + i * 0.13, 0.35)); },
    tick: (t, E) => { if (t > 2.2 && !E.legend) { E.legend = true; sayMe(E.gold ? '요이 이 마을은 이제 내가 접수한다 줴줴이야' : '요이 이게 바로 전설이야 줴줴이야', 4.5); } },
    cam: (u, t, E) => { camera.position.set(E.x + 9 - 6 * u, 10 - u * 2, 187 + u * 5); menuFocus.set(E.x, 26 + ease(Math.min(1, u * 1.6)) * 6, 292); } },
  { len: Infinity, cap: () => '',
    enter: E => { E.pee = true; E.card = true; for (const n of E.cast) { n.stage.cheer = true; n.stage.talk = 0; } RAINBOW.position.set(E.x, -14, 430); RAINBOW.visible = true; meBubbleT = 0; endCard(E); },
    cam: (u, t, E) => { const a = Math.sin(t * 0.12) * 5; camera.position.set(E.x + 20 + a, 12, 196); menuFocus.set(E.x + 30 + a * 0.6, 27, 292); }, tick: (t, E) => rollCredits(E) },
];
const clock = v => { const m = Math.floor(v / 60), h = Math.floor(m / 60), c = Math.floor(v % 60); return h ? `${h}시간 ${m % 60}분 ${c}초` : m ? `${m}분 ${c}초` : `${c}초`; };
// the title and two records first, then the credits roll past, then back to the title
const ROLL_AT = 5, ROLL_V = 42;
function endCard(E) {
  const el = (tag, cls, ...kids) => { const x = document.createElement(tag); if (cls) x.className = cls; x.append(...kids); return x; };
  $('endTitle').textContent = E.gold ? '황금 바다 엔딩' : '노란 바다 엔딩';
  $('endStats').replaceChildren(...[['플레이 타임', stats.t], ['오줌 싼 시간', stats.pee]].map(([a, v]) => el('div', '', el('span', '', a), el('b', '', clock(v)))));
  // laid out like any other game's credits: job on the left, who did it on the right
  const jobs = (h, ...list) => el('section', '', el('h3', '', h), ...list.map(t => el('div', 'job', el('span', '', t), el('b', '', '나'))));
  const part = (h, ...lines) => el('section', '', el('h3', '', h), ...lines.map(t => el('p', '', t)));
  $('endRoll').replaceChildren(
    el('h2', '', '이 마을에서는...'),
    jobs('제작 총괄', '총괄 프로듀서', '디렉터'),
    jobs('기획', '게임 기획', '레벨 디자인', '시나리오', '대사'),
    jobs('프로그래밍', '메인 프로그래머', '물리 · 오줌 시뮬레이션', '주민 인공지능', '최적화'),
    jobs('아트', '아트 디렉터', '캐릭터 디자인', '3D 모델링', '배경 · 건축', '애니메이션', '이펙트', 'UI 디자인'),
    jobs('사운드', '사운드 디렉터', '작곡', '효과음', '오줌 소리'),
    jobs('시네마틱', '연출', '카메라', '편집'),
    jobs('품질 관리', 'QA 리드', '테스터'),
    jobs('마케팅', '홍보', '커뮤니티 매니저'),
    part('사용한 도구', 'Three.js', 'Blender', 'Black Han Sans · Jua'),
    part('스페셜 땡스', '이장님', '골든마을 주민 여러분', '그리고 플레이해 주신 당신'),
    el('h2', '', '플레이해 주셔서 감사합니다'),
    el('p', 'ps', '© 2026 나. All rights reserved.'),
    ...(E.gold ? [] : [el('p', 'ps', '황금싸기로 바다를 칠하면 다른 엔딩이 나와요')]));
  endEl.classList.add('card'); endEl.classList.remove('roll');
}
function rollCredits(E) {
  const box = $('endRoll').parentElement, H = box.clientHeight, t = E.t - ROLL_AT, on = t > 0 && t * ROLL_V < H + $('endRoll').offsetHeight;
  if (on !== E.rolling) { E.rolling = on; endEl.classList.toggle('roll', on); }
  if (on) $('endRoll').style.transform = `translateY(${(H - t * ROLL_V).toFixed(1)}px)`;
}
function endShot(i) {
  const E = ending; E.shot = i; E.t = 0;
  const c = END_SHOTS[i].cap(E.gold); endSub.textContent = c; endEl.classList.toggle('quiet', !c);
  for (const e of [endSub, $('endFlash')]) { e.classList.remove('go'); void e.offsetWidth; e.classList.add('go'); }
  END_SHOTS[i].enter?.(E);
}
function updateEnding(dt) {
  const E = ending; E.all += dt; E.t += dt; seaSayT = time;
  if (E.shot < 0) endShot(0); else if (E.t > END_SHOTS[E.shot].len) endShot(E.shot + 1);
  END_SHOTS[E.shot].tick?.(E.t, E, dt);
  if (RAINBOW.visible) { const k = clamp((E.shot === 3 ? E.t - 0.8 : 9) / 2.5, 0, 1); for (const m of RAINBOW.children) m.material.opacity = Math.max(m.material.opacity, k * 0.5); }
  // it rains confetti (gold bars, in the golden one)
  if (E.shot >= 3 && (E.rain -= dt) <= 0 && chunks.length < CHUNK_N) {
    E.rain = 0.07; const g = E.gold, k = rand(0.7, 1.1);
    chunks.push({ x: E.x + rand(-38, 38), y: rand(42, 60), z: rand(200, 268), vx: 0, vy: g ? -4 : 6, vz: 0, sx: (g ? 1.3 : 0.7) * k, sy: (g ? 0.45 : 0.14) * k, sz: (g ? 0.7 : 0.5) * k, rx: rand(0, 6), ry: rand(0, 6), rz: 0, w: rand(-7, 7), t: 0, life: 4.5, still: false, c: new THREE.Color(g ? pick([0xffc21a, 0xffd84d, 0xe8a010]) : pick([0xff5a7a, 0xffd23f, 0x4ad0ff, 0x7be07b, 0xc58bff, 0xffffff])) });
  }
}
function stagePose(n, dt) {
  const S = n.stage, c = n.c, p = c.root.position;
  p.set(S.x, groundAt(S.x, S.z) + (S.cheer ? Math.abs(Math.sin(time * 6 + S.ph)) * 1.3 : 0), S.z); c.root.rotation.y = 0;
  animChar(c, dt, 0, S.cheer);
  if (n === ending.chief && ending.shot === 2) { c.arms[0].rotation.set(-2.1, 0, 0.5); c.arms[1].rotation.set(-2.1, 0, -0.5); c.head.rotation.x = Math.sin(time * 14) * 0.05; c.head.material[4] = c.faceBlink; } else c.head.rotation.x = 0;
  S.talk -= dt; n.talking = S.talk > 0; n.el.style.display = n.talking ? '' : 'none';
}
function endingOver() {
  const E = ending; if (!E) return; ending = null;
  for (const n of E.cast) { const r = n.c.root; r.position.copy(n.stage.back); r.rotation.y = n.stage.rot; n.stage = null; n.talking = false; n.c.head.rotation.x = 0; n.el.style.display = 'none'; n.c.head.material[4] = n.c.faceOpen; }
  const v = E.prev; player.pos.copy(v.pos); player.face = v.face; player.vy = 0; yaw = v.yaw; pitch = v.pitch; giant.s = giant.to = v.to; scene.fog.near = v.near; scene.fog.far = v.far; curDist = 40;
  giantBtn.textContent = v.to > 1 ? '작아지기' : '거인 되기'; drops.length = 0; pee.last = null;
  RAINBOW.visible = false; for (const m of RAINBOW.children) m.material.opacity = 0;
  endEl.hidden = true; endEl.classList.remove('card', 'roll'); document.body.classList.remove('ending'); document.body.classList.add('playing');
  stopMenuMusic(); playGameMusic(); sayMe('엄... 이제 뭐 하고 놀지 줴줴이야', 3);
}
$('endSkip').addEventListener('click', () => { if (ending && !ending.card) endShot(END_SHOTS.length - 1); });
$('endGo').addEventListener('click', endingOver);
$('endNew').addEventListener('click', () => leaveGame());
const LAMP_C = [0xff3b30, 0xffcc00, 0x34c759], lampC = new THREE.Color();
function step(dt) {
  time += dt;
  // --- input ---
  let ix = input.x, iy = input.y, run = false;
  if (keys.size) {
    const k = c => keys.has(c);
    ix += (k('KeyD') || k('ArrowRight')) - (k('KeyA') || k('ArrowLeft'));
    iy += (k('KeyW') || k('ArrowUp')) - (k('KeyS') || k('ArrowDown'));
    run = k('ShiftLeft') || k('ShiftRight');
  }
  let mag = Math.hypot(ix, iy);
  if (mag > 1) { ix /= mag; iy /= mag; mag = 1; }
  if (mag > 0.92 && isTouch) run = true;
  updateGiant(dt);
  if (started && !ending) { stats.t += dt; if (pee.on) stats.pee += dt; }
  if (endWait > 0 && !ending && !giant.pop && !ride.on && (endWait -= dt) <= 0) startEnding(endGold);
  if (ending) updateEnding(dt);
  const big = isBig(), popping = !!giant.pop || !!ending;
  if (popping) { mag = 0; input.jump = false; }
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const mx = fx * iy + rx * ix, mz = fz * iy + rz * ix;
  const wading = !big && !!poolAt(player.pos.x, player.pos.z) && player.pos.y < -0.2;
  const target = mag * (run ? 18.5 : 11) * (wading ? 0.5 : 1) * giantK(0.25);
  player.speed += (target - player.speed) * Math.min(1, dt * 10);
  ride.cool -= dt;
  if (!ride.on && !big && !popping && ride.cool <= 0 && player.ground && player.pos.y > 11) {
    for (const r of [waterPark.rideA, waterPark.rideB]) if (Math.hypot(player.pos.x - r.at.x, player.pos.z - r.at.z) < 1.5) { startRide(r); break; }
  }
  if (ride.on) { updateRide(dt); input.jump = false; mag = 0; }
  if (mag > 0.05) {
    const want = Math.atan2(mx, mz);
    let d = want - player.face; d = Math.atan2(Math.sin(d), Math.cos(d));
    player.face += d * Math.min(1, dt * 12);
    const L = Math.hypot(mx, mz);
    player.pos.x += mx / L * player.speed * dt;
    player.pos.z += mz / L * player.speed * dt;
  }
  if (input.jump && player.ground) { player.vy = big ? 55 : wading ? 12 : 18.5; player.ground = false; giant.air = big; play(big ? 'whoosh' : 'jump', { vol: big ? 0.5 : 0.35, rate: big ? 0.5 : rand(0.95, 1.05) }); }
  input.jump = false;
  const prevY = player.pos.y;
  if (!ride.on && !popping) {
  player.vy -= 45 * dt; player.pos.y += player.vy * dt;
  const gy = playerGround(player.pos.x, player.pos.z, Math.max(prevY, player.pos.y));
  if (big && player.pos.y <= gy) {
    // a long leg: steps up onto a roof instead of snapping there
    const land = giant.air; giant.air = false;
    player.pos.y = gy - player.pos.y < 0.4 || land ? gy : player.pos.y + (gy - player.pos.y) * Math.min(1, dt * 12); player.vy = 0; player.ground = true;
    if (land) { stomp(true); if (shoreDist(player.pos.x, player.pos.z) > 4) waterSplash(player.pos.x, -0.5, player.pos.z, 4); }
  } else if (player.pos.y <= gy) { player.pos.y = gy; player.vy = 0; player.ground = true; }
  else if (player.ground && player.pos.y - gy < 0.35) player.pos.y = gy;
  else player.ground = false;
  if (!big) {
    // ceilings: jump and you bump your head instead of poking through
    let top = Infinity; const q = player.pos, R = houseRooms.find(r => q.x > r.x0 && q.x < r.x1 && q.z > r.z0 && q.z < r.z1);
    if (R) top = (R.bath ? BATH.ceil(q.x, q.z, prevY) : R.ceil) - 5.4;
    const K = BATH.kiln;
    if (K && q.y > BATH.up.y - 1) {
      // the clay dome: low towards the edge, so no hopping in the doorway or against the wall, and no jumping in from outside over the door
      const dx = q.x - K.x, dz = q.z - K.z, d = Math.hypot(dx, dz) || 1, lid = K.lid(d);
      if (d < K.R + 0.3) { if (!player.inK && q.y > lid + 0.5) { q.x = K.x + dx / d * (K.R + 0.3); q.z = K.z + dz / d * (K.R + 0.3); } else { player.inK = true; top = Math.min(top, lid); } } else player.inK = false;
    } else player.inK = false;
    if (q.y > top) { q.y = Math.max(gy, top); if (player.vy > 0) { if (player.vy > 6) play('thud1', { vol: 0.3, rate: 1.6 }); player.vy = 0; } if (q.y <= gy) player.ground = true; }
  }
  // thrown by a car or a blast
  if (player.kx || player.kz) {
    player.pos.x += player.kx * dt; player.pos.z += player.kz * dt;
    const k = Math.exp(-(player.ground ? 6 : 0.8) * dt); player.kx *= k; player.kz *= k;
    if (Math.hypot(player.kx, player.kz) < 0.1) player.kx = player.kz = 0;
  }
  // cars push the player (not a giant: it's the other way round)
  if (!big) for (const c of cars) {
    if (c.dead > 0) continue;
    const dx = player.pos.x - c.g.position.x, dz = player.pos.z - c.g.position.z, d = Math.hypot(dx, dz);
    if (d < 4.8 && d > 0.01 && player.pos.y < 4) { player.pos.x += dx / d * (4.8 - d); player.pos.z += dz / d * (4.8 - d); }
  }
  if (!big) for (const n of npcs) {
    const q = n.c.root.position, dx = player.pos.x - q.x, dz = player.pos.z - q.z, d = Math.hypot(dx, dz);
    if (d < 2 && d > 0.01 && Math.abs(q.y - player.pos.y) < 3) { player.pos.x += dx / d * (2 - d); player.pos.z += dz / d * (2 - d); }
  }
  }
  const hitEdge = ride.on || popping ? false : resolve(player.pos, big);
  // jumping into a pool: splash!
  { const pq = poolAt(player.pos.x, player.pos.z);
    if (pq && prevY > pq.water && player.pos.y <= pq.water) { waterSplash(player.pos.x, pq.water, player.pos.z, Math.min(2.2, 0.6 + Math.abs(player.vy) * 0.06 + (ride.landed ? 1 : 0))); ride.landed = false; if (pq.bath) sayMe(pick(TUB_LINES[pq.bath]), 2.4); else if (!waterPark.swam) { waterPark.swam = true; sayMe('요이 물 시원하다!!! 줴줴이야', 2.4); } }
  }
  edgeCool -= dt;
  const room = big || popping ? null : houseRooms.find(r => player.pos.x > r.x0 && player.pos.x < r.x1 && player.pos.z > r.z0 && player.pos.z < r.z1) || null;
  if (room && room !== inHouse) sayMe(room.bath ? pick(BATH_ENTER) : ENTER_LINES[enterN++ % ENTER_LINES.length]);
  inHouse = room;
  if (hitEdge && edgeCool < 0) { sayMe(EDGE_LINES[edgeN++ % EDGE_LINES.length]); edgeCool = 5; }
  P.root.position.copy(player.pos); P.root.rotation.y = player.face;
  { const h = giant.heat / HEAT_T, w = giant.s * (1 + h * h * (0.3 + Math.sin(time * 26) * 0.05)); P.root.scale.set(w, giant.s, w); } // swelling up with the heat
  updatePee(dt);
  updateEnemyPee(dt);
  updateFlowers(dt);
  updateFestival(dt);
  updateBath(dt);
  updateSuperItem(dt);
  animChar(P, big ? dt * 0.62 : dt, player.ground ? player.speed / giantK(0.25) : 0, !player.ground);
  if (ride.on && ride.phase === 1) { P.legs[0].rotation.set(-1.45, 0, 0.1); P.legs[1].rotation.set(-1.45, 0, -0.1); P.arms[0].rotation.set(0, 0, -2.6); P.arms[1].rotation.set(0, 0, 2.6); }
  updateWaterPark(dt);

  // --- NPCs ---
  for (const n of npcs) {
    if (n.stage) { stagePose(n, dt); continue; }
    const c = n.c, p = c.root.position;
    n.indoors = !!roomAt(p.x, p.z);
    n.hitCool = (n.hitCool || 0) - dt;
    if (n.d.fixed && !n.up && (n.freak > 0 || n.down > 0 || n.avenge)) {
      // hosed down: up off the mat (or out from behind the counter), and now they freak out / fight back like anyone else
      n.up = true; n.upGoal = n.upTo = null; c.root.rotation.order = 'XYZ'; c.root.rotation.set(0, n.d.face, 0); p.y = n.d.floorY;
    }
    if (n.d.fixed && n.up && !(n.freak > 0) && !(n.down > 0) && !(n.avenge && !n.avenge.over) && !(n.flee > 0)) {
      // calmed down: walk back to their spot and settle in again
      const hx = n.d.path[0][0], hz = n.d.path[0][1], dx = hx - p.x, dz = hz - p.z, dd = Math.hypot(dx, dz);
      p.y = n.d.floorY;
      if (dd < 0.4) { n.up = false; n.route = null; n.push = null; p.x = hx; p.z = hz; c.body.position.set(0, 0, 0); c.body.rotation.set(0, 0, 0); c.head.rotation.set(0, 0, 0); for (const l of c.legs) l.rotation.set(0, 0, 0); n.talking = true; n.talkT = 3; n.el.lastChild.textContent = pickFrom(BACK_TO_MAT, n.el.lastChild.textContent); }
      else {
        if (!n.upTo || (n.upWT = (n.upWT || 0) - dt) <= 0 || Math.hypot(n.upTo[0] - p.x, n.upTo[1] - p.z) < 0.3) { n.upTo = upWay(n, p, hx, hz); n.upWT = 0.25; }
        const [wx, wz] = n.upTo, ex = wx - p.x, ez = wz - p.z, el = Math.hypot(ex, ez) || 1;
        stepNPC(n, p, ex / el, ez / el, Math.min(el, 6 * dt));
        n.face = Math.atan2(ex, ez); let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df)); c.root.rotation.y += df * Math.min(1, dt * 8);
        animChar(c, dt, 6, false);
        if (n.talking && (n.talkT -= dt) < 0) n.talking = false;
        n.el.style.display = n.talking ? '' : 'none';
        continue;
      }
    }
    if (n.d.fixed && !n.up) {
      // stays put upstairs (napping on a mat, or behind the snack bar): just chats when you come close
      p.y = n.d.floorY + (n.d.lie ? 0.75 : 0);
      if (n.d.lie) { c.root.rotation.order = 'YXZ'; c.root.rotation.set(-Math.PI / 2, n.d.face, 0); }
      else c.root.rotation.y = n.d.face;
      const near = Math.hypot(player.pos.x - p.x, player.pos.z - p.z) < 7 && Math.abs(player.pos.y - n.d.floorY) < 3;
      if (near && !n.talking) { n.talking = true; n.el.lastChild.textContent = pickLine(n); }
      if (near) n.talkT = 2.5; else if (n.talking && (n.talkT -= dt) < 0) n.talking = false;
      animChar(c, dt, 0, false);
      n.el.style.display = n.talking ? '' : 'none';
      continue;
    }
    if (n.fly) {
      // sent flying by a car: tumble through the air, bounce once, then lie there
      const f = n.fly;
      f.vy -= 40 * dt; p.x += f.vx * dt; p.z += f.vz * dt; p.y += f.vy * dt;
      if (!f.free) resolveNPC(n, p); // (free: blown clean over the walls)
      c.body.rotation.x += f.spin * dt; c.root.rotation.y += f.yspin * dt;
      c.body.position.set(0, 2.5, 0);
      c.arms[0].rotation.set(Math.sin(time * 30) * 1.5, 0, -2.4); c.arms[1].rotation.set(Math.cos(time * 28) * 1.5, 0, 2.4);
      c.legs[0].rotation.x = Math.sin(time * 25) * 1.2; c.legs[1].rotation.x = -Math.sin(time * 25) * 1.2;
      c.head.material[4] = c.faceBlink;
      const gy = groundAt(p.x, p.z);
      if (p.y <= gy && f.vy < 0) {
        p.y = gy; f.free = false;
        if (!f.bounced && f.vy < -10) { f.bounced = true; f.vy = -f.vy * 0.3; f.vx *= 0.5; f.vz *= 0.5; play('thud2', { at: p, up: 0, vol: 0.6 }); }
        else {
          n.fly = null; c.body.rotation.set(0, 0, 0); c.body.position.set(0, 0, 0);
          for (const l of c.legs) l.rotation.set(0, 0, 0);
          if (c.belly) c.belly.scale.set(1.05, 0.95, 0.85);
          n.down = 1; n.fallP = 0.5; n.downT = 2.5; n.downTime = 0;
        }
      }
      n.talking = true; n.talkT = 1.5; n.el.style.display = '';
      continue;
    }
    if (n.push && (n.push.x || n.push.z)) {
      p.x += n.push.x * dt; p.z += n.push.z * dt; resolveNPC(n, p);
      const k = Math.exp(-3 * dt); n.push.x *= k; n.push.z *= k;
      if (Math.hypot(n.push.x, n.push.z) < 0.05) n.push.x = n.push.z = 0;
    }
    const dPlayer = Math.hypot(player.pos.x - p.x, player.pos.z - p.z);
    if (n.freak > 0) {
      // flail wildly while sprinting away from the player in a panicked zig-zag
      n.freak -= dt; n.ft += dt;
      n.hitAcc = Math.max(0, (n.hitAcc || 0) - dt * 0.4);
      const t = n.ft;
      // panic, but run somewhere sensible: follow an escape route, with a little zig-zag
      const sp = c.belly ? 10 : 12.5;
      const { rx, rz, rl } = fleeStep(n, p, sp, dt, Math.sin(t * 7 + (n.zigP ??= rand(0, 6))) * 0.6);
      const ty = Math.atan2(rx, rz) + Math.sin(t * 17) * 0.35;
      let df = ty - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
      c.root.rotation.y += df * Math.min(1, dt * 12);
      c.body.position.set(rand(-0.12, 0.12), Math.abs(Math.sin(t * 15)) * 0.9, rand(-0.12, 0.12));
      c.body.rotation.z = Math.sin(t * 23) * 0.3;
      c.body.rotation.x = 0.25 + Math.sin(t * 11) * 0.1;
      c.arms[0].rotation.set(Math.sin(t * 31) * 1.4, 0, -2.5 + Math.sin(t * 27) * 0.7);
      c.arms[1].rotation.set(Math.cos(t * 29) * 1.4, 0, 2.5 + Math.cos(t * 25) * 0.7);
      c.legs[0].rotation.x = Math.sin(t * 22) * 1.3; c.legs[1].rotation.x = -Math.sin(t * 22) * 1.3;
      if (c.butt) { const j = Math.sin(t * 44) * 0.12; c.butt.scale.set(1 - j * 0.5, 1 + j, 1 - j * 0.3); }
      c.head.rotation.set(Math.sin(t * 37) * 0.35, Math.sin(t * 41) * 0.45, 0);
      c.head.material[4] = Math.sin(t * 20) > 0 ? c.faceBlink : c.faceOpen;
      if (c.belly) {
        // belly-flop: face down, boing-boing along on his tummy
        const bo = Math.abs(Math.sin(t * 9)), squash = Math.max(0, 0.25 - bo) * 1.2;
        c.body.rotation.set(Math.PI / 2 - 0.15, 0, Math.sin(t * 9) * 0.15);
        c.body.position.set(0, 1.4 + bo * 1.6, 0);
        c.belly.scale.set(1.05 + squash, 0.95 + squash * 0.5, 0.85 - squash);
        c.arms[0].rotation.set(-2.6 + Math.sin(t * 18) * 0.5, 0, -0.4); c.arms[1].rotation.set(-2.6 - Math.sin(t * 18) * 0.5, 0, 0.4);
        c.legs[0].rotation.set(Math.sin(t * 20) * 0.7, 0, -0.2); c.legs[1].rotation.set(-Math.sin(t * 20) * 0.7, 0, 0.2);
        c.head.rotation.set(-0.6, Math.sin(t * 13) * 0.3, 0);
        if (bo > 0.97 && !n.boing) { n.boing = true; play('boing', { at: p, up: 1, vol: 0.32, rate: rand(0.9, 1.15) }); } else if (bo < 0.5) n.boing = false;
      }
      p.y = npcFloor(n, p.x, p.z);
      n.talking = true; n.talkT = 1.5; n.el.style.display = '';
      if (n.hitAcc > 1.2 || n.freak <= 0) {
        if (c.belly) { c.belly.scale.set(1.05, 0.95, 0.85); for (const l of c.legs) l.rotation.set(0, 0, 0); }
        const fall = n.hitAcc > 1.2;
        n.freak = 0; n.hitAcc = 0; c.body.position.set(0, 0, 0); c.body.rotation.set(0, 0, 0); c.head.rotation.set(0, 0, 0); c.head.material[4] = c.faceOpen;
        if (fall) {
          // hosed down for too long: they go over
          n.down = 1; n.fallP = 0; n.downT = 3; n.downTime = 0;
          n.el.lastChild.textContent = pickFrom(DOWN, n.el.lastChild.textContent);
        } else if (n.revenge) startAvenge(n);
        else { n.flee = 0.8; n.wait = 0; }
      }
      continue;
    }
    if (n.down > 0) {
      // topple backwards, lie there twitching, then get back up and run
      n.downTime += dt;
      if (n.downT > 0) {
        n.fallP = Math.min(1, n.fallP + dt * 3.2);
        if (n.fallP >= 1) n.downT -= dt;
      } else {
        n.fallP = Math.max(0, n.fallP - dt * 1.8);
      }
      const e = n.fallP, ease = e < 1 ? 1 - (1 - e) * (1 - e) : 1 + Math.sin(n.downTime * 9) * 0.015 * Math.max(0, 1.5 - n.downTime);
      c.body.rotation.x = -Math.PI / 2 * ease; // onto their back, face to the sky
      if (c.butt) { const j = n.downT > 0 && e >= 1 ? Math.sin(n.downTime * 18) * 0.06 : 0; c.butt.scale.set(1 - j * 0.5, 1 + j, 1 - j * 0.5); }
      c.body.position.set(0, (c.butt ? 1.15 : 0.6) * e, 0);
      c.arms[0].rotation.set(0, 0, -1.3 * e); c.arms[1].rotation.set(0, 0, 1.3 * e);
      const tw = n.downT > 0 && e >= 1 ? Math.sin(n.downTime * 22) * 0.25 : 0;
      c.legs[0].rotation.set(0.25 * e + tw, 0, -0.25 * e); c.legs[1].rotation.set(0.25 * e - tw, 0, 0.25 * e);
      c.head.material[4] = e >= 1 && n.downT > 0 ? c.faceBlink : c.faceOpen;
      p.y = npcFloor(n, p.x, p.z);
      n.talking = true; n.talkT = 1.5; n.el.style.display = '';
      if (n.downT <= 0 && n.fallP <= 0) {
        n.down = 0; c.body.rotation.x = 0; c.body.position.set(0, 0, 0);
        for (const l of c.legs) l.rotation.set(0, 0, 0);
        if (n.revenge || (n.avenge && !n.avenge.over)) startAvenge(n); else { n.flee = 1.8; n.wait = 0; }
      }
      continue;
    }
    if (n.avenge && !n.avenge.over) { updateAvenger(n, dt); continue; }
    if (n.d.peeFan && updateFan(n, p, dPlayer, dt)) continue;
    if (n.d.slider && updateSlider(n, p, dt)) continue;
    if (n.flee > 0) {
      n.flee -= dt;
      const { rx, rz } = fleeStep(n, p, 14, dt, 0);
      // keep running while the player is still close and the route isn't done
      if (n.flee <= 0 && dPlayer < 22 && n.route && n.ri < n.route.length) n.flee = 0.5;
      if (n.flee <= 0) { n.route = null; n.home = null; }
      n.face = Math.atan2(rx, rz); n.speed = 14;
      let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
      c.root.rotation.y += df * Math.min(1, dt * 10);
      p.y = npcFloor(n, p.x, p.z);
      animChar(c, dt, 14, false);
      continue;
    }
    if (dPlayer < 6) {
      if (!n.talking) { n.talking = true; n.el.lastChild.textContent = pickLine(n); talkSound(n); }
      n.talkT = 2.5;
    } else if (n.talking) { n.talkT -= dt; if (n.talkT < 0 || dPlayer > 14) n.talking = false; }
    if (pee.on && !n.reacted && dPlayer < 16) {
      n.reacted = true; n.talking = true; n.talkT = 3;
      n.el.lastChild.textContent = pickFrom(REACT, n.el.lastChild.textContent);
    }
    if (!pee.on) n.reacted = false;
    let spd = 0;
    if (n.talking && dPlayer < (pee.on ? 16 : 9)) {
      n.face = Math.atan2(player.pos.x - p.x, player.pos.z - p.z);
    } else if (n.wait > 0) {
      n.wait -= dt;
      if (n.d.dance) n.face = Math.atan2(FEST.x - p.x, FEST.z - 11 - p.z);   // face the stage
      else if (n.d.faceTo) n.face = Math.atan2(n.d.faceTo[0] - p.x, n.d.faceTo[1] - p.z);
      else if (n.d.vendor) n.face = Math.atan2(FEST.x - p.x, 0);            // face the customers
    }
    else {
      if (!n.patrol) buildPatrol(n);
      const pt = n.patrol[n.pi], tx = pt.x, tz = pt.z;
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      spd = n.d.fast ? 11 : n.d.yard ? 3.6 : n.d.swim || n.d.soak ? 2.6 : 5;
      // no headway for a while? plan a new way round, and after that give up on this spot and head for the next one
      n.wdT = (n.wdT || 0) + dt; n.squeeze = (n.squeeze || 0) - dt; // (squeeze: shoulder past whoever's in the way)
      if (n.wdT > 1) { const mv = n.wdX === undefined ? 9 : Math.hypot(p.x - n.wdX, p.z - n.wdZ); n.wdN = mv < spd * 0.25 ? (n.wdN || 0) + 1 : 0; n.wdX = p.x; n.wdZ = p.z; n.wdT = 0; if (n.wdN >= 1) n.squeeze = 1.6; if (n.wdN === 2) n.homeT = 0, n.home = true; if (n.wdN >= 4) { n.wdN = 0; n.pi = (n.pi + 1) % n.patrol.length; n.home = true; n.homeT = 0; } }
      if (n.nook && d > 0.5 && d < 7) { const s = Math.min(d, spd * dt); p.x += dx / d * s; p.z += dz / d * s; n.face = Math.atan2(dx, dz); n.home = null; } // paddling about in the tub (or climbing back in)
      else if (d < 0.5) { n.pi = (n.pi + 1) % n.patrol.length; n.wait = pt.wp && !n.d.fast ? (n.d.vendor || n.d.soak ? 1e9 : n.d.dance ? rand(5, 10) : rand(1, 3)) : 0; spd = pt.wp ? 0 : spd; n.home = null; }
      else if (n.home || !openWay(n, p, tx, tz, dt)) {
        // knocked off their route: find a way back around the houses instead of through them
        if (!n.home || n.homeT <= 0) { n.home = true; n.homeT = 6; n.route = findPath(p.x, p.z, tx, tz); n.ri = 0; }
        n.homeT -= dt;
        const st = followPath(n, p, spd, dt);
        if (st && st[2]) { const [ax, az] = avoidDir(n, p, st[0], st[1]); stepNPC(n, p, ax, az, st[2]); n.face = Math.atan2(ax, az); }
        else if (!st && n.route) { n.home = null; n.route = null; }
        else if (!st) { const s = Math.min(d, spd * dt); stepNPC(n, p, dx / d, dz / d, s); n.face = Math.atan2(dx, dz); }
      } else {
        const [ax, az] = avoidDir(n, p, dx / d, dz / d), s = Math.min(d, spd * dt);
        const moved = stepNPC(n, p, ax, az, s); n.face = Math.atan2(ax, az);
        // still wedged somewhere? plan a fresh way around
        n.slowT = moved < s * 0.35 ? (n.slowT || 0) + dt : 0;
        if (n.slowT > 0.6) { n.slowT = 0; n.home = true; n.homeT = 3; n.route = findPath(p.x, p.z, tx, tz); n.ri = 0; }
      }
    }
    n.speed += (spd - n.speed) * Math.min(1, dt * 8);
    let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
    c.root.rotation.y += df * Math.min(1, dt * 8);
    p.y = npcFloor(n, p.x, p.z);
    animChar(c, dt, n.speed, false);
    if (n.d.dance && n.wait > 0 && n.speed < 0.8) {
      // festival moves: arms up, bouncing, a little hip sway
      const ph = time * 7 + c.phase;
      c.arms[0].rotation.set(Math.sin(ph) * 0.3, 0, -2.5 + Math.sin(ph) * 0.45); c.arms[1].rotation.set(-Math.sin(ph) * 0.3, 0, 2.5 + Math.sin(ph + 1.3) * 0.45);
      c.body.position.y = Math.abs(Math.sin(ph)) * 0.45; c.body.rotation.y = Math.sin(ph * 0.5) * 0.35;
      c.legs[0].rotation.x = Math.max(0, Math.sin(ph)) * 0.5; c.legs[1].rotation.x = Math.max(0, -Math.sin(ph)) * 0.5;
    } else if (c.body.rotation.y) c.body.rotation.y = 0;
    n.el.style.display = n.talking ? '' : 'none';
  }
  // villagers don't walk through each other or through cars
  for (let i = 0; i < npcs.length; i++) {
    const a = npcs[i], pa = a.c.root.position;
    if (a.down > 0 || a.fly || a.d.fixed || a.stage) continue;
    for (let j = i + 1; j < npcs.length; j++) {
      const b = npcs[j], pb = b.c.root.position; if (b.down > 0 || b.fly || b.d.fixed || b.stage) continue;
      const dx = pb.x - pa.x, dz = pb.z - pa.z, d = Math.hypot(dx, dz);
      const D = a.squeeze > 0 || b.squeeze > 0 ? 1.2 : 2.4;
      if (d < D && d > 0.01) { const k = (D - d) / 2 / d; pa.x -= dx * k; pa.z -= dz * k; pb.x += dx * k; pb.z += dz * k; resolveNPC(a, pa); resolveNPC(b, pb); }
    }
  }

  // --- cars ---
  player.hitCool = (player.hitCool || 0) - dt;
  for (const c of cars) {
    if (c.dead > 0) {
      c.dead -= dt;
      if (c.dead <= 0) { c.s += c.p.total / 2; const sp = samplePath(c.p, c.s);
        // don't respawn inside another car (they'd flicker through each other): try again a moment later
        if (cars.some(o => o !== c && !(o.dead > 0) && Math.hypot(o.g.position.x - sp.x, o.g.position.z - sp.z) < 12)) { c.dead = 0.5; continue; }
        c.g.visible = true; c.v = 0; c.g.position.set(sp.x, 0, sp.z); c.g.rotation.y = Math.atan2(sp.dx, sp.dz); c.g.scale.setScalar(0.01); }
      continue;
    }
    if (c.kick) {
      // booted by the giant: tumbles through the air and blows up where it lands
      const K = c.kick, q = c.g.position;
      K.vy -= 40 * dt; q.x += K.vx * dt; q.y += K.vy * dt; q.z += K.vz * dt; c.g.rotation.x += K.sx * dt; c.g.rotation.z += K.sz * dt;
      if (q.y <= 0 && K.vy < 0) { q.y = 0; c.kick = null; c.g.rotation.x = c.g.rotation.z = 0; c.hx = q.x; c.hy = 5; c.hz = q.z; explodeCar(c); }
      continue;
    }
    if (isBig() && player.pos.y < 6 && (!giant.pop || giant.pop.landed) && (c.g.position.x - player.pos.x) ** 2 + (c.g.position.z - player.pos.z) ** 2 < 8 * 8) { kickCar(c); continue; }
    if (c.g.scale.x < 1) c.g.scale.setScalar(Math.min(1, c.g.scale.x + dt * 3));
    const cur = samplePath(c.p, c.s);
    const L = Math.hypot(cur.dx, cur.dz) || 1, dx = cur.dx / L, dz = cur.dz / L;
    let want = c.max;
    const check = (x, z, near) => {
      const vx = x - cur.x, vz = z - cur.z, along = vx * dx + vz * dz, lat = Math.abs(vx * dz - vz * dx);
      if (along > 0 && along < near && lat < 3.4) want = 0;
    };
    // they don't stop for people any more, only for the car in front
    for (const o of cars) if (o !== c && o.li === c.li && !(o.dead > 0)) check(o.g.position.x, o.g.position.z, 14);
    c.v += (want - c.v) * Math.min(1, dt * (want ? 1.5 : 5));
    c.s += c.v * dt;
    const nx = samplePath(c.p, c.s);
    c.g.position.set(nx.x, 0, nx.z);
    const ty = Math.atan2(nx.dx, nx.dz);
    let d = ty - c.g.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    c.g.rotation.y += d * Math.min(1, dt * 10);
    { const ch = c.g.drv.ch; ch.head.rotation.y = Math.sin(time * 0.7 + c.li * 2 + c.s * 0.01) * 0.35;
      ch.blinkT -= dt; if (ch.blinkT < 0) { ch.head.material[4] = ch.faceBlink; if (ch.blinkT < -0.12) { ch.head.material[4] = ch.faceOpen; ch.blinkT = rand(2, 5); } } }
    c.g.drv.head.getWorldPosition(tmpH); c.hx = tmpH.x; c.hy = tmpH.y; c.hz = tmpH.z;
    // hit points for the stream: head, shoulder and the hand hanging out of the window
    { const arm = c.g.drv.ch.arms[1]; arm.updateWorldMatrix(true, false);
      c.hit = c.hit || [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      c.hit[0].copy(tmpH); c.hit[1].set(0, 0, 0).applyMatrix4(arm.matrixWorld); c.hit[2].set(0, -1.7, 0).applyMatrix4(arm.matrixWorld); }
    // run people over
    if (c.v > 6) {
      const fx = Math.sin(c.g.rotation.y), fz = Math.cos(c.g.rotation.y);
      const hits = (x, z, r) => { const dx = x - nx.x, dz = z - nx.z, al = dx * fx + dz * fz, lat = dx * fz - dz * fx; return Math.abs(al) < 3.5 * CAR_S + r && Math.abs(lat) < 1.8 * CAR_S + r ? lat : null; };
      for (const n of npcs) {
        const q = n.c.root.position;
        if (n.fly || n.hitCool > 0 || q.y > 2) continue;
        const lat = hits(q.x, q.z, 0.8);
        if (lat === null) continue;
        launch(n, fx * c.v * 0.8 + fz * Math.sign(lat || 1) * 6, 13 + c.v * 0.3, fz * c.v * 0.8 - fx * Math.sign(lat || 1) * 6);
        n.el.lastChild.textContent = pickFrom(HIT, n.el.lastChild.textContent);
        play('bump', { at: q, up: 1, vol: 0.75, near: 14 });
      }
      if (started && !isBig() && player.pos.y < 2 && !(player.hitCool > 0)) {
        const lat = hits(player.pos.x, player.pos.z, 0.6);
        if (lat !== null) {
          player.hitCool = 1; player.vy = 7; player.ground = false;
          player.kx = fx * c.v * 0.25 + fz * Math.sign(lat || 1) * 3; player.kz = fz * c.v * 0.25 - fx * Math.sign(lat || 1) * 3;
          sayMe('아야!!! 사람을 왜 쳐!!! 줴줴이야'); play('bump', { vol: 0.6 }); play('yelM2', { vol: 0.45, delay: 0.05, voice: true }); shake = Math.max(shake, 0.15);
        }
      }
    }
  }
  updateFx(dt);

  // --- world details ---
  for (const cl of clouds) { cl.position.x += dt * 2.5; if (cl.position.x > 280) cl.position.x = -280; }
  if (sea.mat) sea.mat.uniforms.uT.value = time;
  sea.foam.material.opacity = 0.45 + Math.sin(time * 1.3) * 0.2; sea.foam.scale.setScalar(1 + Math.sin(time * 1.3) * 0.004);
  sea.boat.position.y = -0.4 + Math.sin(time * 1.6) * 0.18; sea.boat.rotation.z = Math.sin(time * 1.1) * 0.05; sea.boat.rotation.x = Math.sin(time * 1.4) * 0.03;
  fountainWater[0].scale.y = 1 + Math.sin(time * 6) * 0.08;
  // the basin turns yellow where it is hit and mixes; the jet is pumped up from the basin, so it follows a moment later
  dyeTimeU.value = time;
  if (!fountain.gone) updateDye(fountain.dye, fountain.stain, dt);
  if (fountain.dye.base.value - (fountain.jet || 0) > 0.0005) {
    const k = fountain.jet = (fountain.jet || 0) + (fountain.dye.base.value - (fountain.jet || 0)) * (1 - Math.exp(-dt / 1.2));
    fountain.spout.material.color.setHex(0xbfe6ff).lerp(FOUNT_Y2, k);
    fountain.spout.material.emissive.setHex(0x335577).lerp(FOUNT_YE, k);
  }
  for (const t of trafficLights) {
    const ph = (time + t.off) % 10, on = ph < 4.2 ? 2 : ph < 5 ? 1 : 0;
    if (on === t.on) continue; t.on = on;
    for (let i = 0; i < 3; i++) lamps.setColorAt(t.i0 + i, lampC.setHex(i === on ? LAMP_C[i] : 0x333333));
    lamps.instanceColor.needsUpdate = true;
  }

  // --- camera ---
  const fpNow = fp && started && !giant.pop && !ending;
  P.root.visible = started && !fpNow;
  camera.fov = fpNow ? 75 : (innerWidth / innerHeight < 1.3 ? 65 : 55); camera.updateProjectionMatrix();
  if (!started) menuCam(dt);
  else if (ending) { const S = END_SHOTS[ending.shot]; S.cam(Math.min(1, ending.t / S.len), ending.t, ending); camera.lookAt(menuFocus); }
  else if (giant.pop) {
    // a street-level shot of the bathhouse: up through the roof and down in front of you
    const k = Math.min(1, giant.pop.t / 2.3);
    camera.position.set(BATH.x + 34, 15 + k * 7, BATH.z + 104);
    camTarget.set(player.pos.x, player.pos.y * 0.75 + 2.6 * giant.s, player.pos.z);
    if (giant.pop.t <= 0.05) menuFocus.copy(camTarget); else menuFocus.lerp(camTarget, Math.min(1, dt * 9));
    camera.lookAt(menuFocus);
  }
  else if (fpNow) {
    const cp = Math.cos(pitch);
    camera.position.set(player.pos.x, player.pos.y + (4.75 + P.body.position.y * 0.7) * giant.s, player.pos.z);
    tmpV.set(-Math.sin(yaw) * cp, -Math.sin(pitch), -Math.cos(yaw) * cp).add(camera.position);
    camera.lookAt(tmpV);
    player.face = yaw + Math.PI; P.root.rotation.y = player.face;
  } else {
  camTarget.set(player.pos.x, player.pos.y + 4.4 * giant.s, player.pos.z);
  const cp = Math.cos(pitch);
  tmpV.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
  ray.set(camTarget, tmpV); ray.far = camDist;
  const hits = big ? [] : ray.intersectObjects(camBlockers, false); // a giant's camera is up above the roofs
  const want = hits.length ? Math.max(0.8, hits[0].distance - 0.5) : camDist * giantK(0.6);
  curDist += (want - curDist) * Math.min(1, dt * (want < curDist ? 20 : 4));
  camera.position.copy(camTarget).addScaledVector(tmpV, curDist);
  if (camera.position.y < 0.6) camera.position.y = 0.6;
  camera.lookAt(camTarget);
  }
  if (shake > 0) { shake = Math.max(0, shake - dt * 1.6); camera.position.x += rand(-1, 1) * shake; camera.position.y += rand(-1, 1) * shake; camera.position.z += rand(-1, 1) * shake; }
  scene.userData.sky.position.copy(camera.position);
  const sunAt = ending ? camTarget.set(ending.x, 0, ending.shot < 3 ? 206 : 250) : started ? player.pos : menuFocus;
  // move the shadow window in whole texels, so shadow edges don't crawl while walking
  { const tx = SC * 2 / sun.shadow.mapSize.x, a = Math.round(sunAt.dot(SUN_R) / tx) * tx, b = Math.round(sunAt.dot(SUN_U) / tx) * tx;
    sun.target.position.copy(SUN_R).multiplyScalar(a).addScaledVector(SUN_U, b).addScaledVector(SUN_D, sunAt.dot(SUN_D));
    sun.position.copy(sun.target.position).add(SUN_OFF); }

  // --- bubbles ---
  const W = innerWidth, H = innerHeight;
  const place = (el, x, y, z) => {
    tmpV.set(x, y, z).project(camera);
    if (tmpV.z > 1) { el.style.visibility = 'hidden'; return; }
    el.style.visibility = '';
    el.style.transform = `translate(${clamp((tmpV.x * 0.5 + 0.5) * W, 160, W - 160)}px,${clamp((-tmpV.y * 0.5 + 0.5) * H, 120, H - 40)}px) translate(-50%,-100%)`;
  };
  // villagers' bubbles sit right on top of their heads; nearest first, and one that would cover
  // a nearer one is left out rather than moved off its head
  const cand = [];
  for (const n of npcs) {
    if (!n.talking || (ending && !n.stage)) { if (n.el.style.visibility !== 'hidden') n.el.style.visibility = 'hidden'; continue; }
    const p = n.c.root.position;
    // inside the bathhouse you can't see who's chatting outside or on the other floor (and vice versa)
    const U = BATH.up, inB = q => !(q === player.pos && isBig()) && q.x > U.x0 && q.x < U.x1 && q.z > U.z0 && q.z < U.z1;
    if (inB(p) !== inB(player.pos) || !isBig() && (p.y > 8) !== (player.pos.y > 8) && (inB(p) || inB(player.pos))) { n.el.style.visibility = 'hidden'; continue; }
    const lying = (n.d.lie && !n.up) || (n.down > 0 && n.fallP > 0.5);
    tmpV.set(p.x, p.y + (lying ? 2.6 : 5.9), p.z).project(camera);
    if (tmpV.z > 1 || Math.abs(tmpV.x) > 1.1 || Math.abs(tmpV.y) > 1.05) { n.el.style.visibility = 'hidden'; continue; }
    cand.push({ el: n.el, x: (tmpV.x * 0.5 + 0.5) * W, y: ending && ending.shot === 2 ? H * 0.87 : (-tmpV.y * 0.5 + 0.5) * H, d: (p.x - camera.position.x) ** 2 + (p.z - camera.position.z) ** 2 });
  }
  cand.sort((a, b) => a.d - b.d);
  const taken = [];
  meBubbleT -= dt;
  meBubble.style.display = meBubbleT > 0 ? '' : 'none';
  if (meBubbleT > 0) {
    // my own lines: always bottom centre, like subtitles
    const by = H - Math.max(48, H * 0.07);
    meBubble.style.visibility = ''; meBubble.style.transform = `translate(${W / 2}px,${by}px) translate(-50%,-100%)`;
    const key = meBubble.lastChild.textContent + '|' + W;
    if (meBubble.sizeKey !== key || !meBubble.sizeW) { meBubble.sizeKey = key; meBubble.sizeW = meBubble.offsetWidth; meBubble.sizeH = meBubble.offsetHeight; }
    const w = meBubble.sizeW, h = meBubble.sizeH; taken.push([W / 2 - w / 2, by - h, W / 2 + w / 2, by]);
  }
  for (const c of cand) {
    // reading sizes makes the browser redo its layout, so only when the bubble actually changed
    const el = c.el, key = el.lastChild.textContent + '|' + el.className + '|' + W;
    if (el.sizeKey !== key || !el.sizeW) { el.sizeKey = key; el.sizeW = el.offsetWidth; el.sizeH = el.offsetHeight; }
    c.w = el.sizeW || 200; c.h = el.sizeH || 40;
  }
  let shown = 0;
  for (const c of cand) {
    const y = c.y, r = [c.x - c.w / 2, y - c.h, c.x + c.w / 2, y];
    const ok = !taken.find(t => r[0] < t[2] - 4 && r[2] > t[0] + 4 && r[1] < t[3] - 2 && r[3] > t[1] + 2);
    if (ok) taken.push(r);
    if (!ok || shown >= 6) { c.el.style.visibility = 'hidden'; continue; }
    shown++;
    c.el.style.visibility = '';
    c.el.style.transform = `translate(${c.x}px,${y}px) translate(-50%,-100%)`;
  }
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) toast.classList.remove('on'); }
}

// hide villagers, drivers and their shadows when they're too far to matter; hidden ones don't need their limbs placed either
{
  const place = THREE.Object3D.prototype.updateMatrixWorld;
  const lazy = o => { o.updateMatrixWorld = function (force) { if (this.visible) place.call(this, force); }; };
  for (const n of npcs) lazy(n.c.root);
  for (const c of cars) lazy(c.g);
}
const FAR2 = 135 * 135, DETAIL = 120;
function cullFar() {
  const cx = camera.position.x, cz = camera.position.z;
  const far2 = isBig() || giant.pop ? 230 * 230 : FAR2; // from up there you see a lot further
  for (const d of detailCells) d.m.visible = Math.hypot(d.x - cx, d.z - cz) - d.r < DETAIL;
  // inside the bathhouse: can't be seen from down the street
  const F = BATH.fp, near = camera.position.y > 14 || (cx > F.x0 - 40 && cx < F.x1 + 40 && cz > F.z0 - 40 && cz < F.z1 + 40);
  if (near !== BATH.near) { BATH.near = near; for (const m of BATH.inner) m.visible = near; }
  for (const n of npcs) {
    const p = n.c.root.position, d2 = (p.x - cx) ** 2 + (p.z - cz) ** 2;
    n.c.root.visible = d2 < far2;
  }
  for (const c of cars) {
    const p = c.g.position, d2 = (p.x - cx) ** 2 + (p.z - cz) ** 2;
    c.g.visible = c.dead <= 0 && d2 < far2 * 1.4;
  }
}
// adaptive resolution: drop render scale when frames run slow, raise it back when there's headroom
const DPR_MAX = Math.min(devicePixelRatio, isTouch ? 1.6 : 2), DPR_MIN = Math.min(DPR_MAX, isTouch ? 0.9 : 1);
let dpr = DPR_MAX, qT = 0, qN = 0, qAcc = 0, qCool = 2000;
function adaptQuality(now) {
  const ft = now - (adaptQuality.prev || now); adaptQuality.prev = now;
  if (ft <= 0 || ft > 250 || document.hidden) return; // tab switches etc.
  qAcc += ft; qN++;
  if (qAcc < 1000) return;
  const avg = qAcc / qN; qAcc = 0; qN = 0;
  if (qCool > 0) { qCool -= 1000; return; }
  let nd = dpr;
  if (avg > 21) nd = Math.max(DPR_MIN, dpr - (avg > 30 ? 0.25 : 0.12));
  else if (avg < 14.5) nd = Math.min(dprCap(), dpr + 0.08);
  if (nd > dprCap()) nd = dprCap();
  if (Math.abs(nd - dpr) > 0.01) { dpr = nd; renderer.setPixelRatio(dpr); renderer.setSize(innerWidth, innerHeight, false); qCool = 1000; }
}
let shadowTick = false;
function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now;
  if (!started) step(dt); // the menu films the live town
  else if (!paused) { step(dt); updateSfx(dt); }
  cullFar();
  if (shadowTick = !shadowTick) renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, camera);
  adaptQuality(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---------- settings (top-right gear) and in-game exit ----------
function dprCap() { return opts.gfx === 'lo' ? Math.min(DPR_MAX, 1) : DPR_MAX; }
function applyVol() {
  if (outVol) outVol.gain.value = (opts.sfx / 100) ** 1.5;
  const m = (opts.mus / 100) ** 1.5;
  menuMusic.volume = Math.min(1, m * 0.9); gameMusic.volume = Math.min(1, m * 0.5);
  menuMusic.muted = gameMusic.muted = !m; // iPhones ignore .volume, but they do mute
}
function applyGfx() {
  sun.castShadow = opts.gfx !== 'lo';
  const c = dprCap(); if (Math.abs(dpr - c) > 0.01 && (dpr > c || opts.gfx !== 'lo')) { dpr = c; renderer.setPixelRatio(dpr); renderer.setSize(innerWidth, innerHeight, false); }
}
function syncSet() {
  $('sMus').value = opts.mus; $('oMus').textContent = opts.mus || '끔';
  $('sSfx').value = opts.sfx; $('oSfx').textContent = opts.sfx || '끔';
  $('sSens').value = Math.round(opts.sens * 100); $('oSens').textContent = opts.sens.toFixed(1);
  for (const b of $('sGfx').children) b.classList.toggle('sel', b.dataset.v === opts.gfx);
  for (const b of $('sView').children) b.classList.toggle('sel', b.dataset.v === opts.view);
}
const setPanel = $('set'), askPanel = $('ask');
const updatePause = () => { paused = started && (setPanel.classList.contains('on') || askPanel.classList.contains('on')); if (loopBus) loopBus.gain.setTargetAtTime(paused ? 0 : 1, ac.currentTime, 0.05); }; // engines, surf and panting hold their breath with the game
const openSet = on => { setPanel.classList.toggle('on', on); if (on) { syncSet(); stopMove(); } updatePause(); };
const openAsk = on => { askPanel.classList.toggle('on', on); if (on) stopMove(); updatePause(); };
function stopMove() { keys.clear(); joyId = lookId = null; joy.style.display = 'none'; input.x = input.y = 0; }
tap($('gear'), () => openSet(!setPanel.classList.contains('on')));
$('setClose').addEventListener('click', () => openSet(false));
setPanel.addEventListener('pointerdown', e => { if (e.target === setPanel) openSet(false); });
for (const [id, k] of [['sMus', 'mus'], ['sSfx', 'sfx']]) $(id).addEventListener('input', e => { opts[k] = +e.target.value; applyVol(); syncSet(); saveOpts(); });
$('sSfx').addEventListener('change', () => play('yoM', { vol: 0.5 })); // hear how loud that is
$('sSens').addEventListener('input', e => { opts.sens = e.target.value / 100; syncSet(); saveOpts(); });
$('sGfx').addEventListener('click', e => { const v = e.target.dataset?.v; if (!v) return; opts.gfx = v; applyGfx(); syncSet(); saveOpts(); });
$('sView').addEventListener('click', e => { const v = e.target.dataset?.v; if (v) setView(v === '1'); });
$('setExit').addEventListener('click', () => { openSet(false); openAsk(true); });
$('askNo').addEventListener('click', () => openAsk(false));
function leaveGame() {
  // leaving resets everything: back to a fresh town on the main menu
  openAsk(false); openSet(false);
  if (input.pee) togglePee();
  try { ac?.close(); } catch (_) {}
  const reload = () => location.reload();
  if (document.fullscreenElement) document.exitFullscreen().then(reload, reload); else reload();
}
$('askYes').addEventListener('click', leaveGame);
// switching away from the game (another app, another tab) pauses the sound with it
document.addEventListener('visibilitychange', () => {
  if (!ac) return;
  if (document.hidden) ac.suspend?.().catch(() => {}); else if (started) ac.resume?.().catch(() => {});
});
addEventListener('keydown', e => { if (e.target.closest?.('input,textarea')) return; if (e.code === 'Escape') { if (askPanel.classList.contains('on')) openAsk(false); else openSet(!setPanel.classList.contains('on')); } });
applyGfx(); syncSet(); if (opts.view === '3') setView(false);

$('loading').textContent = '준비 완료!'; $('loading').classList.add('done');
// main menu: how-to panel and a villager who keeps chatting
const howPanel = $('how');
$('howBtn').addEventListener('click', () => howPanel.classList.add('on'));
$('howClose').addEventListener('click', () => howPanel.classList.remove('on'));
howPanel.addEventListener('pointerdown', e => { if (e.target === howPanel) howPanel.classList.remove('on'); });
try { localStorage.removeItem('golden-caps'); } catch (_) {}
// reel-style menu: the comments sheet
{
  const C = [
    ['golden.mayor_official', '마을 정보', '1분', 0],
    ['glasses_ajussi.zip', '마을 정보', '4분', 1],
    ['gamsung__0412', '이마을에서는 <이부분 진짜 감동', '7분', 4812],
    ['flower.shop.boss', '마을 정보', '12분', 0],
    ['auntie_bboong', '마을 정보', '18분', 0],
    ['slide_unnie.07', '마을 정보', '25분', 1],
    ['edit.addict_x', "형님😭🙏 궁금한 게 있는데, 이번엔 왜 '티키 펑크(Tiki Phonk)'를 안 쓰셨어요? 🗿 솔직히 티키 펑크를 썼으면 전체적인 분위기랑 완벽하게 어우러져서 훨씬 더 에너지가 넘치는 편집물이 됐을 것 같아요 ⚡🔥 베이스랑 카우벨, 그리고 전반적인 분위기가 진짜 끝내줬을 텐데 말이죠 🎧💥 이런 스타일을 기대하고 있었거든요. 티키 펑크를 쓰면 영상이 훨씬 매끄러우면서도 강렬해지고, 보는 맛이 훨씬 살아나니까요 👌💯 물론 지금 편집도 아주 깔끔하고 좋았어요 🍷 하지만 티키 펑크를 썼다면 차원이 다른 결과물이 나왔을 거예요 🧨 왜곡된 비트가 화면 전환이랑 딱 맞아떨어질 때의 그 느낌은 정말 대체 불가능하죠 😭 화면이 번쩍이거나 줌인될 때, 그리고 움직임 하나하나가 훨씬 더 강렬하게 다가왔을 거예요 🕳️ 음악이 편집물에 일종의 '아우라'를 불어넣어 주는 셈이죠 👁️🗿 비트가 터지는 순간, 모든 게 갑자기 영화 같으면서도 위험한 분위기로 바뀌거든요 😈⚔️ 형님 편집 스타일 자체가 티키 펑크랑 정말 찰떡이에요 🤝 속도감, 화면 전환, 효과까지—모든 요소가 그런 공격적인 에너지를 갈구하고 있달까요 🔥 영상이 전환되는 타이밍에 딱 맞춰 베이스가 터진다고 상상해 보세요 💥", '33분', 2977],
    ['fest.alba_', '마을 정보', '47분', 0],
    ['deli.kim_rider', '마을 정보', '1시간', 1],
    ['hiking_ajussi99', '마을 정보', '2시간', 0],
    ['mayor.secretary_', '마을 정보', '5시간', 0],
  ];
  // instagram-ish profile pics: a little blocky villager head on a gradient, some with a story ring
  const AV = {
    'golden.mayor_official': ['#ffd86b', '#f29d38', '#f1c9a0', '#cfcfcf', 'bald', 0, 1, 1],
    'glasses_ajussi.zip': ['#8ec5ff', '#4b74e0', '#f1c9a0', '#3a2a1e', 'short', 1, 0, 0],
    'gamsung__0412': ['#ffb3d1', '#b36bff', '#ffe0c7', '#1d1d24', 'long', 0, 1, 0],
    'flower.shop.boss': ['#b8f0a8', '#3fb36b', '#f6d3b3', '#7a4a2a', 'bun', 0, 0, 0],
    'auntie_bboong': ['#ffc0cb', '#ff6f91', '#f1c9a0', '#5a2e1e', 'perm', 0, 1, 0],
    'slide_unnie.07': ['#9ff0ff', '#3fa8ff', '#ffe0c7', '#e8b04a', 'long', 0, 0, 0],
    'edit.addict_x': ['#2b2b38', '#6b5bff', '#e8c09a', '#111111', 'cap', 0, 1, 0],
    'fest.alba_': ['#ffe27a', '#ff8a3d', '#ffe0c7', '#c0392b', 'short', 0, 0, 0],
    'deli.kim_rider': ['#c9c9c9', '#6b7280', '#e8c09a', '#222', 'helmet', 0, 0, 0],
    'hiking_ajussi99': ['#ffcf8a', '#e2683c', '#d9a77e', '#555', 'cap', 1, 0, 0],
    'mayor.secretary_': ['#d9d2ff', '#7c6cf0', '#ffe0c7', '#2a2a2a', 'bob', 1, 0, 0],
    'golden.player': ['#ffe27a', '#f2b705', '#f1c9a0', '#2a1a10', 'short', 0, 1, 0],
  };
  const avatar = h => {
    const [g1, g2, skin, hair, style, glasses, ring, badge] = AV[h] || AV['golden.player'];
    const id = 'g' + h.replace(/\W/g, '');
    const hairs = {
      short: `<rect x="11" y="9" width="18" height="6" rx="1" fill="${hair}"/>`,
      long: `<rect x="10" y="9" width="20" height="6" rx="2" fill="${hair}"/><rect x="9" y="12" width="4" height="16" fill="${hair}"/><rect x="27" y="12" width="4" height="16" fill="${hair}"/>`,
      bun: `<rect x="11" y="9" width="18" height="5" fill="${hair}"/><circle cx="20" cy="7.5" r="3.5" fill="${hair}"/>`,
      perm: `<circle cx="13" cy="11" r="4" fill="${hair}"/><circle cx="20" cy="9" r="4.5" fill="${hair}"/><circle cx="27" cy="11" r="4" fill="${hair}"/>`,
      cap: `<rect x="10" y="8" width="20" height="6" rx="2" fill="${hair}"/><rect x="24" y="12" width="9" height="2.5" rx="1" fill="${hair}"/>`,
      helmet: `<path d="M9 16 Q20 2 31 16 Z" fill="${hair}"/>`,
      bob: `<rect x="10" y="9" width="20" height="6" rx="2" fill="${hair}"/><rect x="9.5" y="12" width="3.5" height="10" fill="${hair}"/><rect x="27" y="12" width="3.5" height="10" fill="${hair}"/>`,
      bald: `<rect x="11" y="13" width="3" height="5" fill="${hair}"/><rect x="26" y="13" width="3" height="5" fill="${hair}"/>`,
    };
    const svg = `<svg viewBox="0 0 40 40"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${g1}"/><stop offset="1" stop-color="${g2}"/></linearGradient></defs>`
      + `<circle cx="20" cy="20" r="20" fill="url(#${id})"/><rect x="13" y="29" width="14" height="11" fill="${g2}" opacity=".9"/>`
      + `<rect x="11" y="11" width="18" height="18" rx="2" fill="${skin}"/>` + (hairs[style] || '')
      + `<rect x="15" y="18" width="2.4" height="3.2" rx="1" fill="#1d2433"/><rect x="22.6" y="18" width="2.4" height="3.2" rx="1" fill="#1d2433"/>`
      + (glasses ? `<rect x="13.6" y="16.8" width="5.2" height="5" rx="1" fill="none" stroke="#1d2433" stroke-width="1"/><rect x="21.2" y="16.8" width="5.2" height="5" rx="1" fill="none" stroke="#1d2433" stroke-width="1"/><path d="M18.8 19h2.4" stroke="#1d2433" stroke-width="1"/>` : '')
      + `<path d="M17 25 q3 2 6 0" fill="none" stroke="#1d2433" stroke-width="1.2" stroke-linecap="round"/></svg>`;
    return `<span class="av${ring ? ' ring' : ''}">${svg}</span>`;
  };
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const BADGE = '<svg class="vf" viewBox="0 0 24 24"><path d="M12 1l2.6 2.2 3.4-.3.9 3.3 3 1.6-1.3 3.2 1.3 3.2-3 1.6-.9 3.3-3.4-.3L12 23l-2.6-2.2-3.4.3-.9-3.3-3-1.6L3.4 13 2.1 9.8l3-1.6.9-3.3 3.4.3z" fill="#3897f0"/><path d="M7.5 12.3l3 3 6-6.3" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // a comment row; `key` names the thread it belongs to (replies hang under their parent)
  const row = (n, t, w, l, key, reply, mid) => `<div class="c${reply ? ' rp' : ''}${mid ? ' mine' : ''}" data-key="${key}" data-who="${esc(n)}"${mid ? ` data-mid="${mid}"` : ''}>${avatar(n)}<div class="tx"><small><b>${esc(n)}</b>${AV[n]?.[7] ? BADGE : ''} <span>${w}</span></small>${esc(t)}<em class="rpBtn">답글 달기</em></div><span class="lk" data-n="${l}"><i>♥</i>${l.toLocaleString()}</span></div>`;
  // my comments and replies: { id, t, to } (to = the thread key it replies to); older saves were plain strings
  let mine = [];
  try { mine = JSON.parse(localStorage.getItem('golden-cmts') || '[]').map((x, i) => typeof x === 'string' ? { id: 'm' + i, t: x } : x); } catch (_) {}
  let replyTo = null, editing = null;
  const save = () => { try { localStorage.setItem('golden-cmts', JSON.stringify(mine)); } catch (_) {} };
  const setReply = (key, who) => {
    replyTo = key ? { key, who } : null;
    if (replyTo) editing = null;
    $('cReply').classList.toggle('on', !!replyTo);
    $('cReplyTxt').innerHTML = who ? `<b>@${esc(who)}</b>님에게 답글 남기는 중` : '';
    $('cInput').placeholder = who ? `@${who}님에게 답글 달기...` : '댓글 달기...';
  };
  // editing one of my comments: the input holds its text and 게시 saves it in place
  const setEdit = m => {
    if (m) setReply(null);
    editing = m || null;
    $('cReply').classList.toggle('on', !!editing);
    if (editing) { $('cReplyTxt').innerHTML = '<b>댓글 수정 중</b>'; $('cInput').value = editing.t; $('cInput').placeholder = '댓글 수정...'; $('cSend').textContent = '저장'; }
    else { $('cInput').value = ''; $('cInput').placeholder = '댓글 달기...'; $('cSend').textContent = '게시'; }
  };
  const when = m => '방금' + (m.e ? ' · 수정됨' : '');
  const draw = () => {
    const replies = key => mine.filter(m => m.to === key).map(m => row('golden.player', m.t, when(m), 0, key, true, m.id)).join('');
    const tops = mine.filter(m => !m.to).reverse().map(m => row('golden.player', m.t, when(m), 0, m.id, false, m.id) + replies(m.id)).join('');
    $('cList').innerHTML = tops + C.map(([n, t, w, l], i) => row(n, t, w, l, 'c' + i) + replies('c' + i)).join('');
    const total = (C.length + mine.length).toLocaleString(); // exactly the comments you can see, replies included
    $('cCount').textContent = total; $('mCmtN').textContent = total;
  };
  draw();
  const post = () => {
    const inp = $('cInput'), t = inp.value.trim().slice(0, 200); if (!t) return;
    if (editing) {
      const m = mine.find(x => x.id === editing.id);
      if (m && m.t !== t) { m.t = t; m.e = 1; save(); }
      const id = editing.id; setEdit(null); draw();
      $('cList').querySelector(`.c[data-mid="${id}"]`)?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const m = { id: 'm' + Date.now().toString(36), t };
    if (replyTo) m.to = replyTo.key;
    mine.push(m); if (mine.length > 60) mine.shift();
    save();
    inp.value = ''; const wasReply = replyTo; setReply(null); draw();
    if (wasReply) { const el = [...$('cList').querySelectorAll(`.c[data-key="${wasReply.key}"]`)].pop(); el?.scrollIntoView({ block: 'nearest' }); }
    else $('cList').scrollTop = 0;
  };
  // long-press one of my own comments → 수정 / 삭제
  const list = $('cList'), act = $('cAct');
  let lpT = 0, lpX = 0, lpY = 0, lpEl = null, lpFired = false, actId = null, actHold = false, actGuard = 0;
  // lifting the finger that opened the menu fires a click on whatever is under it: swallow that one
  addEventListener('pointerup', () => { if (actHold) { actHold = false; actGuard = performance.now() + 350; } }, true);
  const lpCancel = () => { clearTimeout(lpT); lpEl?.classList.remove('press'); lpEl = null; };
  list.addEventListener('pointerdown', e => {
    const c = e.target.closest('.c.mine'); lpFired = false; if (!c || e.button > 0) return;
    lpCancel(); lpEl = c; lpX = e.clientX; lpY = e.clientY; c.classList.add('press');
    lpT = setTimeout(() => {
      lpFired = true; actId = c.dataset.mid; lpCancel();
      navigator.vibrate?.(15);
      act.classList.add('on'); actHold = true;
    }, 480);
  });
  list.addEventListener('pointermove', e => { if (lpEl && Math.hypot(e.clientX - lpX, e.clientY - lpY) > 8) lpCancel(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => list.addEventListener(t, lpCancel));
  list.addEventListener('scroll', lpCancel);
  list.addEventListener('contextmenu', e => { if (e.target.closest('.c.mine')) e.preventDefault(); });
  // the tap that ends a long press must not also like or reply
  list.addEventListener('click', e => { if (lpFired) { e.stopImmediatePropagation(); e.preventDefault(); lpFired = false; } }, true);
  const closeAct = () => { act.classList.remove('on', 'ask'); actId = null; };
  act.addEventListener('click', e => {
    if (actHold || performance.now() < actGuard) return;
    const b = e.target.closest('button'); if (e.target === act) return closeAct(); if (!b) return;
    const m = mine.find(x => x.id === actId);
    if (!m || b.id === 'cActNo') return closeAct();
    if (b.id === 'cActEdit') { closeAct(); setEdit(m); $('cInput').focus(); }
    else if (b.id === 'cActDel') act.classList.add('ask');
    else if (b.id === 'cActYes') {
      // deleting a comment takes its replies with it
      mine = mine.filter(x => x.id !== m.id && x.to !== m.id);
      if (editing?.id === m.id || editing?.to === m.id) setEdit(null);
      if (replyTo?.key === m.id) setReply(null);
      save(); closeAct(); draw();
    }
  });
  $('cList').addEventListener('click', e => {
    const b = e.target.closest('.rpBtn'); if (!b) return;
    const c = b.closest('.c'); setReply(c.dataset.key, c.dataset.who); $('cInput').focus();
  });
  $('cReplyX').addEventListener('click', () => { if (editing) setEdit(null); else setReply(null); });
  $('cSend').addEventListener('click', post);
  $('cInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); post(); } });
  const sh = $('cmts'), open = on => { sh.classList.toggle('on', on); document.body.classList.toggle('cmtOpen', on); };
  $('mCmt').addEventListener('click', () => open(true));
  $('cmtX').addEventListener('click', () => { open(false); closeAct(); if (editing) setEdit(null); setReply(null); });
  sh.addEventListener('click', e => { if (e.target === sh) open(false); });
  sh.addEventListener('pointerup', e => e.stopPropagation()); // typing a comment shouldn't flip to full screen
  $('cList').addEventListener('click', e => { const k = e.target.closest('.lk'); if (!k) return; const on = k.classList.toggle('on'); k.lastChild.textContent = (+k.dataset.n + (on ? 1 : 0)).toLocaleString(); });
}
// reel-style menu: share the game for real (system share sheet, else copy the link)
{
  // on itch.io the game runs in an iframe: share the itch page it sits on. On GitHub Pages: the page's own address
  const URL_ = /^https:\/\/[^/]*itch\.io\//.test(document.referrer) ? document.referrer
    : /\.github\.io$/.test(location.hostname) ? location.origin + location.pathname.replace(/index\.html$/, '')
    : 'https://goacompany.github.io/towngame/';
  const box = $('shareBox'), tst = $('shareToast'), cpb = $('shareCopy');
  let tT = 0;
  const toastS = t => { tst.textContent = t; tst.classList.add('on'); clearTimeout(tT); tT = setTimeout(() => tst.classList.remove('on'), 1800); };
  const copy = async () => {
    try { await navigator.clipboard.writeText(URL_); return true; } catch (_) {}
    try { const i = $('shareUrl'); i.focus(); i.select(); return document.execCommand('copy'); } catch (_) { return false; }
  };
  const openBox = on => box.classList.toggle('on', on);
  $('shareUrl').value = URL_;
  $('mShare').addEventListener('pointerup', e => e.stopPropagation()); // keep the tap for the share sheet, not full screen
  box.addEventListener('pointerup', e => e.stopPropagation());
  $('mShare').addEventListener('click', async () => {
    const data = { title: '이 마을에서는...', text: '골든마을에 놀러 와 #이마을에서는', url: URL_ };
    if (navigator.share) {
      try { await navigator.share(data); toastS('공유했어요!'); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    cpb.textContent = '복사';
    openBox(true);
    if (await copy()) cpb.textContent = '복사됨!';
  });
  $('shareCopy').addEventListener('click', async () => { cpb.textContent = (await copy()) ? '복사됨!' : '길게 눌러 복사'; });
  $('shareX').addEventListener('click', () => openBox(false));
  box.addEventListener('click', e => { if (e.target === box) openBox(false); });
}
// menu background music (./menu.mp3): browsers only allow sound after a first tap, so it starts on the first touch
const menuMusic = new Audio('./menu.mp3'); menuMusic.loop = true; menuMusic.preload = 'auto';
// in-game loop: a bouncy town-walk theme, quieter than the menu so the villagers and the stream stay on top
const gameMusic = new Audio('./game.mp3'); gameMusic.loop = true; gameMusic.preload = 'auto';
const playGameMusic = () => { if (started && !ending && !document.hidden && gameMusic.paused) gameMusic.play().catch(() => {}); };
addEventListener('pointerdown', playGameMusic, true);
const playMenuMusic = () => { if ((!started || ending) && !document.hidden && menuMusic.paused) menuMusic.play().catch(() => {}); };
applyVol(); playMenuMusic();
addEventListener('pointerdown', playMenuMusic, true);
addEventListener('keydown', playMenuMusic, true);
document.addEventListener('visibilitychange', () => { if (document.hidden) { menuMusic.pause(); gameMusic.pause(); } else { playMenuMusic(); playGameMusic(); } });
function stopMenuMusic() {
  const v0 = menuMusic.volume; let k = 0;
  const id = setInterval(() => { k++; menuMusic.volume = Math.max(0, v0 * (1 - k / 10)); if (k >= 10) { clearInterval(id); menuMusic.pause(); applyVol(); } }, 50);
}
// reel-style menu: follow button
$('mFol').addEventListener('click', e => { const b = e.currentTarget, on = b.classList.toggle('on'); b.textContent = on ? '팔로잉' : '팔로우'; });
// reel-style menu: like button
$('mLike').addEventListener('click', e => { const b = e.currentTarget, on = b.classList.toggle('on'); $('mLikeN').textContent = on ? '1,542' : '1,541'; });
// tapping anywhere on the menu goes full screen (the game itself still starts only from the button)
$('start').addEventListener('pointerup', () => { if (!started && !document.fullscreenElement) goFull(); });
// the game starts only from the 게임 시작 button (in full screen)
$('go').addEventListener('click', async () => {
  if (started) return;
  goFull(); // first, while the tap still counts as a user gesture
  gameMusic.currentTime = 0; gameMusic.play().catch(() => {}); // also straight from the tap, so phones allow it
  try {
    if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); wireAudio(); applyVol(); loadSfx(); }
    await ac.resume();
  } catch (_) { ac = null; }
  stopMenuMusic();
  setTimeout(() => peeSound(true), 60); // build the pee sound layers now, during the switch, not on the first pee
  $('start').style.display = 'none'; howPanel.classList.remove('on');
  document.body.classList.add('playing');
  started = true;
  yaw = player.face + Math.PI; pitch = fp ? 0 : 0.32;
  setTimeout(() => { $('help').style.opacity = 0; }, 7000);
  setTimeout(() => sayMe('엄... 오늘 동네 한 바퀴 돌아볼까 줴줴이야', 3), 600);
});
window.__game = { giant, sea, get ending() { return ending; }, stats, tubes: [PLAYER_TUBE, GOLD_TUBE], puddles, chunks, flyers, BATH, camBlockers, menuMusic, gameMusic, peeAud, renderer, scene, ride, waterPark, POOLS, fountain, flowerBeds, superItem, bloom, get superPee() { return superPee; }, get q() { return { dpr }; }, houseRooms, streamBlock, drops, player, npcs, cars, colliders, footprints, blockedAt, losClear, findPath, pickFleeSpot, pee, input, get yaw() { return yaw; }, set yaw(v) { yaw = v; }, set pitch(v) { pitch = v; }, set camDist(v) { camDist = v; } };
}
