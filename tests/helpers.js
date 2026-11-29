'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

function tempDir(prefix = 'toolkit-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

/** Build one 32-bpp DIB icon entry. */
function makeDibEntry(size = 16, rgba = [34, 211, 238, 255]) {
  const xorStride = size * 4;
  const andStride = Math.ceil(size / 32) * 4;
  const pixels = Buffer.alloc(xorStride * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const offset = y * xorStride + x * 4;
      pixels[offset] = rgba[2];
      pixels[offset + 1] = rgba[1];
      pixels[offset + 2] = rgba[0];
      pixels[offset + 3] = rgba[3];
    }
  }
  const mask = Buffer.alloc(andStride * size);
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(pixels.length + mask.length, 20);
  return Buffer.concat([header, pixels, mask]);
}

/** Build a small, valid multi-entry ICO for tests. */
function makeTestIco(sizes = [16, 32]) {
  const header = Buffer.alloc(6 + 16 * sizes.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  const entries = [];
  let offset = header.length;
  sizes.forEach((size, index) => {
    const data = makeDibEntry(size);
    const base = 6 + index * 16;
    header.writeUInt8(size >= 256 ? 0 : size, base);
    header.writeUInt8(size >= 256 ? 0 : size, base + 1);
    header.writeUInt8(0, base + 2);
    header.writeUInt8(0, base + 3);
    header.writeUInt16LE(1, base + 4);
    header.writeUInt16LE(32, base + 6);
    header.writeUInt32LE(data.length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += data.length;
    entries.push(data);
  });
  return Buffer.concat([header, ...entries]);
}

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

module.exports = { tempDir, removeDir, makeDibEntry, makeTestIco, sha256 };
