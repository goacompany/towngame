// Renders an "In this town..." (이 마을에서는...) style vertical reel of the game.
// The game clock is stepped by hand (30 fps) and every frame is screenshotted, so the result is smooth
// even on a slow machine. Segment lengths follow the TTS narration made by tools/reel_tts.py.
// usage: node tools/make_reel.mjs <tts-dir> <frames-dir> [url]   -> <frames-dir>/*.jpg and timeline.json
import { createRequire } from 'module'; import fs from 'fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const [ttsDir, dir, url = 'http://localhost:8765/'] = process.argv.slice(2);
const LINES = JSON.parse(fs.readFileSync(`${ttsDir}/lines.json`, 'utf8'));
const W = 540, H = 960, DSF = 2, FPS = 30, STEP = 1000 / FPS, LEAD = 0.35;
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DSF });
p.on('pageerror', e => console.log('ERR', e.message));
await p.addInitScript(() => {
  let now = 0, q = [];
  performance.now = () => now;
  window.requestAnimationFrame = cb => { q.push(cb); return 1; };
  window.__adv = (ms, n = 1) => { for (let i = 0; i < n; i++) { now += ms; const c = q; q = []; for (const f of c) f(now); } };
  Object.defineProperty(document, 'hidden', { get: () => true }); // keeps the adaptive-resolution logic out of it
  addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = `#top,#jump,#pee,#joyhint,#help,#gear,#toast{display:none!important}
#vig{position:fixed;inset:0;z-index:45;pointer-events:none;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 55%,rgba(0,0,0,.45) 100%)}
#cap{position:fixed;z-index:50;left:0;right:0;bottom:21%;text-align:center;pointer-events:none;font:30px/1.3 Jua,sans-serif;color:#fff;-webkit-text-stroke:6px #000;paint-order:stroke fill;padding:0 28px;word-break:keep-all}
#cap.big{bottom:auto;top:36%;font:64px/1.1 "Black Han Sans",Jua,sans-serif;color:#fff;-webkit-text-stroke:10px #000}
#cap.big small{display:block;margin-top:10px;font:34px Jua,sans-serif;color:#ffd23f;-webkit-text-stroke:6px #000}
#flash{position:fixed;inset:0;z-index:60;background:#000;opacity:0;pointer-events:none}`;
    document.head.appendChild(st);
    for (const id of ['vig', 'cap', 'flash']) { const d = document.createElement('div'); d.id = id; document.body.appendChild(d); }
  });
});
await p.goto(url);
await p.waitForFunction(() => window.__game && document.getElementById('loading')?.textContent.includes('완료'), null, { timeout: 60000 });
await p.evaluate(() => document.getElementById('go').click());
await p.waitForTimeout(500);

let frame = 0;
const G = (fn, arg) => p.evaluate(fn, arg);
const pre = n => G(n => window.__adv(1000 / 30, n), n);           // advance without recording
const shot = () => p.screenshot({ path: `${dir}/${String(frame++).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 });
const setCap = (html, big) => G(([h, bg]) => { const c = document.getElementById('cap'); c.innerHTML = h; c.className = bg ? 'big' : ''; document.getElementById('bubbles').style.visibility = bg ? 'hidden' : ''; }, [html, big]);
const sec = s => Math.round(s * FPS);
// aim the view at a world point (yaw) with a given pitch
const AIM = `(g, x, z, pt) => { const q = g.player.pos; g.yaw = Math.atan2(-(x - q.x), -(z - q.z)); if (pt !== undefined) g.pitch = pt; }`;
const timeline = [];
async function segment(i, minLen, setup, each) {
  const L = LINES[i], len = Math.max(minLen, LEAD + L.dur + 0.75);
  await G(() => { const g = window.__game; g.input.pee = false; g.input.x = g.input.y = 0; });
  await setup?.();
  timeline.push({ line: i, at: frame / FPS + LEAD });
  const n = sec(len);
  for (let k = 0; k < n; k++) {
    await each?.(k / FPS, k);
    await G(() => window.__adv(1000 / 30));
    await shot();
  }
}

// 0. 이 마을에서는... : slow pan over the plaza, title
await segment(0, 2.6, async () => {
  await G(() => { const g = window.__game; g.player.pos.set(-8, 0, 20); g.yaw = 0.3; g.pitch = -0.08; });
  await setCap('이 마을에서는...', true);
}, async t => { await G(t => { window.__game.yaw = 0.3 + t * 0.12; }, t); });

// 1. everyone ends sentences with 줴줴이야: close-up of a villager chatting
let talker = null;
await segment(1, 3.2, async () => {
  await setCap(LINES[1].text);
  talker = await G(AIM => {
    const aim = eval(AIM), g = window.__game;
    const n = g.npcs.find(n => n.d.name === '빵집 할머니') || g.npcs.find(n => !n.d.dance && n.d.name !== '이장님');
    const q = n.c.root.position, a = n.c.root.rotation.y;
    g.player.pos.set(q.x + Math.sin(a) * 5, 0, q.z + Math.cos(a) * 5); aim(g, q.x, q.z, 0.12);
    return n.d.name;
  }, AIM);
  await pre(4);
}, async () => { await G(([AIM, nm]) => { const g = window.__game, q = g.npcs.find(n => n.d.name === nm).c.root.position; eval(AIM)(g, q.x, q.z, 0.12); }, [AIM, talker]); });

// 2. pee on a villager: they freak out and run
let vic = null;
await segment(2, 5.0, async () => {
  await setCap(LINES[2].text);
  vic = await G(([AIM, skip]) => {
    const g = window.__game;
    for (const n of g.npcs) {
      if (n.d.name === '이장님' || n.d.dance || n.d.name === skip || n.d.vendor) continue;
      const q = n.c.root.position;
      for (let a = 0; a < 6.28; a += 0.5) {
        const x = q.x + Math.sin(a) * 10, z = q.z + Math.cos(a) * 10;
        if (Math.abs(x) < 95 && Math.abs(z) < 95 && g.losClear(x, z, q.x, q.z, false) && !g.blockedAt?.(x, z)) {
          g.player.pos.set(x, 0, z); eval(AIM)(g, q.x, q.z, 0.1); return n.d.name;
        }
      }
    }
  }, [AIM, talker]);
}, async t => {
  await G(([AIM, nm, t]) => {
    const g = window.__game, q = g.npcs.find(n => n.d.name === nm).c.root.position, pp = g.player.pos;
    eval(AIM)(g, q.x, q.z, 0.1); g.input.y = Math.hypot(q.x - pp.x, q.z - pp.z) > 9 ? 1 : 0;
    if (t > 0.5) g.input.pee = true;
  }, [AIM, vic, t]);
});

// 3. pee on a driver: the car blows up
let carI = -1;
await segment(3, 4.2, async () => {
  await setCap(LINES[3].text);
  carI = await G(AIM => {
    const g = window.__game, i = g.cars.findIndex(c => !(c.dead > 0)), c = g.cars[i];
    c.max = 0; window.__adv(1000 / 30, 60);   // pull over, unrecorded
    const q = c.g.position, h = c.hit[0]; let sx = h.x - q.x, sz = h.z - q.z; const L = Math.hypot(sx, sz); sx /= L; sz /= L;
    g.player.pos.set(h.x + sx * 8, 0, h.z + sz * 8); eval(AIM)(g, h.x, h.z, 0.1);
    return i;
  }, AIM);
}, async t => { await G(([t, i]) => { const g = window.__game; if (t > 1.0 && !(g.cars[i].dead > 0)) g.input.pee = true; if (g.cars[i].dead > 0) g.input.pee = false; }, [t, carI]); });
await G(i => { window.__game.cars[i].max = 26; }, carI);

// 4. water a flower bed: flowers open up
await segment(4, 4.2, async () => {
  await setCap(LINES[4].text);
  await G(AIM => { const g = window.__game, b = g.flowerBeds[3]; g.player.pos.set(b.x + 7, 0, b.z + 7); eval(AIM)(g, b.x, b.z, 0.55); }, AIM);
}, async t => { await G(t => { const g = window.__game, b = g.flowerBeds[3]; if (t > 0.4) g.input.pee = true; g.yaw += Math.sin(t * 2.5) * 0.004; }, t); });

// 5. the village chief loves pee (he's already come over to watch, unrecorded)
await segment(5, 5.0, async () => {
  await setCap(LINES[5].text);
  await G(() => { const g = window.__game; g.player.pos.set(-60, 0, 31); g.yaw = Math.PI; g.pitch = 0.08; g.input.pee = true; });
  await pre(45);
  await G(() => { window.__game.input.pee = false; });
  await pre(3);
}, async t => {
  await G(([AIM, t]) => { const g = window.__game, q = g.npcs.find(n => n.d.name === '이장님').c.root.position; eval(AIM)(g, q.x, q.z, 0.1); if (t > 1.2) g.input.pee = true; }, [AIM, t]);
});

// 6. 이 마을의 이름은... 골든마을
await segment(6, 3.4, async () => {
  await setCap('이 마을에서는...<small>— 골든마을 —</small>', true);
  await G(AIM => { const g = window.__game; g.player.pos.set(-8, 0, 20); eval(AIM)(g, 0, 0, -0.1); g.__y0 = g.yaw; }, AIM);
}, async t => { await G(t => { const g = window.__game; g.yaw = g.__y0 - 0.25 + t * 0.12; }, t); });

fs.writeFileSync(`${dir}/timeline.json`, JSON.stringify({ fps: FPS, frames: frame, lines: timeline }));
console.log('frames', frame, JSON.stringify(timeline));
await b.close();
