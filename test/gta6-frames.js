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

// Real frames: f1..f6 have 5 white stars (and full health); red-stars are searching.
const want = { f1: 'wantedHigh', f2: 'wantedHigh', f3: 'wantedHigh', f4: 'wantedHigh', f5: 'wantedHigh', f6: 'wantedHigh', 'red-stars': 'searching', 'no-wanted': null };
for (const name of Object.keys(want)) {
  if (name === 'red-stars' || name === 'no-wanted') s.memory = {}; // fresh, no flashing/star history
  const r = s.run(load(name), cfg);
  check(name.padEnd(10) + ' ' + String(r.state).padEnd(10), r.state === want[name] && r.debug.hud === 'yes' && r.debug.health === '100%', JSON.stringify(r.debug) + (r.error || ''));
}

// Console captures over HDMI (PicCap), test/frames/live/<id>.rgb: dimmer than the video, white stars ~184.
const live = { mx7s531j130b: 'wantedLow', mx7s4olt7494: 'wantedLow', mx7s98e34493: 'wantedLow', mx7sa5it264e: 'searching', mx7sejzgf261: null };
for (const [id, st] of Object.entries(live)) {
  const f = path.join(__dirname, 'frames', 'live', id + '.rgb');
  if (!fs.existsSync(f)) continue;
  s.memory = {};
  const r = s.run({ width: 384, height: 216, rgb: fs.readFileSync(f) }, cfg);
  check(('live ' + id).padEnd(18) + ' ' + String(r.state), r.state === st, JSON.stringify(r.debug));
}

// Doctored frames. Health: paint the right part of the pink fill with a dark track colour.
const W = 384;
const put = (img, x, y, c) => { const k = (y * W + x) * 3; img.rgb[k] = c[0]; img.rgb[k + 1] = c[1]; img.rgb[k + 2] = c[2]; };
const withHealth = (name, frac) => { const img = load(name); const keep = 14 + Math.round(47 * frac); for (let x = keep; x <= 61; x++) for (let y = 6; y <= 9; y++) put(img, x, y, [70, 40, 55]); return img; };
// Stars: blank all 6 slots to the sky behind them, then draw n white stars from the right.
const withStars = (name, n) => {
  const img = load(name);
  for (let k = 0; k < 6; k++) { const cx = 340 + 7 * k; for (let y = 7; y <= 11; y++) for (let x = cx - 2; x <= cx + 2; x++) put(img, x, y, img.rgb.slice((3 * W + x) * 3, (3 * W + x) * 3 + 3)); }
  for (let k = 6 - n; k < 6; k++) { const cx = 340 + 7 * k; for (let y = 8; y <= 10; y++) for (let x = cx - 1; x <= cx + 1; x++) put(img, x, y, [250, 250, 250]); }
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
