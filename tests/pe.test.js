'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempDir, removeDir, sha256 } = require('./helpers');
const { PeService } = require('../src/main/services/pe-service');
const { parseIco } = require('../src/main/lib/ico');

// `cmd.exe` is present on every supported Windows install and ships with icon
// groups, unlike some modern inbox apps (e.g. notepad.exe on recent builds).
const SAMPLE_EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
const hasSampleExe = fs.existsSync(SAMPLE_EXE);

function makeService() {
  const historyEntries = [];
  const settings = { get: () => ({ exeNameSuffix: '-iconized' }) };
  const history = { add: (entry) => historyEntries.push(entry) };
  const fileService = { saveBytes: async () => ({ canceled: true }) };
  const service = new PeService({ settings, history, fileService });
  return { service, historyEntries };
}

test('inspect reads a real Windows executable', { skip: !hasSampleExe && 'cmd.exe not available' }, () => {
  const { service } = makeService();
  const info = service.inspect(SAMPLE_EXE);
  assert.equal(info.extension, '.exe');
  assert.ok(info.size > 0);
  assert.match(info.architecture, /x86|x64|ARM/i);
  assert.ok(Array.isArray(info.groups));
  assert.ok(info.groups.length >= 1, 'expected at least one icon group');
  for (const group of info.groups) {
    assert.ok(Number.isInteger(group.index));
    assert.ok(Array.isArray(group.icons));
    for (const icon of group.icons) {
      assert.ok(icon.width >= 1 && icon.width <= 256);
      assert.ok(icon.height >= 1 && icon.height <= 256);
      assert.match(icon.preview, /^data:image\/x-icon;base64,/);
    }
  }
});

test('extract writes a valid ICO and records history', { skip: !hasSampleExe && 'cmd.exe not available' }, () => {
  const dir = tempDir('toolkit-pe-extract-');
  try {
    const { service, historyEntries } = makeService();
    const target = path.join(dir, 'extracted.ico');
    const result = service.extractIco({ targetPath: SAMPLE_EXE, groupIndex: 0, savePath: target });
    assert.equal(result.path, target);
    assert.ok(fs.existsSync(target));
    const parsed = parseIco(fs.readFileSync(target));
    assert.ok(parsed.count >= 1);
    assert.ok(result.icons >= 1);
    assert.equal(historyEntries.length, 1);
    assert.equal(historyEntries[0].module, 'exe');
    assert.match(historyEntries[0].action, /Extracted/i);
    assert.deepEqual(historyEntries[0].outputPaths, [target]);
  } finally {
    removeDir(dir);
  }
});

test('in-place replacement creates a backup and keeps the file valid', { skip: !hasSampleExe && 'cmd.exe not available' }, async () => {
  const dir = tempDir('toolkit-pe-apply-');
  try {
    const sample = path.join(dir, 'sample.exe');
    fs.copyFileSync(SAMPLE_EXE, sample);
    const beforeHash = sha256(sample);

    const { service, historyEntries } = makeService();
    const icoPath = path.join(dir, 'replacement.ico');
    service.extractIco({ targetPath: sample, groupIndex: 0, savePath: icoPath });

    const result = await service.applyIco({
      targetPath: sample,
      icoPath,
      replaceAllGroups: true,
      groupIndices: [],
      inPlace: true,
      acknowledgeRisk: true,
    });

    assert.equal(result.inPlace, true);
    assert.equal(result.path, sample);
    assert.ok(result.backupPath && fs.existsSync(result.backupPath), 'backup should exist');
    assert.equal(sha256(result.backupPath), beforeHash, 'backup should be byte-identical to the original');
    assert.notEqual(sha256(sample), beforeHash, 'modified file should differ');

    const info = service.inspect(sample);
    assert.ok(info.groups.length >= 1);
    const replacedEntry = historyEntries.find((entry) => entry.action === 'Replaced executable icon');
    assert.ok(replacedEntry);
    assert.equal(replacedEntry.status, 'success');
    assert.ok(replacedEntry.details.backupPath);
    assert.ok(replacedEntry.inputPaths.includes(icoPath), 'history should record the ICO path');
  } finally {
    removeDir(dir);
  }
});

test('in-place replacement requires explicit risk acknowledgement', { skip: !hasSampleExe && 'cmd.exe not available' }, async () => {
  const dir = tempDir('toolkit-pe-risk-');
  try {
    const sample = path.join(dir, 'sample.exe');
    fs.copyFileSync(SAMPLE_EXE, sample);
    const icoPath = path.join(dir, 'replacement.ico');
    const { service } = makeService();
    service.extractIco({ targetPath: sample, groupIndex: 0, savePath: icoPath });

    await assert.rejects(() => service.applyIco({
      targetPath: sample,
      icoPath,
      replaceAllGroups: true,
      inPlace: true,
      acknowledgeRisk: false,
    }), /acknowledgement/i);
    assert.equal(fs.readdirSync(dir).some((name) => name.includes('.toolkit-backup-')), false);
  } finally {
    removeDir(dir);
  }
});

test('inspect rejects non-PE input', () => {
  const dir = tempDir('toolkit-pe-invalid-');
  try {
    const fake = path.join(dir, 'fake.exe');
    fs.writeFileSync(fake, Buffer.from('not an executable'));
    const { service } = makeService();
    assert.throws(() => service.inspect(fake), /not a valid Windows PE/i);
  } finally {
    removeDir(dir);
  }
});
