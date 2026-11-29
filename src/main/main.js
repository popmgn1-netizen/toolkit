'use strict';

/**
 * Toolkit — Electron main process.
 * Creates the hardened window, wires services to IPC and owns application
 * lifecycle. No business logic lives here beyond orchestration.
 */
const path = require('node:path');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, session, shell, screen, nativeTheme } = require('electron');

const logger = require('./lib/logger');
const { ensureDir, userDataSub } = require('./lib/paths');
const { SettingsService } = require('./services/settings');
const { HistoryService } = require('./services/history');
const { FileService } = require('./services/file-service');
const { PeService } = require('./services/pe-service');
const { ObfuscatorService } = require('./services/obfuscator-service');
const { loadImage } = require('./services/image-service');
const { registerIpc } = require('./ipc');

const isDev = process.argv.includes('--dev');
const isSmokeTest = process.argv.includes('--smoke-test');
const smokeLanguage = process.argv.find((arg) => arg.startsWith('--smoke-language='))?.split('=')[1] || 'en';
const smokeSwitchLanguage = process.argv.includes('--smoke-switch-language');
const TITLEBAR_COLORS = { graphite: '#0b1118', midnight: '#070b12', slate: '#11161d' };

let mainWindow = null;
let services = null;
const consoleErrors = [];

if (isSmokeTest) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(bootstrap).catch((err) => {
    console.error('Toolkit failed to start:', err);
    try { logger.error('Startup failed.', { error: err.stack }); } catch {}
    app.exit(1);
  });
}

async function bootstrap() {
  app.setAppUserModelId('dev.toolkit.desktop');
  logger.init(path.join(app.getPath('userData'), 'logs'));
  logger.info(`Toolkit ${app.getVersion()} starting.`, {
    electron: process.versions.electron,
    node: process.versions.node,
    platform: process.platform,
  });

  const settings = new SettingsService();
  settings.init();
  if (isSmokeTest && ['en', 'ar'].includes(smokeLanguage)) {
    // In-memory only: smoke tests must not change the user's stored preference.
    settings.data.language = smokeLanguage;
  }
  const history = new HistoryService();
  history.setLimit(settings.get().historyLimit);
  history.init();

  const getWindow = () => (mainWindow && !mainWindow.isDestroyed() ? mainWindow : null);
  const files = new FileService({ getWindow, settings });
  const emit = (channel, payload) => {
    const win = getWindow();
    if (win) win.webContents.send(`operation:${channel}`, payload);
  };
  const obfuscator = new ObfuscatorService({ settings, history, emit });
  const pe = new PeService({ settings, history, fileService: files });

  services = { settings, history, files, images: { loadImage }, pe, obfuscator, getWindow };

  nativeTheme.themeSource = 'dark';
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  registerIpc({
    ...services,
    isTrustedSender: (event) => {
      const win = getWindow();
      if (!win) return false;
      try {
        return event.sender.id === win.webContents.id;
      } catch {
        return false;
      }
    },
  });

  createWindow(settings);
  createMenu();
}

function windowStatePath() {
  return userDataSub('window-state.json');
}

function loadWindowState() {
  try {
    const state = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8'));
    if (typeof state.width === 'number' && typeof state.height === 'number') return state;
  } catch {}
  return { width: 1380, height: 880 };
}

function stateVisible(state) {
  if (typeof state.x !== 'number' || typeof state.y !== 'number') return true;
  return screen.getAllDisplays().some((display) => {
    const { x, y, width, height } = display.workArea;
    return state.x < x + width - 80 && state.x + state.width > x + 80
      && state.y < y + height - 80 && state.y + state.height > y + 40;
  });
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds();
    ensureDir(path.dirname(windowStatePath()));
    fs.writeFileSync(windowStatePath(), JSON.stringify({
      ...bounds,
      maximized: win.isMaximized(),
    }, null, 2));
  } catch {}
}

function createWindow(settings) {
  const state = loadWindowState();
  const iconPath = path.join(app.getAppPath(), 'assets', 'toolkit.ico');
  const options = {
    width: Math.max(1080, Math.min(state.width || 1380, 2200)),
    height: Math.max(700, Math.min(state.height || 880, 1400)),
    minWidth: 1040,
    minHeight: 680,
    show: false,
    title: 'Toolkit',
    backgroundColor: '#0a0f15',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: TITLEBAR_COLORS[settings.get().theme] || TITLEBAR_COLORS.graphite,
      symbolColor: '#d7e2ee',
      height: 44,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged || isDev,
    },
  };
  if (state.maximized) options.show = false;
  if (stateVisible(state) && typeof state.x === 'number') {
    options.x = state.x;
    options.y = state.y;
  }
  if (fs.existsSync(iconPath)) options.icon = iconPath;

  mainWindow = new BrowserWindow(options);
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    if (isSmokeTest) return;
    if (loadWindowState().maximized) mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on('close', () => saveWindowState(mainWindow));
  mainWindow.on('closed', () => { mainWindow = null; });

  const wc = mainWindow.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' && ['electronjs.org', 'github.com', 'opensource.org', 'nodejs.org'].includes(parsed.hostname)) {
        shell.openExternal(parsed.toString());
      }
    } catch {}
    return { action: 'deny' };
  });
  wc.on('will-navigate', (event, url) => {
    const target = new URL(url);
    if (target.protocol !== 'file:') {
      event.preventDefault();
    }
  });
  wc.on('will-attach-webview', (event) => event.preventDefault());
  wc.on('render-process-gone', (_event, details) => {
    logger.error('Renderer process ended unexpectedly.', details);
    if (isSmokeTest) {
      console.error('SMOKE_RESULT:', JSON.stringify({ ok: false, error: 'renderer-gone', details }));
      app.exit(1);
    }
  });
  wc.on('console-message', (event, ...legacy) => {
    // Electron 45 passes a single event object; older releases passed
    // (event, level, message, line, sourceId). Support both shapes.
    const details = typeof event?.level !== 'undefined' && (event.message || event.lineNumber !== undefined)
      ? event
      : { level: legacy[0], message: legacy[1], lineNumber: legacy[2], sourceId: legacy[3] };
    const level = details.level === 'error' || details.level === 3 ? 'error' : String(details.level || '');
    if (level === 'error') {
      consoleErrors.push(String(details.message || ''));
      logger.warn('Renderer console error.', {
        message: details.message,
        line: details.lineNumber,
        sourceId: details.sourceId,
      });
    }
  });
  wc.on('did-finish-load', () => {
    if (isSmokeTest) runSmokeTest();
  });
}

function createMenu() {
  const send = (action) => {
    const win = services?.getWindow();
    if (win) win.webContents.send('app:menu-action', { action });
  };
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'Add images…', accelerator: 'CmdOrCtrl+O', click: () => send('open-images') },
        { label: 'Open executable…', accelerator: 'CmdOrCtrl+Shift+O', click: () => send('open-executable') },
        { type: 'separator' },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => send('navigate-settings') },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { label: 'Dashboard', accelerator: 'CmdOrCtrl+1', click: () => send('navigate-dashboard') },
        { label: 'Image → ICO', accelerator: 'CmdOrCtrl+2', click: () => send('navigate-ico') },
        { label: 'EXE Icon Changer', accelerator: 'CmdOrCtrl+3', click: () => send('navigate-exe') },
        { label: 'Code Protection', accelerator: 'CmdOrCtrl+4', click: () => send('navigate-obfuscator') },
        { type: 'separator' },
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        ...(!app.isPackaged || isDev ? [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] : []),
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'About Toolkit', click: () => send('navigate-about') },
        { label: 'Open documentation folder', click: () => {
          const dir = path.join(app.getAppPath(), 'docs');
          if (fs.existsSync(dir)) shell.openPath(dir);
        } },
        { label: 'Open log folder', click: () => {
          const dir = path.join(app.getPath('userData'), 'logs');
          ensureDir(dir);
          shell.openPath(dir);
        } },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/**
 * Headless boot verification used by `npm run smoke`. Loads the real renderer,
 * waits for its boot promise and reports diagnostics. Never used in production.
 */
async function runSmokeTest() {
  const win = mainWindow;
  try {
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
      try {
        ready = await win.webContents.executeJavaScript('window.__toolkitReady === true');
      } catch {}
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!ready) throw new Error('Renderer did not become ready within 30 seconds.');
    const diagnostics = await win.webContents.executeJavaScript(`(async () => {
      const diag = window.__toolkitDiagnostics || {};
      const settingsResult = await window.toolkit.settings.get();
      const historyResult = await window.toolkit.history.stats();
      const settings = settingsResult && settingsResult.ok ? settingsResult.data : null;
      const history = historyResult && historyResult.ok ? historyResult.data : null;
      const views = Array.from(document.querySelectorAll('[data-route]')).map((n) => n.dataset.route);

      const waitFor = async (predicate, timeout = 6000) => {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          if (predicate()) return true;
          await new Promise((resolve) => setTimeout(resolve, 80));
        }
        return false;
      };

      const expected = {
        dashboard: '.hero',
        ico: '.ico-layout',
        exe: '.dropzone',
        obfuscator: '.dropzone',
        history: '.history-toolbar',
        settings: '.settings-layout',
        about: '.about-hero',
      };
      const routeChecks = [];
      for (const [route, selector] of Object.entries(expected)) {
        if (location.hash !== '#/' + route) location.hash = '#/' + route;
        const found = await waitFor(() => {
          const active = document.querySelector('.nav-item.active')?.dataset.route;
          return active === route && Boolean(document.querySelector(selector));
        });
        routeChecks.push({
          route,
          selector,
          ok: found,
          title: document.getElementById('titlebar-title')?.textContent || '',
          activeNav: document.querySelector('.nav-item.active')?.dataset.route || '',
        });
      }

      let languageSwitchOk = null;
      let languageSwitchNav = null;
      if (${smokeSwitchLanguage ? 'true' : 'false'}) {
        const before = settings && settings.language === 'ar' ? 'ar' : 'en';
        const target = before === 'en' ? 'ar' : 'en';
        if (location.hash !== '#/settings') location.hash = '#/settings';
        await waitFor(() => Boolean(document.querySelector('.settings-layout')));
        const selector = Array.from(document.querySelectorAll('.settings-layout select'))
          .find((node) => Array.from(node.options).some((option) => option.value === target));
        if (selector) {
          selector.value = target;
          selector.dispatchEvent(new Event('change', { bubbles: true }));
          const save = document.querySelector('.page-actions .btn-primary');
          if (save) save.click();
          languageSwitchOk = await waitFor(() => document.documentElement.lang === target
            && document.documentElement.dir === (target === 'ar' ? 'rtl' : 'ltr')
            && Boolean(document.querySelector('.settings-layout')));
          languageSwitchNav = Array.from(document.querySelectorAll('.nav-text')).map((n) => n.textContent);
          const stored = await window.toolkit.settings.get();
          languageSwitchOk = languageSwitchOk && Boolean(stored.ok && stored.data.language === target);
          const restore = await window.toolkit.settings.update({ language: before });
          if (!restore.ok) languageSwitchOk = false;
        }
      }

      const historyProbe = await window.toolkit.history.list({ limit: 300 });
      return {
        ...diag,
        settingsOk: Boolean(settings && settings.theme),
        historyOk: Boolean(history && typeof history.total === 'number'),
        views,
        routeChecks,
        historyListOk: Boolean(historyProbe && historyProbe.ok && Array.isArray(historyProbe.data)),
        language: document.documentElement.lang,
        direction: document.documentElement.dir,
        translatedNav: Array.from(document.querySelectorAll('.nav-text')).map((n) => n.textContent),
        translatedTitle: document.getElementById('titlebar-title')?.textContent || '',
        languageSwitchOk,
        languageSwitchNav,
      };
    })()`);
    const failedRoutes = (diagnostics.routeChecks || []).filter((check) => !check.ok);
    const ok = Boolean(
      diagnostics
      && diagnostics.booted
      && diagnostics.settingsOk
      && diagnostics.historyListOk
      && diagnostics.views?.length >= 7
      && diagnostics.routeChecks?.length === 7
      && failedRoutes.length === 0
      && diagnostics.languageSwitchOk !== false
      && !(diagnostics.errors || []).length
      && consoleErrors.length === 0,
    );
    console.log('SMOKE_RESULT:', JSON.stringify({
      ok,
      route: diagnostics.route,
      views: diagnostics.views,
      routeChecks: diagnostics.routeChecks,
      routeErrors: diagnostics.errors,
      consoleErrors,
      language: diagnostics.language,
      direction: diagnostics.direction,
      translatedNav: diagnostics.translatedNav,
      translatedTitle: diagnostics.translatedTitle,
      languageSwitchOk: diagnostics.languageSwitchOk,
      languageSwitchNav: diagnostics.languageSwitchNav,
      electron: process.versions.electron,
    }, null, 2));
    app.exit(ok ? 0 : 1);
  } catch (err) {
    console.error('SMOKE_RESULT:', JSON.stringify({ ok: false, error: err.message, consoleErrors }, null, 2));
    app.exit(1);
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && services) createWindow(services.settings);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception.', { error: err.stack });
  console.error(err);
});
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection.', { error: String(reason) });
});
