'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rendererRoot = path.join(__dirname, '..', 'src', 'renderer');
const jsRoot = path.join(rendererRoot, 'js');
const dictionaryPath = path.join(jsRoot, 'i18n.ar.js');
const i18nPath = path.join(jsRoot, 'i18n.js');

function loadDictionary() {
  const source = fs.readFileSync(dictionaryPath, 'utf8');
  const start = source.indexOf('{', source.indexOf('export const ARABIC'));
  const end = source.lastIndexOf('};');
  assert.notEqual(start, -1, 'ARABIC dictionary should exist');
  assert.notEqual(end, -1, 'ARABIC dictionary should be terminated');
  return Function(`return ${source.slice(start, end + 1)}`)();
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

function literalKeys(source) {
  const keys = new Set();
  const pattern = /\bt\(\s*('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/g;
  let match;
  while ((match = pattern.exec(source))) {
    keys.add(Function(`return ${match[1]}`)());
  }
  return keys;
}

function placeholders(text) {
  return [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort().join(',');
}

test('every literal renderer string has an Arabic translation', () => {
  const dictionary = loadDictionary();
  const used = new Set();
  for (const file of walk(jsRoot)) {
    for (const key of literalKeys(fs.readFileSync(file, 'utf8'))) used.add(key);
  }
  const html = fs.readFileSync(path.join(rendererRoot, 'index.html'), 'utf8');
  const attributes = /data-i18n(?:-aria-label|-title|-placeholder)?="([^"]+)"/g;
  let match;
  while ((match = attributes.exec(html))) used.add(match[1]);
  const missing = [...used].filter((key) => !Object.prototype.hasOwnProperty.call(dictionary, key)).sort();
  assert.deepEqual(missing, [], `Missing Arabic keys: ${missing.join(', ')}`);
});

test('Arabic translations preserve placeholder names', () => {
  const dictionary = loadDictionary();
  const mismatches = Object.entries(dictionary)
    .filter(([key, value]) => placeholders(key) !== placeholders(value))
    .map(([key]) => key);
  assert.deepEqual(mismatches, [], `Placeholder mismatches: ${mismatches.join(', ')}`);
});

test('language switcher is enabled and persisted through settings', () => {
  const source = fs.readFileSync(path.join(jsRoot, 'views', 'settings.js'), 'utf8');
  assert.match(source, /import \{ t, LANGUAGES, currentLanguage \} from '\.\.\/i18n\.js'/);
  assert.match(source, /\.\.\.LANGUAGES\.map\(/);
  assert.match(source, /languageSelect\.value = form\.language \|\| currentLanguage\(\)/);
  assert.match(source, /form\.language = languageSelect\.value/);
  assert.match(source, /language: form\.language/);
  assert.doesNotMatch(source, /attrs: \{ 'aria-label': t\('Interface language'\) \}[\s\S]{0,20}disabled: true/);
});

test('language changes re-render the active view', () => {
  const app = fs.readFileSync(path.join(jsRoot, 'app.js'), 'utf8');
  assert.match(app, /onLanguageChange\(\(\) => \{/);
  assert.match(app, /navigate\(state\.route, \{ replace: true \}\)/);
  const state = fs.readFileSync(path.join(jsRoot, 'state.js'), 'utf8');
  assert.match(state, /if \(settings\.language !== previous\.language\) setLanguage\(settings\.language\)/);
  assert.match(state, /setLanguage\(settings\.language, \{ emit: false \}\)/);
});

test('RTL stylesheet is linked and document direction is switched', () => {
  const html = fs.readFileSync(path.join(rendererRoot, 'index.html'), 'utf8');
  assert.match(html, /<html lang="en" dir="ltr"/);
  assert.match(html, /href="styles\/rtl\.css"/);
  const i18n = fs.readFileSync(i18nPath, 'utf8');
  assert.match(i18n, /root\.dir = currentDirection\(\)/);
  assert.match(i18n, /id: 'ar', label: 'العربية', dir: 'rtl'/);
});
