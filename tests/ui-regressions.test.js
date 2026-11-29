'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rendererRoot = path.join(__dirname, '..', 'src', 'renderer', 'js', 'views');

function sliceFunction(fileName, startMarker, endMarker) {
  const source = fs.readFileSync(path.join(rendererRoot, fileName), 'utf8');
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `${startMarker} should exist in ${fileName}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `${endMarker} should exist in ${fileName}`);
  return source.slice(start, end);
}

test('EXE in-place replacement resolves backup state in its own scope', () => {
  const body = sliceFunction(
    'exe.js',
    'async function applyReplacement()',
    '/* ------------------------------------------------------------------ helpers */',
  );
  assert.match(body, /const backupEnabled = state\.settings\?\.autoBackup !== false;/);
  assert.match(body, /message:\s*backupEnabled/);
  assert.doesNotMatch(body, /\$\{backupEnabled \?/);
});

test('ICO import always clears addInFlight, including early exits', () => {
  const body = sliceFunction(
    'ico.js',
    'async function addPaths(paths)',
    'function selectSource(id)',
  );
  assert.match(body, /try \{/);
  assert.match(body, /finally \{\s*addInFlight = false;\s*\}/);
  assert.doesNotMatch(body, /\n\s*addInFlight = false;\n\s*if \(!mounted\) return;/);
});

test('ICO view removes dropzone and crop drag listeners on unmount', () => {
  const mount = sliceFunction('ico.js', 'async mount(root, ctx)', '  unmount() {');
  assert.match(mount, /unsubs\.push\(bindDropzone\(/);

  const unmount = sliceFunction(
    'ico.js',
    '  unmount() {',
    '/* ------------------------------------------------------------------ panels */',
  );
  assert.match(unmount, /cancelCropDrag\?\.\(\)/);

  const source = fs.readFileSync(path.join(rendererRoot, 'ico.js'), 'utf8');
  assert.match(source, /window\.removeEventListener\('pointermove', move\)/);
  assert.match(source, /window\.removeEventListener\('pointerup', end\)/);
});

test('EXE summary labels the raw PE checksum as unverified metadata', () => {
  const source = fs.readFileSync(path.join(rendererRoot, 'exe.js'), 'utf8');
  assert.match(source, /PE checksum 0x/);
  assert.match(source, /does not compute or verify the Windows checksum/);
});
