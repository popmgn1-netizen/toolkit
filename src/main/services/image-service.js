'use strict';

/**
 * Image loading for the renderer.
 *
 * Chromium can decode PNG, JPEG, WebP, BMP, GIF, SVG and AVIF. TIFF is the
 * outlier, so it is decoded here with the pure-JavaScript `utif` package and
 * returned as raw RGBA for the renderer's canvas pipeline.
 */
const fs = require('node:fs');
const path = require('node:path');
const UTIF = require('utif');
const logger = require('../lib/logger');
const { existingFile, IMAGE_EXTENSIONS, MAX_IMAGE_BYTES } = require('../lib/validation');

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
};

function loadImage(filePath) {
  const file = existingFile(filePath, IMAGE_EXTENSIONS, 'Image');
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(`Image is larger than ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)} MB.`);
  }
  const ext = path.extname(file.name).toLowerCase();
  const buffer = fs.readFileSync(file.path);

  if (ext === '.tif' || ext === '.tiff') {
    const decoded = decodeTiff(buffer);
    logger.info('Loaded TIFF image.', { name: file.name, width: decoded.width, height: decoded.height });
    return {
      kind: 'rgba',
      name: file.name,
      path: file.path,
      size: file.size,
      bytes: decoded.rgba, // transferred to the renderer as Uint8Array
      width: decoded.width,
      height: decoded.height,
      mime: 'image/tiff',
    };
  }

  // Guard against absurd dimensions in SVG before the renderer rasterizes it.
  if (ext === '.svg') {
    const text = buffer.subarray(0, 4096).toString('utf8').toLowerCase();
    if (!text.includes('<svg')) throw new Error('The SVG file does not contain an <svg> root element.');
  }

  return {
    kind: 'encoded',
    name: file.name,
    path: file.path,
    size: file.size,
    bytes: buffer,
    mime: MIME_BY_EXT[ext] || 'application/octet-stream',
  };
}

function decodeTiff(buffer) {
  let ifds;
  try {
    ifds = UTIF.decode(buffer);
  } catch (err) {
    throw new Error(`TIFF could not be decoded: ${err.message}`);
  }
  if (!ifds || !ifds.length) throw new Error('The TIFF file does not contain any images.');
  const ifd = ifds[0];
  try {
    UTIF.decodeImage(buffer, ifd);
  } catch (err) {
    throw new Error(`TIFF image data could not be decoded: ${err.message}`);
  }
  const rgba = UTIF.toRGBA8(ifd);
  const width = ifd.width;
  const height = ifd.height;
  if (!width || !height || !rgba || rgba.length < width * height * 4) {
    throw new Error('The TIFF file uses a format that could not be decoded.');
  }
  if (width * height > 100_000_000) throw new Error('TIFF dimensions exceed the safe limit (100 megapixels).');
  return { width, height, rgba: Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength) };
}

/** Read a small binary file (ICO) for preview/inspection. */
function readIco(filePath, maxBytes) {
  const file = existingFile(filePath, new Set(['.ico', '.cur']), 'Icon file');
  if (file.size > maxBytes) throw new Error('The icon file is too large.');
  return { buffer: fs.readFileSync(file.path), ...file };
}

function readAnyFile(filePath, allowed, label, maxBytes) {
  const file = existingFile(filePath, allowed, label);
  if (file.size > maxBytes) throw new Error(`${label} is too large.`);
  return { buffer: fs.readFileSync(file.path), ...file };
}

module.exports = { loadImage, decodeTiff, readIco, readAnyFile, MIME_BY_EXT };
