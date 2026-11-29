'use strict';

/**
 * ICO parsing / validation and single-entry preview construction.
 *
 * The renderer produces ICO files (PNG entries for 256px, BMP/DIB entries for
 * smaller sizes). The main process validates them before they touch disk or a
 * PE resource section.
 */

const MAX_ICON_SIZE = 256;

function parseIco(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < 6) throw new Error('The ICO file is too small to contain a valid header.');
  const reserved = buffer.readUInt16LE(0);
  const type = buffer.readUInt16LE(2);
  const count = buffer.readUInt16LE(4);
  if (reserved !== 0) throw new Error('The ICO header is invalid (reserved field is not zero).');
  if (type !== 1 && type !== 2) throw new Error('The file is not a Windows icon or cursor (invalid type).');
  if (count < 1) throw new Error('The ICO file does not contain any images.');
  if (count > 512) throw new Error('The ICO file contains an unreasonable number of images.');
  const directorySize = 6 + count * 16;
  if (buffer.length < directorySize) throw new Error('The ICO directory is truncated.');

  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const base = 6 + i * 16;
    const width = buffer.readUInt8(base) || 256;
    const height = buffer.readUInt8(base + 1) || 256;
    const colors = buffer.readUInt8(base + 2);
    const planes = buffer.readUInt16LE(base + 4);
    const bpp = buffer.readUInt16LE(base + 6);
    const bytesInRes = buffer.readUInt32LE(base + 8);
    const offset = buffer.readUInt32LE(base + 12);
    if (bytesInRes === 0) throw new Error(`Icon image ${i + 1} is empty.`);
    if (offset < directorySize || offset + bytesInRes > buffer.length) {
      throw new Error(`Icon image ${i + 1} points outside the file.`);
    }
    const data = buffer.subarray(offset, offset + bytesInRes);
    const isPng = data.length >= 8
      && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47;
    entries.push({
      index: i,
      width,
      height,
      colors,
      planes,
      bpp,
      bytesInRes,
      offset,
      isPng,
      data,
      previewIco: buildSingleIco({ width, height, colors, planes, bpp, data }),
    });
  }
  return { type, count, entries };
}

function buildSingleIco({ width, height, colors = 0, planes = 1, bpp = 32, data }) {
  const payload = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const out = Buffer.alloc(22 + payload.length);
  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(1, 4);
  out.writeUInt8(width >= 256 ? 0 : width, 6);
  out.writeUInt8(height >= 256 ? 0 : height, 7);
  out.writeUInt8(colors || 0, 8);
  out.writeUInt8(0, 9);
  out.writeUInt16LE(planes || 1, 10);
  out.writeUInt16LE(bpp || 32, 12);
  out.writeUInt32LE(payload.length, 14);
  out.writeUInt32LE(22, 18);
  payload.copy(out, 22);
  return out;
}

function icoDataUrl(icoBuffer) {
  return `data:image/x-icon;base64,${Buffer.from(icoBuffer).toString('base64')}`;
}

function summarize(parsed) {
  return parsed.entries.map((e) => ({
    index: e.index,
    width: e.width,
    height: e.height,
    bpp: e.bpp,
    bytes: e.bytesInRes,
    png: e.isPng,
    preview: icoDataUrl(e.previewIco),
  }));
}

function validateIcoForPe(buffer) {
  const parsed = parseIco(buffer);
  const usable = parsed.entries.filter((e) => e.width >= 1 && e.height >= 1);
  if (!usable.length) throw new Error('The ICO file does not contain usable images.');
  const oversized = usable.filter((e) => e.width > MAX_ICON_SIZE || e.height > MAX_ICON_SIZE);
  if (oversized.length) {
    throw new Error(`ICO images may be at most ${MAX_ICON_SIZE}×${MAX_ICON_SIZE} pixels.`);
  }
  return parsed;
}

module.exports = { parseIco, buildSingleIco, icoDataUrl, summarize, validateIcoForPe, MAX_ICON_SIZE };
