'use strict';
// Runs the real daemon locally with a fake HyperHDR and a fake PicCap, for UI testing.
// Frames cycle: no stars -> white stars -> red stars every 6s, over a sky-ish gradient.
const net = require('net'), fs = require('fs'), path = require('path'), os = require('os');
const { spawn } = require('child_process');
const fb = require('../service/daemon/lib/fb');
const DATA = process.env.HYPERGAME_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'hg-ui-'));
if (!fs.existsSync(path.join(DATA, 'config.json')))
  fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ relay: { listenPort: 29401, upstreamHost: '127.0.0.1', upstreamPort: 29400, passthrough: true }, webPort: 28095, pin: '123456', scripts: { gta6: { enabled: true, inputs: ['*'] } } }));
net.createServer(c => { const f = new fb.Framer(() => {}); c.on('data', d => f.push(d)); c.on('error', () => {}); }).listen(29400);
function frame(kind) {
  const W = 384, H = 216, b = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const k = (y * W + x) * 3; b[k] = 30 + y / 3; b[k + 1] = 60 + y / 4; b[k + 2] = 120 + x / 6; }
  const col = kind === 'wanted' ? [245, 245, 245] : kind === 'red' ? [225, 35, 35] : null;
  // real GTA VI layout: 6 slots, 7px apart from x=340, y=9; earned stars fill from the right
  if (col) for (let s = 3; s < 6; s++) {
    const cx = 340 + 7 * s, cy = 9;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { const k = ((cy + y) * W + cx + x) * 3; b[k] = col[0]; b[k + 1] = col[1]; b[k + 2] = col[2]; }
  }
  return { b, W, H };
}
const d = spawn(process.execPath, [path.join(__dirname, '../service/daemon/hypergame.js')], { env: Object.assign({}, process.env, { HYPERGAME_DATA: DATA, HYPERGAME_NO_TV: '1' }), stdio: 'inherit' });
process.on('exit', () => d.kill()); process.on('SIGTERM', () => process.exit(0)); process.on('SIGINT', () => process.exit(0));
setTimeout(() => {
  const pc = net.connect(29401, '127.0.0.1'); pc.on('data', () => {}); pc.on('error', () => {});
  pc.on('connect', () => {
    pc.write(fb.encodeRegister('PicCap-fake', 150));
    const modes = ['none', 'wanted', 'red']; const t0 = Date.now();
    setInterval(() => { const m = process.env.MODE || modes[Math.floor((Date.now() - t0) / 6000) % 3]; const f = frame(m); pc.write(fb.encodeImage(f.b, f.W, f.H, -1)); }, 50);
  });
}, 700);
console.log('DATA=' + DATA);
