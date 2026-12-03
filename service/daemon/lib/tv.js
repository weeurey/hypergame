'use strict';
// webOS bits: which app/input is in the foreground, and PicCap's target port.
const { spawn, execFile } = require('child_process');

const LUNA = '/usr/bin/luna-send';

function luna(uri, payload = {}, timeout = 8000) {
  return new Promise(resolve => {
    execFile(LUNA, ['-n', '1', '-w', String(timeout), uri, JSON.stringify(payload)], { timeout: timeout + 2000 }, (err, out) => {
      if (err && !out) return resolve({ returnValue: false, errorText: err.message });
      try { resolve(JSON.parse(String(out).trim().split('\n').pop())); } catch (e) { resolve({ returnValue: false, errorText: 'bad response: ' + out }); }
    });
  });
}

function inputLabel(appId) {
  if (!appId) return 'Nothing (TV off or home screen)';
  let m = /^com\.webos\.app\.hdmi(\d)$/.exec(appId);
  if (m) return 'HDMI ' + m[1];
  m = /^com\.webos\.app\.(livetv|tvin)/.exec(appId);
  if (m) return 'Live TV';
  if (appId === 'com.webos.app.home') return 'Home screen';
  return appId;
}

class InputWatcher {
  constructor({ log, onChange }) { this.log = log; this.onChange = onChange; this.appId = null; this.proc = null; this.since = Date.now(); }

  start() {
    const p = spawn(LUNA, ['-i', 'luna://com.webos.applicationManager/getForegroundAppInfo', '{"subscribe":true}']);
    this.proc = p;
    let buf = '';
    p.stdout.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('{')) continue;
        try { const j = JSON.parse(line); if ('appId' in j) this.set(j.appId || null); } catch (e) { /* ignore */ }
      }
    });
    p.on('error', e => this.log('input watcher: ' + e.message));
    p.on('exit', () => { this.proc = null; setTimeout(() => this.start(), 3000); });
  }

  set(appId) {
    if (appId === this.appId) return;
    this.appId = appId; this.since = Date.now();
    this.log(`input: ${inputLabel(appId)} (${appId})`);
    this.onChange(appId);
  }
}

const PicCap = {
  getSettings: () => luna('luna://org.webosbrew.piccap.service/getSettings'),
  status: () => luna('luna://org.webosbrew.piccap.service/status'),
  async route(port) {
    const s = await luna('luna://org.webosbrew.piccap.service/getSettings');
    if (!s.returnValue) return { ok: false, error: s.errorText || 'PicCap not reachable' };
    if (s.address === '127.0.0.1' && s.port === port) return { ok: true, changed: false };
    const r = await luna('luna://org.webosbrew.piccap.service/setSettings', { address: '127.0.0.1', port });
    if (!r.returnValue) return { ok: false, error: r.errorText || 'setSettings failed' };
    // restart the capture so it reconnects to the new port
    await luna('luna://org.webosbrew.piccap.service/stop');
    await new Promise(res => setTimeout(res, 1500));
    const st = await luna('luna://org.webosbrew.piccap.service/start');
    return { ok: true, changed: true, restarted: !!st.returnValue };
  },
};

module.exports = { InputWatcher, PicCap, inputLabel, luna };
