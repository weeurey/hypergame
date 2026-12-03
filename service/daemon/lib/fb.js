'use strict';
// Minimal FlatBuffers codec for the HyperHDR flatbuffer protocol
// (include/flatbuffers/parser/hyperhdr_request.fbs / hyperhdr_reply.fbs).
// Wire framing: 4-byte big-endian length prefix, then the flatbuffer.

const CMD = { Color: 1, Image: 2, Clear: 3, Register: 4 };
const IMG = { RawImage: 1, NV12Image: 2 };

// ---------- reader ----------
function tableField(buf, tpos, idx) {
  const vt = tpos - buf.readInt32LE(tpos);
  const vsize = buf.readUInt16LE(vt);
  const o = 4 + idx * 2;
  if (o >= vsize) return 0;
  return buf.readUInt16LE(vt + o);
}
function readU8(buf, t, i, d) { const o = tableField(buf, t, i); return o ? buf.readUInt8(t + o) : d; }
function readI32(buf, t, i, d) { const o = tableField(buf, t, i); return o ? buf.readInt32LE(t + o) : d; }
function readRef(buf, t, i) { const o = tableField(buf, t, i); if (!o) return -1; const p = t + o; return p + buf.readUInt32LE(p); }
function readVec(buf, t, i) {
  const p = readRef(buf, t, i);
  if (p < 0) return null;
  const n = buf.readUInt32LE(p);
  return buf.subarray(p + 4, p + 4 + n);
}
function readStr(buf, t, i) { const v = readVec(buf, t, i); return v ? v.toString('utf8') : null; }

function clamp8(v) { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }

function nv12ToRgb(y, uv, w, h, sy, suv) {
  sy = sy || w; suv = suv || w;
  const out = Buffer.allocUnsafe(w * h * 3);
  let o = 0;
  for (let j = 0; j < h; j++) {
    const yr = j * sy, ur = (j >> 1) * suv;
    for (let i = 0; i < w; i++) {
      const Y = y[yr + i] - 16, U = uv[ur + (i & ~1)] - 128, V = uv[ur + (i & ~1) + 1] - 128;
      const c = 1.164 * Y;
      out[o++] = clamp8(c + 1.596 * V);
      out[o++] = clamp8(c - 0.392 * U - 0.813 * V);
      out[o++] = clamp8(c + 2.017 * U);
    }
  }
  return out;
}

// Parse a Request; returns {type, ...} or null. Images come back as {type:'image', width, height, rgb}
function parseRequest(buf, { decodeImage = true } = {}) {
  const root = buf.readUInt32LE(0);
  const ctype = readU8(buf, root, 0, 0);
  const c = readRef(buf, root, 1);
  if (c < 0) return null;
  switch (ctype) {
    case CMD.Register: return { type: 'register', origin: readStr(buf, c, 0), priority: readI32(buf, c, 1, 0) };
    case CMD.Clear: return { type: 'clear', priority: readI32(buf, c, 0, 0) };
    case CMD.Color: return { type: 'color', rgb: readI32(buf, c, 0, -1), duration: readI32(buf, c, 1, -1) };
    case CMD.Image: {
      const itype = readU8(buf, c, 0, 0);
      const d = readRef(buf, c, 1);
      const duration = readI32(buf, c, 2, -1);
      if (d < 0) return null;
      if (itype === IMG.RawImage) {
        const data = readVec(buf, d, 0);
        let w = readI32(buf, d, 1, -1), h = readI32(buf, d, 2, -1);
        if (!data || w <= 0 || h <= 0) return null;
        return { type: 'image', width: w, height: h, duration, rgb: decodeImage ? Buffer.from(data) : data };
      }
      if (itype === IMG.NV12Image) {
        const y = readVec(buf, d, 0), uv = readVec(buf, d, 1);
        const w = readI32(buf, d, 2, 0), h = readI32(buf, d, 3, 0);
        const sy = readI32(buf, d, 4, 0), suv = readI32(buf, d, 5, 0);
        if (!y || !uv || w <= 0 || h <= 0) return null;
        return { type: 'image', width: w, height: h, duration, nv12: true, rgb: decodeImage ? nv12ToRgb(y, uv, w, h, sy, suv) : null };
      }
      return null;
    }
  }
  return { type: 'unknown', ctype };
}

function parseReply(buf) {
  const root = buf.readUInt32LE(0);
  return { error: readStr(buf, root, 0), video: readI32(buf, root, 1, -1), registered: readI32(buf, root, 2, -1) };
}

// ---------- writer ----------
// Builds front-to-back: every uoffset points forward, every table's vtable sits right before it.
class Builder {
  constructor(size = 256) { this.b = Buffer.alloc(size); this.n = 0; }
  ensure(k) { if (this.n + k > this.b.length) { const nb = Buffer.alloc(Math.max(this.b.length * 2, this.n + k + 64)); this.b.copy(nb, 0, 0, this.n); this.b = nb; } }
  pad(a) { while (this.n % a) { this.ensure(1); this.b[this.n++] = 0; } }
  u16(v) { this.ensure(2); this.b.writeUInt16LE(v, this.n); this.n += 2; }
  u32(v) { this.ensure(4); this.b.writeUInt32LE(v >>> 0, this.n); this.n += 4; }
  i32(v) { this.ensure(4); this.b.writeInt32LE(v | 0, this.n); this.n += 4; }
  // fields: array indexed by field id; each null (absent) or {t:'u8'|'i32'|'ref', v}
  // returns map fieldIdx -> absolute position of ref slots (to patch later)
  table(fields) {
    const nf = fields.length;
    // vtable: 2-aligned, and table must start 4-aligned right after it
    const vbytes = 4 + nf * 2;
    this.pad(2);
    if ((this.n + vbytes) % 4) { this.u16(0); } // keep vtable+table alignment (dummy padding before vtable)
    const vt = this.n;
    const objSize = 4 + nf * 4;
    this.u16(vbytes); this.u16(objSize);
    for (let i = 0; i < nf; i++) this.u16(fields[i] ? 4 + i * 4 : 0);
    const tpos = this.n; // 4-aligned
    this.i32(tpos - vt);
    const refs = {};
    for (let i = 0; i < nf; i++) {
      const f = fields[i];
      if (!f) { this.u32(0); continue; }
      if (f.t === 'u8') { this.ensure(4); this.b[this.n] = f.v & 255; this.b[this.n + 1] = 0; this.b[this.n + 2] = 0; this.b[this.n + 3] = 0; this.n += 4; }
      else if (f.t === 'i32') this.i32(f.v);
      else { refs[i] = this.n; this.u32(0); }
    }
    return { pos: tpos, refs };
  }
  link(slot, target) { this.b.writeUInt32LE(target - slot, slot); }
  bytes(data) { this.pad(4); const at = this.n; this.u32(data.length); this.ensure(data.length + 1); data.copy ? data.copy(this.b, this.n) : this.b.set(data, this.n); this.n += data.length; return at; }
  string(s) { const d = Buffer.from(s, 'utf8'); this.pad(4); const at = this.n; this.u32(d.length); this.ensure(d.length + 1); d.copy(this.b, this.n); this.n += d.length; this.b[this.n++] = 0; return at; }
  finish() {
    const out = Buffer.alloc(this.n + 4);
    out.writeUInt32BE(this.n, 0);
    this.b.copy(out, 4, 0, this.n);
    return out;
  }
}

function request(ctype, writeCommand) {
  const b = new Builder();
  b.u32(0); // root offset placeholder
  const req = b.table([{ t: 'u8', v: ctype }, { t: 'ref' }]);
  b.b.writeUInt32LE(req.pos, 0);
  const cmd = writeCommand(b);
  b.link(req.refs[1], cmd.pos);
  return b.finish();
}

function encodeRegister(origin, priority) {
  return request(CMD.Register, b => {
    const t = b.table([{ t: 'ref' }, { t: 'i32', v: priority }]);
    b.link(t.refs[0], b.string(origin));
    return t;
  });
}
function encodeClear(priority) {
  return request(CMD.Clear, b => b.table([{ t: 'i32', v: priority }]));
}
function encodeColor(r, g, bl, duration = -1) {
  return request(CMD.Color, b => b.table([{ t: 'i32', v: (r << 16) | (g << 8) | bl }, { t: 'i32', v: duration }]));
}
function encodeImage(rgb, width, height, duration = -1) {
  return request(CMD.Image, b => {
    const img = b.table([{ t: 'u8', v: IMG.RawImage }, { t: 'ref' }, { t: 'i32', v: duration }]);
    const raw = b.table([{ t: 'ref' }, { t: 'i32', v: width }, { t: 'i32', v: height }]);
    b.link(img.refs[1], raw.pos);
    b.link(raw.refs[0], b.bytes(rgb));
    return img;
  });
}

// Splits a TCP stream into flatbuffer messages (without the 4-byte prefix)
class Framer {
  constructor(onMessage, maxSize = 64 * 1024 * 1024) { this.chunks = []; this.len = 0; this.onMessage = onMessage; this.max = maxSize; }
  push(chunk) {
    this.chunks.push(chunk); this.len += chunk.length;
    while (this.len >= 4) {
      const head = this.peek(4);
      const size = head.readUInt32BE(0);
      if (size > this.max) throw new Error('flatbuffer frame too large: ' + size);
      if (this.len < 4 + size) break;
      const all = this.take(4 + size);
      this.onMessage(all.subarray(4));
    }
  }
  peek(n) { if (this.chunks[0].length >= n) return this.chunks[0]; const b = Buffer.concat(this.chunks); this.chunks = [b]; return b; }
  take(n) {
    const b = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
    const out = b.subarray(0, n), rest = b.subarray(n);
    this.chunks = rest.length ? [rest] : []; this.len = rest.length;
    return out;
  }
}

module.exports = { parseRequest, parseReply, encodeRegister, encodeClear, encodeColor, encodeImage, Framer, nv12ToRgb, CMD };
