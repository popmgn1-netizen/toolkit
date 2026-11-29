'use strict';

/**
 * Dialog and write operations. All writes are atomic (temp file + rename)
 * and all names are validated before touching the file system.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const logger = require('../lib/logger');
const { ensureDir, validateFilename, uniquePath } = require('../lib/paths');

/**
 * Electron is required lazily so pure file helpers can be used from the Node
 * test runner without triggering Electron's binary download/bootstrap.
 */
function electronApi() {
  if (!process.versions.electron) {
    throw new Error('Desktop dialogs are available only in the Electron process.');
  }
  return require('electron');
}

class FileService {
  constructor({ getWindow, settings }) {
    this.getWindow = getWindow;
    this.settings = settings;
  }

  win() {
    return this.getWindow() || undefined;
  }

  async openImages() {
    const { dialog } = electronApi();
    const result = await dialog.showOpenDialog(this.win(), {
      title: 'Add images',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'svg', 'tif', 'tiff', 'avif'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    return result.canceled ? [] : result.filePaths;
  }

  async openIcons() {
    const { dialog } = electronApi();
    const result = await dialog.showOpenDialog(this.win(), {
      title: 'Choose an icon file',
      properties: ['openFile'],
      filters: [{ name: 'Windows icons', extensions: ['ico', 'cur'] }],
    });
    return result.canceled ? [] : result.filePaths;
  }

  async openExecutable() {
    const { dialog } = electronApi();
    const result = await dialog.showOpenDialog(this.win(), {
      title: 'Choose an executable',
      properties: ['openFile'],
      filters: [
        { name: 'Windows executables', extensions: ['exe', 'dll', 'scr', 'cpl', 'ocx'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    return result.canceled ? [] : result.filePaths;
  }

  async openConfuser() {
    const { dialog } = electronApi();
    const result = await dialog.showOpenDialog(this.win(), {
      title: 'Choose ConfuserEx CLI',
      properties: ['openFile'],
      filters: [
        { name: 'ConfuserEx CLI', extensions: ['exe'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    return result.canceled ? [] : result.filePaths;
  }

  async openDirectory({ title = 'Choose a folder', defaultPath } = {}) {
    const { dialog } = electronApi();
    const result = await dialog.showOpenDialog(this.win(), {
      title,
      defaultPath: defaultPath || this.settings.get().outputDirectory,
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? null : result.filePaths[0];
  }

  async saveBytes({ data, defaultName, filters, title = 'Save file', defaultDir }) {
    const buffer = toBuffer(data);
    if (!buffer.length) throw new Error('There is nothing to save.');
    const safeDefault = validateFilename(defaultName || 'toolkit-output.bin');
    const dir = defaultDir || this.settings.get().outputDirectory;
    ensureDir(dir);
    const { dialog } = electronApi();
    const result = await dialog.showSaveDialog(this.win(), {
      title,
      defaultPath: path.join(dir, safeDefault),
      filters: filters || [{ name: 'All files', extensions: ['*'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    try {
      writeAtomic(result.filePath, buffer);
      logger.info('File saved.', { path: result.filePath, bytes: buffer.length });
      return { canceled: false, path: result.filePath, bytes: buffer.length };
    } catch (err) {
      logger.error('File save failed.', { path: result.filePath, error: err.message });
      throw new Error(`Could not save the file: ${err.message}`);
    }
  }

  checkConflicts({ directory, names }) {
    const dir = ensureDir(resolveDir(directory));
    const conflicts = [];
    for (const rawName of names) {
      const name = validateFilename(rawName);
      const target = path.join(dir, name);
      if (fs.existsSync(target)) conflicts.push(target);
    }
    return { directory: dir, conflicts };
  }

  writeBatch({ directory, files, overwrite = false }) {
    const dir = ensureDir(resolveDir(directory));
    if (!Array.isArray(files) || files.length === 0) throw new Error('No files were provided.');
    if (files.length > 500) throw new Error('Too many files in one operation.');
    const planned = [];
    for (const item of files) {
      if (!item || typeof item !== 'object') throw new Error('Invalid file entry.');
      const name = validateFilename(item.name);
      const target = path.join(dir, name);
      const buffer = toBuffer(item.data);
      if (!buffer.length) throw new Error(`${name} is empty.`);
      if (!overwrite && fs.existsSync(target)) {
        throw new Error(`${name} already exists in ${dir}. Enable overwrite to replace it.`);
      }
      planned.push({ target, buffer, name });
    }
    const written = [];
    for (const item of planned) {
      writeAtomic(item.target, item.buffer);
      written.push({ name: item.name, path: item.target, bytes: item.buffer.length });
    }
    logger.info('Batch files written.', { directory: dir, count: written.length });
    return { directory: dir, written };
  }

  async reveal(filePath) {
    if (typeof filePath !== 'string' || !filePath) throw new Error('No path provided.');
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) throw new Error('The file or folder no longer exists.');
    const { shell } = electronApi();
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const error = await shell.openPath(resolved);
      if (error) throw new Error(error);
    } else {
      shell.showItemInFolder(resolved);
    }
    return { ok: true };
  }

  async openPath(filePath) {
    if (typeof filePath !== 'string' || !filePath) throw new Error('No path provided.');
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) throw new Error('The file or folder no longer exists.');
    const { shell } = electronApi();
    const error = await shell.openPath(resolved);
    if (error) throw new Error(error);
    return { ok: true };
  }

  suggestAvailablePath(directory, filename) {
    return uniquePath(path.join(ensureDir(directory), validateFilename(filename)));
  }
}

function resolveDir(directory) {
  if (typeof directory !== 'string' || !directory.trim()) throw new Error('An output folder is required.');
  return path.resolve(directory);
}

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  throw new Error('Invalid binary data.');
}

function writeAtomic(target, buffer) {
  const dir = ensureDir(path.dirname(target));
  const tmp = path.join(dir, `.toolkit-${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, target);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

module.exports = { FileService, writeAtomic, toBuffer };
