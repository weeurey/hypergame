// Runs the GTA VI script over real captures in test/frames (sequence f1..f6 then doctored ones).
const fs = require('fs'), path = require('path');
const png = require('../service/daemon/lib/png');
const { ScriptStore } = require('../service/daemon/lib/scripts');
const store = new ScriptStore({ builtinDir: path.join(__dirname, '../service/daemon/scripts'), userDir: '/nonexistent', log: console.log });
store.loadAll();
const s = store.get('gta6');
if (s.error) { console.log('script error', s.error); process.exit(1); }
const cfg = { enabled: true, inputs: ['*'] };
if (!fs.existsSync(path.join(__dirname, 'frames', 'f1.png'))) { console.log('SKIP: put real GTA VI captures in test/frames (f1..f6.png, red-stars.png, no-wanted.png) to run this test'); process.exit(0); }
const load = name => png.decode(fs.readFileSync(path.join(__dirname, 'frames', name + '.png')));
let fail = 0;
const check = (label, ok, extra = '') => { if (!ok) fail++; console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra ? '  ' + extra : '')); };

// Real video frames, in order with memory kept (like live play): f1..f6 are wanted with 5 white
// stars. f4 is motion-blurred, so it may read as nothing (the state's exit time holds the lights).
s.memory = {};
for (const name of ['f1', 'f2', 'f3', 'f4', 'f5', 'f6']) {
  const r = s.run(load(name), cfg);
  const ok = name === 'f4' || r.state === 'wanted' || r.state === 'wantedHigh';
  check(name.padEnd(10) + ' ' + String(r.state).padEnd(10), ok && r.debug.hud === 'yes' && r.debug.health === '100%', JSON.stringify(r.debug) + (r.error || ''));
}
s.memory = {};
let r0 = s.run(load('no-wanted'), cfg);
check('no-wanted  null', r0.state === null, JSON.stringify(r0.debug));
// Red stars only count straight after a wanted level.
s.memory = {};
r0 = s.run(load('red-stars'), cfg);
check('red stars on their own -> nothing', r0.state === null, r0.debug.stars);
s.memory = {};
s.run(load('f2'), cfg);
r0 = s.run(load('red-stars'), cfg);
check('white then red stars -> searching', r0.state === 'searching', JSON.stringify(r0.debug));

// Console captures over HDMI (PicCap), test/frames/live/<id>.rgb, captured on the TV. The
// rec* ones are false positives from play: the ammo counter, skies and foliage in that corner.
const live = { mx7s531j130b: 'wantedLow', mx7s4olt7494: 'wantedLow', mx7s98e34493: 'wantedLow', mx7sa5it264e: null, mx7sejzgf261: null, mx7shsiobc6c: null,
  mx7u3a9d3dec: null, mx7u3o0h4d2d: null, mx7u3wpcf479: null, mx7u48o53a05: null, mx7u4ifs32c9: null, mx7u4qsleedf: null, mx7u4x3e7e5b: null,
  mx7u5418746e: null, mx7u5ahv0d73: null, mx7u5h3x003d: null, mx7u5qk4ed70: null,
  mx7ub5rhbcf3: 'wantedLow', mx7ubcin7eb0: 'wantedLow', mx7ubj4fee07: 'wantedLow', mx7uc4yg9e4c: 'wantedLow', mx7ucbeh6f82: 'wantedLow', mx7uchoxae4d: 'wantedLow',
  mx7uaxfa7807: null, mx7ubs86478b: null, mx7ucrkt8de6: null, mx7udd1qfab0: null, mx7ueeov86e6: null, mx7uf7qu4894: null };
const liveImg = id => { const f = path.join(__dirname, 'frames', 'live', id + '.rgb'); return fs.existsSync(f) ? { width: 384, height: 216, rgb: fs.readFileSync(f) } : null; };
for (const [id, st] of Object.entries(live)) {
  const img = liveImg(id); if (!img) continue;
  s.memory = {};
  const r = s.run(img, cfg);
  check(('live ' + id).padEnd(18) + ' ' + String(r.state), r.state === st, JSON.stringify(r.debug));
}
if (liveImg('mx7s531j130b') && liveImg('mx7sa5it264e')) {
  s.memory = {};
  s.run(liveImg('mx7s531j130b'), cfg);
  const r = s.run(liveImg('mx7sa5it264e'), cfg);
  check('live 1 white star then 1 red -> searching', r.state === 'searching', JSON.stringify(r.debug));
}

// Doctored frames. Health: paint the right part of the pink fill with a dark track colour.
const W = 384;
const put = (img, x, y, c) => { const k = (y * W + x) * 3; img.rgb[k] = c[0]; img.rgb[k + 1] = c[1]; img.rgb[k + 2] = c[2]; };
const withHealth = (name, frac) => { const img = load(name); const keep = 14 + Math.round(47 * frac); for (let x = keep; x <= 61; x++) for (let y = 6; y <= 9; y++) put(img, x, y, [70, 40, 55]); return img; };
// Stars: blank all 6 slots to the sky behind them, then stamp n star shapes from the right.
const STAR = [ // darkest channel of a real star, 0..1, 7 wide x 6 tall from its tip
  0.10, 0.07, 0.12, 0.35, 0.06, 0.09, 0.12, 0.09, 0.12, 0.21, 0.88, 0.17, 0.16, 0.15, 0.09, 0.40, 0.99, 0.99, 1.00, 0.37, 0.18,
  0.10, 0.10, 0.71, 1.00, 0.69, 0.13, 0.15, 0.06, 0.16, 0.46, 0.11, 0.47, 0.13, 0.08, 0.00, 0.03, 0.04, 0.04, 0.03, 0.02, 0.04];
const withStars = (name, n) => {
  const img = load(name);
  for (let k = 0; k < 6; k++) { const cx = 340 + 7 * k; for (let y = 5; y <= 12; y++) for (let x = cx - 3; x <= cx + 3; x++) put(img, x, y, img.rgb.slice((3 * W + x) * 3, (3 * W + x) * 3 + 3)); }
  for (let k = 6 - n; k < 6; k++) {
    const cx = 340 + 7 * k;
    for (let j = 0; j < 6; j++) for (let i = 0; i < 7; i++) {
      const x = cx - 3 + i, y = 6 + j, o = (y * W + x) * 3, t = STAR[j * 7 + i];
      put(img, x, y, [0, 1, 2].map(c => Math.round(img.rgb[o + c] + (245 - img.rgb[o + c]) * t)));
    }
  }
  return img;
};
const run = (img, settings) => s.run(img, Object.assign({}, cfg, { settings }));

s.memory = {};
let r = run(withHealth('no-wanted', 0.2));
check('20% health -> lowHealth', r.state === 'lowHealth', JSON.stringify(r.debug));
s.memory = {};
r = run(withHealth('no-wanted', 0.6));
check('60% health -> nothing', r.state === null, r.debug.health);

s.memory = {};
run(withHealth('no-wanted', 0.9));
r = run(withHealth('no-wanted', 0.7));
check('90% -> 70% -> hit', r.state === 'hit', r.debug.health);
r = run(withHealth('no-wanted', 0.7));
check('...still hit while held', r.state === 'hit');

s.memory = {};
run(withHealth('no-wanted', 0.9));
r = run(withHealth('no-wanted', 0.88));
check('90% -> 88% is not a hit', r.state === null, r.debug.health);

// HUD hidden (purple bar painted over): no health states, even with the pink bar gone
s.memory = {};
const hidden = withHealth('no-wanted', 0); for (let x = 14; x <= 55; x++) for (let y = 12; y <= 15; y++) put(hidden, x, y, [20, 20, 20]);
r = run(hidden);
check('HUD hidden -> not low health', r.state === null && r.debug.hud === 'no', JSON.stringify(r.debug));

// Star levels
for (const [n, st] of [[1, 'wantedLow'], [2, 'wantedLow'], [3, 'wanted'], [4, 'wanted'], [5, 'wantedHigh'], [6, 'wantedHigh']]) {
  s.memory = {};
  r = run(withStars('no-wanted', n));
  check(`${n} star(s) -> ${st}`, r.state === st, r.debug.stars);
}
// Star hold: 5 stars then a blink down to 3 keeps the high level; after the hold it steps down
s.memory = {};
run(withStars('no-wanted', 5), { starHoldMs: 150 });
r = run(withStars('no-wanted', 3), { starHoldMs: 150 });
check('5 -> 3 stars held at high', r.state === 'wantedHigh', JSON.stringify(r.debug));
const t0 = Date.now(); while (Date.now() - t0 < 200);
r = run(withStars('no-wanted', 3), { starHoldMs: 150 });
check('...steps down after the hold', r.state === 'wanted', JSON.stringify(r.debug));

// Priority: low health while wanted
s.memory = {};
const both = withStars('no-wanted', 5); { const hp = withHealth('no-wanted', 0.2); for (let x = 14; x <= 61; x++) for (let y = 6; y <= 9; y++) put(both, x, y, hp.rgb.slice((y * W + x) * 3, (y * W + x) * 3 + 3)); }
r = run(both);
check('wanted + low health -> lowHealth (health first)', r.state === 'lowHealth', JSON.stringify(r.debug));
s.memory = {};
r = run(both, { healthFirst: false });
check('...police first when healthFirst is off', r.state === 'wantedHigh');

process.exit(fail ? 1 : 0);
