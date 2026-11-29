'use strict';

/**
 * Path and naming helpers shared by the main process.
 * Everything the app writes lives under userData or a directory the user
 * explicitly selected. No path is ever built from untrusted renderer input
 * without passing through this module.
 */
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

/**
 * Resolve the Electron app object only when running inside Electron.
 *
 * Requiring the `electron` npm package from plain Node (for example from the
 * unit-test runner) makes Electron try to download its binary. Keeping that
 * require behind this check lets services be tested without an Electron
 * installation while preserving the normal packaged behaviour.
 */
function electronApp() {
  if (!process.versions.electron) return null;
  try {
    const electron = require('electron');
    return electron?.app && typeof electron.app.getPath === 'function' ? electron.app : null;
  } catch {
    return null;
  }
}

function userDataSub(...parts) {
  const app = electronApp();
  const base = process.env.TOOLKIT_USER_DATA
    || (app ? app.getPath('userData') : path.join(os.tmpdir(), 'toolkit-node'));
  return path.join(base, ...parts);
}

function ensureDir(dir) {
  const resolved = path.resolve(dir);
  fs.mkdirSync(resolved, { recursive: true });
  return resolved;
}

function defaultOutputDirectory() {
  const app = electronApp();
  let docs = os.homedir();
  if (app) {
    try {
      docs = app.getPath('documents');
    } catch {
      docs = os.homedir();
    }
  }
  return path.join(docs, 'Toolkit');
}

function isPathInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Remove characters Windows does not allow in file names. */
function sanitizeFilename(name) {
  return String(name)
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 180);
}

function validateFilename(name) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('A file name is required.');
  }
  if (name.length > 200) throw new Error('The file name is too long.');
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name)) {
    throw new Error('The file name contains characters that are not allowed on Windows.');
  }
  if (/^[. ]+$/.test(name)) throw new Error('The file name is not valid.');
  if (/[. ]$/.test(name)) throw new Error('File names cannot end with a dot or a space.');
  return name;
}

function expandTemplate(template, values, fallback = '{name}') {
  const source = typeof template === 'string' && template.trim() ? template.trim() : fallback;
  let out = source;
  for (const [key, value] of Object.entries(values)) {
    out = out.split(`{${key}}`).join(String(value));
  }
  out = out.replace(/[{}]/g, '').trim();
  return sanitizeFilename(out) || sanitizeFilename(String(values.name || 'icon'));
}

function uniquePath(target) {
  if (!fs.existsSync(target)) return target;
  const dir = path.dirname(target);
  const ext = path.extname(target);
  const base = path.basename(target, ext);
  for (let i = 2; i < 1000; i += 1) {
    const candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find an unused file name.');
}

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function timestampIso() {
  return new Date().toISOString();
}

function makeBackupPath(target) {
  const dir = path.dirname(target);
  const ext = path.extname(target);
  const base = path.basename(target, ext);
  let candidate = path.join(dir, `${base}.toolkit-backup-${timestamp()}${ext}`);
  if (fs.existsSync(candidate)) candidate = uniquePath(candidate);
  return candidate;
}

module.exports = {
  userDataSub,
  ensureDir,
  defaultOutputDirectory,
  isPathInside,
  sanitizeFilename,
  validateFilename,
  expandTemplate,
  uniquePath,
  timestamp,
  timestampIso,
  makeBackupPath,
};
