'use strict';
// Local end-to-end test: fake HyperHDR + fake PicCap around the real daemon.
const net = require('net'), fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawn } = require('child_process');
const fb = require('../service/daemon/lib/fb');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-'));
fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ relay: { listenPort: 29401, upstreamHost: '127.0.0.1', upstreamPort: 29400, passthrough: true }, webPort: 28095, scripts: { gta6: { enabled: true, inputs: ['*'] } } }));

const seen = { hgMax: 0, picImages: 0, hgRegister: null, hgImages: 0, hgLast: null, clears: [] };
// fake HyperHDR flatbuffer server
net.createServer(c => {
  const f = new fb.Framer(msg => {
    const r = fb.parseRequest(msg);
    if (r.type === 'register') { c.origin = r.origin; if (r.origin === 'HyperGame') seen.hgRegister = r; }
    else if (r.type === 'image') { if (c.origin === 'HyperGame') { seen.hgImages++; seen.hgLast = r; for (const v of r.rgb) if (v > seen.hgMax) seen.hgMax = v; } else seen.picImages++; }
    else if (r.type === 'clear') seen.clears.push(r.priority);
  });
  c.on('data', d => f.push(d)); c.on('error', () => {});
}).listen(29400);

// synthetic 384x216 frame: dark background, optional 3 stars top-right
function frame(kind) {
  const W = 384, H = 216, b = Buffer.alloc(W * H * 3, 20);
  const col = kind === 'wanted' ? [245, 245, 245] : kind === 'red' ? [225, 35, 35] : null;
  // real GTA VI layout: 6 slots, 7px apart from x=340, y=9; earned stars fill from the right
  if (col) for (let s = 3; s < 6; s++) {
    const cx = 340 + 7 * s, cy = 9;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const k = ((cy + y) * W + cx + x) * 3; b[k] = col[0]; b[k + 1] = col[1]; b[k + 2] = col[2]; }
  }
  return { b, W, H };
}
let mode = 'none';
const d = spawn(process.execPath, [path.join(__dirname, '../service/daemon/hypergame.js')], { env: Object.assign({}, process.env, { HYPERGAME_DATA: DATA, HYPERGAME_NO_TV: '1' }), stdio: ['ignore', 'pipe', 'pipe'] });
process.on('exit', () => { try { d.kill(); } catch (e) {} });
let dlog = ''; d.stdout.on('data', x => (dlog += x)); d.stderr.on('data', x => (dlog += x));

const get = p => new Promise(res => http.get({ host: '127.0.0.1', port: 28095, path: p }, r => { let s = ''; r.on('data', x => (s += x)); r.on('end', () => res({ code: r.statusCode, body: s, type: r.headers['content-type'] })); }));
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await sleep(800);
  const pc = net.connect(29401, '127.0.0.1');
  pc.on('data', () => {});
  await new Promise(r => pc.on('connect', r));
  pc.write(fb.encodeRegister('PicCap-test', 150));
  const iv = setInterval(() => { const f = frame(mode); pc.write(fb.encodeImage(f.b, f.W, f.H, -1)); }, 33);
  const st = async () => JSON.parse((await get('/api/status')).body);
  const check = (name, ok, extra = '') => console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  ' + extra : ''));

  await sleep(1500);
  let s = await st();
  check('relay passes PicCap frames to HyperHDR', seen.picImages > 20, `upstream got ${seen.picImages}`);
  check('status sees PicCap source', s.relay.sources[0] && s.relay.sources[0].origin === 'PicCap-test');
  check('no effect when no stars', !s.effect && seen.hgImages === 0);
  const pngr = await get('/api/frame.png');
  check('frame.png served', pngr.code === 200 && pngr.type === 'image/png', 'local request (no PIN)');

  mode = 'wanted'; await sleep(1300);
  s = await st();
  check('wanted detected -> police effect', s.effect && s.effect.type === 'police' && s.effect.options.pattern === 'double', JSON.stringify(s.scripts.find(x => x.id === 'gta6').result.debug));
  await sleep(400);
  check('HyperGame registered @100 and streams images', seen.hgRegister && seen.hgRegister.priority === 100 && seen.hgImages > 5, `images ${seen.hgImages}, last ${seen.hgLast && seen.hgLast.width}x${seen.hgLast && seen.hgLast.height}`);

  // master brightness halves the effect output
  await new Promise(res => { const q = http.request({ host: '127.0.0.1', port: 28095, path: '/api/settings', method: 'PUT', headers: { 'Content-Type': 'application/json' } }, r => { r.resume(); r.on('end', res); }); q.end('{"effectBrightness":50}'); });
  await sleep(150); seen.hgMax = 0; await sleep(1200);
  check('master brightness 50% scales output', seen.hgMax > 100 && seen.hgMax <= 128, 'peak channel ' + seen.hgMax);

  mode = 'red'; await sleep(1500);
  s = await st();
  check('red stars -> slow police (searching)', s.effect && s.effect.options.pattern === 'split' && s.effect.options.speed === 0.35, s.reason);

  mode = 'none'; await sleep(1500);
  s = await st();
  check('still holding during exit time', !!s.effect);
  await sleep(1600);
  s = await st();
  check('clears after exit time -> back to HyperHDR', !s.effect && seen.clears.includes(100), 'clears ' + JSON.stringify(seen.clears));

  // auth from non-local: simulate by checking login endpoint behaviour is wired
  const lr = await new Promise(res => { const q = http.request({ host: '127.0.0.1', port: 28095, path: '/api/login', method: 'POST' }, r => res(r.statusCode)); q.end('{"pin":"000000"}'); });
  check('wrong PIN rejected', lr === 403);

  clearInterval(iv); pc.destroy(); d.kill();
  await sleep(300);
  if (process.env.SHOWLOG) console.log(dlog);
  fs.rmSync(DATA, { recursive: true, force: true });
  process.exit(0);
})();
