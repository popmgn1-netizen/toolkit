'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir, removeDir } = require('./helpers');
const { HistoryService } = require('../src/main/services/history');

test('history limit is the single source of truth for storage and listing', () => {
  const dir = tempDir('toolkit-history-');
  try {
    const file = path.join(dir, 'history.json');
    const history = new HistoryService({ file });
    history.setLimit(25);

    for (let i = 1; i <= 30; i += 1) {
      history.add({ module: 'system', action: `operation ${i}`, title: `operation ${i}` });
    }

    assert.deepEqual(
      history.list({ limit: 200 }).map((entry) => entry.action).slice(0, 3),
      ['operation 30', 'operation 29', 'operation 28'],
    );
    assert.equal(history.list({ limit: 200 }).length, 25);

    history.setLimit(20);
    assert.equal(history.list({ limit: 200 }).length, 20);
    const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(persisted.entries.length, 20);

    const reloaded = new HistoryService({ file });
    reloaded.setLimit(20);
    reloaded.init();
    assert.equal(reloaded.list({ limit: 200 }).length, 20);
  } finally {
    removeDir(dir);
  }
});

test('history reset wiring uses the configured limit without an offset', () => {
  const ipc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc', 'index.js'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
  assert.doesNotMatch(ipc, /historyLimit\s*\+\s*400/);
  assert.doesNotMatch(main, /historyLimit\s*\+\s*400/);
  assert.match(ipc, /settings:reset[\s\S]*history\.setLimit\(updated\.historyLimit\)/);
});
