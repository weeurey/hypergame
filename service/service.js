'use strict';
// webOS JS service for HyperGame. Homebrew Channel elevates it to root on install
// (rootRequired). It installs the boot script and starts/stops the daemon, which runs
// as its own long-lived process (JS services are stopped when idle).
const Service = require('webos-service');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');

const ID = 'uk.co.alpacasarecool.hypergame.service';
const service = new Service(ID);
const DIR = __dirname;
const INIT_DIR = '/var/lib/webosbrew/init.d';
const INIT = path.join(INIT_DIR, '80-hypergame');
const DATA = '/home/root/.config/HyperGame';
const PORT = 8095;

function isRoot() { return process.getuid && process.getuid() === 0; }

function ping() {
  return new Promise(resolve => {
    const r = http.get({ host: '127.0.0.1', port: PORT, path: '/api/ping', timeout: 1500 }, res => {
      let b = ''; res.on('data', d => (b += d)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { resolve(null); } });
    });
    r.on('error', () => resolve(null)); r.on('timeout', () => { r.destroy(); resolve(null); });
  });
}

function installInit() {
  fs.mkdirSync(INIT_DIR, { recursive: true });
  const src = fs.readFileSync(path.join(DIR, 'hypergame-init.sh'), 'utf8');
  let cur = null; try { cur = fs.readFileSync(INIT, 'utf8'); } catch (e) { /* none */ }
  if (cur !== src) { fs.writeFileSync(INIT, src); fs.chmodSync(INIT, 0o755); }
}

function sh(cmd) { return new Promise(resolve => execFile('/bin/sh', ['-c', cmd], { timeout: 15000 }, (err, out, errOut) => resolve({ ok: !err, out: String(out) + String(errOut) }))); }

// Re-elevating our service needs `ls-control scan-services`, and that rescan can stop other
// homebrew services, HyperHDR's loader and PicCap included. Bring them back if they're down.
function hyperhdrUp() {
  return new Promise(resolve => {
    const r = http.request({ host: '127.0.0.1', port: 8090, path: '/json-rpc', method: 'POST', timeout: 2000 }, res => { res.resume(); resolve(true); });
    r.on('error', () => resolve(false)); r.on('timeout', () => { r.destroy(); resolve(false); });
    r.end('{"command":"sysinfo"}');
  });
}
function luna(uri, payload) {
  return new Promise(resolve => execFile('/usr/bin/luna-send', ['-n', '1', '-w', '20000', uri, JSON.stringify(payload || {})], { timeout: 25000 }, (err, out) => {
    try { resolve(JSON.parse(String(out).trim().split('\n').pop())); } catch (e) { resolve({ returnValue: false }); }
  }));
}
async function ensureLighting() {
  const fixed = [];
  if (!(await hyperhdrUp())) {
    await luna('luna://org.webosbrew.hyperhdr.loader.service/start');
    for (let i = 0; i < 20 && !(await hyperhdrUp()); i++) await new Promise(r => setTimeout(r, 500));
    fixed.push('hyperhdr');
  }
  const pc = await luna('luna://org.webosbrew.piccap.service/status');
  if (pc.returnValue && !pc.isRunning) { await luna('luna://org.webosbrew.piccap.service/start'); fixed.push('piccap'); }
  return fixed;
}

service.register('status', async msg => {
  const p = await ping();
  let autostart = false; try { fs.accessSync(INIT); autostart = !fs.existsSync(path.join(DATA, 'disabled')); } catch (e) { /* */ }
  msg.respond({ returnValue: true, running: !!p, version: p && p.version, root: isRoot(), autostart, port: PORT });
});

service.register('start', async msg => {
  if (!isRoot()) return msg.respond({ returnValue: false, errorText: 'HyperGame service is not running as root. Reinstall it from Homebrew Channel, or run elevate-service ' + ID });
  try {
    installInit();
    try { fs.unlinkSync(path.join(DATA, 'disabled')); } catch (e) { /* */ }
    const want = JSON.parse(fs.readFileSync(path.join(DIR, 'daemon', 'version.json'), 'utf8')).version;
    const cur = await ping();
    if (cur && cur.version !== want) {
      // updated package: the running daemon still has the old code loaded; the supervisor restarts it
      await sh(`for p in $(pgrep -f "${DIR}/daemon/hypergame.js"); do kill $p; done`);
      await new Promise(r => setTimeout(r, 1000));
    }
    if (!(await ping())) {
      await sh(`${INIT} start`);
      for (let i = 0; i < 30; i++) { const p = await ping(); if (p && p.version === want) break; await new Promise(r => setTimeout(r, 500)); }
    }
    const repaired = await ensureLighting();
    const p = await ping();
    msg.respond({ returnValue: !!p, running: !!p, version: p && p.version, repaired, errorText: p ? undefined : 'daemon did not start; see /tmp/hypergame.log' });
  } catch (e) { msg.respond({ returnValue: false, errorText: e.message }); }
});

service.register('stop', async msg => {
  if (!isRoot()) return msg.respond({ returnValue: false, errorText: 'not root' });
  const r = await sh(`${INIT} stop`);
  msg.respond({ returnValue: true, output: r.out });
});

service.register('log', async msg => {
  let log = ''; try { log = fs.readFileSync('/tmp/hypergame.log', 'utf8').split('\n').slice(-80).join('\n'); } catch (e) { /* */ }
  msg.respond({ returnValue: true, log });
});
