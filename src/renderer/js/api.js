/**
 * Thin renderer wrapper around the preload bridge. Normalises the
 * `{ ok, data, error }` envelope into values and typed errors.
 */

export class ToolkitError extends Error {
  constructor(message, code = '') {
    super(message);
    this.name = 'ToolkitError';
    this.code = code;
  }
}

const bridge = window.toolkit;

function unwrap(result) {
  if (result && result.ok === true) return result.data;
  const message = result?.error?.message || 'The operation could not be completed.';
  throw new ToolkitError(message, result?.error?.code || '');
}

function call(fn, ...args) {
  if (!bridge) {
    return Promise.reject(new ToolkitError('The desktop bridge is unavailable. Restart Toolkit.'));
  }
  if (typeof fn !== 'function') {
    return Promise.reject(new ToolkitError('This feature is not available in this build.'));
  }
  return Promise.resolve(fn(...args)).then(unwrap);
}

export const api = {
  isDesktop: Boolean(bridge),
  platform: bridge?.platform || 'unknown',
  versions: bridge?.versions || {},

  getPathForFile: (file) => {
    try {
      return bridge?.getPathForFile?.(file) || '';
    } catch {
      return '';
    }
  },

  app: {
    info: () => call(bridge?.app?.info),
    setTheme: (theme, titleBarColor) => call(bridge?.app?.setTheme, { theme, titleBarColor }),
    openExternal: (url) => call(bridge?.app?.openExternal, { url }),
  },

  settings: {
    get: () => call(bridge?.settings?.get),
    update: (patch) => call(bridge?.settings?.update, patch),
    reset: () => call(bridge?.settings?.reset),
  },

  history: {
    list: (query) => call(bridge?.history?.list, query),
    recent: (limit) => call(bridge?.history?.recent, { limit }),
    stats: () => call(bridge?.history?.stats),
    remove: (id) => call(bridge?.history?.remove, { id }),
    clear: (module) => call(bridge?.history?.clear, { module }),
    add: (entry) => call(bridge?.history?.add, entry),
  },

  dialogs: {
    openImages: () => call(bridge?.dialogs?.openImages),
    openIcons: () => call(bridge?.dialogs?.openIcons),
    openExecutable: () => call(bridge?.dialogs?.openExecutable),
    openConfuser: () => call(bridge?.dialogs?.openConfuser),
    openDirectory: (title, defaultPath) => call(bridge?.dialogs?.openDirectory, { title, defaultPath }),
  },

  files: {
    saveBytes: (opts) => call(bridge?.files?.saveBytes, opts),
    checkConflicts: (directory, names) => call(bridge?.files?.checkConflicts, { directory, names }),
    writeBatch: (directory, files, overwrite) => call(bridge?.files?.writeBatch, { directory, files, overwrite }),
    reveal: (path) => call(bridge?.files?.reveal, { path }),
    open: (path) => call(bridge?.files?.open, { path }),
  },

  images: {
    load: (path) => call(bridge?.images?.load, { path }),
  },

  ico: {
    inspect: (path) => call(bridge?.ico?.inspect, { path }),
  },

  pe: {
    inspect: (path) => call(bridge?.pe?.inspect, { path }),
    extract: (targetPath, groupIndex, savePath) => call(bridge?.pe?.extract, { targetPath, groupIndex, savePath }),
    apply: (opts) => call(bridge?.pe?.apply, opts),
  },

  obfuscator: {
    detect: (path) => call(bridge?.obfuscator?.detect, { path }),
    runJavaScript: (opts) => call(bridge?.obfuscator?.runJavaScript, opts),
    runDotnet: (opts) => call(bridge?.obfuscator?.runDotnet, opts),
    cancel: (operationId) => call(bridge?.obfuscator?.cancel, { operationId }),
    tool: () => call(bridge?.obfuscator?.tool),
  },

  events: {
    onProgress: (cb) => safeSubscribe('onProgress', cb),
    onLog: (cb) => safeSubscribe('onLog', cb),
    onNavigate: (cb) => safeSubscribe('onNavigate', cb),
    onMenu: (cb) => safeSubscribe('onMenu', cb),
  },
};

function safeSubscribe(name, cb) {
  try {
    return bridge?.events?.[name]?.(cb) || (() => {});
  } catch {
    return () => {};
  }
}

export function errorMessage(err) {
  if (!err) return 'Something went wrong.';
  if (err instanceof ToolkitError) return err.message;
  if (typeof err.message === 'string' && err.message) return err.message;
  return String(err);
}
