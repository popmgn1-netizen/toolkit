/**
 * Renderer-side image pipeline.
 *
 * Decoding uses Chromium for PNG/JPEG/WebP/BMP/GIF/SVG/AVIF. TIFF arrives as
 * RGBA from the main process. Rendering crops, fits and resamples into square
 * icon canvases using progressive downscaling for clean small icons.
 */
import { buildIco } from './ico-encoder.js';

const MAX_SOURCE_DIMENSION = 4096;
const MAX_SVG_RASTER = 2048;

export async function createSource(loaded) {
  if (!loaded || typeof loaded !== 'object') throw new Error('The image could not be read.');
  const name = loaded.name || 'image';
  let bitmap = null;
  let originalWidth = 0;
  let originalHeight = 0;

  if (loaded.kind === 'rgba') {
    const rgba = toUint8(loaded.bytes);
    const expected = loaded.width * loaded.height * 4;
    if (!loaded.width || !loaded.height || rgba.length < expected) {
      throw new Error('The TIFF image data is incomplete.');
    }
    const clamped = new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, expected);
    const imageData = new ImageData(clamped, loaded.width, loaded.height);
    bitmap = await createImageBitmap(imageData);
    originalWidth = loaded.width;
    originalHeight = loaded.height;
  } else {
    const bytes = toUint8(loaded.bytes);
    const blob = new Blob([bytes], { type: loaded.mime || 'application/octet-stream' });
    if ((loaded.mime || '').includes('svg')) {
      const decoded = await decodeSvg(blob);
      bitmap = decoded.bitmap;
      originalWidth = decoded.width;
      originalHeight = decoded.height;
    } else {
      bitmap = await decodeBitmap(blob);
      originalWidth = bitmap.width;
      originalHeight = bitmap.height;
    }
  }

  if (!bitmap || !bitmap.width || !bitmap.height) {
    throw new Error('The image has no readable dimensions. It may be corrupt or use an unsupported codec.');
  }

  const scale = Math.min(1, MAX_SOURCE_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const workWidth = Math.max(1, Math.round(bitmap.width * scale));
  const workHeight = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = workWidth;
  canvas.height = workHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, workWidth, workHeight);
  try { bitmap.close?.(); } catch {}

  return {
    canvas,
    width: workWidth,
    height: workHeight,
    originalWidth,
    originalHeight,
    name,
    path: loaded.path || '',
    size: loaded.size || 0,
    mime: loaded.mime || '',
    thumbnail: makeThumbnail(canvas),
  };
}

async function decodeBitmap(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    try {
      return await createImageBitmap(blob);
    } catch {
      return decodeWithImageElement(blob);
    }
  }
}

async function decodeSvg(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(url);
    const naturalWidth = img.naturalWidth || 0;
    const naturalHeight = img.naturalHeight || 0;
    let width = naturalWidth;
    let height = naturalHeight;
    if (!width || !height) {
      width = 1024;
      height = 1024;
    }
    const scale = Math.min(1, MAX_SVG_RASTER / Math.max(width, height));
    width = Math.max(1, Math.round(width * scale));
    height = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    return { bitmap: canvas, width, height };
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function decodeWithImageElement(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImageElement(url);
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The image could not be decoded. The file may be corrupt or use an unsupported format.'));
    img.src = url;
  });
}

export function makeThumbnail(canvas, size = 96) {
  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const scale = Math.min(size / canvas.width, size / canvas.height);
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  ctx.drawImage(canvas, Math.round((size - w) / 2), Math.round((size - h) / 2), w, h);
  return out.toDataURL('image/png');
}

export function normalizeCrop(crop) {
  if (!crop) return { x: 0, y: 0, w: 1, h: 1 };
  const clamp = (v) => Math.min(1, Math.max(0, Number(v) || 0));
  const x = clamp(crop.x);
  const y = clamp(crop.y);
  const w = Math.max(0.02, Math.min(1 - x, clamp(crop.w)));
  const h = Math.max(0.02, Math.min(1 - y, clamp(crop.h)));
  return { x, y, w, h };
}

/**
 * Render one square icon canvas from a source.
 * @param {{canvas:HTMLCanvasElement,width:number,height:number}} source
 * @param {number} size
 * @param {{mode?:'fit'|'fill'|'center',background?:string,padding?:number,align?:string,crop?:object}} opts
 */
export function renderIcon(source, size, opts = {}) {
  const dimension = Math.max(1, Math.min(256, Math.round(size)));
  const canvas = document.createElement('canvas');
  canvas.width = dimension;
  canvas.height = dimension;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const background = opts.background;
  if (background && background !== 'transparent') {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, dimension, dimension);
  }

  const crop = normalizeCrop(opts.crop);
  const sx = Math.round(crop.x * source.width);
  const sy = Math.round(crop.y * source.height);
  const sw = Math.max(1, Math.round(crop.w * source.width));
  const sh = Math.max(1, Math.round(crop.h * source.height));

  const mode = opts.mode === 'fill' || opts.mode === 'center' ? opts.mode : 'fit';
  const padding = mode === 'fit' ? Math.min(24, Math.max(0, Number(opts.padding) || 0)) : 0;
  const padPx = (dimension * padding) / 100;
  const area = Math.max(1, dimension - padPx * 2);

  let scale;
  if (mode === 'fit') scale = Math.min(area / sw, area / sh);
  else if (mode === 'fill') scale = Math.max(dimension / sw, dimension / sh);
  else scale = 1;

  const dw = Math.max(1, sw * scale);
  const dh = Math.max(1, sh * scale);
  const align = opts.align || 'center';
  const fx = align.includes('left') ? 0 : align.includes('right') ? 1 : 0.5;
  const fy = align.includes('top') ? 0 : align.includes('bottom') ? 1 : 0.5;

  let dx;
  let dy;
  if (mode === 'fit') {
    dx = padPx + fx * (area - dw);
    dy = padPx + fy * (area - dh);
  } else {
    dx = fx * (dimension - dw);
    dy = fy * (dimension - dh);
  }

  drawHighQuality(ctx, source.canvas, sx, sy, sw, sh, dx, dy, dw, dh);
  return canvas;
}

/**
 * Progressive downscale: avoid aliasing when a large source is reduced to
 * small icon sizes. Never allocates a canvas larger than the source crop.
 */
function drawHighQuality(ctx, image, sx, sy, sw, sh, dx, dy, dw, dh) {
  const targetW = Math.max(1, Math.round(Math.abs(dw)));
  const targetH = Math.max(1, Math.round(Math.abs(dh)));

  if (sw <= targetW * 2 || sh <= targetH * 2) {
    ctx.drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh);
    return;
  }

  let width = Math.max(1, Math.ceil(sw / 2));
  let height = Math.max(1, Math.ceil(sh / 2));
  let current = document.createElement('canvas');
  current.width = width;
  current.height = height;
  let currentCtx = current.getContext('2d');
  currentCtx.imageSmoothingEnabled = true;
  currentCtx.imageSmoothingQuality = 'high';
  currentCtx.drawImage(image, sx, sy, sw, sh, 0, 0, width, height);

  while (width > targetW * 2 && height > targetH * 2) {
    const nextWidth = Math.max(targetW, Math.ceil(width / 2));
    const nextHeight = Math.max(targetH, Math.ceil(height / 2));
    const next = document.createElement('canvas');
    next.width = nextWidth;
    next.height = nextHeight;
    const nextCtx = next.getContext('2d');
    nextCtx.imageSmoothingEnabled = true;
    nextCtx.imageSmoothingQuality = 'high';
    nextCtx.drawImage(current, 0, 0, width, height, 0, 0, nextWidth, nextHeight);
    current = next;
    currentCtx = nextCtx;
    width = nextWidth;
    height = nextHeight;
  }

  ctx.drawImage(current, 0, 0, width, height, dx, dy, dw, dh);
}

export function canvasToPngBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('The PNG preview could not be encoded.'));
        return;
      }
      blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer))).catch(reject);
    }, 'image/png');
  });
}

export function canvasToPngDataUrl(canvas) {
  return canvas.toDataURL('image/png');
}

/** Render every requested size and return previews in ascending order. */
export function renderPreviews(source, sizes, opts) {
  return [...new Set(sizes)].sort((a, b) => a - b).map((size) => {
    const canvas = renderIcon(source, size, opts);
    return { size, canvas, dataUrl: canvas.toDataURL('image/png') };
  });
}

/** Build a complete ICO for one source. PNG entries are used at 256 px. */
export async function buildIcoForSource(source, sizes, opts) {
  const ordered = [...new Set(sizes)].filter((n) => Number.isInteger(n) && n >= 1 && n <= 256).sort((a, b) => a - b);
  if (!ordered.length) throw new Error('Select at least one icon size.');
  const entries = [];
  for (const size of ordered) {
    const canvas = renderIcon(source, size, opts);
    if (size >= 256) {
      entries.push({ width: size, height: size, png: await canvasToPngBytes(canvas) });
    } else {
      const rgba = canvas.getContext('2d').getImageData(0, 0, size, size).data;
      entries.push({ width: size, height: size, rgba });
    }
  }
  return buildIco(entries);
}

/** Render each selected size as a standalone PNG for export. */
export async function buildPngSet(source, sizes, opts) {
  const files = [];
  for (const size of [...new Set(sizes)].sort((a, b) => a - b)) {
    const canvas = renderIcon(source, size, opts);
    files.push({ size, png: await canvasToPngBytes(canvas) });
  }
  return files;
}

function toUint8(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value && value.buffer instanceof ArrayBuffer) {
    return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
  }
  throw new Error('Image data is invalid.');
}
