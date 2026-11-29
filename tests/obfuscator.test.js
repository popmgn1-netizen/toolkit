'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { tempDir, removeDir, sha256 } = require('./helpers');
const {
  ObfuscatorService,
  normalizeJsOptions,
  buildConfuserConfig,
  resolveConfuserPath,
  clearOutputDirectory,
  verifyDotnetOutput,
} = require('../src/main/services/obfuscator-service');

function makeService({ settings: settingsOverride, spawnProcess } = {}) {
  const events = [];
  const historyEntries = [];
  const config = { obfuscatorOutputSuffix: '-protected', dotnetToolPath: '', ...settingsOverride };
  const settings = { get: () => config };
  const history = { add: (entry) => historyEntries.push(entry) };
  const service = new ObfuscatorService({
    settings,
    history,
    spawnProcess,
    emit: (channel, payload) => events.push({ channel, payload }),
  });
  return { service, events, historyEntries };
}

function makeDotnetProject(dir) {
  fs.mkdirSync(path.join(dir, 'bin', 'Release'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />\n');
  fs.writeFileSync(path.join(dir, 'bin', 'Release', 'App.dll'), 'dummy assembly');
}

function makeFakeChild(onStart) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    return true;
  };
  if (onStart) onStart(child);
  return child;
}

function makeProject(dir) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: 'sample-app',
    version: '1.0.0',
    main: 'src/index.js',
    dependencies: { electron: '^30.0.0' },
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'src', 'index.js'), [
    'const greeting = "Hello from Toolkit";',
    'function add(a, b) { return a + b; }',
    'module.exports = { greeting, add };',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'src', 'notes.txt'), 'copied unchanged');
}

test('detect identifies a JavaScript project and its frameworks', () => {
  const dir = tempDir('toolkit-obf-detect-');
  try {
    makeProject(dir);
    const { service } = makeService();
    const detection = service.detect(dir);
    assert.equal(detection.type, 'javascript');
    assert.equal(detection.supported, true);
    assert.ok(detection.frameworks.includes('Electron'));
    assert.equal(detection.packageName, 'sample-app');
    assert.ok(detection.capabilities.length > 0);
    assert.ok(detection.limitations.length > 0);
  } finally {
    removeDir(dir);
  }
});

test('detect explains unsupported projects instead of pretending', () => {
  const dir = tempDir('toolkit-obf-unsupported-');
  try {
    fs.writeFileSync(path.join(dir, 'go.mod'), 'module example.com/demo\n');
    const { service } = makeService();
    const detection = service.detect(dir);
    assert.equal(detection.type, 'unsupported');
    assert.equal(detection.supported, false);
    assert.match(detection.reason, /Go/i);
  } finally {
    removeDir(dir);
  }
});

test('JavaScript protection copies sources, protects output and writes a report', async () => {
  const dir = tempDir('toolkit-obf-run-');
  const source = path.join(dir, 'project');
  const output = path.join(dir, 'protected');
  try {
    makeProject(source);
    const before = sha256(path.join(source, 'src', 'index.js'));
    const { service, events, historyEntries } = makeService();

    const result = await service.runJavaScript({
      projectDir: source,
      outputDir: output,
      operationId: 'test-op-12345678',
      options: {
        stringArray: true,
        stringArrayEncoding: 'base64',
        controlFlowFlattening: false,
        deadCodeInjection: false,
        splitStrings: false,
      },
    });

    assert.equal(result.status, 'success');
    assert.equal(result.outputDir, output);
    assert.ok(result.summary.protected >= 1);
    assert.equal(sha256(path.join(source, 'src', 'index.js')), before, 'source must not change');

    const protectedFile = path.join(output, 'src', 'index.js');
    assert.ok(fs.existsSync(protectedFile));
    assert.notEqual(sha256(protectedFile), before, 'output should be obfuscated');
    assert.ok(fs.existsSync(path.join(output, 'src', 'notes.txt')), 'non-JS files are copied');
    assert.ok(fs.existsSync(path.join(output, 'toolkit-protection-report.json')));

    const report = JSON.parse(fs.readFileSync(path.join(output, 'toolkit-protection-report.json'), 'utf8'));
    assert.equal(report.source, source);
    assert.ok(report.protectedFiles >= 1);

    assert.ok(events.some((event) => event.channel === 'progress' && event.payload.percent === 100));
    assert.ok(events.some((event) => event.channel === 'log'));
    assert.equal(historyEntries.length, 1);
    assert.equal(historyEntries[0].module, 'obfuscator');
    assert.equal(historyEntries[0].status, 'success');
  } finally {
    removeDir(dir);
  }
});

test('protection refuses to write into a non-empty output folder without permission', async () => {
  const dir = tempDir('toolkit-obf-nonempty-');
  const source = path.join(dir, 'project');
  const output = path.join(dir, 'protected');
  try {
    makeProject(source);
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'existing.txt'), 'keep me');
    const { service } = makeService();

    await assert.rejects(() => service.runJavaScript({
      projectDir: source,
      outputDir: output,
      operationId: 'test-op-87654321',
      options: {},
    }), /not empty/i);
  } finally {
    removeDir(dir);
  }
});

test('large JavaScript files are copied unchanged without being counted as failures', async () => {
  const dir = tempDir('toolkit-obf-large-');
  const source = path.join(dir, 'project');
  const output = path.join(dir, 'protected');
  try {
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'large-app', version: '1.0.0' }));
    const bigFile = path.join(source, 'large.js');
    const handle = fs.openSync(bigFile, 'w');
    try {
      fs.ftruncateSync(handle, 12 * 1024 * 1024 + 1);
    } finally {
      fs.closeSync(handle);
    }

    const { service } = makeService();
    const result = await service.runJavaScript({
      projectDir: source,
      outputDir: output,
      operationId: 'test-op-large-file',
      options: {},
    });

    assert.equal(result.status, 'success');
    assert.equal(result.summary.failed, 0);
    assert.equal(result.summary.skipped, 1);
    assert.equal(fs.statSync(path.join(output, 'large.js')).size, fs.statSync(bigFile).size);
    assert.ok(result.log.some((line) => /copied unchanged/i.test(line.message)));
  } finally {
    removeDir(dir);
  }
});

test('normalizeJsOptions keeps a documented, safe default set', () => {
  const options = normalizeJsOptions({});
  assert.equal(options.stringArray, true);
  assert.deepEqual(options.stringArrayEncoding, ['base64']);
  assert.equal(options.controlFlowFlattening, false);
  assert.equal(options.selfDefending, false);
  assert.equal(options.renameGlobals, false);
  assert.equal(options.compact, true);
  assert.equal(options.skipMinified, true);
});

test('.NET protection refuses a non-empty output folder and records the failure', async () => {
  const dir = tempDir('toolkit-obf-dotnet-');
  const source = path.join(dir, 'project');
  const output = path.join(dir, 'protected');
  try {
    fs.mkdirSync(path.join(source, 'bin', 'Release'), { recursive: true });
    fs.writeFileSync(path.join(source, 'App.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />\n');
    fs.writeFileSync(path.join(source, 'bin', 'Release', 'App.dll'), 'dummy assembly');
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'keep.txt'), 'existing output');

    const { service, historyEntries } = makeService();
    await assert.rejects(() => service.runDotnet({
      projectDir: source,
      outputDir: output,
      operationId: 'test-op-dotnet1',
      options: { preset: 'normal', overwriteOutput: false },
    }), /not empty/i);

    assert.equal(historyEntries.length, 1);
    assert.equal(historyEntries[0].status, 'error');
    assert.match(historyEntries[0].message, /not empty/i);
  } finally {
    removeDir(dir);
  }
});

test('Confuser presets emit one resource protection with the documented mode', () => {
  const context = {
    baseDir: 'C:\\source',
    outputDir: 'C:\\protected',
    assemblies: ['C:\\source\\bin\\App.dll'],
  };

  const minimum = buildConfuserConfig({ ...context, preset: 'minimum' });
  assert.doesNotMatch(minimum, /id="resources"/);
  assert.match(minimum, /id="rename"/);

  const normal = buildConfuserConfig({ ...context, preset: 'normal' });
  assert.equal((normal.match(/id="resources"/g) || []).length, 1);
  assert.doesNotMatch(normal, /name="mode"/);

  const maximum = buildConfuserConfig({ ...context, preset: 'maximum' });
  assert.equal((maximum.match(/id="resources"/g) || []).length, 1);
  assert.match(maximum, /<argument name="mode" value="dynamic" \/>/);
});

test('Confuser tool resolution never executes an unconfigured PATH binary', () => {
  const originalPath = process.env.PATH;
  const dir = tempDir('toolkit-obf-tool-');
  try {
    const fake = path.join(dir, 'Confuser.CLI.exe');
    fs.writeFileSync(fake, 'not really an executable');
    process.env.PATH = dir;

    assert.equal(resolveConfuserPath(''), null);
    assert.equal(resolveConfuserPath(path.join(dir, 'missing.exe')), null);
    assert.equal(resolveConfuserPath(fake), fake);
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    removeDir(dir);
  }
});

test('output helpers clear stale files and verify expected assemblies', () => {
  const dir = tempDir('toolkit-obf-output-');
  try {
    const output = path.join(dir, 'output');
    fs.mkdirSync(path.join(output, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(output, 'nested', 'old.dll'), 'stale');
    fs.writeFileSync(path.join(output, 'old.txt'), 'stale');

    clearOutputDirectory(output);
    assert.deepEqual(fs.readdirSync(output), []);

    fs.writeFileSync(path.join(output, 'App.dll'), 'protected');
    fs.writeFileSync(path.join(output, 'toolkit-confuser.crproj'), '<project />');
    assert.deepEqual(verifyDotnetOutput(output, [path.join(dir, 'App.dll')]), []);
    assert.deepEqual(verifyDotnetOutput(output, [path.join(dir, 'Missing.dll')]), ['missing.dll']);
  } finally {
    removeDir(dir);
  }
});

test('.NET success clears stale output and verifies protected assemblies', async () => {
  const dir = tempDir('toolkit-obf-dotnet-success-');
  const source = path.join(dir, 'project');
  const output = path.join(dir, 'protected');
  const tool = path.join(dir, 'Confuser.CLI.exe');
  try {
    makeDotnetProject(source);
    fs.writeFileSync(tool, 'configured tool');
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'stale.txt'), 'old artifact');

    let spawnCalls = 0;
    const spawnProcess = (_tool, _args, options) => {
      spawnCalls += 1;
      return makeFakeChild((child) => {
        setImmediate(() => {
          fs.writeFileSync(path.join(options.cwd, 'App.dll'), 'protected assembly');
          child.emit('close', 0);
        });
      });
    };
    const { service, historyEntries } = makeService({
      settings: { dotnetToolPath: tool },
      spawnProcess,
    });

    const result = await service.runDotnet({
      projectDir: source,
      outputDir: output,
      operationId: 'test-op-dotnet-success',
      options: { preset: 'maximum', overwriteOutput: true },
    });

    assert.equal(result.status, 'success');
    assert.equal(result.summary.protected, 1);
    assert.equal(spawnCalls, 1);
    assert.equal(fs.existsSync(path.join(output, 'stale.txt')), false, 'stale output should be removed');
    assert.ok(fs.existsSync(path.join(output, 'App.dll')));
    assert.ok(fs.existsSync(path.join(output, 'toolkit-confuser.crproj')));
    assert.equal(historyEntries.at(-1).status, 'success');
  } finally {
    removeDir(dir);
  }
});

test('.NET run fails when the tool exits zero without producing assemblies', async () => {
  const dir = tempDir('toolkit-obf-dotnet-missing-');
  const source = path.join(dir, 'project');
  const output = path.join(dir, 'protected');
  const tool = path.join(dir, 'Confuser.CLI.exe');
  try {
    makeDotnetProject(source);
    fs.writeFileSync(tool, 'configured tool');
    const spawnProcess = () => makeFakeChild((child) => {
      setImmediate(() => child.emit('close', 0));
    });
    const { service, historyEntries } = makeService({
      settings: { dotnetToolPath: tool },
      spawnProcess,
    });

    await assert.rejects(() => service.runDotnet({
      projectDir: source,
      outputDir: output,
      operationId: 'test-op-dotnet-missing',
      options: { preset: 'normal' },
    }), /did not produce/i);

    assert.equal(historyEntries.at(-1).status, 'error');
  } finally {
    removeDir(dir);
  }
});

test('.NET cancellation is accepted immediately after spawn', async () => {
  const dir = tempDir('toolkit-obf-dotnet-cancel-');
  const source = path.join(dir, 'project');
  const output = path.join(dir, 'protected');
  const tool = path.join(dir, 'Confuser.CLI.exe');
  try {
    makeDotnetProject(source);
    fs.writeFileSync(tool, 'configured tool');

    let service;
    let cancelResult = null;
    let child = null;
    const spawnProcess = () => {
      cancelResult = service.cancel('test-op-dotnet-cancel');
      child = makeFakeChild();
      return child;
    };
    const context = makeService({
      settings: { dotnetToolPath: tool },
      spawnProcess,
    });
    service = context.service;

    const result = await service.runDotnet({
      projectDir: source,
      outputDir: output,
      operationId: 'test-op-dotnet-cancel',
      options: { preset: 'normal' },
    });

    assert.equal(cancelResult?.cancelled, true, 'token must be registered before spawn');
    assert.equal(child?.killed, true, 'cancelled child process must be killed');
    assert.equal(result.status, 'cancelled');
    assert.equal(context.historyEntries.at(-1).status, 'cancelled');
  } finally {
    removeDir(dir);
  }
});
