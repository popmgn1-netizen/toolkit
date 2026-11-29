/**
 * ICO binary encoder (pure functions, no DOM dependency).
 *
 * Rules used by Toolkit:
 *  - 1–255 px entries are written as 32-bpp BMP/DIB entries for maximum
 *    compatibility with legacy Windows shell and third-party tools.
 *  - 256 px (and larger custom) entries are written as PNG-compressed entries,
 *    the format Microsoft recommends for large icons.
 */

export const STANDARD_SIZES = [16, 24, 32, 48, 64, 128, 256];
export const MAX_ICON_DIMENSION = 256;

/** Encode RGBA pixels as a 32-bpp DIB icon entry (BITMAPINFOHEADER + XOR + AND). */
export function encodeDibEntry(rgba, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 256 || height > 256) {
    throw new Error('Icon dimensions must be whole numbers between 1 and 256.');
  }
  if (!rgba || rgba.length < width * height * 4) {
    throw new Error('Pixel data does not match the icon dimensions.');
  }

  const xorStride = width * 4;
  const andStride = ((width + 31) >> 5) * 4;
  const pixelBytes = xorStride * height;
  const maskBytes = andStride * height;
  const out = new Uint8Array(40 + pixelBytes + maskBytes);
  const view = new DataView(out.buffer);

  // BITMAPINFOHEADER
  view.setUint32(0, 40, true);
  view.setInt32(4, width, true);
  view.setInt32(8, height * 2, true); // XOR + AND mask
  view.setUint16(12, 1, true);
  view.setUint16(14, 32, true);
  view.setUint32(16, 0, true); // BI_RGB
  view.setUint32(20, pixelBytes + maskBytes, true);
  view.setInt32(24, 0, true);
  view.setInt32(28, 0, true);
  view.setUint32(32, 0, true);
  view.setUint32(36, 0, true);

  // Pixel data is bottom-up BGRA.
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * width * 4;
    const dstRow = 40 + y * xorStride;
    for (let x = 0; x < width; x += 1) {
      const s = srcRow + x * 4;
      const d = dstRow + x * 4;
      out[d] = rgba[s + 2];
      out[d + 1] = rgba[s + 1];
      out[d + 2] = rgba[s];
      out[d + 3] = rgba[s + 3];
    }
  }

  // AND mask: bit set where the pixel is fully or mostly transparent.
  const maskStart = 40 + pixelBytes;
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * width * 4;
    const rowStart = maskStart + y * andStride;
    for (let x = 0; x < width; x += 1) {
      if (rgba[srcRow + x * 4 + 3] < 128) {
        out[rowStart + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  return out;
}

/**
 * Build an ICO file.
 * @param {Array<{width:number,height:number,rgba?:Uint8ClampedArray|Uint8Array,png?:Uint8Array}>} entries
 * @returns {Uint8Array}
 */
export function buildIco(entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('At least one icon size is required.');
  if (entries.length > 64) throw new Error('Too many icon images.');

  const normalized = [...entries]
    .map((entry) => {
      const width = Number(entry.width);
      const height = Number(entry.height);
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width > 256 || height < 1 || height > 256) {
        throw new Error('Icon dimensions must be between 1 and 256 pixels.');
      }
      const data = entry.png
        ? toUint8(entry.png)
        : encodeDibEntry(entry.rgba, width, height);
      if (!data.length) throw new Error('An icon image is empty.');
      return { width, height, data, isPng: Boolean(entry.png) };
    })
    .sort((a, b) => a.width - b.width || a.height - b.height);

  const headerSize = 6 + normalized.length * 16;
  const total = headerSize + normalized.reduce((sum, entry) => sum + entry.data.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0, true);
  view.setUint16(2, 1, true); // 1 = icon
  view.setUint16(4, normalized.length, true);

  let offset = headerSize;
  normalized.forEach((entry, index) => {
    const base = 6 + index * 16;
    out[base] = entry.width >= 256 ? 0 : entry.width;
    out[base + 1] = entry.height >= 256 ? 0 : entry.height;
    out[base + 2] = 0; // palette count
    out[base + 3] = 0; // reserved
    view.setUint16(base + 4, 1, true); // planes
    view.setUint16(base + 6, 32, true); // bpp
    view.setUint32(base + 8, entry.data.length, true);
    view.setUint32(base + 12, offset, true);
    out.set(entry.data, offset);
    offset += entry.data.length;
  });

  return out;
}

/** Minimal structural validation used by the renderer before saving. */
export function inspectIco(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 6) throw new Error('ICO data is truncated.');
  if (view.getUint16(2, true) !== 1) throw new Error('ICO type is invalid.');
  const count = view.getUint16(4, true);
  if (!count || count > 64) throw new Error('ICO image count is invalid.');
  const images = [];
  for (let i = 0; i < count; i += 1) {
    const base = 6 + i * 16;
    if (base + 16 > bytes.byteLength) throw new Error('ICO directory is truncated.');
    images.push({
      width: bytes[base] || 256,
      height: bytes[base + 1] || 256,
      bpp: view.getUint16(base + 6, true),
      bytes: view.getUint32(base + 8, true),
      png: bytes[base + 8 + 0] === 0, // informational only; replaced below
    });
    const offset = view.getUint32(base + 12, true);
    const size = view.getUint32(base + 8, true);
    if (offset + size > bytes.byteLength) throw new Error('ICO image data points outside the file.');
    images[i].png = bytes[offset] === 0x89 && bytes[offset + 1] === 0x50;
  }
  return { count, images };
}

function toUint8(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value && value.buffer instanceof ArrayBuffer) {
    return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
  }
  throw new Error('Icon image data is invalid.');
}
