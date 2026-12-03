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
const want = { f1: 'wanted', f2: 'wanted', f3: 'wanted', f4: 'wanted', f5: 'wanted', f6: 'wanted', 'red-stars': 'searching', 'no-wanted': null };
let fail = 0;
for (const name of Object.keys(want)) {
  const img = png.decode(fs.readFileSync(path.join(__dirname, 'frames', name + '.png')));
  if (name === 'red-stars' || name === 'no-wanted') s.memory = {}; // fresh, no flashing history
  const r = s.run(img, cfg);
  const ok = r.state === want[name]; if (!ok) fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name.padEnd(10), String(r.state).padEnd(10), JSON.stringify(r.debug), r.error || '');
}
process.exit(fail ? 1 : 0);
