'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { tempDir, removeDir, makeTestIco } = require('./helpers');
const { parseIco, buildSingleIco, validateIcoForPe, icoDataUrl } = require('../src/main/lib/ico');

test('parseIco reads a valid multi-entry ICO', () => {
  const buffer = makeTestIco([16, 32, 48]);
  const parsed = parseIco(buffer);
  assert.equal(parsed.count, 3);
  assert.deepEqual(parsed.entries.map((e) => e.width), [16, 32, 48]);
  assert.equal(parsed.entries[0].bpp, 32);
  assert.ok(parsed.entries[0].bytesInRes > 0);
  assert.equal(parsed.entries[0].isPng, false);
  assert.match(icoDataUrl(parsed.entries[0].previewIco), /^data:image\/x-icon;base64,/);
});

test('parseIco rejects invalid headers and truncated directories', () => {
  assert.throws(() => parseIco(Buffer.alloc(3)), /too small/i);

  const wrongType = makeTestIco([16]);
  wrongType.writeUInt16LE(9, 2);
  assert.throws(() => parseIco(wrongType), /not a Windows icon/i);

  const zeroCount = makeTestIco([16]);
  zeroCount.writeUInt16LE(0, 4);
  assert.throws(() => parseIco(zeroCount), /does not contain any images/i);

  const truncated = makeTestIco([16]);
  truncated.writeUInt32LE(truncated.length, 6 + 8);
  assert.throws(() => parseIco(truncated), /points outside/i);
});

test('validateIcoForPe accepts usable icons and enforces limits', () => {
  const parsed = validateIcoForPe(makeTestIco([16, 256]));
  assert.equal(parsed.count, 2);
  assert.equal(parsed.entries[1].width, 256);

  const broken = makeTestIco([16]);
  broken.writeUInt32LE(0, 6 + 8);
  assert.throws(() => validateIcoForPe(broken), /empty/i);
});

test('buildSingleIco produces a parseable one-image ICO', () => {
  const original = makeTestIco([32]);
  const parsed = parseIco(original);
  const single = buildSingleIco({
    width: 32,
    height: 32,
    bpp: 32,
    planes: 1,
    data: parsed.entries[0].data,
  });
  const reparsed = parseIco(single);
  assert.equal(reparsed.count, 1);
  assert.equal(reparsed.entries[0].width, 32);
  assert.deepEqual(Buffer.from(reparsed.entries[0].data), Buffer.from(parsed.entries[0].data));
});

test('renderer ICO encoder is pure and produces parseable output', async () => {
  const dir = tempDir('toolkit-ico-encoder-');
  try {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', 'lib', 'ico-encoder.js'), 'utf8');
    const modulePath = path.join(dir, 'ico-encoder.mjs');
    fs.writeFileSync(modulePath, source, 'utf8');
    const mod = await import(pathToFileURL(modulePath).href);

    const rgba = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < 16 * 16; i += 1) {
      rgba[i * 4] = 34;
      rgba[i * 4 + 1] = 211;
      rgba[i * 4 + 2] = 238;
      rgba[i * 4 + 3] = 255;
    }
    const dib = mod.encodeDibEntry(rgba, 16, 16);
    assert.equal(new DataView(dib.buffer).getUint32(0, true), 40);
    assert.equal(new DataView(dib.buffer).getInt32(4, true), 16);
    assert.equal(new DataView(dib.buffer).getInt32(8, true), 32);
    assert.equal(new DataView(dib.buffer).getUint16(14, true), 32);

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const built = mod.buildIco([
      { width: 256, height: 256, png },
      { width: 16, height: 16, rgba },
      { width: 48, height: 48, rgba: resize(rgba, 16, 48) },
    ]);
    const parsed = parseIco(Buffer.from(built));
    assert.deepEqual(parsed.entries.map((e) => e.width), [16, 48, 256]);
    assert.equal(parsed.entries[2].isPng, true);
    assert.equal(parsed.entries[0].isPng, false);

    assert.throws(() => mod.encodeDibEntry(rgba, 300, 16), /between 1 and 256/i);
    assert.throws(() => mod.buildIco([]), /At least one/i);
  } finally {
    removeDir(dir);
  }
});

function resize(rgba, from, to) {
  const out = new Uint8Array(to * to * 4);
  for (let y = 0; y < to; y += 1) {
    for (let x = 0; x < to; x += 1) {
      const src = (Math.floor((y / to) * from) * from + Math.floor((x / to) * from)) * 4;
      const dst = (y * to + x) * 4;
      out[dst] = rgba[src];
      out[dst + 1] = rgba[src + 1];
      out[dst + 2] = rgba[src + 2];
      out[dst + 3] = rgba[src + 3];
    }
  }
  return out;
}
