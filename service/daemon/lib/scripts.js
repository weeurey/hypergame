'use strict';
// Game scripts: a JS file that calls script({...}) once. See scripts/template.js for the API.
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

// ---------- helpers given to detect() ----------
function rgbToHsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; }
  return [h, mx ? d / mx : 0, mx / 255];
}

function makeHelpers(memory) {
  const rect = (frame, region) => {
    const [rx, ry, rw, rh] = region || [0, 0, 1, 1];
    const x0 = Math.max(0, Math.floor(rx * frame.width)), y0 = Math.max(0, Math.floor(ry * frame.height));
    const x1 = Math.min(frame.width, Math.ceil((rx + rw) * frame.width)), y1 = Math.min(frame.height, Math.ceil((ry + rh) * frame.height));
    return { x0, y0, x1, y1, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  };
  const each = (frame, region, fn) => {
    const R = rect(frame, region), d = frame.rgb, W = frame.width;
    for (let y = R.y0; y < R.y1; y++) for (let x = R.x0; x < R.x1; x++) { const k = (y * W + x) * 3; fn(d[k], d[k + 1], d[k + 2], x, y); }
    return R;
  };
  const colorDistance = (r, g, b, c) => { const dr = r - c[0], dg = g - c[1], db = b - c[2]; return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db); };
  return {
    rect,
    each,
    hsv: rgbToHsv,
    colorDistance,
    // fraction (0..1) of pixels in region for which test(r,g,b,x,y) is truthy
    count(frame, region, test) { let n = 0, t = 0; each(frame, region, (r, g, b, x, y) => { t++; if (test(r, g, b, x, y)) n++; }); return t ? n / t : 0; },
    // fraction of pixels within `tolerance` of colour [r,g,b]
    matchColor(frame, region, color, tolerance = 60) { let n = 0, t = 0; each(frame, region, (r, g, b) => { t++; if (colorDistance(r, g, b, color) <= tolerance) n++; }); return t ? n / t : 0; },
    average(frame, region) { let r = 0, g = 0, b = 0, t = 0; each(frame, region, (R, G, B) => { r += R; g += G; b += B; t++; }); return t ? [r / t, g / t, b / t] : [0, 0, 0]; },
    isWhite(r, g, b, minValue = 200, maxSpread = 45) { return Math.min(r, g, b) >= minValue && Math.max(r, g, b) - Math.min(r, g, b) <= maxSpread; },
    isRed(r, g, b, minValue = 110, minSat = 0.5) { const [h, s, v] = rgbToHsv(r, g, b); return (h <= 18 || h >= 340) && s >= minSat && v * 255 >= minValue; },
    isBlue(r, g, b, minValue = 110, minSat = 0.5) { const [h, s, v] = rgbToHsv(r, g, b); return h >= 200 && h <= 250 && s >= minSat && v * 255 >= minValue; },
    // Count separate blobs of matching pixels in a region (4-connected); useful for counting stars
    blobs(frame, region, test, minSize = 2) {
      const R = rect(frame, region), seen = new Uint8Array(R.w * R.h), d = frame.rgb, W = frame.width, sizes = [];
      const ok = (x, y) => { const k = (y * W + x) * 3; return test(d[k], d[k + 1], d[k + 2], x, y); };
      for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
        const i = y * R.w + x; if (seen[i]) continue; seen[i] = 1;
        if (!ok(R.x0 + x, R.y0 + y)) continue;
        let size = 0; const st = [i];
        while (st.length) {
          const j = st.pop(); size++; const jx = j % R.w, jy = (j / R.w) | 0;
          for (const [nx, ny] of [[jx + 1, jy], [jx - 1, jy], [jx, jy + 1], [jx, jy - 1]]) {
            if (nx < 0 || ny < 0 || nx >= R.w || ny >= R.h) continue;
            const ni = ny * R.w + nx; if (seen[ni]) continue; seen[ni] = 1;
            if (ok(R.x0 + nx, R.y0 + ny)) st.push(ni);
          }
        }
        if (size >= minSize) sizes.push(size);
      }
      return sizes;
    },
    // memory persists between frames (per script), e.g. for spotting flashing
    memory,
    now: () => Date.now(),
  };
}

function frameView(frame) {
  return {
    width: frame.width, height: frame.height, rgb: frame.rgb,
    get(x, y) { const k = ((y | 0) * frame.width + (x | 0)) * 3; return [frame.rgb[k], frame.rgb[k + 1], frame.rgb[k + 2]]; },
  };
}

// ---------- loading ----------
function compile(source, filename) {
  let def = null;
  const logs = [];
  const sandbox = {
    script(d) { def = d; },
    console: { log: (...a) => logs.push(a.map(String).join(' ')), warn: (...a) => logs.push(a.map(String).join(' ')), error: (...a) => logs.push(a.map(String).join(' ')) },
    Math, JSON, Number, String, Array, Object, Boolean, Date, isFinite, isNaN, parseInt, parseFloat,
  };
  const ctx = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  new vm.Script(source, { filename }).runInContext(ctx, { timeout: 1000 });
  if (!def || typeof def !== 'object') throw new Error('script must call script({ ... })');
  if (!def.name) throw new Error('script needs a name');
  if (typeof def.detect !== 'function') throw new Error('script needs a detect(frame, settings, h) function');
  if (!def.states || typeof def.states !== 'object' || !Object.keys(def.states).length) throw new Error('script needs at least one entry in states');
  ctx.__def = def;
  const call = new vm.Script('__def.detect(__frame, __settings, __h)', { filename: filename + ':detect' });
  return { def, ctx, call, logs };
}

class Script {
  constructor({ id, file, builtin, source }) {
    this.id = id; this.file = file; this.builtin = builtin; this.source = source;
    this.error = null; this.def = null; this.memory = {};
    this.state = null; this.candidate = null; this.candidateSince = 0; this.lastSeen = 0;
    this.lastResult = null; this.lastRunMs = 0;
    try { Object.assign(this, compile(source, file)); } catch (e) { this.error = e.message; }
  }

  meta(cfg) {
    const d = this.def || {};
    return {
      id: this.id, builtin: this.builtin, error: this.error,
      name: d.name || this.id, description: d.description || '', version: d.version || '', author: d.author || '',
      enabled: !!cfg.enabled, inputs: cfg.inputs || d.inputs || [], state: this.state,
    };
  }

  settingsSchema() { return (this.def && this.def.settings) || {}; }

  resolvedSettings(cfg) {
    const out = {};
    for (const [k, spec] of Object.entries(this.settingsSchema())) out[k] = cfg.settings && cfg.settings[k] !== undefined ? cfg.settings[k] : spec.default;
    return out;
  }

  resolvedStates(cfg) {
    const out = {};
    for (const [k, st] of Object.entries((this.def && this.def.states) || {})) {
      const o = (cfg.states && cfg.states[k]) || {};
      out[k] = {
        label: st.label || k,
        effect: o.effect || st.effect || 'police',
        options: Object.assign({}, st.options || {}, o.options || {}),
        enterMs: o.enterMs ?? st.enterMs ?? 400,
        exitMs: o.exitMs ?? st.exitMs ?? 2000,
      };
    }
    return out;
  }

  // run detection once on a frame; returns {state, debug}
  run(frame, cfg) {
    if (!this.def) return { state: null, error: this.error };
    this.ctx.__frame = frameView(frame);
    this.ctx.__settings = this.resolvedSettings(cfg);
    this.ctx.__h = makeHelpers(this.memory);
    const t = Date.now();
    let r;
    try { r = this.call.runInContext(this.ctx, { timeout: 200 }); }
    catch (e) { this.lastRunMs = Date.now() - t; return { state: null, error: e.message }; }
    this.lastRunMs = Date.now() - t;
    let state = r, debug = null;
    if (r && typeof r === 'object') { state = r.state; debug = r.debug || null; }
    if (state !== null && state !== undefined && !(this.def.states && this.def.states[state])) return { state: null, debug, error: `detect returned unknown state "${state}"` };
    return { state: state || null, debug };
  }

  // feed a raw detection through the enter/exit hold times; returns the stable state
  step(raw, cfg, now = Date.now()) {
    const states = this.resolvedStates(cfg);
    if (raw) this.lastSeen = now;
    if (raw !== this.candidate) { this.candidate = raw; this.candidateSince = now; }
    if (raw && raw !== this.state) {
      if (now - this.candidateSince >= (states[raw] ? states[raw].enterMs : 0)) this.state = raw;
    } else if (!raw && this.state) {
      if (now - this.lastSeen >= (states[this.state] ? states[this.state].exitMs : 0)) this.state = null;
    }
    return this.state;
  }

  reset() { this.state = null; this.candidate = null; this.memory = {}; }
}

class ScriptStore {
  constructor({ builtinDir, userDir, log }) { this.builtinDir = builtinDir; this.userDir = userDir; this.log = log; this.scripts = new Map(); }

  loadAll() {
    const prev = this.scripts; this.scripts = new Map();
    const add = (dir, builtin) => {
      if (!fs.existsSync(dir)) return;
      for (const f of fs.readdirSync(dir).sort()) {
        if (!f.endsWith('.js') || f === 'template.js') continue;
        const id = (builtin ? '' : 'user-') + f.slice(0, -3);
        this.scripts.set(id, this.make(id, path.join(dir, f), builtin, prev.get(id)));
      }
    };
    add(this.builtinDir, true);
    add(this.userDir, false);
  }

  make(id, file, builtin, prev) {
    const source = fs.readFileSync(file, 'utf8');
    const s = new Script({ id, file, builtin, source });
    if (s.error) this.log(`script ${id}: ${s.error}`);
    if (prev && prev.state && !s.error) s.state = prev.state;
    return s;
  }

  get(id) { return this.scripts.get(id); }
  list() { return [...this.scripts.values()]; }

  // validate without saving
  check(source) { try { const r = compile(source, 'check.js'); return { ok: true, name: r.def.name }; } catch (e) { return { ok: false, error: e.message }; } }

  saveUser(name, source, existingId) {
    let file;
    if (existingId) {
      const s = this.get(existingId);
      if (!s || s.builtin) throw new Error('only your own scripts can be edited; duplicate a built-in one first');
      file = s.file;
    } else {
      fs.mkdirSync(this.userDir, { recursive: true });
      let base = String(name || 'script').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'script';
      let n = base, i = 2;
      while (fs.existsSync(path.join(this.userDir, n + '.js'))) n = `${base}-${i++}`;
      if (!ID_RE.test(n)) throw new Error('bad script name');
      file = path.join(this.userDir, n + '.js');
    }
    fs.writeFileSync(file + '.tmp', source); fs.renameSync(file + '.tmp', file);
    const id = 'user-' + path.basename(file, '.js');
    const s = this.make(id, file, false, this.get(id));
    this.scripts.set(id, s);
    return s;
  }

  remove(id) {
    const s = this.get(id);
    if (!s || s.builtin) throw new Error('only your own scripts can be deleted');
    fs.unlinkSync(s.file); this.scripts.delete(id);
  }
}

module.exports = { ScriptStore, makeHelpers, rgbToHsv };
