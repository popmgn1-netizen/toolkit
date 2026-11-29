'use strict';

/**
 * Post-install sanity check. Toolkit deliberately avoids native Node
 * dependencies, so this simply confirms that Electron and the two core
 * libraries are present and reports the detected versions.
 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const required = ['electron', 'resedit', 'javascript-obfuscator', 'utif'];

let missing = 0;
for (const name of required) {
  const pkg = path.join(root, 'node_modules', name, 'package.json');
  if (!fs.existsSync(pkg)) {
    console.error(`[toolkit] Missing dependency: ${name}. Run: npm install`);
    missing += 1;
    continue;
  }
  try {
    const { version } = JSON.parse(fs.readFileSync(pkg, 'utf8'));
    console.log(`[toolkit] ${name} ${version}`);
  } catch {
    console.log(`[toolkit] ${name} (version unknown)`);
  }
}

if (missing > 0) process.exitCode = 1;
