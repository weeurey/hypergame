'use strict';
// Effects rendered by HyperGame and pushed into HyperHDR as its own flatbuffer source,
// at a priority above PicCap. Stopping clears that priority, so HyperHDR falls back to
// whatever it was showing before (normally PicCap's screen capture).
const net = require('net');
const http = require('http');
const fb = require('./fb');

const W = 48, H = 27; // HyperHDR maps any image size onto the LED layout

const EFFECTS = {
  police: {
    label: 'Police lights',
    options: {
      pattern: { type: 'select', label: 'Pattern', options: [['double', 'Double flash (red, red, blue, blue)'], ['split', 'Split: left and right swap'], ['flash', 'Whole strip red then blue'], ['rotate', 'Rotating beacon']], default: 'double' },
      speed: { type: 'number', label: 'Speed (cycles per second)', min: 0.1, max: 6, step: 0.05, default: 1.5 },
      colorA: { type: 'color', label: 'Colour 1', default: [255, 0, 0] },
      colorB: { type: 'color', label: 'Colour 2', default: [0, 40, 255] },
      brightness: { type: 'number', label: 'Brightness %', min: 5, max: 100, step: 1, default: 100 },
      fade: { type: 'boolean', label: 'Soft fade between colours', default: false },
    },
  },
  pulse: {
    label: 'Pulse',
    options: {
      color: { type: 'color', label: 'Colour', default: [255, 0, 0] },
      speed: { type: 'number', label: 'Speed (pulses per second)', min: 0.05, max: 4, step: 0.05, default: 0.5 },
      brightness: { type: 'number', label: 'Brightness %', min: 5, max: 100, step: 1, default: 100 },
      min: { type: 'number', label: 'Lowest level %', min: 0, max: 100, step: 1, default: 5 },
    },
  },
  strobe: {
    label: 'Strobe',
    options: {
      color: { type: 'color', label: 'Colour', default: [255, 255, 255] },
      speed: { type: 'number', label: 'Flashes per second', min: 0.2, max: 12, step: 0.1, default: 4 },
      brightness: { type: 'number', label: 'Brightness %', min: 5, max: 100, step: 1, default: 100 },
    },
  },
  solid: {
    label: 'Solid colour',
    options: {
      color: { type: 'color', label: 'Colour', default: [255, 120, 0] },
      brightness: { type: 'number', label: 'Brightness %', min: 5, max: 100, step: 1, default: 100 },
    },
  },
  hyperhdr: {
    label: 'HyperHDR built-in effect',
    options: { name: { type: 'hyperhdrEffect', label: 'Effect', default: 'Police Lights Single' } },
  },
};

function withDefaults(type, options) {
  const def = EFFECTS[type];
  const o = {};
  if (!def) return o;
  for (const [k, spec] of Object.entries(def.options)) o[k] = options && options[k] !== undefined ? options[k] : spec.default;
  return o;
}

function scale(c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }
function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

function fill(img, c, x0 = 0, x1 = W) {
  const r = c[0] | 0, g = c[1] | 0, b = c[2] | 0;
  for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) { const k = (y * W + x) * 3; img[k] = r; img[k + 1] = g; img[k + 2] = b; }
}

// t = seconds since effect start
function render(type, o, t, img) {
  const k = (o.brightness ?? 100) / 100;
  const off = [0, 0, 0];
  if (type === 'solid') { fill(img, scale(o.color, k)); return; }
  if (type === 'pulse') {
    const lo = (o.min ?? 5) / 100, v = lo + (1 - lo) * (0.5 - 0.5 * Math.cos(2 * Math.PI * o.speed * t));
    fill(img, scale(o.color, k * v)); return;
  }
  if (type === 'strobe') { const ph = (t * o.speed) % 1; fill(img, ph < 0.35 ? scale(o.color, k) : off); return; }
  if (type === 'police') {
    const A = scale(o.colorA, k), B = scale(o.colorB, k);
    const ph = (t * o.speed) % 1;
    if (o.pattern === 'flash') {
      if (o.fade) fill(img, mix(A, B, 0.5 - 0.5 * Math.cos(2 * Math.PI * ph)));
      else fill(img, ph < 0.5 ? A : B);
    } else if (o.pattern === 'split') {
      const s = o.fade ? 0.5 - 0.5 * Math.cos(2 * Math.PI * ph) : (ph < 0.5 ? 0 : 1);
      fill(img, mix(A, B, s), 0, W >> 1); fill(img, mix(B, A, s), W >> 1, W);
    } else if (o.pattern === 'rotate') {
      // two coloured beams sweeping around the frame edge
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const ang = Math.atan2(y - H / 2, x - W / 2) / (2 * Math.PI) + 0.5; // 0..1
        const dA = Math.abs(((ang - ph + 1.5) % 1) - 0.5), dB = Math.abs(((ang - ph + 1) % 1) - 0.5);
        const wA = Math.max(0, 1 - dA / 0.18), wB = Math.max(0, 1 - dB / 0.18);
        const kk = (y * W + x) * 3;
        img[kk] = Math.min(255, A[0] * wA + B[0] * wB); img[kk + 1] = Math.min(255, A[1] * wA + B[1] * wB); img[kk + 2] = Math.min(255, A[2] * wA + B[2] * wB);
      }
    } else { // double: red red blue blue, with dark gaps, each side alternating
      const slot = Math.floor(ph * 8); // 8 slots per cycle
      const on = slot % 2 === 0;
      const left = slot < 4;
      fill(img, on && left ? A : off, 0, W >> 1);
      fill(img, on && !left ? B : off, W >> 1, W);
    }
    return;
  }
  fill(img, off);
}

class Output {
  constructor({ log, host = '127.0.0.1', port = 19400, jsonPort = 8090, getPriority, getBrightness = () => 100 }) {
    this.log = log; this.host = host; this.port = port; this.jsonPort = jsonPort; this.getPriority = getPriority; this.getBrightness = getBrightness;
    this.active = null; // {type, options, key}
    this.sock = null; this.timer = null; this.t0 = 0; this.img = Buffer.alloc(W * H * 3);
    this.lastError = null;
  }

  describe() { return this.active ? { type: this.active.type, options: this.active.options, source: this.active.source } : null; }

  // effect: {type, options} or null; key identifies "same effect" to avoid restarting animations
  set(effect, source) {
    const key = effect ? JSON.stringify([effect.type, effect.options]) : null;
    if ((this.active && this.active.key) === key) return;
    this.stop();
    if (!effect || !EFFECTS[effect.type]) return;
    const options = withDefaults(effect.type, effect.options);
    this.active = { type: effect.type, options, key, source };
    this.log(`effect on: ${effect.type} ${JSON.stringify(options)} (${source || 'manual'})`);
    if (effect.type === 'hyperhdr') this.startHyperhdrEffect(options.name);
    else this.startStream();
  }

  stop() {
    if (!this.active) return;
    const { type } = this.active;
    this.log('effect off: ' + type);
    this.active = null;
    clearInterval(this.timer); this.timer = null;
    const prio = this.getPriority();
    if (type === 'hyperhdr') this.json({ command: 'clear', priority: prio });
    if (this.sock) {
      const s = this.sock; this.sock = null;
      try { s.write(fb.encodeClear(prio)); } catch (e) { /* ignore */ }
      setTimeout(() => s.destroy(), 150);
    }
  }

  startStream() {
    const prio = this.getPriority();
    const s = net.connect(this.port, this.host);
    this.sock = s;
    s.setNoDelay(true);
    s.on('connect', () => {
      s.write(fb.encodeRegister('HyperGame', prio));
      this.t0 = Date.now();
      this.timer = setInterval(() => this.frame(), 33);
      this.frame();
    });
    const framer = new fb.Framer(msg => {
      try { const r = fb.parseReply(msg); if (r.error) { this.lastError = r.error; this.log('HyperHDR replied: ' + r.error); } } catch (e) { /* ignore */ }
    });
    s.on('data', d => { try { framer.push(d); } catch (e) { /* ignore */ } });
    s.on('error', e => { this.lastError = e.message; this.log('effect connection error: ' + e.message); });
    s.on('close', () => {
      if (this.sock !== s) return;
      // unexpected drop: retry while the effect is still wanted
      clearInterval(this.timer); this.timer = null; this.sock = null;
      const a = this.active;
      if (a) setTimeout(() => { if (this.active === a && !this.sock) this.startStream(); }, 1000);
    });
  }

  frame() {
    if (!this.sock || !this.active) return;
    render(this.active.type, this.active.options, (Date.now() - this.t0) / 1000, this.img);
    const m = Math.max(0, Math.min(100, Number(this.getBrightness()) || 0)) / 100; // master brightness
    if (m < 1) for (let i = 0; i < this.img.length; i++) this.img[i] = this.img[i] * m;
    if (this.sock.writableLength < 256 * 1024) this.sock.write(fb.encodeImage(this.img, W, H, -1));
  }

  startHyperhdrEffect(name) {
    this.json({ command: 'effect', effect: { name }, priority: this.getPriority(), origin: 'HyperGame' });
  }

  json(body) {
    return new Promise(resolve => {
      const data = JSON.stringify(body);
      const req = http.request({ host: this.host, port: this.jsonPort, path: '/json-rpc', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }, timeout: 3000 }, res => {
        let b = ''; res.on('data', d => (b += d)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { resolve(null); } });
      });
      req.on('error', e => { this.lastError = e.message; resolve(null); });
      req.on('timeout', () => req.destroy());
      req.end(data);
    });
  }
}

module.exports = { EFFECTS, Output, withDefaults, render, W, H };
