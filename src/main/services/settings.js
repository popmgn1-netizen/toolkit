'use strict';

/**
 * Persistent settings with schema validation. Stored as JSON in userData.
 * Renderer never receives a raw file handle — only validated plain values.
 */
const fs = require('node:fs');
const path = require('node:path');
const logger = require('../lib/logger');
const { userDataSub, ensureDir, defaultOutputDirectory } = require('../lib/paths');

const THEMES = new Set(['graphite', 'midnight', 'slate']);
const LANGUAGES = new Set(['en', 'ar']);
const START_PAGES = new Set(['dashboard', 'ico', 'exe', 'obfuscator', 'history', 'settings', 'about']);
const STANDARD_SIZES = [16, 24, 32, 48, 64, 128, 256];

const DEFAULTS = Object.freeze({
  theme: 'graphite',
  language: 'en',
  outputDirectory: '',
  icoSizes: STANDARD_SIZES,
  confirmOverwrite: true,
  autoBackup: true,
  recentLimit: 12,
  historyLimit: 100,
  startupPage: 'dashboard',
  icoNamePattern: '{name}',
  pngNamePattern: '{name}-{size}',
  exeNameSuffix: '-iconized',
  obfuscatorOutputSuffix: '-protected',
  dotnetToolPath: '',
  reducerMotion: false,
});

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeSizeList(list, fallback) {
  if (!Array.isArray(list)) return [...fallback];
  const sizes = [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 256))];
  return sizes.length ? sizes.sort((a, b) => a - b) : [...fallback];
}

function normalizePattern(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().slice(0, 120);
  if (!trimmed) return fallback;
  // Strip characters that cannot be part of a filename template.
  return trimmed.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
}

class SettingsService {
  constructor() {
    this.file = null;
    this.data = { ...DEFAULTS };
    this.loaded = false;
  }

  init() {
    if (this.loaded) return;
    this.file = userDataSub('settings.json');
    ensureDir(path.dirname(this.file));
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.data = this.normalize({ ...DEFAULTS, ...raw });
      }
    } catch (err) {
      logger.warn('Settings could not be read; defaults restored.', { error: err.message });
      this.data = { ...DEFAULTS };
    }
    this.loaded = true;
    if (!this.data.outputDirectory) {
      this.data.outputDirectory = defaultOutputDirectory();
    }
  }

  normalize(input) {
    const source = input && typeof input === 'object' ? input : {};
    const theme = THEMES.has(source.theme) ? source.theme : DEFAULTS.theme;
    const language = LANGUAGES.has(source.language) ? source.language : DEFAULTS.language;
    const startupPage = START_PAGES.has(source.startupPage) ? source.startupPage : DEFAULTS.startupPage;
    return {
      theme,
      language,
      outputDirectory: typeof source.outputDirectory === 'string' ? source.outputDirectory : '',
      icoSizes: normalizeSizeList(source.icoSizes, DEFAULTS.icoSizes),
      confirmOverwrite: source.confirmOverwrite !== false,
      autoBackup: source.autoBackup !== false,
      recentLimit: clampInt(source.recentLimit, DEFAULTS.recentLimit, 0, 50),
      historyLimit: clampInt(source.historyLimit, DEFAULTS.historyLimit, 20, 1000),
      startupPage,
      icoNamePattern: normalizePattern(source.icoNamePattern, DEFAULTS.icoNamePattern),
      pngNamePattern: normalizePattern(source.pngNamePattern, DEFAULTS.pngNamePattern),
      exeNameSuffix: typeof source.exeNameSuffix === 'string' && /^[A-Za-z0-9._-]{0,40}$/.test(source.exeNameSuffix)
        ? source.exeNameSuffix
        : DEFAULTS.exeNameSuffix,
      obfuscatorOutputSuffix: typeof source.obfuscatorOutputSuffix === 'string'
        && /^[A-Za-z0-9._-]{0,40}$/.test(source.obfuscatorOutputSuffix)
        ? source.obfuscatorOutputSuffix
        : DEFAULTS.obfuscatorOutputSuffix,
      dotnetToolPath: typeof source.dotnetToolPath === 'string' ? source.dotnetToolPath.slice(0, 1024) : '',
      reducerMotion: source.reducerMotion === true,
    };
  }

  get() {
    this.init();
    return { ...this.data, icoSizes: [...this.data.icoSizes], outputDirectory: this.data.outputDirectory || defaultOutputDirectory() };
  }

  update(patch) {
    this.init();
    if (!patch || typeof patch !== 'object') throw new Error('Settings update must be an object.');
    const next = this.normalize({ ...this.data, ...patch });
    // Never allow an empty output directory to stick.
    if (!next.outputDirectory) next.outputDirectory = defaultOutputDirectory();
    this.data = next;
    this.save();
    return this.get();
  }

  reset() {
    this.init();
    this.data = this.normalize({ ...DEFAULTS, outputDirectory: defaultOutputDirectory() });
    this.save();
    return this.get();
  }

  save() {
    if (!this.file) return;
    const tmp = `${this.file}.tmp`;
    try {
      ensureDir(path.dirname(this.file));
      fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      logger.error('Settings could not be saved.', { error: err.message });
      throw new Error(`Settings could not be saved: ${err.message}`);
    }
  }
}

module.exports = { SettingsService, DEFAULTS, STANDARD_SIZES, THEMES, LANGUAGES };
