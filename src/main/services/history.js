'use strict';

/**
 * Operation history and recent-file tracking. Stored separately from settings
 * so users can clear history without losing their configuration.
 *
 * Entries are intentionally metadata-only: paths, sizes, counts and messages.
 * File contents are never persisted.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const logger = require('../lib/logger');
const { userDataSub, ensureDir } = require('../lib/paths');

const MODULES = new Set(['ico', 'exe', 'obfuscator', 'system']);
const STATUSES = new Set(['success', 'error', 'cancelled', 'info']);

class HistoryService {
  constructor({ file } = {}) {
    this.file = file || null;
    this.entries = [];
    this.maxEntries = 500;
    this.loaded = false;
  }

  init() {
    if (this.loaded) return;
    this.file = this.file || userDataSub('history.json');
    ensureDir(path.dirname(this.file));
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (Array.isArray(raw.entries)) {
          this.entries = raw.entries.filter(isValidEntry).slice(0, this.maxEntries);
        }
      }
    } catch (err) {
      logger.warn('History could not be read.', { error: err.message });
      this.entries = [];
    }
    this.loaded = true;
  }

  persist() {
    if (!this.file) return;
    const tmp = `${this.file}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify({ version: 1, entries: this.entries }, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      logger.error('History could not be saved.', { error: err.message });
    }
  }

  add(input) {
    this.init();
    const entry = {
      id: crypto.randomUUID(),
      module: MODULES.has(input.module) ? input.module : 'system',
      action: String(input.action || 'Operation').slice(0, 120),
      title: String(input.title || input.action || 'Operation').slice(0, 200),
      status: STATUSES.has(input.status) ? input.status : 'info',
      message: String(input.message || '').slice(0, 500),
      inputPaths: Array.isArray(input.inputPaths) ? input.inputPaths.filter((p) => typeof p === 'string').slice(0, 20) : [],
      outputPaths: Array.isArray(input.outputPaths) ? input.outputPaths.filter((p) => typeof p === 'string').slice(0, 20) : [],
      details: sanitizeDetails(input.details),
      durationMs: Number.isFinite(input.durationMs) ? Math.max(0, Math.round(input.durationMs)) : 0,
      createdAt: new Date().toISOString(),
    };
    this.entries.unshift(entry);
    const limit = this.maxEntries;
    if (this.entries.length > limit) this.entries.length = limit;
    this.persist();
    return entry;
  }

  list({ module, status, search, limit } = {}) {
    this.init();
    let items = this.entries;
    if (module && MODULES.has(module)) items = items.filter((e) => e.module === module);
    if (status && STATUSES.has(status)) items = items.filter((e) => e.status === status);
    if (typeof search === 'string' && search.trim()) {
      const q = search.trim().toLowerCase();
      items = items.filter((e) =>
        [e.title, e.action, e.message, ...e.inputPaths, ...e.outputPaths]
          .join(' ')
          .toLowerCase()
          .includes(q));
    }
    const requested = Number.isInteger(limit) && limit > 0 ? limit : 200;
    const max = Math.min(requested, this.maxEntries);
    return items.slice(0, Math.max(0, max)).map((e) => ({ ...e }));
  }

  recentFiles(limit = 12) {
    this.init();
    const seen = new Set();
    const files = [];
    for (const entry of this.entries) {
      for (const p of [...entry.inputPaths, ...entry.outputPaths]) {
        const key = p.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        files.push({
          path: p,
          name: path.basename(p),
          module: entry.module,
          action: entry.action,
          createdAt: entry.createdAt,
        });
        if (files.length >= limit) return files;
      }
    }
    return files;
  }

  stats() {
    this.init();
    const total = this.entries.length;
    const success = this.entries.filter((e) => e.status === 'success').length;
    const byModule = { ico: 0, exe: 0, obfuscator: 0, system: 0 };
    for (const e of this.entries) byModule[e.module] = (byModule[e.module] || 0) + 1;
    return {
      total,
      success,
      failed: this.entries.filter((e) => e.status === 'error').length,
      cancelled: this.entries.filter((e) => e.status === 'cancelled').length,
      byModule,
      lastAt: this.entries[0]?.createdAt || null,
    };
  }

  remove(id) {
    this.init();
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.id !== id);
    if (this.entries.length !== before) this.persist();
    return { removed: this.entries.length !== before };
  }

  clear(module) {
    this.init();
    if (module && MODULES.has(module)) {
      this.entries = this.entries.filter((e) => e.module !== module);
    } else {
      this.entries = [];
    }
    this.persist();
    return { cleared: true };
  }

  setLimit(limit) {
    const next = Math.min(1000, Math.max(20, Number(limit) || 500));
    if (next === this.maxEntries) return;
    this.maxEntries = next;
    if (this.loaded && this.entries.length > next) {
      this.entries.length = next;
      this.persist();
    }
  }
}

function isValidEntry(e) {
  return e && typeof e === 'object' && typeof e.id === 'string' && typeof e.createdAt === 'string';
}

function sanitizeDetails(details) {
  if (!details || typeof details !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(details).slice(0, 20)) {
    if (typeof value === 'string') out[key] = value.slice(0, 300);
    else if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
    else if (Array.isArray(value)) out[key] = value.slice(0, 20).map((v) => String(v).slice(0, 120));
  }
  return out;
}

module.exports = { HistoryService, MODULES };
