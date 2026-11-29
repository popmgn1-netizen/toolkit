'use strict';

/**
 * Secure context bridge. The renderer gets a narrow, explicit API — never
 * `ipcRenderer`, `fs`, `path` or any other Node primitive.
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = (channel) => (payload) => ipcRenderer.invoke(channel, payload);
const subscribe = (channel) => (callback) => {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('toolkit', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  /** Resolve a dropped File to its on-disk path (contextIsolation-safe). */
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || '';
    } catch {
      return '';
    }
  },

  app: {
    info: invoke('app:info'),
    setTheme: invoke('app:set-theme'),
    openExternal: invoke('app:open-external'),
  },

  settings: {
    get: invoke('settings:get'),
    update: invoke('settings:update'),
    reset: invoke('settings:reset'),
  },

  history: {
    list: invoke('history:list'),
    recent: invoke('history:recent'),
    stats: invoke('history:stats'),
    remove: invoke('history:remove'),
    clear: invoke('history:clear'),
    add: invoke('history:add'),
  },

  dialogs: {
    openImages: invoke('dialog:open-images'),
    openIcons: invoke('dialog:open-icons'),
    openExecutable: invoke('dialog:open-executable'),
    openConfuser: invoke('dialog:open-confuser'),
    openDirectory: invoke('dialog:open-directory'),
  },

  files: {
    saveBytes: invoke('files:save-bytes'),
    checkConflicts: invoke('files:check-conflicts'),
    writeBatch: invoke('files:write-batch'),
    reveal: invoke('files:reveal'),
    open: invoke('files:open'),
  },

  images: {
    load: invoke('image:load'),
  },

  ico: {
    inspect: invoke('ico:inspect'),
  },

  pe: {
    inspect: invoke('pe:inspect'),
    extract: invoke('pe:extract'),
    apply: invoke('pe:apply'),
  },

  obfuscator: {
    detect: invoke('obfuscator:detect'),
    runJavaScript: invoke('obfuscator:run-js'),
    runDotnet: invoke('obfuscator:run-dotnet'),
    cancel: invoke('obfuscator:cancel'),
    tool: invoke('obfuscator:tool'),
  },

  events: {
    onProgress: subscribe('operation:progress'),
    onLog: subscribe('operation:log'),
    onNavigate: subscribe('app:navigate'),
    onMenu: subscribe('app:menu-action'),
  },
});
