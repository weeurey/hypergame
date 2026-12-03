'use strict';
// HyperGame daemon: watches PicCap's frames, runs game scripts, drives HyperHDR effects,
// and serves the web interface.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { Relay } = require('./lib/relay');
const { Output, EFFECTS, withDefaults } = require('./lib/effects');
const { ScriptStore } = require('./lib/scripts');
const { InputWatcher, PicCap, inputLabel } = require('./lib/tv');
const png = require('./lib/png');

const VERSION = require('./version.json').version;
const DATA = process.env.HYPERGAME_DATA || '/home/root/.config/HyperGame';
const CFG_FILE = path.join(DATA, 'config.json');
const CAP_DIR = path.join(DATA, 'captures');
const WEB = path.join(__dirname, 'web');
const MAX_BODY = 8 * 1024 * 1024;

// ---------- logging ----------
const logLines = [];
function log(msg) {
  const line = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' ' + msg;
  logLines.push(line); if (logLines.length > 300) logLines.shift();
  console.log(line);
}

// ---------- config ----------
const DEFAULTS = {
  enabled: true,
  analysisFps: 10,
  effectPriority: 100,
  effectBrightness: 100,
  relay: { listenPort: 19401, upstreamHost: '127.0.0.1', upstreamPort: 19400, passthrough: true },
  webPort: 8095,
  pin: null,
  inputNames: {},
  seenInputs: ['com.webos.app.hdmi1', 'com.webos.app.hdmi2', 'com.webos.app.hdmi3', 'com.webos.app.hdmi4'],
  scripts: { gta6: { enabled: true, inputs: ['com.webos.app.hdmi1', 'com.webos.app.hdmi2', 'com.webos.app.hdmi3', 'com.webos.app.hdmi4'] } },
};
let cfg;
function loadConfig() {
  fs.mkdirSync(DATA, { recursive: true });
  try { cfg = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch (e) { cfg = {}; }
  cfg = Object.assign({}, DEFAULTS, cfg, { relay: Object.assign({}, DEFAULTS.relay, cfg.relay || {}) });
  if (!cfg.pin) { cfg.pin = String(crypto.randomInt(100000, 1000000)); saveConfig(); }
}
let saveTimer = null;
function saveConfig() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { fs.writeFileSync(CFG_FILE + '.tmp', JSON.stringify(cfg, null, 2)); fs.renameSync(CFG_FILE + '.tmp', CFG_FILE); }, 200);
}
function scriptCfg(id) { if (!cfg.scripts[id]) cfg.scripts[id] = { enabled: false, inputs: [] }; return cfg.scripts[id]; }

loadConfig();

// ---------- core ----------
const relay = new Relay({ log, listenPort: cfg.relay.listenPort, upstream: cfg.relay.passthrough ? { host: cfg.relay.upstreamHost, port: cfg.relay.upstreamPort } : null });
const output = new Output({ log, host: cfg.relay.upstreamHost, port: cfg.relay.upstreamPort, getPriority: () => cfg.effectPriority, getBrightness: () => cfg.effectBrightness });
const store = new ScriptStore({ builtinDir: path.join(__dirname, 'scripts'), userDir: path.join(DATA, 'scripts'), log });
store.loadAll();

let currentInput = null;
let inputOverride = null; // for testing from the UI
let testEffectUntil = 0;
const results = {}; // script id -> {raw, state, debug, error, at}
let activeReason = null;

function effectiveInput() { return inputOverride || currentInput; }

const inputs = new InputWatcher({
  log,
  onChange(appId) {
    currentInput = appId;
    if (appId && !cfg.seenInputs.includes(appId)) { cfg.seenInputs.push(appId); saveConfig(); }
    for (const s of store.list()) s.reset();
  },
});

function scriptWantsInput(s, c) {
  const list = c.inputs && c.inputs.length ? c.inputs : (s.def && s.def.inputs) || [];
  if (list.includes('*')) return true; // "any input" chosen explicitly
  return list.includes(effectiveInput()); // nothing chosen = never runs
}

function tick() {
  const now = Date.now();
  if (testEffectUntil && now < testEffectUntil) return;
  if (testEffectUntil && now >= testEffectUntil) { testEffectUntil = 0; output.stop(); }
  const frame = relay.frame(3000);
  let want = null;
  for (const s of store.list()) {
    const c = scriptCfg(s.id);
    if (!c.enabled || s.error || !cfg.enabled || !scriptWantsInput(s, c)) {
      if (s.state) s.reset();
      results[s.id] = { inactive: true, reason: !cfg.enabled ? 'HyperGame is paused' : !c.enabled ? 'script is off' : s.error ? 'script has an error' : (c.inputs && c.inputs.length ? 'not on a selected input' : 'no input chosen') };
      continue;
    }
    if (!frame) { s.reset(); results[s.id] = { inactive: true, reason: 'no picture from PicCap' }; continue; }
    const r = s.run(frame, c);
    const state = s.step(r.state, c, now);
    results[s.id] = { raw: r.state, state, debug: r.debug, error: r.error, ms: s.lastRunMs, at: now };
    if (state && !want) {
      const st = s.resolvedStates(c)[state];
      want = { effect: { type: st.effect, options: st.options }, source: `${s.def.name}: ${st.label}` };
    }
  }
  activeReason = want ? want.source : null;
  output.set(want && want.effect, want && want.source);
}

let loop = null;
function startLoop() { clearInterval(loop); loop = setInterval(tick, Math.round(1000 / Math.max(1, Math.min(30, cfg.analysisFps)))); }

// ---------- captures ----------
function listCaptures() {
  if (!fs.existsSync(CAP_DIR)) return [];
  return fs.readdirSync(CAP_DIR).filter(f => f.endsWith('.json')).map(f => { try { return JSON.parse(fs.readFileSync(path.join(CAP_DIR, f), 'utf8')); } catch (e) { return null; } })
    .filter(Boolean).sort((a, b) => b.time - a.time);
}
function saveCapture(frame, label, source) {
  fs.mkdirSync(CAP_DIR, { recursive: true });
  const id = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
  fs.writeFileSync(path.join(CAP_DIR, id + '.rgb'), frame.rgb);
  const meta = { id, label: String(label || '').slice(0, 80), width: frame.width, height: frame.height, time: Date.now(), input: cfg.inputNames[effectiveInput()] || inputLabel(effectiveInput()), source };
  fs.writeFileSync(path.join(CAP_DIR, id + '.json'), JSON.stringify(meta));
  return meta;
}
function loadCapture(id) {
  if (!/^[a-z0-9]+$/.test(id)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(CAP_DIR, id + '.json'), 'utf8'));
    return { meta, frame: { width: meta.width, height: meta.height, rgb: fs.readFileSync(path.join(CAP_DIR, id + '.rgb')) } };
  } catch (e) { return null; }
}

// ---------- HyperHDR effect list (for the "built-in effect" option) ----------
let hyperhdrEffects = [];
async function refreshHyperhdrEffects() {
  const r = await output.json({ command: 'serverinfo' });
  if (r && r.info && r.info.effects) hyperhdrEffects = r.info.effects.map(e => e.name);
}

// ---------- web ----------
const sessions = new Map(); // token -> expiry
function isLocal(req) { const a = req.socket.remoteAddress || ''; return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1'; }
function cookieToken(req) { const m = /(?:^|;\s*)hg=([a-f0-9]{48})/.exec(req.headers.cookie || ''); return m && m[1]; }
function authed(req) {
  if (isLocal(req)) return true;
  const t = cookieToken(req);
  if (t && sessions.get(t) > Date.now()) { sessions.set(t, Date.now() + 30 * 864e5); return true; }
  return false;
}
const loginFails = new Map();

function send(res, code, body, type = 'application/json') {
  const data = type === 'application/json' ? JSON.stringify(body) : body;
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}
function readBody(req, raw = false) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > MAX_BODY) { reject(new Error('upload too large')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => { const b = Buffer.concat(chunks); if (raw) return resolve(b); try { resolve(b.length ? JSON.parse(b.toString('utf8')) : {}); } catch (e) { reject(new Error('bad JSON')); } });
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };

function scriptDetail(s) {
  const c = scriptCfg(s.id);
  return Object.assign(s.meta(c), {
    source: s.source,
    settingsSchema: s.settingsSchema(),
    settings: s.def ? s.resolvedSettings(c) : {},
    states: s.def ? s.resolvedStates(c) : {},
    defaultStates: s.def ? s.def.states : {},
    result: results[s.id] || null,
  });
}

function status(req) {
  const local = isLocal(req);
  return {
    version: VERSION, enabled: cfg.enabled,
    input: { appId: effectiveInput(), label: cfg.inputNames[effectiveInput()] || inputLabel(effectiveInput()), real: currentInput, override: inputOverride },
    relay: relay.status(),
    frame: (() => { const f = relay.frame(3000); return f ? { width: f.width, height: f.height } : null; })(),
    effect: output.describe(), effectError: output.lastError, reason: activeReason, testing: testEffectUntil > Date.now(),
    scripts: store.list().map(s => Object.assign(s.meta(scriptCfg(s.id)), { result: results[s.id] || null })),
    pin: local ? cfg.pin : undefined, local,
    urls: local ? Object.values(require('os').networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a.address)).sort((a, b) => (b.address.startsWith('192.168.') ? 1 : 0) - (a.address.startsWith('192.168.') ? 1 : 0)).map(a => `http://${a.address}:${cfg.webPort}`) : undefined,
  };
}

async function api(req, res, url) {
  const p = url.pathname, m = req.method;
  let mm;
  if (p === '/api/ping') return send(res, 200, { ok: true, version: VERSION });
  if (p === '/api/login' && m === 'POST') {
    const ip = req.socket.remoteAddress, f = loginFails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) return send(res, 429, { error: 'too many tries, wait a minute' });
    const b = await readBody(req);
    if (String(b.pin || '') !== cfg.pin) { f.n++; if (f.n >= 5) { f.until = Date.now() + 60000; f.n = 0; } loginFails.set(ip, f); return send(res, 403, { error: 'wrong PIN' }); }
    loginFails.delete(ip);
    const t = crypto.randomBytes(24).toString('hex'); sessions.set(t, Date.now() + 30 * 864e5);
    res.setHeader('Set-Cookie', `hg=${t}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Strict`);
    return send(res, 200, { ok: true });
  }
  if (!authed(req)) return send(res, 401, { error: 'login required' });
  // simple CSRF guard for state-changing requests from browsers
  if (m !== 'GET' && !isLocal(req) && req.headers['x-hypergame'] !== '1') return send(res, 403, { error: 'missing header' });

  if (p === '/api/status') return send(res, 200, status(req));
  if (p === '/api/log') return send(res, 200, { lines: logLines });
  if (p === '/api/effects') { await refreshHyperhdrEffects(); return send(res, 200, { effects: EFFECTS, hyperhdrEffects }); }
  if (p === '/api/frame.png') {
    const f = relay.frame(10000);
    if (!f) return send(res, 404, { error: 'no picture from PicCap yet' });
    return send(res, 200, png.encode(f.rgb, f.width, f.height), 'image/png');
  }
  if (p === '/api/settings' && m === 'GET') return send(res, 200, { enabled: cfg.enabled, analysisFps: cfg.analysisFps, effectPriority: cfg.effectPriority, effectBrightness: cfg.effectBrightness, relay: cfg.relay, inputNames: cfg.inputNames, inputs: cfg.seenInputs.map(id => ({ id, label: cfg.inputNames[id] || inputLabel(id) })), pin: cfg.pin });
  if (p === '/api/settings' && m === 'PUT') {
    const b = await readBody(req);
    if (typeof b.enabled === 'boolean') cfg.enabled = b.enabled;
    if (b.analysisFps) { cfg.analysisFps = Math.max(1, Math.min(30, Number(b.analysisFps) || 10)); startLoop(); }
    if (b.effectPriority) { const v = Number(b.effectPriority); if (v >= 2 && v <= 253) { output.stop(); cfg.effectPriority = v; } }
    if (b.effectBrightness !== undefined) { const v = Number(b.effectBrightness); if (v >= 0 && v <= 100) cfg.effectBrightness = Math.round(v); }
    if (b.inputNames && typeof b.inputNames === 'object') cfg.inputNames = b.inputNames;
    if (b.newPin) cfg.pin = String(crypto.randomInt(100000, 1000000));
    if (!cfg.enabled) output.stop();
    saveConfig();
    return send(res, 200, { ok: true });
  }
  if (p === '/api/input-override' && m === 'POST') { const b = await readBody(req); inputOverride = b.appId || null; for (const s of store.list()) s.reset(); return send(res, 200, { ok: true }); }
  if (p === '/api/piccap' && m === 'GET') { const s = await PicCap.getSettings(); return send(res, 200, s); }
  if (p === '/api/piccap/route' && m === 'POST') {
    const b = await readBody(req);
    const port = b.mode === 'direct' ? cfg.relay.upstreamPort : cfg.relay.listenPort;
    return send(res, 200, await PicCap.route(port));
  }

  if (p === '/api/effects/test' && m === 'POST') {
    const b = await readBody(req);
    if (!EFFECTS[b.type]) return send(res, 400, { error: 'unknown effect' });
    testEffectUntil = Date.now() + Math.min(30000, Number(b.ms) || 6000);
    output.set({ type: b.type, options: withDefaults(b.type, b.options) }, 'test');
    return send(res, 200, { ok: true });
  }
  if (p === '/api/effects/stop' && m === 'POST') { testEffectUntil = 0; output.stop(); return send(res, 200, { ok: true }); }

  if (p === '/api/scripts' && m === 'GET') return send(res, 200, { scripts: store.list().map(s => s.meta(scriptCfg(s.id))) });
  if (p === '/api/scripts/template' && m === 'GET') return send(res, 200, { source: fs.readFileSync(path.join(__dirname, 'scripts', 'template.js'), 'utf8') });
  if (p === '/api/scripts' && m === 'POST') {
    const b = await readBody(req);
    const chk = store.check(String(b.source || ''));
    if (!chk.ok) return send(res, 400, { error: chk.error });
    const s = store.saveUser(chk.name, String(b.source));
    Object.assign(scriptCfg(s.id), { enabled: false }); saveConfig();
    return send(res, 200, { id: s.id });
  }
  if ((mm = /^\/api\/scripts\/([a-z0-9_-]+)(\/[a-z]+)?$/.exec(p))) {
    const s = store.get(mm[1]); const sub = mm[2];
    if (!s) return send(res, 404, { error: 'no such script' });
    if (!sub && m === 'GET') return send(res, 200, scriptDetail(s));
    if (!sub && m === 'DELETE') { store.remove(s.id); delete cfg.scripts[s.id]; saveConfig(); return send(res, 200, { ok: true }); }
    if (sub === '/config' && m === 'PUT') {
      const b = await readBody(req), c = scriptCfg(s.id);
      if (typeof b.enabled === 'boolean') c.enabled = b.enabled;
      if (Array.isArray(b.inputs)) c.inputs = b.inputs.map(String);
      if (b.settings && typeof b.settings === 'object') c.settings = b.settings;
      if (b.states && typeof b.states === 'object') c.states = b.states;
      if (b.reset) { delete c.settings; delete c.states; }
      s.reset(); saveConfig();
      return send(res, 200, scriptDetail(s));
    }
    if (sub === '/source' && m === 'PUT') {
      const b = await readBody(req);
      const chk = store.check(String(b.source || ''));
      if (!chk.ok) return send(res, 400, { error: chk.error });
      const ns = store.saveUser(chk.name, String(b.source), s.id);
      return send(res, 200, scriptDetail(ns));
    }
    if (sub === '/duplicate' && m === 'POST') {
      const ns = store.saveUser((s.def ? s.def.name : s.id) + ' copy', s.source.replace(/name:\s*(['"])(.*?)\1/, (a, q, n) => `name: ${q}${n} (copy)${q}`));
      cfg.scripts[ns.id] = Object.assign({}, JSON.parse(JSON.stringify(scriptCfg(s.id))), { enabled: false }); saveConfig();
      return send(res, 200, { id: ns.id });
    }
    if (sub === '/test' && m === 'POST') {
      const b = await readBody(req);
      const cap = b.capture ? loadCapture(String(b.capture)) : null;
      const frame = cap ? cap.frame : relay.frame(10000);
      if (!frame) return send(res, 404, { error: 'no picture to test against' });
      const c = Object.assign({}, scriptCfg(s.id), b.settings ? { settings: b.settings } : {});
      const saved = s.memory; s.memory = {};
      const r = s.run(frame, c); s.memory = saved;
      return send(res, 200, r);
    }
    return send(res, 405, { error: 'method not allowed' });
  }

  if (p === '/api/captures' && m === 'GET') return send(res, 200, { captures: listCaptures() });
  if (p === '/api/captures' && m === 'POST') {
    const b = await readBody(req);
    const f = relay.frame(10000);
    if (!f) return send(res, 404, { error: 'no picture from PicCap right now' });
    return send(res, 200, saveCapture(f, b.label, 'tv'));
  }
  if (p === '/api/captures/upload' && m === 'POST') {
    const raw = await readBody(req, true);
    let img;
    try { img = png.decode(raw); } catch (e) { return send(res, 400, { error: e.message }); }
    const fr = relay.frame(60000);
    img = png.scaleToFit(img, fr ? fr.width : 384, fr ? fr.height : 216);
    return send(res, 200, saveCapture(img, url.searchParams.get('label') || 'uploaded screenshot', 'upload'));
  }
  if ((mm = /^\/api\/captures\/([a-z0-9]+)(\.png)?$/.exec(p))) {
    const cap = loadCapture(mm[1]);
    if (!cap) return send(res, 404, { error: 'no such capture' });
    if (m === 'DELETE') { for (const ext of ['.rgb', '.json']) fs.rmSync(path.join(CAP_DIR, mm[1] + ext), { force: true }); return send(res, 200, { ok: true }); }
    if (mm[2]) return send(res, 200, png.encode(cap.frame.rgb, cap.frame.width, cap.frame.height), 'image/png');
    return send(res, 200, cap.meta);
  }
  return send(res, 404, { error: 'not found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    let f = url.pathname === '/' ? '/index.html' : url.pathname;
    f = path.normalize(f).replace(/^(\.\.[/\\])+/, '');
    const fp = path.join(WEB, f);
    if (!fp.startsWith(WEB) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) return send(res, 404, 'not found', 'text/plain');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(fp).pipe(res);
  } catch (e) {
    log('web error: ' + e.stack);
    if (!res.headersSent) send(res, 500, { error: e.message });
  }
});

// ---------- start ----------
function shutdown() { output.stop(); setTimeout(() => process.exit(0), 300); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('uncaughtException', e => log('uncaught: ' + (e.stack || e)));

log(`HyperGame ${VERSION} starting (data in ${DATA})`);
relay.start();
if (!process.env.HYPERGAME_NO_TV) inputs.start();
server.listen(cfg.webPort, '0.0.0.0', () => log(`web interface on :${cfg.webPort}`));
startLoop();
refreshHyperhdrEffects();
// make sure PicCap sends to us (only when relaying)
if (!process.env.HYPERGAME_NO_TV && cfg.relay.passthrough && cfg.autoRoute !== false) {
  setTimeout(async () => { const r = await PicCap.route(cfg.relay.listenPort); log('PicCap routing: ' + JSON.stringify(r)); }, 2000);
}

module.exports = { tick };
