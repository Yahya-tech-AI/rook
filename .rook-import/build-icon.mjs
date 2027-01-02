// Build brand/rook.ico from the Rook logo mark shapes (no dependencies).
import fs from 'node:fs';

const out = process.argv[2] || 'brand/rook.ico';

function insideRoundRect(x, y, left, top, w, h, r) {
  const cx = left + w / 2;
  const cy = top + h / 2;
  const qx = Math.abs(x - cx) - (w / 2 - r);
  const qy = Math.abs(y - cy) - (h / 2 - r);
  const dx = Math.max(qx, 0);
  const dy = Math.max(qy, 0);
  return Math.hypot(dx, dy) + Math.min(Math.max(qx, qy), 0) - r <= 0;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

const BG = [0x0f, 0x1b, 0x17];
const BORDER = [0x2b, 0x3d, 0x36];
const CREAM = [0xf4, 0xef, 0xe6];
const ORANGE = [0xff, 0x7a, 0x59];
const CREAM_RECTS = [
  [33, 24, 14, 22, 2],
  [57, 24, 14, 22, 2],
  [81, 24, 14, 22, 2],
  [42, 40, 44, 22, 4],
  [36, 54, 56, 44, 7],
  [28, 92, 72, 14, 5],
];

function sample(x, y) {
  if (!insideRoundRect(x, y, 3, 3, 122, 122, 28)) return null;
  let color = insideRoundRect(x, y, 4.5, 4.5, 119, 119, 26.5) ? BG : BORDER;
  for (const [left, top, w, h, r] of CREAM_RECTS) {
    if (insideRoundRect(x, y, left, top, w, h, r)) color = CREAM;
  }
  if (distToSegment(x, y, 48, 67, 60, 77) <= 3.25 || distToSegment(x, y, 60, 77, 48, 87) <= 3.25) {
    color = BG;
  }
  if (insideRoundRect(x, y, 65, 82, 15, 6.5, 3.25)) color = ORANGE;
  return color;
}

function raster(size) {
  const supersample = size <= 64 ? 8 : 4;
  const outRgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let opaque = 0;
      const total = supersample * supersample;
      for (let sy = 0; sy < supersample; sy += 1) {
        for (let sx = 0; sx < supersample; sx += 1) {
          const x = ((px + (sx + 0.5) / supersample) * 128) / size;
          const y = ((py + (sy + 0.5) / supersample) * 128) / size;
          const c = sample(x, y);
          if (c) {
            sr += c[0];
            sg += c[1];
            sb += c[2];
            opaque += 1;
          }
        }
      }
      const i = (py * size + px) * 4;
      if (opaque > 0) {
        outRgba[i] = Math.round(sr / opaque);
        outRgba[i + 1] = Math.round(sg / opaque);
        outRgba[i + 2] = Math.round(sb / opaque);
        outRgba[i + 3] = Math.round((opaque * 255) / total);
      }
    }
  }
  return outRgba;
}

function makeFrame(size, rgba) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(size * size * 4, 20);
  const xor = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const srcY = size - 1 - y;
    for (let x = 0; x < size; x += 1) {
      const si = (srcY * size + x) * 4;
      const di = (y * size + x) * 4;
      xor[di] = rgba[si + 2];
      xor[di + 1] = rgba[si + 1];
      xor[di + 2] = rgba[si];
      xor[di + 3] = rgba[si + 3];
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskRow * size);
  for (let y = 0; y < size; y += 1) {
    const srcY = size - 1 - y;
    for (let x = 0; x < size; x += 1) {
      if (rgba[(srcY * size + x) * 4 + 3] === 0) {
        mask[y * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return Buffer.concat([header, xor, mask]);
}

const sizes = [16, 24, 32, 48, 64, 128, 256];
const frames = sizes.map((size) => makeFrame(size, raster(size)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const entries = Buffer.alloc(16 * sizes.length);
let offset = 6 + 16 * sizes.length;
sizes.forEach((size, i) => {
  const base = i * 16;
  entries[base] = size === 256 ? 0 : size;
  entries[base + 1] = size === 256 ? 0 : size;
  entries[base + 2] = 0;
  entries[base + 3] = 0;
  entries.writeUInt16LE(1, base + 4);
  entries.writeUInt16LE(32, base + 6);
  entries.writeUInt32LE(frames[i].length, base + 8);
  entries.writeUInt32LE(offset, base + 12);
  offset += frames[i].length;
});
fs.writeFileSync(out, Buffer.concat([header, entries, ...frames]));
console.log(`Wrote ${out} (${offset} bytes)`);
