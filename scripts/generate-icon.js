'use strict';

/**
 * Generates the Toolkit application icon and logo without any external image
 * dependency. Renders a high resolution master in memory, downsamples it to
 * the standard Windows icon sizes, and writes:
 *
 *   assets/toolkit.ico   multi-resolution icon (16–256 px)
 *   assets/toolkit.png   512 px logo
 *   assets/toolkit-256.png
 *
 * Run with: npm run generate-icon
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT_DIR = path.join(__dirname, '..', 'assets');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const MASTER = 1024;

const COLORS = {
  backTop: [18, 30, 42],
  backBottom: [7, 12, 18],
  borderA: [94, 234, 212],
  borderB: [14, 165, 233],
  mark: [232, 251, 255],
  glow: [34, 211, 238],
};

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const master = renderMaster(MASTER);
  const rendered = new Map();
  for (const size of SIZES) rendered.set(size, downsample(master, MASTER, size));

  const ico = buildIco(SIZES.map((size) => ({
    size,
    data: size >= 256
      ? encodePng(rendered.get(size))
      : encodeBmp(rendered.get(size)),
  })));
  fs.writeFileSync(path.join(OUT_DIR, 'toolkit.ico'), ico);
  fs.writeFileSync(path.join(OUT_DIR, 'toolkit.png'), encodePng(downsample(master, MASTER, 512)));
  fs.writeFileSync(path.join(OUT_DIR, 'toolkit-256.png'), encodePng(rendered.get(256)));
  console.log(`[toolkit] Wrote toolkit.ico (${SIZES.join(', ')} px), toolkit.png, toolkit-256.png`);
}

/* --------------------------------------------------------------- rendering */

function renderMaster(size) {
  const data = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.225;
  const inset = size * 0.025;
  const x0 = inset;
  const y0 = inset;
  const x1 = size - inset;
  const y1 = size - inset;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0;

      // Soft cyan glow behind the tile.
      const glow = radial(x, y, cx, cy, size * 0.52);
      if (glow > 0) {
        const strength = glow * 0.5;
        [r, g, b] = blend([r, g, b], COLORS.glow, strength);
        a = Math.min(1, a + strength * 0.55);
      }

      // Rounded tile background.
      const tile = roundedRectAlpha(x, y, x0, y0, x1, y1, radius);
      if (tile > 0) {
        const t = (x / size) * 0.55 + (y / size) * 0.45;
        const base = mix(COLORS.backTop, COLORS.backBottom, t);
        [r, g, b] = blend([r, g, b], base, tile);
        a = Math.max(a, tile);
      }

      // Gradient border.
      const outer = roundedRectAlpha(x, y, x0, y0, x1, y1, radius);
      const inner = roundedRectAlpha(x, y, x0 + size * 0.026, y0 + size * 0.026, x1 - size * 0.026, y1 - size * 0.026, radius * 0.86);
      const border = Math.max(0, outer - inner);
      if (border > 0) {
        const t = (x + y) / (size * 2);
        const line = mix(COLORS.borderA, COLORS.borderB, t);
        [r, g, b] = blend([r, g, b], line, border * 0.9);
        a = Math.max(a, border * 0.9);
      }

      // Brand mark: a rounded T.
      const bar = roundedRectAlpha(x, y, size * 0.285, size * 0.265, size * 0.715, size * 0.375, size * 0.055);
      const stem = roundedRectAlpha(x, y, size * 0.447, size * 0.30, size * 0.553, size * 0.745, size * 0.052);
      const mark = Math.max(bar, stem);
      if (mark > 0) {
        [r, g, b] = blend([r, g, b], COLORS.mark, mark);
        a = Math.max(a, mark);
      }

      const o = (y * size + x) * 4;
      data[o] = clamp255(r);
      data[o + 1] = clamp255(g);
      data[o + 2] = clamp255(b);
      data[o + 3] = clamp255(a * 255);
    }
  }
  return { size, data };
}

function roundedRectAlpha(x, y, x0, y0, x1, y1, radius) {
  // Signed distance to a rounded rectangle, sampled at pixel centre.
  const px = x + 0.5;
  const py = y + 0.5;
  const dx = Math.max(x0 + radius - px, 0, px - (x1 - radius));
  const dy = Math.max(y0 + radius - py, 0, py - (y1 - radius));
  const distance = Math.hypot(dx, dy) - radius;
  return smoothstep(1, -1, distance);
}

function radial(x, y, cx, cy, radius) {
  const d = Math.hypot(x - cx, y - cy) / radius;
  return Math.max(0, 1 - d) ** 2;
}

function smoothstep(edge0, edge1, value) {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function blend(base, layer, alpha) {
  return [
    base[0] + (layer[0] - base[0]) * alpha,
    base[1] + (layer[1] - base[1]) * alpha,
    base[2] + (layer[2] - base[2]) * alpha,
  ];
}

function clamp255(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function downsample(master, masterSize, size) {
  const data = Buffer.alloc(size * size * 4);
  const ratio = masterSize / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0; let count = 0;
      const startY = Math.floor(y * ratio);
      const endY = Math.max(startY + 1, Math.floor((y + 1) * ratio));
      const startX = Math.floor(x * ratio);
      const endX = Math.max(startX + 1, Math.floor((x + 1) * ratio));
      for (let sy = startY; sy < endY; sy += 1) {
        for (let sx = startX; sx < endX; sx += 1) {
          const o = (sy * masterSize + sx) * 4;
          const alpha = master.data[o + 3] / 255;
          r += master.data[o] * alpha;
          g += master.data[o + 1] * alpha;
          b += master.data[o + 2] * alpha;
          a += alpha;
          count += 1;
        }
      }
      const out = (y * size + x) * 4;
      if (a > 0) {
        data[out] = clamp255(r / a);
        data[out + 1] = clamp255(g / a);
        data[out + 2] = clamp255(b / a);
      }
      data[out + 3] = clamp255((a / Math.max(1, count)) * 255);
    }
  }
  return { size, data };
}

/* --------------------------------------------------------------- ICO / PNG */

function buildIco(entries) {
  const header = Buffer.alloc(6 + entries.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach((entry, index) => {
    const base = 6 + index * 16;
    header.writeUInt8(entry.size >= 256 ? 0 : entry.size, base);
    header.writeUInt8(entry.size >= 256 ? 0 : entry.size, base + 1);
    header.writeUInt8(0, base + 2);
    header.writeUInt8(0, base + 3);
    header.writeUInt16LE(1, base + 4);
    header.writeUInt16LE(32, base + 6);
    header.writeUInt32LE(entry.data.length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += entry.data.length;
  });
  return Buffer.concat([header, ...entries.map((entry) => entry.data)]);
}

function encodeBmp({ size, data }) {
  const maskRow = Math.ceil(size / 8 / 4) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  header.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const sourceRow = y;
    const destRow = size - 1 - y;
    for (let x = 0; x < size; x += 1) {
      const src = (sourceRow * size + x) * 4;
      const dst = (destRow * size + x) * 4;
      pixels[dst] = data[src + 2];
      pixels[dst + 1] = data[src + 1];
      pixels[dst + 2] = data[src];
      pixels[dst + 3] = data[src + 3];
    }
  }
  const mask = Buffer.alloc(maskRow * size);
  return Buffer.concat([header, pixels, mask]);
}

function encodePng({ size, data }) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(6, 9);
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    data.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function chunk(type, payload) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(payload.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), payload]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

main();
