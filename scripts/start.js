'use strict';

/**
 * Launches Electron with a clean environment.
 *
 * Some shells (and CI runners) export ELECTRON_RUN_AS_NODE, which makes the
 * Electron binary behave like plain Node and prevents the app window from
 * opening. This wrapper always removes that variable before spawning.
 */
const { spawn } = require('node:child_process');
const path = require('node:path');

let electron;
try {
  electron = require('electron');
} catch {
  console.error('[toolkit] Electron is not installed. Run: npm install');
  process.exit(1);
}

if (typeof electron !== 'string') {
  console.error('[toolkit] Could not resolve the Electron binary. Reinstall dependencies.');
  process.exit(1);
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const appRoot = path.join(__dirname, '..');
const args = [appRoot, ...process.argv.slice(2)];
const child = spawn(electron, args, {
  env,
  stdio: 'inherit',
  windowsHide: false,
});

child.on('error', (err) => {
  console.error(`[toolkit] Could not start Electron: ${err.message}`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
