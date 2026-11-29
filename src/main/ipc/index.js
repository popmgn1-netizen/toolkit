'use strict';

/**
 * IPC surface. Every channel is explicitly registered, every payload is
 * validated, and errors are returned as data instead of leaking stack traces
 * into the renderer.
 */
const path = require('node:path');
const fs = require('node:fs');
const { app, dialog, shell } = require('electron');
const logger = require('../lib/logger');
const { string, boolean, integer, existingFile } = require('../lib/validation');
const { ensureDir } = require('../lib/paths');
const { PE_EXTENSIONS } = require('../lib/validation');

const EXTERNAL_ALLOWLIST = new Set([
  'electronjs.org',
  'www.electronjs.org',
  'github.com',
  'opensource.org',
  'www.npmjs.com',
  'nodejs.org',
]);

function registerIpc(ctx) {
  const { settings, history, files, images, pe, obfuscator, getWindow, isTrustedSender } = ctx;
  const registered = [];

  const handle = (channel, fn) => {
    registered.push(channel);
    require('electron').ipcMain.handle(channel, async (event, payload) => {
      if (!isTrustedSender(event)) {
        logger.warn('Rejected IPC call from an untrusted frame.', {
          channel,
          senderId: event?.sender?.id,
          expectedId: (() => { try { return getWindow()?.webContents?.id; } catch { return null; } })(),
        });
        return { ok: false, error: { message: 'Request rejected.' } };
      }
      try {
        const data = await fn(payload);
        return { ok: true, data };
      } catch (err) {
        logger.error(`IPC ${channel} failed.`, { error: err.message });
        return {
          ok: false,
          error: {
            message: friendlyError(err),
            code: err.code || '',
          },
        };
      }
    });
  };

  // ---------------------------------------------------------------- app ----
  handle('app:info', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'));
    const confuser = obfuscator.detectConfuserTool();
    return {
      name: app.getName(),
      version: app.getVersion(),
      packageVersion: pkg.version,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      userData: app.getPath('userData'),
      logPath: path.join(app.getPath('userData'), 'logs', 'toolkit.log'),
      docsPath: path.join(app.getAppPath(), 'docs'),
      readmePath: path.join(app.getAppPath(), 'README.md'),
      noticesPath: path.join(app.getAppPath(), 'THIRD_PARTY_NOTICES.md'),
      confuser,
    };
  });

  handle('app:set-theme', ({ theme, titleBarColor } = {}) => {
    const win = getWindow();
    const value = typeof theme === 'string' ? theme : 'graphite';
    if (win && process.platform === 'win32' && win.setTitleBarOverlay) {
      const color = typeof titleBarColor === 'string' && /^#[0-9a-f]{6}$/i.test(titleBarColor)
        ? titleBarColor
        : '#0b1118';
      win.setTitleBarOverlay({ color, symbolColor: '#d7e2ee', height: 44 });
    }
    return { theme: value, applied: Boolean(win) };
  });

  handle('app:open-external', async ({ url } = {}) => {
    const target = string(url, 'URL', { max: 500 });
    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      throw new Error('That link is not valid.');
    }
    if (parsed.protocol !== 'https:') throw new Error('Only HTTPS links can be opened.');
    if (!EXTERNAL_ALLOWLIST.has(parsed.hostname)) throw new Error('That link is not on the approved list.');
    await shell.openExternal(parsed.toString());
    return { opened: true };
  });

  // ----------------------------------------------------------- settings ----
  handle('settings:get', () => settings.get());
  handle('settings:update', (patch) => {
    const updated = settings.update(patch);
    history.setLimit(updated.historyLimit);
    return updated;
  });
  handle('settings:reset', () => {
    const updated = settings.reset();
    history.setLimit(updated.historyLimit);
    return updated;
  });

  // ------------------------------------------------------------ history ----
  handle('history:list', (query = {}) => history.list({
    module: typeof query.module === 'string' ? query.module : undefined,
    status: typeof query.status === 'string' ? query.status : undefined,
    search: typeof query.search === 'string' ? query.search : undefined,
    limit: Number.isInteger(query.limit) ? query.limit : 200,
  }));
  handle('history:recent', ({ limit } = {}) => {
    const s = settings.get();
    return history.recentFiles(Number.isInteger(limit) ? Math.min(limit, 50) : s.recentLimit);
  });
  handle('history:stats', () => history.stats());
  handle('history:remove', ({ id } = {}) => history.remove(string(id, 'History id', { max: 100 })));
  handle('history:clear', ({ module } = {}) => history.clear(typeof module === 'string' ? module : undefined));
  handle('history:add', (payload = {}) => {
    const allowed = new Set(['ico', 'exe', 'obfuscator', 'system']);
    if (!allowed.has(payload.module)) throw new Error('Unknown module for history entry.');
    return history.add({
      module: payload.module,
      action: typeof payload.action === 'string' ? payload.action.slice(0, 120) : 'Operation',
      title: typeof payload.title === 'string' ? payload.title.slice(0, 200) : 'Operation',
      status: typeof payload.status === 'string' ? payload.status : 'info',
      message: typeof payload.message === 'string' ? payload.message.slice(0, 500) : '',
      inputPaths: Array.isArray(payload.inputPaths) ? payload.inputPaths : [],
      outputPaths: Array.isArray(payload.outputPaths) ? payload.outputPaths : [],
      details: payload.details,
      durationMs: Number.isFinite(payload.durationMs) ? payload.durationMs : 0,
    });
  });

  // ------------------------------------------------------------ dialogs ----
  handle('dialog:open-images', () => files.openImages());
  handle('dialog:open-icons', () => files.openIcons());
  handle('dialog:open-executable', () => files.openExecutable());
  handle('dialog:open-confuser', () => files.openConfuser());
  handle('dialog:open-directory', (payload = {}) => files.openDirectory({
    title: typeof payload.title === 'string' ? payload.title.slice(0, 120) : 'Choose a folder',
    defaultPath: typeof payload.defaultPath === 'string' ? payload.defaultPath : undefined,
  }));

  // -------------------------------------------------------------- files ----
  handle('files:save-bytes', async (payload = {}) => {
    const defaultName = string(payload.defaultName, 'File name', { max: 200 });
    const filters = normalizeFilters(payload.filters);
    return files.saveBytes({
      data: payload.data,
      defaultName,
      filters,
      title: typeof payload.title === 'string' ? payload.title.slice(0, 120) : 'Save file',
      defaultDir: typeof payload.defaultDir === 'string' ? payload.defaultDir : undefined,
    });
  });

  handle('files:check-conflicts', (payload = {}) => {
    const directory = string(payload.directory, 'Output folder', { max: 1024 });
    if (!Array.isArray(payload.names) || payload.names.length > 500) {
      throw new Error('A list of file names is required.');
    }
    const names = payload.names.map((n) => string(n, 'File name', { max: 200 }));
    return files.checkConflicts({ directory, names });
  });

  handle('files:write-batch', (payload = {}) => {
    const directory = string(payload.directory, 'Output folder', { max: 1024 });
    if (!Array.isArray(payload.files) || payload.files.length > 500) {
      throw new Error('No output files were provided.');
    }
    const items = payload.files.map((file) => ({
      name: string(file?.name, 'File name', { max: 200 }),
      data: file?.data,
    }));
    return files.writeBatch({ directory, files: items, overwrite: boolean(payload.overwrite, false) });
  });

  handle('files:reveal', ({ path: filePath } = {}) => files.reveal(string(filePath, 'Path', { max: 1024 })));
  handle('files:open', ({ path: filePath } = {}) => files.openPath(string(filePath, 'Path', { max: 1024 })));

  // ------------------------------------------------------------- images ----
  handle('image:load', ({ path: filePath } = {}) => {
    const loaded = images.loadImage(string(filePath, 'Image path', { max: 1024 }));
    return loaded;
  });

  handle('ico:inspect', ({ path: filePath } = {}) => {
    return pe.inspectIco(string(filePath, 'Icon path', { max: 1024 }));
  });

  // ----------------------------------------------------------------- PE ----
  handle('pe:inspect', ({ path: filePath } = {}) => {
    return pe.inspect(string(filePath, 'Executable path', { max: 1024 }));
  });

  handle('pe:extract', (payload = {}) => {
    const targetPath = string(payload.targetPath, 'Executable path', { max: 1024 });
    const groupIndex = integer(payload.groupIndex, 'Icon group', { min: 0, max: 1000, fallback: 0 });
    const savePath = typeof payload.savePath === 'string' ? payload.savePath : undefined;
    return pe.extractIco({ targetPath, groupIndex, savePath });
  });

  handle('pe:apply', (payload = {}) => {
    const targetPath = existingFile(payload.targetPath, PE_EXTENSIONS, 'Executable').path;
    const icoPath = existingFile(payload.icoPath, new Set(['.ico', '.cur']), 'Icon file').path;
    const groupIndices = Array.isArray(payload.groupIndices)
      ? payload.groupIndices.slice(0, 100).map((n) => integer(n, 'Icon group', { min: 0, max: 1000 }))
      : [];
    return pe.applyIco({
      targetPath,
      icoPath,
      replaceAllGroups: boolean(payload.replaceAllGroups, true),
      groupIndices,
      inPlace: boolean(payload.inPlace, false),
      acknowledgeRisk: boolean(payload.acknowledgeRisk, false),
    });
  });

  // --------------------------------------------------------- obfuscator ----
  handle('obfuscator:detect', ({ path: projectDir } = {}) => {
    return obfuscator.detect(string(projectDir, 'Project folder', { max: 1024 }));
  });

  handle('obfuscator:run-js', (payload = {}) => {
    return obfuscator.runJavaScript({
      projectDir: string(payload.projectDir, 'Project folder', { max: 1024 }),
      outputDir: typeof payload.outputDir === 'string' ? payload.outputDir : '',
      options: payload.options && typeof payload.options === 'object' ? payload.options : {},
      operationId: operationId(payload.operationId),
    });
  });

  handle('obfuscator:run-dotnet', (payload = {}) => {
    return obfuscator.runDotnet({
      projectDir: string(payload.projectDir, 'Assemblies folder', { max: 1024 }),
      outputDir: typeof payload.outputDir === 'string' ? payload.outputDir : '',
      options: payload.options && typeof payload.options === 'object' ? payload.options : {},
      operationId: operationId(payload.operationId),
    });
  });

  handle('obfuscator:cancel', ({ operationId: id } = {}) => obfuscator.cancel(operationId(id)));
  handle('obfuscator:tool', () => obfuscator.detectConfuserTool());

  return registered;
}

function operationId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9-]{8,64}$/i.test(value)) {
    throw new Error('Invalid operation id.');
  }
  return value;
}

function normalizeFilters(filters) {
  if (!Array.isArray(filters)) return undefined;
  return filters.slice(0, 5).map((filter) => ({
    name: typeof filter?.name === 'string' ? filter.name.slice(0, 60) : 'Files',
    extensions: Array.isArray(filter?.extensions)
      ? filter.extensions.slice(0, 10).map((ext) => String(ext).replace(/[^a-z0-9]/gi, '').slice(0, 12)).filter(Boolean)
      : ['*'],
  }));
}

function friendlyError(err) {
  const message = typeof err?.message === 'string' ? err.message : 'Something went wrong.';
  if (/ENOENT/.test(message)) return 'The file or folder could not be found. It may have been moved or deleted.';
  if (/EACCES|EPERM/.test(message)) return 'Access was denied. Close the file in other applications or choose another location.';
  if (/EBUSY/.test(message)) return 'The file is in use by another application.';
  if (/ENOSPC/.test(message)) return 'There is not enough free disk space to complete this operation.';
  return message;
}

module.exports = { registerIpc };
