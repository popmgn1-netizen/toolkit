'use strict';

/**
 * File logger with size-based rotation. Writes only inside userData/logs.
 * Never logs file contents — only paths, sizes and operation metadata.
 */
const fs = require('node:fs');
const path = require('node:path');
const { ensureDir } = require('./paths');

const MAX_LOG_BYTES = 2 * 1024 * 1024;

class Logger {
  constructor() {
    this.file = null;
    this.enabled = true;
  }

  init(logDir) {
    try {
      ensureDir(logDir);
      this.file = path.join(logDir, 'toolkit.log');
    } catch {
      this.file = null;
    }
  }

  rotateIfNeeded() {
    if (!this.file) return;
    try {
      const stat = fs.statSync(this.file);
      if (stat.size > MAX_LOG_BYTES) {
        const backup = `${this.file}.1`;
        try { fs.rmSync(backup, { force: true }); } catch {}
        fs.renameSync(this.file, backup);
      }
    } catch {}
  }

  write(level, message, meta) {
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${message}${
      meta === undefined ? '' : ` ${safeJson(meta)}`
    }\n`;
    if (level === 'error') console.error(line.trimEnd());
    else if (level === 'warn') console.warn(line.trimEnd());
    else if (process.env.TOOLKIT_VERBOSE) console.log(line.trimEnd());

    if (!this.file || !this.enabled) return;
    try {
      this.rotateIfNeeded();
      fs.appendFileSync(this.file, line, 'utf8');
    } catch {}
  }

  info(message, meta) { this.write('info', message, meta); }
  warn(message, meta) { this.write('warn', message, meta); }
  error(message, meta) { this.write('error', message, meta); }
  debug(message, meta) { this.write('debug', message, meta); }
}

function safeJson(value) {
  try {
    return JSON.stringify(value);
  } catch {
    return '[unserializable]';
  }
}

module.exports = new Logger();
