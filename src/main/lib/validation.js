'use strict';

/**
 * Small, dependency-free validation helpers for IPC input.
 * Every handler validates before it touches the file system.
 */
const path = require('node:path');
const fs = require('node:fs');

const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.svg', '.tif', '.tiff', '.avif',
]);
const PE_EXTENSIONS = new Set(['.exe', '.dll', '.scr', '.cpl', '.ocx']);
const MAX_IMAGE_BYTES = 96 * 1024 * 1024;
const MAX_PE_BYTES = 512 * 1024 * 1024;
const MAX_ICO_BYTES = 20 * 1024 * 1024;

function string(value, field, { max = 4096, optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return '';
    throw new Error(`${field} is required.`);
  }
  if (typeof value !== 'string') throw new Error(`${field} must be text.`);
  if (value.length > max) throw new Error(`${field} is too long.`);
  return value;
}

function boolean(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback;
}

function integer(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER, fallback } = {}) {
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`${field} is required.`);
  }
  const n = Number(value);
  if (!Number.isInteger(n)) throw new Error(`${field} must be a whole number.`);
  if (n < min || n > max) throw new Error(`${field} must be between ${min} and ${max}.`);
  return n;
}

function existingFile(filePath, extensions, label = 'File') {
  const resolved = path.resolve(string(filePath, `${label} path`));
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`${label} could not be found: ${resolved}`);
  }
  if (!stat.isFile()) throw new Error(`${label} is not a file.`);
  if (extensions && !extensions.has(path.extname(resolved).toLowerCase())) {
    throw new Error(`${label} must be one of: ${[...extensions].join(', ')}.`);
  }
  return { path: resolved, size: stat.size, name: path.basename(resolved) };
}

function existingDirectory(dirPath, label = 'Folder') {
  const resolved = path.resolve(string(dirPath, `${label} path`));
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`${label} could not be found: ${resolved}`);
  }
  if (!stat.isDirectory()) throw new Error(`${label} is not a folder.`);
  return resolved;
}

function safeBasename(name) {
  const base = path.basename(String(name || ''));
  if (!base || base === '.' || base === '..') throw new Error('Invalid file name.');
  return base;
}

function bytes(value, label = 'File data', max = 128 * 1024 * 1024) {
  if (value instanceof Uint8Array) {
    if (value.byteLength === 0) throw new Error(`${label} is empty.`);
    if (value.byteLength > max) throw new Error(`${label} is too large.`);
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) {
    if (value.byteLength === 0) throw new Error(`${label} is empty.`);
    if (value.byteLength > max) throw new Error(`${label} is too large.`);
    return Buffer.from(value);
  }
  throw new Error(`${label} must be binary data.`);
}

module.exports = {
  IMAGE_EXTENSIONS,
  PE_EXTENSIONS,
  MAX_IMAGE_BYTES,
  MAX_PE_BYTES,
  MAX_ICO_BYTES,
  string,
  boolean,
  integer,
  existingFile,
  existingDirectory,
  safeBasename,
  bytes,
};
