'use strict';
// Sits between PicCap and HyperHDR's flatbuffer server. Bytes are passed through untouched
// (so HyperHDR behaves exactly as before); a copy is split into messages so the latest
// image can be analysed. If `upstream` is null it just listens (e.g. for HyperHDR's forwarder).
const net = require('net');
const fb = require('./fb');

class Relay {
  constructor({ log, listenPort, upstream }) {
    this.log = log; this.listenPort = listenPort; this.upstream = upstream; // {host, port} | null
    this.latest = null; // {msg, at}
    this.clients = new Map();
    this.frames = 0; this.fps = 0; this.lastFrameAt = 0;
    setInterval(() => { this.fps = this.frames; this.frames = 0; }, 1000).unref();
  }

  start() {
    this.server = net.createServer(c => this.accept(c));
    this.server.on('error', e => { this.log('relay listen error: ' + e.message); setTimeout(() => this.start(), 3000); });
    this.server.listen(this.listenPort, '0.0.0.0', () => this.log(`relay listening on :${this.listenPort} -> ${this.upstream ? this.upstream.host + ':' + this.upstream.port : '(no upstream)'}`));
  }

  accept(c) {
    const id = `${c.remoteAddress}:${c.remotePort}`;
    const info = { id, origin: null, priority: null, since: Date.now() };
    this.clients.set(id, info);
    this.log('source connected: ' + id);
    let up = null;
    if (this.upstream) {
      up = net.connect(this.upstream.port, this.upstream.host);
      up.setNoDelay(true);
      up.on('data', d => c.write(d));
      up.on('error', e => { this.log('upstream error: ' + e.message); c.destroy(); });
      up.on('close', () => c.destroy());
      up.on('drain', () => c.resume());
    }
    c.setNoDelay(true);
    const framer = new fb.Framer(msg => this.onMessage(info, msg));
    c.on('data', d => {
      if (up && !up.write(d)) c.pause();
      try { framer.push(d); } catch (e) { this.log('frame parse error: ' + e.message); }
    });
    c.on('error', () => {});
    c.on('close', () => { this.clients.delete(id); if (up) up.destroy(); this.log('source disconnected: ' + id); });
  }

  onMessage(info, msg) {
    // Only inspect the command type here; image decoding happens lazily at analysis time.
    let ctype = 0;
    try { const root = msg.readUInt32LE(0); const vt = root - msg.readInt32LE(root); const off = msg.readUInt16LE(vt) > 4 ? msg.readUInt16LE(vt + 4) : 0; ctype = off ? msg[root + off] : 0; } catch (e) { return; }
    if (ctype === fb.CMD.Image) {
      this.latest = { msg, at: Date.now(), from: info.origin || info.id };
      this.frames++; this.lastFrameAt = Date.now();
    } else if (ctype === fb.CMD.Register) {
      try { const r = fb.parseRequest(msg); info.origin = r.origin; info.priority = r.priority; this.log(`source registered: ${r.origin} @ priority ${r.priority}`); } catch (e) { /* ignore */ }
    }
  }

  // decoded latest frame {width, height, rgb, at} or null
  frame(maxAgeMs = 3000) {
    const l = this.latest;
    if (!l || Date.now() - l.at > maxAgeMs) return null;
    if (l.decoded) return l.decoded;
    try {
      const r = fb.parseRequest(l.msg);
      if (!r || r.type !== 'image') return null;
      l.decoded = { width: r.width, height: r.height, rgb: r.rgb, at: l.at };
      l.msg = null;
      return l.decoded;
    } catch (e) { return null; }
  }

  status() {
    return {
      listenPort: this.listenPort, upstream: this.upstream, fps: this.fps,
      lastFrameAgoMs: this.lastFrameAt ? Date.now() - this.lastFrameAt : null,
      sources: [...this.clients.values()].map(c => ({ origin: c.origin, priority: c.priority, address: c.id, since: c.since })),
    };
  }
}

module.exports = { Relay };
