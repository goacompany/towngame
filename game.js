import * as THREE from 'three';

{
const $ = id => document.getElementById(id);
const isTouch = matchMedia('(pointer:coarse)').matches || 'ontouchstart' in window;
if (!isTouch) document.body.classList.add('desk');
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- renderer / scene ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.6 : 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const FOG = 0xcfe6f8;
scene.fog = new THREE.Fog(FOG, 80, 260);
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 700);

// sky dome
{
  const g = new THREE.SphereGeometry(500, 32, 16);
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
const SC = 42;
Object.assign(sun.shadow.camera, { left: -SC, right: SC, top: SC, bottom: -SC, near: 1, far: 220 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.4;
scene.add(sun, sun.target);
const SUN_OFF = new THREE.Vector3(50, 90, 35);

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
const addCol = (cx, cz, w, d) => colliders.push({ x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2 });
const overlaps = (cx, cz, w, d, pad = 0) => colliders.some(c =>
  cx + w / 2 + pad > c.x0 && cx - w / 2 - pad < c.x1 && cz + d / 2 + pad > c.z0 && cz - d / 2 - pad < c.z1);

// ---------- town layout ----------
const ROADS = [-30, 30];  // road centers on both axes
const RW = 12;            // road width
const EXT = 80;           // town half size
const BOUND = 76;

// ground
{
  const g = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), mat(0x9ad46e));
  g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
  const park = box(48, 0.06, 48, 0x86cc5c, 0, 0.03, 0, scene, false);
  park.castShadow = false;
}

const asphalt = mat(0x50555e), walk = mat(0xd8d2c8), curb = mat(0xb9b3a8);
const isRoadAt = t => ROADS.some(r => Math.abs(t - r) < RW / 2);
const groundAt = (x, z) => ROADS.some(r => (Math.abs(Math.abs(x - r) - 7.6) < 1.6 && !isRoadAt(z)) || (Math.abs(Math.abs(z - r) - 7.6) < 1.6 && !isRoadAt(x))) ? 0.3 : 0;
// segments along a road that are not inside a crossing road
function freeSegments(from, to, gap) {
  const cuts = ROADS.map(r => [r - gap, r + gap]).sort((a, b) => a[0] - b[0]);
  const segs = []; let s = from;
  for (const [a, b] of cuts) { if (a > s) segs.push([s, a]); s = Math.max(s, b); }
  if (s < to) segs.push([s, to]);
  return segs;
}
for (const r of ROADS) {
  for (const axis of ['x', 'z']) {
    // asphalt
    const len = EXT * 2 + 20;
    if (axis === 'x') box(RW, 0.1, len, asphalt, r, 0.05, 0, scene, false);
    else box(len, 0.1, RW, asphalt, 0, 0.051, r, scene, false);
    // sidewalks + dashed center line
    for (const [a, b] of freeSegments(-EXT - 10, EXT + 10, RW / 2)) {
      const L = b - a, m = (a + b) / 2;
      for (const side of [-1, 1]) {
        const o = r + side * (RW / 2 + 1.6);
        if (axis === 'x') { box(3.2, 0.3, L, walk, o, 0.15, m, scene, false); box(0.3, 0.32, L, curb, r + side * RW / 2, 0.16, m, scene, false); }
        else { box(L, 0.3, 3.2, walk, m, 0.15, o, scene, false); box(L, 0.32, 0.3, curb, m, 0.16, r + side * RW / 2, scene, false); }
      }
      for (let t = a + 2; t < b - 2; t += 6) {
        if (axis === 'x') box(0.35, 0.02, 3, 0xffd23f, r, 0.11, t + 1.5, scene, false);
        else box(3, 0.02, 0.35, 0xffd23f, t + 1.5, 0.11, r, scene, false);
      }
    }
    // crosswalks next to each crossing
    for (const c of ROADS) for (const s of [-1, 1]) {
      const at = c + s * (RW / 2 + 2);
      for (let k = -5; k <= 5; k += 2) {
        if (axis === 'x') box(1, 0.02, 3, 0xf4f4f4, r + k, 0.115, at, scene, false);
        else box(3, 0.02, 1, 0xf4f4f4, at, 0.115, r + k, scene, false);
      }
    }
  }
}
// intersection patches so two road layers don't z-fight
for (const x of ROADS) for (const z of ROADS) box(RW, 0.1, RW, asphalt, x, 0.06, z, scene, false);

// ---------- houses ----------
const WALLS = [0xf7c6d9, 0xffd77a, 0xbfe0fb, 0xc9efc6, 0xf6b2a2, 0xfff0c2, 0xd9c8f4, 0xffffff];
const ROOFS = [0xc4524c, 0x5a6fb0, 0x7d5a4b, 0x4f8a6e, 0x8e5aa8, 0xd9853b];
const windowFrame = mat(0xffffff), glass = mat(0x9fd3f2, { emissive: 0x15324a }), doorM = [mat(0x8a5a3c), mat(0xc0392b), mat(0x3d6fb5), mat(0x2f7d5b)];
const ringG = new THREE.TorusGeometry(1, 0.22, 8, 20), discG = new THREE.CircleGeometry(1, 20);

function makeHouse(cx, cz, rotY) {
  const g = new THREE.Group();
  const w = rand(10, 13), d = rand(9, 11), hgt = rand(7, 9), rh = rand(4, 5.5);
  const wallM = mat(pick(WALLS)), roofM = mat(pick(ROOFS));
  const body = box(w, hgt, d, wallM, 0, hgt / 2, 0, g);
  // gable triangles front/back
  const tri = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, rh)]);
  const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(tri, { depth: d, bevelEnabled: false }), wallM);
  gable.position.set(0, hgt, -d / 2); gable.castShadow = gable.receiveShadow = true; g.add(gable);
  // roof slabs
  const slope = Math.atan2(rh, w / 2), sl = Math.hypot(w / 2, rh) + 1.2;
  for (const s of [-1, 1]) {
    const r = box(sl, 0.55, d + 1.6, roofM, s * (w / 4 + 0.15), hgt + rh / 2 + 0.25, 0, g);
    r.rotation.z = -s * slope;
  }
  box(0.7, 0.7, d + 1.7, roofM, 0, hgt + rh + 0.3, 0, g); // ridge cap
  // chimney
  if (Math.random() < 0.75) {
    const cxo = rand(0.2, 0.45) * w * (Math.random() < 0.5 ? -1 : 1), czo = rand(-d / 4, d / 4);
    box(1.4, rh + 2.5, 1.4, 0xa0533c, cxo, hgt + rh / 2 + 1.2, czo, g);
    box(1.8, 0.5, 1.8, 0x7a3c2b, cxo, hgt + rh + 2.4, czo, g);
  }
  // door + step + windows on front (+z)
  const fz = d / 2;
  const dx = pick([-1, 0, 1]) * (w / 2 - 2.6);
  box(2.4, 4.2, 0.3, pick(doorM), dx, 2.1, fz + 0.1, g);
  box(0.35, 0.35, 0.2, 0xffd23f, dx + 0.75, 2.1, fz + 0.3, g, false);
  box(3.4, 0.4, 1.4, 0xcfc8bd, dx, 0.2, fz + 0.7, g);
  for (const x of [-w / 2 + 2.3, w / 2 - 2.3]) if (Math.abs(x - dx) > 3.2) addWindow(g, x, hgt * 0.55, fz, false);
  for (const x of [-w / 4, w / 4]) addWindow(g, x, hgt * 0.55, -fz, false, true);
  for (const s of [-1, 1]) {
    const wg = new THREE.Group(); wg.rotation.y = s * Math.PI / 2; g.add(wg);
    addWindow(wg, 0, hgt * 0.55, w / 2);
  }
  // round attic window on the gable
  const ring = new THREE.Mesh(ringG, windowFrame); ring.scale.setScalar(0.9); ring.position.set(0, hgt + rh * 0.38, fz + 0.05); g.add(ring);
  const disc = new THREE.Mesh(discG, glass); disc.scale.setScalar(0.85); disc.position.set(0, hgt + rh * 0.38, fz + 0.02); g.add(disc);
  // stone path to the sidewalk
  box(2, 0.12, 6, 0xd9d0c0, dx, 0.07, fz + 4.2, g, false);

  g.position.set(cx, 0, cz); g.rotation.y = rotY; scene.add(g);
  g.traverse(o => o.isMesh && camBlockers.push(o));
  const swap = Math.abs(Math.sin(rotY)) > 0.5;
  addCol(cx, cz, (swap ? d : w) + 0.6, (swap ? w : d) + 0.6);
  return g;
}
function addWindow(g, x, y, z, wide, back) {
  const s = back ? -1 : 1, ww = wide ? 3.2 : 2.2;
  box(ww + 0.5, 2.9, 0.3, windowFrame, x, y, z + s * 0.12, g, false);
  const gl = box(ww, 2.4, 0.1, glass, x, y, z + s * 0.3, g, false); gl.castShadow = false;
  box(0.18, 2.4, 0.12, windowFrame, x, y, z + s * 0.36, g, false);
  box(ww + 0.9, 0.3, 0.7, windowFrame, x, y - 1.55, z + s * 0.35, g, false);
}

// place houses facing the roads, on the outer side of each road
const HOUSE_OFF = 17.5;
const housePlots = [];
for (const r of ROADS) {
  for (const t of [-65, -49, -15, 0, 15, 49, 65]) {
    if (ROADS.some(c => Math.abs(t - c) < 15)) continue;
    const side = Math.sign(r);
    housePlots.push([r + side * HOUSE_OFF, t, side > 0 ? -Math.PI / 2 : Math.PI / 2]);  // along road x=r
    housePlots.push([t, r + side * HOUSE_OFF, side > 0 ? Math.PI : 0]);               // along road z=r
  }
  // inner side, beyond the park ends
  for (const t of [-64, -46, 46, 64]) {
    const side = -Math.sign(r);
    housePlots.push([r + side * HOUSE_OFF, t, side > 0 ? -Math.PI / 2 : Math.PI / 2]);
    housePlots.push([t, r + side * HOUSE_OFF, side > 0 ? Math.PI : 0]);
  }
}
for (const [x, z, ry] of housePlots) {
  if (overlaps(x, z, 13.5, 13.5, 0.5)) continue;
  makeHouse(x, z, ry);
}

// ---------- trees, lamps, poles ----------
const leafMs = [mat(0x5fb548, { flatShading: true }), mat(0x4aa23f, { flatShading: true }), mat(0x77c457, { flatShading: true })];
const leafG = new THREE.IcosahedronGeometry(1, 1);
function tree(x, z, s = 1) {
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
  for (const [x, z, rot] of points) {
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
for (const r of ROADS) {
  for (const [a, b] of freeSegments(-EXT + 2, EXT - 2, RW / 2 + 3.5)) {
    const pts = [], ptsZ = [];
    for (let t = a + 2; t <= b - 1; t += 16) {
      pts.push([r - Math.sign(r) * (RW / 2 + 2.8), t, 0]);
      ptsZ.push([t, r - Math.sign(r) * (RW / 2 + 2.8), Math.PI / 2]);
    }
    utilityLine(pts); utilityLine(ptsZ);
    for (let t = a + 9; t <= b - 2; t += 16) {
      const o = r + Math.sign(r) * (RW / 2 + 2.8);
      lamp(o, t, Math.sign(r) > 0 ? -Math.PI / 2 : Math.PI / 2);
      lamp(t, o, Math.sign(r) > 0 ? Math.PI : 0);
    }
  }
}
scene.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(wirePts), wireM));
// traffic lights at each crossing corner
const trafficLights = [];
for (const x of ROADS) for (const z of ROADS) {
  const px = x + Math.sign(x) * (RW / 2 + 1.2), pz = z - Math.sign(z) * (RW / 2 + 1.2);
  const g = new THREE.Group();
  cyl(0.22, 0.25, 7, 0x2f3540, 0, 3.5, 0, g, 8);
  box(1.2, 3.2, 1, 0x1f242c, 0, 7.6, 0, g);
  const lights = [0xff3b30, 0xffcc00, 0x34c759].map((c, i) => {
    const m = new THREE.MeshBasicMaterial({ color: 0x333333 });
    const s = new THREE.Mesh(new THREE.CircleGeometry(0.38, 16), m); s.position.set(0, 8.6 - i * 1, 0.52); g.add(s);
    return { m, c };
  });
  g.position.set(px, 0, pz); g.rotation.y = Math.atan2(-Math.sign(x), -Math.sign(z)) ; scene.add(g);
  addCol(px, pz, 0.6, 0.6);
  trafficLights.push({ lights, off: (x > 0) === (z > 0) ? 0 : 5 });
}

// trees in the yards between houses and at the back
for (const r of ROADS) {
  for (let t = -70; t <= 70; t += 9) {
    if (isRoadAt(t)) continue;
    for (const side of [-1, 1]) {
      const o = r + side * (RW / 2 + 5.3);
      if (Math.abs(o) < 24 && Math.abs(t) < 24) continue;
      if (Math.random() < 0.45) { tree(o, t + rand(-1, 1), rand(0.8, 1.1)); }
      if (Math.random() < 0.45) { tree(t + rand(-1, 1), o, rand(0.8, 1.1)); }
    }
  }
}
for (let i = 0; i < 70; i++) {
  const a = rand(0, Math.PI * 2), d = rand(60, 76);
  tree(Math.cos(a) * d * 1.08, Math.sin(a) * d * 1.08, rand(0.9, 1.4));
}

// hedge marking the edge of town
{
  const hm = mat(0x3f8f3a, { flatShading: true });
  for (const s of [-1, 1]) {
    box(EXT * 2 + 4, 2.2, 2.2, hm, 0, 1.1, s * (EXT + 1), scene);
    box(2.2, 2.2, EXT * 2 + 4, hm, s * (EXT + 1), 1.1, 0, scene);
  }
}

// ---------- park in the middle ----------
const fountainWater = [];
{
  const stone = mat(0xd6d0c4), path = mat(0xe8dcc0);
  box(48, 0.1, 5, path, 0, 0.1, 0, scene, false);
  box(5, 0.1, 48, path, 0, 0.1, 0, scene, false);
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 0.12, 40), path); ring.position.y = 0.11; ring.receiveShadow = true; scene.add(ring);
  cyl(5, 5.3, 1.4, stone, 0, 0.7, 0, scene, 32);
  const water = cyl(4.4, 4.4, 1.45, mat(0x5ab4f0, { emissive: 0x0d3550 }), 0, 0.75, 0, scene, 32); water.castShadow = false;
  cyl(0.8, 1.1, 3.6, stone, 0, 2, 0, scene, 16);
  cyl(2.2, 1.4, 0.6, stone, 0, 3.8, 0, scene, 24);
  const spout = cyl(0.25, 0.6, 2.2, mat(0xbfe6ff, { emissive: 0x335577, transparent: true, opacity: 0.8 }), 0, 5, 0, scene, 12);
  spout.castShadow = false; spout.userData.dyn = true; fountainWater.push(spout);
  addCol(0, 0, 10, 10);
  // benches & flower beds
  const flowers = [0xff6b8b, 0xffd23f, 0xffffff, 0xb07cff, 0xff8f3f];
  for (const [x, z, ry] of [[12, 4.5, 0], [-12, 4.5, 0], [12, -4.5, Math.PI], [-12, -4.5, Math.PI], [4.5, 13, Math.PI / 2], [-4.5, -13, -Math.PI / 2]]) {
    const g = new THREE.Group();
    box(4, 0.3, 1.3, 0xb8763f, 0, 1.3, 0, g); box(4, 1.2, 0.25, 0xb8763f, 0, 2.1, -0.6, g);
    for (const s of [-1.6, 1.6]) box(0.25, 1.3, 1.2, 0x2f3540, s, 0.65, 0, g);
    g.position.set(x, 0, z); g.rotation.y = ry; scene.add(g);
    addCol(x, z, ry % Math.PI ? 1.6 : 4.2, ry % Math.PI ? 4.2 : 1.6);
  }
  for (const [x, z] of [[14, 14], [-14, 14], [14, -14], [-14, -14]]) {
    box(8, 0.6, 8, 0x7a5236, x, 0.3, z, scene, false);
    for (let i = 0; i < 26; i++) {
      const f = new THREE.Mesh(leafG, mat(pick(flowers), { flatShading: true }));
      f.scale.setScalar(rand(0.35, 0.55)); f.position.set(x + rand(-3.4, 3.4), 0.85, z + rand(-3.4, 3.4)); scene.add(f);
    }
    tree(x + (x > 0 ? 6 : -6), z + (z > 0 ? 6 : -6), 1.2);
    addCol(x, z, 8, 8);
  }
  // the "broadcast camera" hidden in the park
  const g = new THREE.Group();
  for (const a of [0, 2.1, 4.2]) { const l = box(0.2, 4.6, 0.2, 0x2a2a2a, Math.sin(a) * 0.9, 2.2, Math.cos(a) * 0.9, g); l.rotation.set(Math.cos(a) * 0.2, 0, -Math.sin(a) * 0.2); }
  box(1.6, 1.4, 2.8, 0x2b2f38, 0, 5, 0, g);
  cyl(0.55, 0.65, 1.2, 0x15171c, 0, 5, 1.8, g, 16).rotation.x = Math.PI / 2;
  const rec = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
  rec.position.set(0.5, 5.9, 1.1); g.add(rec);
  g.position.set(20, 0, -20); g.rotation.y = -Math.PI * 0.75; scene.add(g);
  addCol(20, -20, 2.4, 2.4);
  scene.userData.rec = rec;
}

// ---------- city skyline in the distance ----------
{
  const winTex = canvasTex(64, 128, (x, w, h) => {
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#c3cfdc';
    for (let r = 0; r < 8; r++) for (let c = 0; c < 4; c++) x.fillRect(6 + c * 15, 8 + r * 15, 9, 9);
  }, true);
  const tones = [0xd5dde7, 0xc6d1de, 0xdfe3e8, 0xbfcad8, 0xe8e2d8];
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + rand(-0.04, 0.04), dist = rand(130, 190);
    const w = rand(16, 30), h = rand(45, 120), d = rand(16, 30);
    const t = winTex.clone(); t.repeat.set(Math.round(w / 8), Math.round(h / 12)); t.needsUpdate = true;
    const m = new THREE.Mesh(boxG, new THREE.MeshLambertMaterial({ color: pick(tones), map: t }));
    m.scale.set(w, h, d); m.position.set(Math.cos(a) * dist, h / 2, Math.sin(a) * dist); m.rotation.y = -a;
    scene.add(m);
  }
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
    g.position.set(rand(-260, 260), rand(70, 110), rand(-260, 260));
    g.traverse(o => o.userData.dyn = true);
    scene.add(g); clouds.push(g);
  }
}

// ---------- merge static scenery into a few meshes (far fewer draw calls on phones) ----------
{
  scene.updateMatrixWorld(true);
  const buckets = new Map(), victims = [];
  scene.traverse(o => {
    if (!o.isMesh || o.userData.dyn || Array.isArray(o.material)) return;
    if (!o.material.isMeshLambertMaterial || o.material.map) return;
    const key = o.material.uuid + (o.castShadow ? 's' : '');
    if (!buckets.has(key)) buckets.set(key, { m: o.material, cast: o.castShadow, parts: [] });
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    buckets.get(key).parts.push(g);
    victims.push(o);
  });
  for (const { m, cast, parts } of buckets.values()) {
    let n = 0; for (const g of parts) n += g.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
    let k = 0;
    for (const g of parts) { pos.set(g.attributes.position.array, k * 3); nor.set(g.attributes.normal.array, k * 3); k += g.attributes.position.count; g.dispose(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, m); mesh.castShadow = cast; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    scene.add(mesh);
  }
  for (const o of victims) o.parent.remove(o);   // removed meshes keep their matrixWorld, so camera raycasts still work
}

// ---------- blocky characters ----------
function faceTex(o, blink) {
  return canvasTex(256, 256, (x) => {
    x.fillStyle = o.skin; x.fillRect(0, 0, 256, 256);
    const ey = 118, ex = [84, 172];
    x.lineCap = 'round';
    // brows
    x.strokeStyle = o.brow || '#5a3a22'; x.lineWidth = 13;
    for (const [i, e] of ex.entries()) { x.beginPath(); x.moveTo(e - 28, ey - 52 + (i ? -4 : 4)); x.lineTo(e + 26, ey - 52 + (i ? 4 : -4)); x.stroke(); }
    if (blink) {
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
    if (o.mouth === 'open') {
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
  return { root, body, head, arms, legs, faceOpen, faceBlink, phase: Math.random() * 6, blinkT: rand(1, 4) };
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
  if (amt < 0.05) { c.arms[0].rotation.z = -0.06; c.arms[1].rotation.z = 0.06; }
}

// ---------- player ----------
const P = makeChar({ skin: '#f1c79a', shirt: '#f7c825', pants: '#26336b', hair: '#7a4520', brow: '#4a2a14', style: 'shirt', mouth: 'smile', shoes: 0xdedede });
scene.add(P.root);
const player = { pos: new THREE.Vector3(0, 0, 18), vy: 0, ground: true, face: Math.PI, speed: 0 };
P.root.position.copy(player.pos);
let yaw = 0, pitch = 0.32, camDist = 16, fp = true;
const pitchRange = () => fp && started ? [-1.2, 1.2] : [0.05, 1.25];

// ---------- NPCs ----------
const NPCS = [
  { name: '안경 아저씨', o: { skin: '#f0c49a', shirt: '#2c3140', pants: '#232733', hair: '#1c1c1c', style: 'suit', tie: '#1f9d55', glasses: true, sleeve: 'long', shoes: 0x111111 },
    lines: ['엄... 오늘도 좋은 아침이에요 줴줴이야', '요이 저기 카메라 보이지 않아요? 줴줴이야', '엄... 우리 마을은 트루먼쇼임 줴줴이야', '요이 이 넥타이 협찬이에요 줴줴이야'], path: [[-30 - 7.6, -60], [-30 - 7.6, 60]] },
  { name: '별무늬 아줌마', o: { skin: '#e8b48a', shirt: '#9cc9f0', pants: '#9cc9f0', hair: '#5a3a22', style: 'pj', sleeve: 'long', hat: 'beret', hatColor: 0xf59ab8, mouth: 'open', mustache: true },
    lines: ['엄... 잠옷 입고 나와도 아무도 몰라 줴줴이야', '요이 어제 하늘에서 조명 떨어졌어 줴줴이야', '엄... 마을 밖으로는 못 나가 줴줴이야'], path: [[-60, 30 + 7.6], [60, 30 + 7.6]], pj: true },
  { name: '빨간모자 꼬마', o: { skin: '#f6cfa8', shirt: '#ff6b6b', pants: '#3a7bd5', hair: '#3b2616', style: 'tee', hat: 'cap', hatColor: 0xe53935, blush: true, mouth: 'open' },
    lines: ['요이 같이 동전 찾을래? 줴줴이야', '엄... 분수대 뒤에 뭐가 있대 줴줴이야', '요이 나 엄청 빨라 줴줴이야'], path: [[-16.5, 8.5], [16.5, 8.5], [16.5, -8.5], [-16.5, -8.5]] },
  { name: '초록후드 학생', o: { skin: '#f1c79a', shirt: '#41b883', pants: '#2b2b2b', hair: '#222', style: 'hood', sleeve: 'long' },
    lines: ['엄... 방송으로 다 나가는 중이래 줴줴이야', '요이 숙제 안 했다 줴줴이야', '엄... 편의점 언제 생겨? 줴줴이야'], path: [[30 + 7.6, -60], [30 + 7.6, 60]] },
  { name: '빵집 할머니', o: { skin: '#eebd94', shirt: '#b38ad8', pants: '#6d4c8f', hair: '#d9d9d9', hairStyle: 'bun', style: 'tee', sleeve: 'long', blush: true },
    lines: ['엄... 우리 강아지 왔니 줴줴이야', '요이 광고 타임! 이 빵 진짜 맛있단다 줴줴이야', '엄... 밤에는 하늘이 꺼진단다 줴줴이야'], path: [[60, -30 - 7.6], [-60, -30 - 7.6]] },
  { name: '조깅맨', o: { skin: '#d9a273', shirt: '#ffffff', pants: '#e53935', hair: '#2a1a10', style: 'tee', shoes: 0x2f80ed },
    lines: ['엄... 헉헉 이 길만 백 번째야 줴줴이야', '요이 같은 사람이 계속 지나가지 않아? 줴줴이야'], path: [[-37.6, -37.6], [37.6, -37.6], [37.6, 37.6], [-37.6, 37.6]], fast: true },
];
const bubbleBox = $('bubbles');
const npcs = NPCS.map((d, i) => {
  if (d.pj) { d.o.pattern = starPattern('#9cc9f0', '#ffffff'); d.o.pantsPattern = d.o.pattern; }
  const c = makeChar(d.o);
  const start = d.path[0];
  c.root.position.set(start[0], 0, start[1]); scene.add(c.root);
  const el = document.createElement('div'); el.className = 'bub' + (i % 2 ? ' red' : '');
  el.innerHTML = '<b></b><span></span>'; el.style.display = 'none'; bubbleBox.appendChild(el);
  el.firstChild.textContent = d.name;
  return { d, c, el, seg: 1, wait: rand(0, 2), line: -1, talking: false, talkT: 0, speed: 0, face: 0 };
});
const meBubble = document.createElement('div'); meBubble.className = 'bub'; meBubble.innerHTML = '<b>나</b><span></span>'; meBubble.style.display = 'none'; bubbleBox.appendChild(meBubble);
let meBubbleT = 0;
function sayMe(t, secs = 2.5) { meBubble.lastChild.textContent = t; meBubbleT = secs; }

// ---------- cars ----------
function makeCar(color) {
  const g = new THREE.Group();
  box(3.6, 1.4, 7, color, 0, 1.2, 0, g);
  box(3.2, 1.4, 3.6, color, 0, 2.6, -0.5, g);
  box(3.25, 1.0, 3.3, 0x2a4766, 0, 2.6, -0.5, g, false);
  box(3.0, 1.0, 0.2, 0x9fd3f2, 0, 2.6, 1.33, g, false);
  for (const s of [-1, 1]) {
    box(0.7, 0.4, 0.1, 0xfff6c8, s * 1.2, 1.4, 3.52, g, false);
    box(0.7, 0.4, 0.1, 0xff3b30, s * 1.2, 1.4, -3.52, g, false);
    for (const z of [-2.2, 2.2]) { const w = cyl(0.75, 0.75, 0.6, 0x1b1b1b, s * 1.7, 0.75, z, g, 14); w.rotation.z = Math.PI / 2; }
  }
  scene.add(g); return g;
}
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
const loops = [loopPath(27, 5, false), loopPath(33, 9, true)];
const CAR_COLORS = [0xe53935, 0x2f80ed, 0xffffff, 0x58c9a0, 0xffc93c, 0xff8fb1];
const cars = [];
loops.forEach((p, li) => { for (let k = 0; k < 3; k++) cars.push({ g: makeCar(CAR_COLORS[li * 3 + k]), p, li, s: p.total * k / 3 + li * 20, v: 11, max: 11 }); });

// ---------- coins ----------
const coinG = new THREE.CylinderGeometry(0.9, 0.9, 0.25, 22);
coinG.rotateX(Math.PI / 2);
const coinM = new THREE.MeshLambertMaterial({ color: 0xffc61a, emissive: 0x6a4500 });
const coins = [];
{
  const spots = [[0, 9.5], [0, -9.5], [9.5, 0], [-9.5, 0], [20, 20], [-20, -20], [20, -14]];
  let tries = 0;
  while (spots.length < 30 && tries++ < 2000) {
    const x = rand(-72, 72), z = rand(-72, 72);
    if (!overlaps(x, z, 2.4, 2.4, 0.6) && spots.every(([a, b]) => Math.hypot(a - x, b - z) > 12)) spots.push([x, z]);
  }
  spots.forEach(([x, z], i) => {
    const m = new THREE.Mesh(coinG, coinM); m.position.set(x, 1.6, z); m.castShadow = true; scene.add(m);
    coins.push({ m, i, got: false });
  });
}
const updCoins = () => { $('cc').textContent = `${coins.filter(c => c.got).length} / ${coins.length}`; };
updCoins();

// ---------- audio ----------
let ac = null;
function beep(f0, f1, dur, type = 'square', vol = 0.08) {
  if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, ac.currentTime); o.frequency.exponentialRampToValueAtTime(f1, ac.currentTime + dur);
  g.gain.setValueAtTime(vol, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
}

// ---------- toast ----------
const toast = $('toast'); let toastT = 0;
function showToast(t, secs = 2.2) { toast.textContent = t; toast.classList.add('on'); toastT = secs; }

// ---------- input ----------
const input = { x: 0, y: 0, run: false, jump: false, pee: false };

// ---------- pee ----------
const PEE_N = 520, RING = 7;
// continuous stream: a tube rebuilt every frame along the flying drops
const streamGeo = new THREE.BufferGeometry();
const sPos = new Float32Array(PEE_N * RING * 3), sNor = new Float32Array(PEE_N * RING * 3);
streamGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
streamGeo.setAttribute('normal', new THREE.BufferAttribute(sNor, 3).setUsage(THREE.DynamicDrawUsage));
const sIdx = new Uint32Array((PEE_N - 1) * RING * 6);
streamGeo.setIndex(new THREE.BufferAttribute(sIdx, 1).setUsage(THREE.DynamicDrawUsage));
const peeMat = new THREE.MeshPhongMaterial({ color: 0xffd21f, emissive: 0x4a3600, specular: 0xffffff, shininess: 140, transparent: true, opacity: 0.82, side: THREE.DoubleSide });
const streamMesh = new THREE.Mesh(streamGeo, peeMat);
streamMesh.frustumCulled = false; streamMesh.userData.dyn = true; streamMesh.renderOrder = 2; scene.add(streamMesh);
// splash droplets
const SPL_N = 260;
const splashMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), peeMat, SPL_N);
splashMesh.frustumCulled = false; splashMesh.count = 0; splashMesh.userData.dyn = true; scene.add(splashMesh);
const splashes = [];
// ripple rings where the stream lands
const rippleG = new THREE.RingGeometry(0.82, 1, 28); rippleG.rotateX(-Math.PI / 2);
const ripples = Array.from({ length: 14 }, () => {
  const m = new THREE.Mesh(rippleG, new THREE.MeshBasicMaterial({ color: 0xfff3a0, transparent: true, opacity: 0, depthWrite: false }));
  m.visible = false; m.renderOrder = 3; m.userData.dyn = true; scene.add(m); return { m, t: 1 };
});
let rippleI = 0, rippleCool = 0;
const drops = [];
const puddles = [];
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
const pee = { on: false, min: 0, t: 0, puddle: null, emit: 0, noise: null };
const FREAK = ['으아아아악!!! 줴줴이야', '엄... 뭐야 이거!!! 줴줴이야', '요이 따뜻해!!!! 줴줴이야', '엄마아아아!!! 줴줴이야', '요이 살려줘!!! 줴줴이야'];
const REACT = ['엄... 거기서 싸면 어떡해 줴줴이야', '요이 냄새 실화냐 줴줴이야', '엄... 방송 중인데 줴줴이야', '요이 화장실 저기 있잖아 줴줴이야', '엄... 우리 마을 바닥 줴줴이야'];
const keys = new Set();
addEventListener('keydown', e => { keys.add(e.code); if (e.code === 'Space') { input.jump = true; e.preventDefault(); } });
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
    const k = e.pointerType === 'mouse' ? 0.005 : 0.0075;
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
peeBtn.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); input.pee = true; pee.min = Math.max(pee.min, 2); });
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) peeBtn.addEventListener(ev, () => { input.pee = false; });
addEventListener('keydown', e => { if (e.code === 'KeyP') { input.pee = true; pee.min = Math.max(pee.min, 2); } });
addEventListener('keyup', e => { if (e.code === 'KeyP') input.pee = false; });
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
const setView = v => { fp = v; viewBtn.textContent = fp ? '1인칭' : '3인칭'; const [a, b] = pitchRange(); pitch = fp ? 0 : 0.32; pitch = clamp(pitch, a, b); };
viewBtn.addEventListener('click', () => setView(!fp));
$('fs').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  else goFull();
});

// ---------- collision ----------
const PR = 1.1;
function resolve(p) {
  for (const c of colliders) {
    if (p.x > c.x0 - PR && p.x < c.x1 + PR && p.z > c.z0 - PR && p.z < c.z1 + PR) {
      const dl = p.x - (c.x0 - PR), dr = c.x1 + PR - p.x, dn = p.z - (c.z0 - PR), df = c.z1 + PR - p.z;
      const m = Math.min(dl, dr, dn, df);
      if (m === dl) p.x = c.x0 - PR; else if (m === dr) p.x = c.x1 + PR; else if (m === dn) p.z = c.z0 - PR; else p.z = c.z1 + PR;
    }
  }
  let hit = false;
  if (Math.abs(p.x) > BOUND) { p.x = Math.sign(p.x) * BOUND; hit = true; }
  if (Math.abs(p.z) > BOUND) { p.z = Math.sign(p.z) * BOUND; hit = true; }
  return hit;
}
const EDGE_LINES = ['엄... 더 이상은 못 가요 줴줴이야', '요이 벽이 있는 것 같은데? 줴줴이야', '엄... 여기가 세트장 끝인가 줴줴이야'];
let edgeCool = 0, edgeN = 0;

// ---------- hot reload state ----------
const hot = window.claude?.hot;
function applyState(s) {
  if (!s || typeof s !== 'object') return;
  if (Number.isFinite(s.x) && Number.isFinite(s.z)) { player.pos.set(s.x, 0, s.z); }
  if (Number.isFinite(s.yaw)) yaw = s.yaw;
  if (Array.isArray(s.got)) for (const i of s.got) if (coins[i]) { coins[i].got = true; coins[i].m.visible = false; }
  updCoins();
}
hot?.snapshot?.(() => ({ x: player.pos.x, z: player.pos.z, yaw, got: coins.filter(c => c.got).map(c => c.i) }));
if (hot?.ready) hot.ready(applyState); else applyState(hot?.data);

// ---------- loop ----------
const tmpV = new THREE.Vector3(), camTarget = new THREE.Vector3(), ray = new THREE.Raycaster();
let started = false, last = performance.now(), time = 0, curDist = camDist;

const dummy = new THREE.Object3D();
function peeSound(on) {
  if (!ac) return;
  if (on && !pee.noise) {
    const len = ac.sampleRate, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2600; f.Q.value = 0.8;
    const g = ac.createGain(); g.gain.value = 0.0001; g.gain.exponentialRampToValueAtTime(0.09, ac.currentTime + 0.15);
    src.connect(f).connect(g).connect(ac.destination); src.start();
    pee.noise = { src, g };
  } else if (!on && pee.noise) {
    const { src, g } = pee.noise; g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.08); src.stop(ac.currentTime + 0.4); pee.noise = null;
  }
}
const pv = new THREE.Vector3(), lastPos = new THREE.Vector3();
const tA = new THREE.Vector3(), nA = new THREE.Vector3(), bA = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
function splashAt(x, y, z, n, power) {
  for (let k = 0; k < n && splashes.length < SPL_N; k++) {
    const a = rand(0, Math.PI * 2), o = rand(0.8, 3) * power;
    splashes.push({ x, y: y + 0.05, z, vx: Math.cos(a) * o, vy: rand(2, 5.5) * power, vz: Math.sin(a) * o, s: rand(0.04, 0.09) });
  }
}
function updatePee(dt) {
  if (dt > 0) { pv.subVectors(player.pos, lastPos).divideScalar(dt); pv.y = 0; if (pv.length() > 20) pv.set(0, 0, 0); }
  lastPos.copy(player.pos);
  pee.min -= dt;
  const want = (input.pee || pee.min > 0) && player.ground;
  if (want && !pee.on) {
    pee.on = true; pee.t = 0; pee.puddle = null; peeSound(true);
  } else if (!want && pee.on) { pee.on = false; peeSound(false); }
  const fx = Math.sin(player.face), fz = Math.cos(player.face);
  if (pee.on) {
    pee.t += dt; pee.emit += dt * 240;
    // ramps up, pulses a little, and the aim wobbles slightly like a real stream
    const power = Math.min(1, pee.t * 3) * (0.95 + Math.sin(pee.t * 5) * 0.035 + Math.sin(pee.t * 17) * 0.015);
    const wob = Math.sin(pee.t * 3.1) * 0.025 + Math.sin(pee.t * 11.3) * 0.008;
    const wx = fx * Math.cos(wob) + fz * Math.sin(wob), wz = fz * Math.cos(wob) - fx * Math.sin(wob);
    while (pee.emit >= 1 && drops.length < PEE_N) {
      pee.emit -= 1;
      const sp = 10 * power;
      drops.push({ x: player.pos.x + fx * 0.75, y: player.pos.y + 2.05, z: player.pos.z + fz * 0.75,
        vx: wx * sp + pv.x + rand(-0.06, 0.06), vy: 11 * power + rand(-0.08, 0.08), vz: wz * sp + pv.z + rand(-0.06, 0.06), age: 0 });
    }
    pee.emit = Math.min(pee.emit, 5);
  }
  rippleCool -= dt;
  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i];
    d.age += dt;
    d.vy -= 30 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
    let hit = null;
    for (const nn of npcs) {
      const q = nn.c.root.position;
      if (Math.abs(d.x - q.x) < 1.4 && Math.abs(d.z - q.z) < 1.4 && d.y > q.y && d.y < q.y + 5.6) { hit = nn; break; }
    }
    if (hit) {
      if (!(hit.freak > 0)) {
        hit.ft = 0; hit.el.lastChild.textContent = FREAK[Math.floor(Math.random() * FREAK.length)];
        beep(700, 1900, 0.3, 'sawtooth', 0.05);
      }
      hit.freak = Math.max(hit.freak || 0, 1.8);
      if (Math.random() < 0.5) splashAt(d.x, d.y, d.z, 2, 0.7);
      drops.splice(i, 1); continue;
    }
    const gy = groundAt(d.x, d.z) + 0.02;
    if (d.y <= gy) {
      if (Math.random() < 0.45) splashAt(d.x, gy, d.z, 1 + (Math.random() < 0.3), 1);
      if (rippleCool <= 0) {
        const r = ripples[rippleI++ % ripples.length];
        r.t = 0; r.m.position.set(d.x, gy + 0.04, d.z); r.m.visible = true; rippleCool = 0.07;
      }
      // grow (or start) the puddle where the stream lands
      let p = pee.puddle;
      if (!p || Math.hypot(p.m.position.x - d.x, p.m.position.z - d.z) > p.r + 1.5) {
        const m = new THREE.Mesh(puddleG, new THREE.MeshPhongMaterial({ map: pick(puddleTex), color: 0xffffff, specular: 0xffffff, shininess: 180, emissive: 0x2a1f00,
          transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
        m.position.set(d.x, gy + 0.01, d.z); m.rotation.y = rand(0, Math.PI * 2); m.scale.setScalar(0.3); m.renderOrder = 1; m.receiveShadow = true; scene.add(m);
        p = pee.puddle = { m, r: 0.3, life: 25 };
        puddles.push(p);
        if (puddles.length > 24) { const o = puddles.shift(); scene.remove(o.m); o.m.material.dispose(); }
      }
      p.r = Math.min(3.2, p.r + 0.006); p.life = 25;
      p.m.position.x += (d.x - p.m.position.x) * 0.01; p.m.position.z += (d.z - p.m.position.z) * 0.01;
      p.m.scale.setScalar(p.r);
      drops.splice(i, 1); continue;
    }
  }
  // build the tube: drops are in emission order, so neighbours form the stream
  let rings = 0, vi = 0, ii = 0;
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i], prev = drops[i - 1], next = drops[i + 1];
    const a = prev && Math.hypot(prev.x - d.x, prev.y - d.y, prev.z - d.z) < 1.2 ? prev : null;
    const b = next && Math.hypot(next.x - d.x, next.y - d.y, next.z - d.z) < 1.2 ? next : null;
    if (!a && !b) continue;
    const p0 = a || d, p1 = b || d;
    tA.set(p0.x - p1.x, p0.y - p1.y, p0.z - p1.z).normalize();
    nA.crossVectors(tA, UP); if (nA.lengthSq() < 1e-6) nA.set(1, 0, 0); nA.normalize();
    bA.crossVectors(nA, tA);
    // thin at the source, swelling and rippling as it travels, pinched at the ends
    const r = (0.1 + Math.min(d.age, 0.6) * 0.14) * (1 + Math.sin(d.age * 30 + i * 0.9) * 0.08) * (b ? 1 : 0.35) * (a ? 1 : 0.35);
    for (let j = 0; j < RING; j++) {
      const ang = j / RING * Math.PI * 2, c = Math.cos(ang), s2 = Math.sin(ang);
      const nx = nA.x * c + bA.x * s2, ny = nA.y * c + bA.y * s2, nz = nA.z * c + bA.z * s2;
      sPos[vi] = d.x + nx * r; sPos[vi + 1] = d.y + ny * r; sPos[vi + 2] = d.z + nz * r;
      sNor[vi] = nx; sNor[vi + 1] = ny; sNor[vi + 2] = nz; vi += 3;
    }
    if (a && rings > 0) {
      const base = (rings - 1) * RING;
      for (let j = 0; j < RING; j++) {
        const q0 = base + j, q1 = base + (j + 1) % RING, q2 = q0 + RING, q3 = q1 + RING;
        sIdx[ii++] = q0; sIdx[ii++] = q2; sIdx[ii++] = q1; sIdx[ii++] = q1; sIdx[ii++] = q2; sIdx[ii++] = q3;
      }
    }
    rings++;
  }
  streamGeo.setDrawRange(0, ii);
  streamGeo.index.needsUpdate = true;
  streamGeo.attributes.position.needsUpdate = true; streamGeo.attributes.normal.needsUpdate = true;
  // splashes
  let n = 0;
  for (let i = splashes.length - 1; i >= 0; i--) {
    const s3 = splashes[i];
    s3.vy -= 30 * dt; s3.x += s3.vx * dt; s3.y += s3.vy * dt; s3.z += s3.vz * dt;
    if (s3.y < groundAt(s3.x, s3.z)) { splashes.splice(i, 1); continue; }
    dummy.position.set(s3.x, s3.y, s3.z); dummy.scale.setScalar(s3.s * 1.6); dummy.updateMatrix();
    splashMesh.setMatrixAt(n++, dummy.matrix);
  }
  splashMesh.count = n; splashMesh.instanceMatrix.needsUpdate = true;
  for (const r of ripples) {
    if (!r.m.visible) continue;
    r.t += dt * 2.2;
    if (r.t >= 1) { r.m.visible = false; continue; }
    r.m.scale.setScalar(0.25 + r.t * 1.3); r.m.material.opacity = 0.7 * (1 - r.t);
  }
  for (let i = puddles.length - 1; i >= 0; i--) {
    const p = puddles[i];
    if (p === pee.puddle && pee.on) continue;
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
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
  const mx = fx * iy + rx * ix, mz = fz * iy + rz * ix;
  const target = mag * (run ? 16 : 9.5);
  player.speed += (target - player.speed) * Math.min(1, dt * 10);
  if (mag > 0.05) {
    const want = Math.atan2(mx, mz);
    let d = want - player.face; d = Math.atan2(Math.sin(d), Math.cos(d));
    player.face += d * Math.min(1, dt * 12);
    const L = Math.hypot(mx, mz);
    player.pos.x += mx / L * player.speed * dt;
    player.pos.z += mz / L * player.speed * dt;
  }
  if (input.jump && player.ground) { player.vy = 17; player.ground = false; beep(330, 660, 0.18, 'sine', 0.06); }
  input.jump = false;
  player.vy -= 45 * dt; player.pos.y += player.vy * dt;
  const gy = groundAt(player.pos.x, player.pos.z);
  if (player.pos.y <= gy) { player.pos.y = gy; player.vy = 0; player.ground = true; }
  else if (player.ground && player.pos.y - gy < 0.35) player.pos.y = gy;
  else player.ground = false;
  // cars push the player
  for (const c of cars) {
    const dx = player.pos.x - c.g.position.x, dz = player.pos.z - c.g.position.z, d = Math.hypot(dx, dz);
    if (d < 3.6 && d > 0.01 && player.pos.y < 3) { player.pos.x += dx / d * (3.6 - d); player.pos.z += dz / d * (3.6 - d); }
  }
  for (const n of npcs) {
    const q = n.c.root.position, dx = player.pos.x - q.x, dz = player.pos.z - q.z, d = Math.hypot(dx, dz);
    if (d < 2 && d > 0.01) { player.pos.x += dx / d * (2 - d); player.pos.z += dz / d * (2 - d); }
  }
  const hitEdge = resolve(player.pos);
  edgeCool -= dt;
  if (hitEdge && edgeCool < 0) { sayMe(EDGE_LINES[edgeN++ % EDGE_LINES.length]); edgeCool = 5; }
  P.root.position.copy(player.pos); P.root.rotation.y = player.face;
  updatePee(dt);
  animChar(P, dt, player.ground ? player.speed : 0, !player.ground);

  // --- coins ---
  for (const c of coins) {
    if (c.got) continue;
    c.m.rotation.y += dt * 3; c.m.position.y = 1.8 + Math.sin(time * 3 + c.i) * 0.3;
    if (Math.hypot(c.m.position.x - player.pos.x, c.m.position.z - player.pos.z) < 2.2 && player.pos.y < 4) {
      c.got = true; c.m.visible = false; updCoins();
      beep(988, 1319, 0.12, 'square', 0.05); setTimeout(() => beep(1319, 1760, 0.18, 'square', 0.05), 90);
      const n = coins.filter(k => k.got).length;
      if (n === coins.length) showToast('동전 다 모았다! 마을 탐험 완료!', 4);
      else if (n % 5 === 0) showToast(`동전 ${n}개!`, 1.4);
    }
  }

  // --- NPCs ---
  for (const n of npcs) {
    const c = n.c, p = c.root.position;
    const dPlayer = Math.hypot(player.pos.x - p.x, player.pos.z - p.z);
    if (n.freak > 0) {
      n.freak -= dt; n.ft += dt;
      const t = n.ft;
      c.root.rotation.y += dt * 10 * Math.sin(t * 2.3 + 1);
      c.body.position.set(rand(-0.18, 0.18), Math.abs(Math.sin(t * 14)) * 1.1, rand(-0.18, 0.18));
      c.body.rotation.z = Math.sin(t * 23) * 0.3;
      c.arms[0].rotation.set(Math.sin(t * 31) * 1.6, 0, -2.2 + Math.sin(t * 27) * 0.9);
      c.arms[1].rotation.set(Math.cos(t * 29) * 1.6, 0, 2.2 + Math.cos(t * 25) * 0.9);
      c.legs[0].rotation.x = Math.sin(t * 26) * 1.2; c.legs[1].rotation.x = -Math.sin(t * 26) * 1.2;
      c.head.rotation.set(Math.sin(t * 37) * 0.35, Math.sin(t * 41) * 0.45, 0);
      c.head.material[4] = Math.sin(t * 20) > 0 ? c.faceBlink : c.faceOpen;
      p.y = groundAt(p.x, p.z);
      n.talking = true; n.talkT = 1.5; n.el.style.display = '';
      if (n.freak <= 0) {
        c.body.position.set(0, 0, 0); c.body.rotation.z = 0; c.head.rotation.set(0, 0, 0); c.head.material[4] = c.faceOpen;
        n.flee = 1.8; n.wait = 0;
      }
      continue;
    }
    if (n.flee > 0) {
      n.flee -= dt;
      const ax = p.x - player.pos.x, az = p.z - player.pos.z, L = Math.hypot(ax, az) || 1;
      p.x += ax / L * 14 * dt; p.z += az / L * 14 * dt; resolve(p);
      n.face = Math.atan2(ax, az); n.speed = 14;
      let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
      c.root.rotation.y += df * Math.min(1, dt * 10);
      p.y = groundAt(p.x, p.z);
      animChar(c, dt, 14, false);
      continue;
    }
    if (dPlayer < 6) {
      if (!n.talking) { n.talking = true; n.line = (n.line + 1) % n.d.lines.length; n.el.lastChild.textContent = n.d.lines[n.line]; beep(520, 780, 0.08, 'triangle', 0.05); }
      n.talkT = 2.5;
    } else if (n.talking) { n.talkT -= dt; if (n.talkT < 0 || dPlayer > 14) n.talking = false; }
    if (pee.on && !n.reacted && dPlayer < 16) {
      n.reacted = true; n.talking = true; n.talkT = 3;
      n.el.lastChild.textContent = REACT[Math.floor(Math.random() * REACT.length)];
    }
    if (!pee.on) n.reacted = false;
    let spd = 0;
    if (n.talking && dPlayer < (pee.on ? 16 : 9)) {
      n.face = Math.atan2(player.pos.x - p.x, player.pos.z - p.z);
    } else if (n.wait > 0) { n.wait -= dt; }
    else {
      const [tx, tz] = n.d.path[n.seg];
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      spd = n.d.fast ? 11 : 5;
      if (d < 0.5) { n.seg = (n.seg + 1) % n.d.path.length; n.wait = n.d.fast ? 0 : rand(1, 3); spd = 0; }
      else { const s = Math.min(d, spd * dt); p.x += dx / d * s; p.z += dz / d * s; n.face = Math.atan2(dx, dz); }
    }
    n.speed += (spd - n.speed) * Math.min(1, dt * 8);
    let df = n.face - c.root.rotation.y; df = Math.atan2(Math.sin(df), Math.cos(df));
    c.root.rotation.y += df * Math.min(1, dt * 8);
    p.y = groundAt(p.x, p.z);
    animChar(c, dt, n.speed, false);
    n.el.style.display = n.talking ? '' : 'none';
  }

  // --- cars ---
  for (const c of cars) {
    const cur = samplePath(c.p, c.s);
    const L = Math.hypot(cur.dx, cur.dz) || 1, dx = cur.dx / L, dz = cur.dz / L;
    let want = c.max;
    const check = (x, z, near) => {
      const vx = x - cur.x, vz = z - cur.z, along = vx * dx + vz * dz, lat = Math.abs(vx * dz - vz * dx);
      if (along > 0 && along < near && lat < 3.4) want = 0;
    };
    check(player.pos.x, player.pos.z, 11);
    for (const n of npcs) check(n.c.root.position.x, n.c.root.position.z, 10);
    for (const o of cars) if (o !== c && o.li === c.li) check(o.g.position.x, o.g.position.z, 11);
    c.v += (want - c.v) * Math.min(1, dt * (want ? 1.5 : 5));
    c.s += c.v * dt;
    const nx = samplePath(c.p, c.s);
    c.g.position.set(nx.x, 0, nx.z);
    const ty = Math.atan2(nx.dx, nx.dz);
    let d = ty - c.g.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    c.g.rotation.y += d * Math.min(1, dt * 10);
  }

  // --- world details ---
  for (const cl of clouds) { cl.position.x += dt * 2.5; if (cl.position.x > 280) cl.position.x = -280; }
  fountainWater[0].scale.y = 1 + Math.sin(time * 6) * 0.08;
  scene.userData.rec.visible = Math.sin(time * 4) > 0;
  for (const t of trafficLights) {
    const ph = (time + t.off) % 10, on = ph < 4.2 ? 2 : ph < 5 ? 1 : 0;
    t.lights.forEach((l, i) => l.m.color.setHex(i === on ? l.c : 0x333333));
  }

  // --- camera ---
  const fpNow = fp && started;
  P.root.visible = !fpNow;
  camera.fov = fpNow ? 75 : (innerWidth / innerHeight < 1.3 ? 65 : 55); camera.updateProjectionMatrix();
  if (fpNow) {
    const cp = Math.cos(pitch);
    camera.position.set(player.pos.x, player.pos.y + 4.75 + P.body.position.y * 0.7, player.pos.z);
    tmpV.set(-Math.sin(yaw) * cp, -Math.sin(pitch), -Math.cos(yaw) * cp).add(camera.position);
    camera.lookAt(tmpV);
    player.face = yaw + Math.PI; P.root.rotation.y = player.face;
  } else {
  camTarget.set(player.pos.x, player.pos.y + 4.4, player.pos.z);
  const cp = Math.cos(pitch);
  tmpV.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
  ray.set(camTarget, tmpV); ray.far = camDist;
  const hits = ray.intersectObjects(camBlockers, false);
  const want = hits.length ? Math.max(3, hits[0].distance - 0.8) : camDist;
  curDist += (want - curDist) * Math.min(1, dt * (want < curDist ? 20 : 4));
  camera.position.copy(camTarget).addScaledVector(tmpV, curDist);
  if (camera.position.y < 0.6) camera.position.y = 0.6;
  camera.lookAt(camTarget);
  }
  scene.userData.sky.position.copy(camera.position);
  sun.position.copy(player.pos).add(SUN_OFF); sun.target.position.copy(player.pos);

  // --- bubbles ---
  const W = innerWidth, H = innerHeight;
  const place = (el, x, y, z) => {
    tmpV.set(x, y, z).project(camera);
    if (tmpV.z > 1) { el.style.visibility = 'hidden'; return; }
    el.style.visibility = '';
    el.style.transform = `translate(${clamp((tmpV.x * 0.5 + 0.5) * W, 160, W - 160)}px,${clamp((-tmpV.y * 0.5 + 0.5) * H, 120, H - 40)}px) translate(-50%,-100%)`;
  };
  for (const n of npcs) if (n.talking) { const p = n.c.root.position; place(n.el, p.x, 6.4, p.z); }
  meBubbleT -= dt;
  meBubble.style.display = meBubbleT > 0 ? '' : 'none';
  if (meBubbleT > 0) {
    if (fpNow) { meBubble.style.visibility = ''; meBubble.style.transform = `translate(${W / 2}px,${H - 50}px) translate(-50%,-100%)`; }
    else place(meBubble, player.pos.x, player.pos.y + 6.4, player.pos.z);
  }
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) toast.classList.remove('on'); }
}

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!started) yaw += dt * 0.12;
  step(dt);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

$('loading').textContent = '준비 완료!';
$('go').addEventListener('click', async () => {
  try { ac = new (window.AudioContext || window.webkitAudioContext)(); await ac.resume(); } catch (_) { ac = null; }
  if (isTouch) goFull();
  $('start').style.display = 'none';
  document.body.classList.add('playing');
  started = true;
  yaw = player.face + Math.PI; pitch = fp ? 0 : 0.32;
  setTimeout(() => { $('help').style.opacity = 0; }, 7000);
  setTimeout(() => sayMe('엄... 오늘도 평범한 하루 맞겠지? 줴줴이야', 3), 600);
});
window.__game = { renderer, player, npcs, cars, coins, get yaw() { return yaw; }, set yaw(v) { yaw = v; }, set camDist(v) { camDist = v; } };
}
