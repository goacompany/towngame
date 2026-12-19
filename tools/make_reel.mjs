// Renders a short vertical (9:16) reel of the game, deterministically: the game clock is stepped
// by hand (30 fps) and each frame is screenshotted, then ffmpeg stitches them together.
// usage: node tools/make_reel.mjs <frames-dir> [url]
import { createRequire } from 'module'; import fs from 'fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const dir = process.argv[2], url = process.argv[3] || 'http://localhost:8765/';
const W = 540, H = 960, DSF = 2, FPS = 30, STEP = 1000 / FPS;
fs.mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DSF });
p.on('pageerror', e => console.log('ERR', e.message));
await p.addInitScript(() => {
  let now = 0, q = [];
  performance.now = () => now;
  window.requestAnimationFrame = cb => { q.push(cb); return q.length; };
  window.__adv = ms => { now += ms; const cbs = q; q = []; for (const cb of cbs) cb(now); };
  Object.defineProperty(document, 'hidden', { get: () => true }); // keeps the adaptive-resolution logic out of it
  addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = `#top,#jump,#pee,#joyhint,#help,#gear,#toast{display:none!important}
#cap{position:fixed;z-index:50;left:0;right:0;top:15%;text-align:center;pointer-events:none;font:900 54px/1.15 "Black Han Sans",Jua,sans-serif;color:#fff;-webkit-text-stroke:11px #111;paint-order:stroke fill;white-space:pre-line;padding:0 16px}
#cap.big{top:30%;font-size:76px;color:#ffd23f}
#cap small{display:block;font-size:44px;color:#fff;margin-top:8px}
#flash{position:fixed;inset:0;z-index:60;background:#fff;opacity:0;pointer-events:none}`;
    document.head.appendChild(st);
    for (const id of ['cap', 'flash']) { const d = document.createElement('div'); d.id = id; document.body.appendChild(d); }
  });
});
await p.goto(url);
await p.waitForFunction(() => window.__game && document.getElementById('loading')?.textContent.includes('완료'), null, { timeout: 60000 });
await p.evaluate(() => { document.getElementById('go').click(); });
await p.waitForTimeout(700);
await p.evaluate(() => { window.__game.camDist = 16; });

let frame = 0;
const adv = async (n = 1) => { for (let i = 0; i < n; i++) await p.evaluate(ms => window.__adv(ms), STEP); };
const shot = async () => { await p.screenshot({ path: `${dir}/${String(frame++).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 }); };
const setCap = (html, big) => p.evaluate(([h, bg]) => { const c = document.getElementById('cap'); c.innerHTML = h; c.className = bg ? 'big' : ''; }, [html, big]);
const flash = a => p.evaluate(v => { document.getElementById('flash').style.opacity = v; }, a);
const aimAt = (x, z, pitch = 0.12) => p.evaluate(([x, z, pt]) => { const g = window.__game, q = g.player.pos; g.yaw = Math.atan2(-(x - q.x), -(z - q.z)); g.pitch = pt; return Math.hypot(x - q.x, z - q.z); }, [x, z, pitch]);
const sec = s => Math.round(s * FPS);
const run = async (frames, fn) => { for (let i = 0; i < frames; i++) { await fn?.(i, frames); await adv(); await shot(); } };

// --- 1. title over the plaza
await p.evaluate(() => { const g = window.__game; g.player.pos.set(-6, 0, 14); g.yaw = 0.5; g.pitch = 0.05; });
await setCap('이 마을에서는...<small>— 골든마을 —</small>', true);
await run(sec(2.4), async i => { await p.evaluate(i => { window.__game.yaw = 0.5 + i * 0.012; }, i); });
await setCap('');

// --- 2. hose down a villager
const vic = await p.evaluate(() => {
  const g = window.__game; let best = null;
  for (const n of g.npcs) {
    if (n.d.name === '이장님' || n.d.dance) continue;
    const q = n.c.root.position;
    for (let a = 0; a < 6.28; a += 0.5) {
      const x = q.x + Math.sin(a) * 13, z = q.z + Math.cos(a) * 13;
      if (Math.abs(x) < 95 && Math.abs(z) < 95 && g.losClear(x, z, q.x, q.z, false) && !g.blockedAt?.(x, z)) { best = { n: n.d.name, x, z }; break; }
    }
    if (best) break;
  }
  if (best) g.player.pos.set(best.x, 0, best.z);
  return best;
});
console.log('victim', vic);
await setCap('주민한테<br>오줌 싸봤더니...');
await flash(1); await adv(); await shot(); await flash(0.5); await adv(); await shot(); await flash(0);
const track = () => p.evaluate(nm => {
  const g = window.__game, n = g.npcs.find(n => n.d.name === nm), q = n.c.root.position, pp = g.player.pos;
  const d = Math.hypot(q.x - pp.x, q.z - pp.z); g.yaw = Math.atan2(-(q.x - pp.x), -(q.z - pp.z)); g.pitch = 0.1;
  g.input.y = d > 9 ? 1 : 0; return d;
}, vic.n);
await run(sec(1), async () => { await track(); });
await p.evaluate(() => { window.__game.input.pee = true; });
await run(sec(6.5), async () => { await track(); });
await p.evaluate(() => { const g = window.__game; g.input.pee = false; g.input.y = 0; });

// --- 3. the village chief
await flash(1); await adv(); await shot(); await flash(0.5); await adv(); await shot(); await flash(0);
await p.evaluate(() => { const g = window.__game; g.player.pos.set(-60, 0, 31); g.yaw = Math.PI; g.pitch = 0.05; });
await setCap('근데 이장님은<br>오줌을 좋아함');
await run(sec(1), async () => { });
await p.evaluate(() => { window.__game.input.pee = true; });
await run(sec(8), async i => {
  await p.evaluate(() => {
    const g = window.__game, n = g.npcs.find(n => n.d.name === '이장님'), q = n.c.root.position, pp = g.player.pos;
    g.yaw = Math.atan2(-(q.x - pp.x), -(q.z - pp.z)); g.pitch = 0.1;
  });
  if (i === sec(4)) await setCap('시원하다!!!');
});
await p.evaluate(() => { window.__game.input.pee = false; });

// --- 4. end card
await setCap('이 마을에서는...<small>— 골든마을 —</small>', true);
await run(sec(2.2), async i => { await p.evaluate(i => { window.__game.yaw += 0.01; }, i); });
console.log('frames', frame);
await b.close();
