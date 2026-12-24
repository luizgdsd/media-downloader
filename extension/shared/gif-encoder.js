// Minimal animated GIF89a encoder: median-cut global palette + LZW.

/** Build a palette (array of [r,g,b]) from RGBA sample buffers using median cut. */
export function buildPalette(rgbaBuffers, maxColors = 256) {
  // Collect a subsample of pixels.
  const total = rgbaBuffers.reduce((n, b) => n + b.length / 4, 0);
  const step = Math.max(1, Math.floor(total / 120000));
  const px = [];
  let k = 0;
  for (const b of rgbaBuffers) {
    for (let i = 0; i < b.length; i += 4) {
      if ((k++ % step) === 0) px.push((b[i] << 16) | (b[i + 1] << 8) | b[i + 2]);
    }
  }
  if (!px.length) return [[0, 0, 0]];
  const ch = (c, n) => (n === 0 ? (c >> 16) & 255 : n === 1 ? (c >> 8) & 255 : c & 255);

  const makeBox = (arr) => {
    let min = [255, 255, 255], max = [0, 0, 0];
    for (const c of arr) for (let n = 0; n < 3; n++) {
      const v = ch(c, n);
      if (v < min[n]) min[n] = v;
      if (v > max[n]) max[n] = v;
    }
    const range = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const axis = range.indexOf(Math.max(...range));
    return { arr, axis, score: range[axis] * Math.sqrt(arr.length) };
  };

  const boxes = [makeBox(px)];
  while (boxes.length < maxColors) {
    let bi = -1, best = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].arr.length > 1 && boxes[i].score > best) { best = boxes[i].score; bi = i; }
    }
    if (bi < 0) break;
    const { arr, axis } = boxes[bi];
    arr.sort((a, b) => ch(a, axis) - ch(b, axis));
    const mid = arr.length >> 1;
    boxes.splice(bi, 1, makeBox(arr.slice(0, mid)), makeBox(arr.slice(mid)));
  }
  return boxes.map(({ arr }) => {
    let r = 0, g = 0, b = 0;
    for (const c of arr) { r += (c >> 16) & 255; g += (c >> 8) & 255; b += c & 255; }
    const n = arr.length;
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  });
}

class ByteWriter {
  constructor() { this.buf = new Uint8Array(1 << 20); this.len = 0; }
  ensure(n) {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const nb = new Uint8Array(size);
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
  }
  byte(b) { this.ensure(1); this.buf[this.len++] = b & 255; }
  u16(v) { this.byte(v & 255); this.byte((v >> 8) & 255); }
  bytes(arr) { this.ensure(arr.length); this.buf.set(arr, this.len); this.len += arr.length; }
  str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
  result() { return this.buf.slice(0, this.len); }
}

let lzwTables = null; // allocated on first use (6 MB), not at import time

function lzwEncode(indices, minCodeSize, w) {
  w.byte(minCodeSize);
  const clearCode = 1 << minCodeSize;
  const eoi = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoi + 1;
  // dictionary on typed arrays: key = prefix<<8 | char, generation stamps avoid clearing 1M entries
  if (!lzwTables) lzwTables = { code: new Uint16Array(4096 * 256), gen: new Int32Array(4096 * 256), g: 0 };
  const dictCode = lzwTables.code, dictGen = lzwTables.gen;
  let gen = ++lzwTables.g;
  const dict = {
    get(key) { return dictGen[key] === gen ? dictCode[key] : undefined; },
    set(key, v) { dictGen[key] = gen; dictCode[key] = v; },
    clear() { gen = ++lzwTables.g; }
  };
  let cur = 0, curBits = 0;
  const block = new Uint8Array(255);
  let blen = 0;
  const pushByte = (b) => {
    block[blen++] = b;
    if (blen === 255) { w.byte(255); w.bytes(block); blen = 0; }
  };
  const write = (code) => {
    cur |= code << curBits;
    curBits += codeSize;
    while (curBits >= 8) { pushByte(cur & 255); cur >>>= 8; curBits -= 8; }
  };
  const emit = (code) => {
    write(code);
    if (nextCode > (1 << codeSize) - 1 && codeSize < 12) codeSize++;
  };

  write(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const c = indices[i];
    const key = (prefix << 8) | c;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (nextCode < 4096) {
      dict.set(key, nextCode++);
    } else {
      write(clearCode);
      dict.clear();
      codeSize = minCodeSize + 1;
      nextCode = eoi + 1;
    }
    prefix = c;
  }
  emit(prefix);
  emit(eoi);
  if (curBits > 0) pushByte(cur & 255);
  if (blen) { w.byte(blen); w.bytes(block.subarray(0, blen)); }
  w.byte(0);
}

/** Streaming encoder. addFrame(rgba, delayCentiseconds); finish() -> Uint8Array */
export function encodeGif(width, height, palette) {
  const w = new ByteWriter();
  palette = palette.slice(0, 255); // the last index means "same as the previous frame"
  const SAME = 255;
  const pal = palette.slice();
  while (pal.length < 256) pal.push([0, 0, 0]);

  w.str('GIF89a');
  w.u16(width); w.u16(height);
  w.byte(0xf7); // global color table, 8 bits/color, 256 entries
  w.byte(0); w.byte(0);
  for (const [r, g, b] of pal) { w.byte(r); w.byte(g); w.byte(b); }
  // loop forever
  w.byte(0x21); w.byte(0xff); w.byte(11); w.str('NETSCAPE2.0'); w.byte(3); w.byte(1); w.u16(0); w.byte(0);

  // nearest-color cache on 15-bit RGB
  const cache = new Int16Array(32768).fill(-1);
  const nearest = (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let idx = cache[key];
    if (idx >= 0) return idx;
    let best = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const p = palette[i];
      const dr = p[0] - r, dg = p[1] - g, db = p[2] - b;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < best) { best = d; idx = i; }
    }
    cache[key] = idx;
    return idx;
  };

  const indices = new Uint8Array(width * height);
  const shown = new Uint8Array(width * height); // what is on screen after the previous frame
  const near = (a, b) => {
    const p = palette[a], q = palette[b];
    return Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) <= 12; // video noise, not visible
  };
  const same = new Uint8Array(65536);
  for (let a = 0; a < palette.length; a++) for (let b = 0; b < palette.length; b++) same[(a << 8) | b] = near(a, b) ? 1 : 0;
  let first = true;
  return {
    addFrame(rgba, delayCs) {
      for (let i = 0, j = 0; j < indices.length; i += 4, j++) {
        const c = nearest(rgba[i], rgba[i + 1], rgba[i + 2]);
        if (!first && same[(c << 8) | shown[j]]) indices[j] = SAME;
        else indices[j] = shown[j] = c;
      }
      const transparent = first ? 0 : 1;
      first = false;
      w.byte(0x21); w.byte(0xf9); w.byte(4); w.byte(0x04 | transparent); w.u16(delayCs); w.byte(SAME); w.byte(0);
      w.byte(0x2c); w.u16(0); w.u16(0); w.u16(width); w.u16(height); w.byte(0);
      lzwEncode(indices, 8, w);
    },
    finish() { w.byte(0x3b); return w.result(); }
  };
}
