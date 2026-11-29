'use strict';

/**
 * Legitimate code-protection integrations.
 *
 * Supported today:
 *  - JavaScript / Node / Electron: built-in obfuscation using the documented
 *    `javascript-obfuscator` library (BSD-2-Clause).
 *  - .NET: integration with ConfuserEx2 CLI (GPL-3.0, installed separately).
 *    Toolkit generates a documented ConfuserEx project file and, when the tool
 *    path is configured, runs it on compiled assemblies. It never claims to
 *    protect a project when the required tool is missing.
 *  - Other languages: detected and explained, never silently "succeeded".
 *
 * There is no stealth, evasion, persistence or anti-analysis behaviour here.
 * Source files are never modified: output is written to a separate directory.
 */
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const logger = require('../lib/logger');
const { ensureDir, isPathInside } = require('../lib/paths');
const { existingDirectory } = require('../lib/validation');

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'coverage',
  '.next', '.nuxt', '.cache', '.turbo', '.parcel-cache', 'vendor', 'bin', 'obj',
]);
const MAX_SCAN_FILES = 20000;
const MAX_JS_FILE_BYTES = 12 * 1024 * 1024;
const MAX_OUTPUT_ENTRIES = 5000;

class ObfuscatorService {
  constructor({ settings, history, emit, spawnProcess }) {
    this.settings = settings;
    this.history = history;
    this.emit = emit || (() => {});
    this.spawnProcess = spawnProcess || spawn;
    this.operations = new Map();
  }

  detect(projectDir) {
    const dir = existingDirectory(projectDir, 'Project folder');
    const scan = scanProject(dir);
    const base = {
      path: dir,
      name: path.basename(dir),
      files: scan.files,
      counts: scan.counts,
      truncated: scan.truncated,
      packageManager: null,
      frameworks: [],
      supported: false,
      type: 'unknown',
      reason: '',
      capabilities: [],
      limitations: [],
    };

    const pkgFile = path.join(dir, 'package.json');
    if (fs.existsSync(pkgFile)) {
      let pkg = null;
      try { pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8')); } catch {}
      const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
      const frameworks = [];
      if (deps.electron) frameworks.push('Electron');
      if (deps.react) frameworks.push('React');
      if (deps.vue) frameworks.push('Vue');
      if (deps.next) frameworks.push('Next.js');
      if (deps.express) frameworks.push('Express');
      if (deps.typescript || fs.existsSync(path.join(dir, 'tsconfig.json'))) frameworks.push('TypeScript');
      if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) base.packageManager = 'pnpm';
      else if (fs.existsSync(path.join(dir, 'yarn.lock'))) base.packageManager = 'yarn';
      else if (fs.existsSync(path.join(dir, 'package-lock.json'))) base.packageManager = 'npm';
      const hasJs = (scan.counts['.js'] || 0) + (scan.counts['.mjs'] || 0) + (scan.counts['.cjs'] || 0);
      const hasTs = (scan.counts['.ts'] || 0) + (scan.counts['.tsx'] || 0);
      base.type = 'javascript';
      base.language = 'JavaScript / Node.js';
      base.frameworks = frameworks;
      base.packageName = pkg?.name || '';
      base.supported = hasJs > 0;
      base.capabilities = [
        'String array extraction and encoding',
        'Control-flow flattening',
        'Dead-code injection',
        'Identifier renaming',
        'Numeric constant transformation',
        'Self-defending output',
      ];
      base.limitations = [
        'Obfuscation raises the cost of reverse engineering; it is not encryption.',
        'Obfuscated code can be slower and larger; test the output before shipping.',
        'Native add-ons, dynamically evaluated code and reflection-heavy code may break.',
        'TypeScript sources are not compiled by Toolkit — build to JavaScript first.',
      ];
      if (hasJs === 0 && hasTs > 0) {
        base.reason = 'This is a TypeScript-only source tree. Compile it to JavaScript first (for example with `tsc` or your bundler), then protect the compiled output.';
        base.supported = false;
      } else if (hasJs === 0) {
        base.reason = 'No JavaScript files were found in this project.';
      }
      return base;
    }

    const csproj = scan.projectFiles.filter((f) => f.endsWith('.csproj'));
    const sln = scan.projectFiles.filter((f) => f.endsWith('.sln'));
    const assemblies = findDotnetAssemblies(dir);
    if (csproj.length || sln.length || assemblies.length) {
      base.type = 'dotnet';
      base.language = '.NET (C# / F# / VB)';
      base.frameworks = csproj.slice(0, 8).map((f) => path.basename(f));
      base.supported = assemblies.length > 0;
      base.assemblies = assemblies.slice(0, 40);
      base.capabilities = [
        'ConfuserEx2 integration on compiled assemblies',
        'Rename, control-flow, constants and resource protection presets',
        'Generated .crproj configuration and full build log',
      ];
      base.limitations = [
        'Requires ConfuserEx2 (GPL-3.0) to be installed separately — Toolkit does not bundle it.',
        'Toolkit protects compiled assemblies, not source code. Build a Release output first.',
        'ConfuserEx output can break reflection, serialization and single-file publishing; test thoroughly.',
        'Some ConfuserEx protections (anti-tamper, anti-debug) are intentionally not enabled.',
      ];
      if (!assemblies.length) {
        base.reason = 'No compiled .NET assemblies were found. Run `dotnet build -c Release` (or publish), then select the build output folder.';
      }
      return base;
    }

    const markers = [
      ['go.mod', 'Go', 'Go binaries require a vendor-specific protector; there is no supported open-source integration in Toolkit.'],
      ['Cargo.toml', 'Rust', 'Rust binaries require a commercial protector or manual symbol stripping; Toolkit does not integrate one.'],
      ['CMakeLists.txt', 'C / C++', 'Native binaries require compiler-level techniques (LTO, symbol stripping) or commercial protectors; Toolkit does not provide them.'],
      ['pyproject.toml', 'Python', 'Python protection requires a tool such as PyArmor. Toolkit does not bundle or automate it.'],
      ['requirements.txt', 'Python', 'Python protection requires a tool such as PyArmor. Toolkit does not bundle or automate it.'],
      ['pom.xml', 'Java', 'Java protection requires commercial tools such as ProGuard/R8 or Zelix. Toolkit does not bundle them.'],
      ['build.gradle', 'Java / Kotlin', 'JVM protection requires ProGuard/R8 or a commercial tool. Toolkit does not bundle them.'],
      ['Gemfile', 'Ruby', 'Ruby source protection is not supported by Toolkit.'],
    ];
    for (const [file, language, reason] of markers) {
      if (fs.existsSync(path.join(dir, file))) {
        base.type = 'unsupported';
        base.language = language;
        base.reason = reason;
        base.limitations = [reason];
        return base;
      }
    }
    base.type = 'unsupported';
    base.language = 'Unknown';
    base.reason = 'Toolkit could not identify a supported project type. Supported inputs are JavaScript/Node projects (package.json) and compiled .NET assemblies.';
    return base;
  }

  async runJavaScript({ projectDir, outputDir, options, operationId }) {
    const started = Date.now();
    const token = this.register(operationId);
    const log = [];
    const addLog = (level, message) => {
      const line = { level, message, at: new Date().toISOString() };
      log.push(line);
      this.emit('log', { operationId, ...line });
    };

    try {
      const source = existingDirectory(projectDir, 'Project folder');
      const detection = this.detect(source);
      if (detection.type !== 'javascript' || !detection.supported) {
        throw new Error(detection.reason || 'This project is not supported for JavaScript obfuscation.');
      }
      let output = path.resolve(outputDir || `${source}${this.settings.get().obfuscatorOutputSuffix || '-protected'}`);
      if (output === source) throw new Error('The output folder must be different from the source folder.');
      if (isPathInside(source, output)) {
        addLog('warn', 'The output folder is inside the source folder; it will be excluded from the copy.');
      }
      if (fs.existsSync(output)) {
        const contents = fs.readdirSync(output);
        if (contents.length && !options?.overwriteOutput) {
          throw new Error('The output folder is not empty. Choose an empty folder or enable "Replace output contents".');
        }
      }
      ensureDir(output);

      const JavaScriptObfuscator = require('javascript-obfuscator');
      const obfuscatorOptions = normalizeJsOptions(options);
      addLog('info', `Source: ${source}`);
      addLog('info', `Output: ${output}`);
      addLog('info', `Obfuscator: javascript-obfuscator ${JavaScriptObfuscator.version || ''}`.trim());
      addLog('info', `Options: ${JSON.stringify(obfuscatorOptions)}`);

      const exclusionPatterns = normalizePatterns(options?.excludePatterns);
      const files = [];
      await walk(source, async (full, rel, stat) => {
        if (token.cancelled) throw new CancelledError();
        if (isPathInside(output, full)) return;
        if (shouldSkipRelative(rel, exclusionPatterns)) return;
        files.push({ full, rel, stat });
      }, { maxFiles: MAX_SCAN_FILES });
      addLog('info', `Found ${files.length} files to copy.`);
      this.emit('progress', { operationId, phase: 'copy', percent: 5, message: 'Copying project…' });

      let copied = 0;
      let protectedCount = 0;
      let skipped = 0;
      const failed = [];
      const ext = new Set(['.js', '.mjs', '.cjs']);
      for (const file of files) {
        if (token.cancelled) throw new CancelledError();
        const target = path.join(output, file.rel);
        ensureDir(path.dirname(target));
        if (ext.has(path.extname(file.rel).toLowerCase())) {
          await this.processJavaScriptFile({
            file, target, obfuscatorOptions, JavaScriptObfuscator, addLog, failed,
          }).then((result) => {
            if (result === 'protected') protectedCount += 1;
            else skipped += 1;
          });
        } else {
          await fsp.copyFile(file.full, target);
        }
        copied += 1;
        if (copied % 10 === 0) {
          const percent = 5 + Math.min(90, Math.round((copied / Math.max(1, files.length)) * 90));
          this.emit('progress', {
            operationId,
            phase: 'copy',
            percent,
            message: `Processing ${copied} / ${files.length} files…`,
          });
        }
      }

      const report = {
        tool: 'Toolkit Code Protection',
        engine: `javascript-obfuscator ${JavaScriptObfuscator.version || ''}`.trim(),
        createdAt: new Date().toISOString(),
        source,
        options: obfuscatorOptions,
        protectedFiles: protectedCount,
        skippedFiles: skipped,
        failedFiles: failed,
        limitations: detection.limitations,
      };
      const reportPath = path.join(output, 'toolkit-protection-report.json');
      await fsp.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      addLog('info', `Protected ${protectedCount} JavaScript file(s); skipped ${skipped}; failed ${failed.length}.`);
      if (failed.length) {
        addLog('warn', 'Some files could not be obfuscated and were copied unchanged:');
        for (const f of failed.slice(0, 20)) addLog('warn', `  ${f.file}: ${f.error}`);
      }
      this.emit('progress', { operationId, phase: 'done', percent: 100, message: 'Protection complete.' });

      const status = failed.length ? 'partial' : 'success';
      this.history.add({
        module: 'obfuscator',
        action: 'Protected JavaScript project',
        title: detection.name,
        status: status === 'success' ? 'success' : 'error',
        message: `${protectedCount} file(s) obfuscated${failed.length ? `; ${failed.length} failed` : ''}.`,
        inputPaths: [source],
        outputPaths: [output, reportPath],
        details: { protected: protectedCount, skipped, failed: failed.length, engine: report.engine },
        durationMs: Date.now() - started,
      });
      return {
        status,
        outputDir: output,
        reportPath,
        log,
        summary: { protected: protectedCount, skipped, failed: failed.length, copied, total: files.length },
        limitations: detection.limitations,
        durationMs: Date.now() - started,
      };
    } catch (err) {
      if (err instanceof CancelledError) {
        addLog('warn', 'Operation cancelled by the user.');
        this.history.add({
          module: 'obfuscator',
          action: 'Protected JavaScript project',
          title: path.basename(projectDir),
          status: 'cancelled',
          message: 'Operation cancelled.',
          inputPaths: [projectDir],
          durationMs: Date.now() - started,
        });
        return { status: 'cancelled', log, summary: { protected: 0, skipped: 0, failed: 0 }, durationMs: Date.now() - started };
      }
      addLog('error', err.message);
      this.history.add({
        module: 'obfuscator',
        action: 'Protected JavaScript project',
        title: path.basename(projectDir),
        status: 'error',
        message: err.message.slice(0, 400),
        inputPaths: [projectDir],
        durationMs: Date.now() - started,
      });
      throw err;
    } finally {
      this.operations.delete(operationId);
    }
  }

  async processJavaScriptFile({ file, target, obfuscatorOptions, JavaScriptObfuscator, addLog, failed }) {
    const ext = path.extname(file.rel).toLowerCase();
    if (file.stat.size > MAX_JS_FILE_BYTES) {
      await fsp.copyFile(file.full, target);
      addLog('info', `Skipped ${file.rel}: larger than 12 MB; copied unchanged.`);
      return 'skipped';
    }
    let code = await fsp.readFile(file.full, 'utf8');
    if (code.includes('@toolkit-ignore')) {
      await fsp.copyFile(file.full, target);
      addLog('info', `Skipped ${file.rel}: marked with @toolkit-ignore.`);
      return 'skipped';
    }
    if (obfuscatorOptions.skipMinified && /\.min\.(js|cjs|mjs)$/i.test(file.rel)) {
      await fsp.copyFile(file.full, target);
      addLog('info', `Skipped ${file.rel}: already minified.`);
      return 'skipped';
    }
    let shebang = '';
    if (code.startsWith('#!')) {
      const newline = code.indexOf('\n');
      shebang = newline === -1 ? code : code.slice(0, newline + 1);
      code = code.slice(shebang.length);
    }
    try {
      const result = JavaScriptObfuscator.obfuscate(code, obfuscatorOptions);
      const output = `${shebang}${result.getObfuscatedCode()}`;
      await fsp.writeFile(target, output, 'utf8');
      return 'protected';
    } catch (err) {
      await fsp.copyFile(file.full, target);
      failed.push({ file: file.rel, error: err.message.slice(0, 300) });
      addLog('warn', `Could not obfuscate ${file.rel}: ${err.message}`);
      return 'failed';
    }
  }

  async runDotnet({ projectDir, outputDir, options, operationId }) {
    const started = Date.now();
    const log = [];
    let detection = null;
    let output = null;
    let configPath = null;
    let token = null;
    const sourceLabel = path.resolve(projectDir || '.');

    const addLog = (level, message) => {
      const line = { level, message, at: new Date().toISOString() };
      log.push(line);
      this.emit('log', { operationId, ...line });
    };
    const addHistory = (status, message, extra = {}) => {
      try {
        this.history.add({
          module: 'obfuscator',
          action: 'Protected .NET assemblies',
          title: detection?.name || path.basename(sourceLabel),
          status,
          message,
          inputPaths: [sourceLabel],
          outputPaths: extra.outputPaths || (configPath ? [configPath] : []),
          details: extra.details,
          durationMs: Date.now() - started,
        });
      } catch {
        // History must never mask the original operation result.
      }
    };

    try {
      const source = existingDirectory(projectDir, 'Project folder');
      detection = this.detect(source);
      if (detection.type !== 'dotnet') throw new Error('This project is not a detected .NET project.');
      const assemblies = detection.assemblies || [];
      if (!assemblies.length) {
        throw new Error('No compiled assemblies were found. Build the project in Release mode first, then select the build output folder.');
      }
      output = path.resolve(outputDir || `${source}${this.settings.get().obfuscatorOutputSuffix || '-protected'}`);
      if (output === source || isPathInside(source, output) || isPathInside(output, source)) {
        throw new Error('The output folder must be separate from the assemblies folder.');
      }
      if (fs.existsSync(output)) {
        const stat = fs.lstatSync(output);
        if (!stat.isDirectory() || stat.isSymbolicLink()) {
          throw new Error('The output path is not a real directory.');
        }
        const contents = fs.readdirSync(output);
        if (contents.length > MAX_OUTPUT_ENTRIES) {
          throw new Error('The output folder contains too many items to replace safely.');
        }
        if (contents.length) {
          if (!options?.overwriteOutput) {
            throw new Error('The output folder is not empty. Choose an empty folder or enable "Replace output contents".');
          }
          clearOutputDirectory(output);
          addLog('warn', `Cleared ${contents.length} existing item(s) from the output folder.`);
        }
      }
      ensureDir(output);
      const preset = ['minimum', 'normal', 'maximum'].includes(options?.preset) ? options.preset : 'normal';
      configPath = path.join(output, 'toolkit-confuser.crproj');
      const config = buildConfuserConfig({ baseDir: source, outputDir: output, assemblies, preset });
      await fsp.writeFile(configPath, config, 'utf8');
      addLog('info', `Generated ConfuserEx configuration: ${configPath}`);
      addLog('info', `Modules: ${assemblies.length}`);

      const toolPath = resolveConfuserPath(this.settings.get().dotnetToolPath);
      if (!toolPath) {
        addLog('warn', 'ConfuserEx2 CLI was not found. No protection was applied.');
        addLog('info', 'Install ConfuserEx2, then set the Confuser.CLI.exe path in Settings → Code protection.');
        addHistory('info', 'ConfuserEx2 is not configured; configuration file generated.', {
          outputPaths: [configPath],
        });
        return {
          status: 'tool-required',
          outputDir: output,
          configPath,
          log,
          summary: { protected: 0, skipped: assemblies.length, failed: 0 },
          limitations: detection.limitations,
          durationMs: Date.now() - started,
        };
      }

      addLog('info', `Using ConfuserEx CLI: ${toolPath}`);
      this.emit('progress', { operationId, phase: 'protect', percent: 10, message: 'Running ConfuserEx…' });
      token = this.register(operationId);
      if (token.cancelled) throw new CancelledError();
      const child = this.spawnProcess(toolPath, [configPath], {
        cwd: output,
        windowsHide: true,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      token.child = child;
      if (token.cancelled) {
        child.kill();
        throw new CancelledError();
      }
      const collect = (stream, level) => {
        stream.setEncoding('utf8');
        stream.on('data', (chunk) => {
          for (const line of String(chunk).split(/\r?\n/)) {
            if (line.trim()) addLog(level, line.trim().slice(0, 1000));
          }
        });
      };
      collect(child.stdout, 'info');
      collect(child.stderr, 'warn');

      const exitCode = await new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('close', (code2) => resolve(code2));
      });
      if (token.cancelled) throw new CancelledError();
      if (exitCode !== 0) {
        throw new Error(`ConfuserEx exited with code ${exitCode}. Review the build log for details.`);
      }
      const missing = verifyDotnetOutput(output, assemblies);
      if (missing.length) {
        throw new Error(`ConfuserEx reported success but did not produce: ${missing.join(', ')}.`);
      }
      addLog('info', 'ConfuserEx completed successfully and protected assemblies were verified.');
      this.emit('progress', { operationId, phase: 'done', percent: 100, message: 'Protection complete.' });
      addHistory('success', `ConfuserEx processed ${assemblies.length} module(s).`, {
        outputPaths: [output, configPath],
        details: { preset, modules: assemblies.length, tool: toolPath },
      });
      return {
        status: 'success',
        outputDir: output,
        configPath,
        log,
        summary: { protected: assemblies.length, skipped: 0, failed: 0 },
        limitations: detection.limitations,
        durationMs: Date.now() - started,
      };
    } catch (err) {
      if (err instanceof CancelledError) {
        addLog('warn', 'Operation cancelled by the user.');
        addHistory('cancelled', 'Operation cancelled.');
        return {
          status: 'cancelled',
          outputDir: output,
          configPath,
          log,
          summary: { protected: 0, skipped: detection?.assemblies?.length || 0, failed: 0 },
          limitations: detection?.limitations,
          durationMs: Date.now() - started,
        };
      }
      addLog('error', err.message);
      addHistory('error', err.message.slice(0, 400));
      throw err;
    } finally {
      this.operations.delete(operationId);
    }
  }

  register(operationId) {
    const id = operationId || crypto.randomUUID();
    if (!this.operations.has(id)) this.operations.set(id, { cancelled: false, child: null });
    return this.operations.get(id);
  }

  cancel(operationId) {
    const token = this.operations.get(operationId);
    if (!token) return { cancelled: false };
    token.cancelled = true;
    if (token.child && !token.child.killed) {
      try { token.child.kill(); } catch {}
    }
    return { cancelled: true };
  }

  detectConfuserTool() {
    const resolved = resolveConfuserPath(this.settings.get().dotnetToolPath);
    return { found: Boolean(resolved), path: resolved || '' };
  }
}

class CancelledError extends Error {
  constructor() {
    super('Operation cancelled.');
    this.name = 'CancelledError';
  }
}

function normalizeJsOptions(options = {}) {
  const encoding = ['none', 'base64', 'rc4'].includes(options.stringArrayEncoding)
    ? options.stringArrayEncoding
    : 'base64';
  const identifierNamesGenerator = ['hexadecimal', 'mangled', 'mangled-shuffled'].includes(options.identifierNamesGenerator)
    ? options.identifierNamesGenerator
    : 'hexadecimal';
  return {
    compact: options.compact !== false,
    controlFlowFlattening: Boolean(options.controlFlowFlattening),
    controlFlowFlatteningThreshold: 0.5,
    deadCodeInjection: Boolean(options.deadCodeInjection),
    deadCodeInjectionThreshold: 0.3,
    identifierNamesGenerator,
    numbersToExpressions: Boolean(options.numbersToExpressions),
    renameGlobals: Boolean(options.renameGlobals),
    selfDefending: Boolean(options.selfDefending),
    simplify: true,
    splitStrings: Boolean(options.splitStrings),
    splitStringsChunkLength: 12,
    stringArray: options.stringArray !== false,
    stringArrayEncoding: encoding === 'none' ? [] : [encoding],
    stringArrayThreshold: encoding === 'none' ? 0 : 0.75,
    transformObjectKeys: Boolean(options.transformObjectKeys),
    unicodeEscapeSequence: false,
    sourceMap: false,
    seed: 0,
    skipMinified: options.skipMinified !== false,
  };
}

function normalizePatterns(value) {
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string');
  if (typeof value === 'string') return value.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  return [];
}

function globToRegExp(pattern) {
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        out += '.*';
        i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if ('\\^$+.()|{}[]'.includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch === '/' ? '[\\\\/]' : ch;
    }
  }
  return new RegExp(`^${out}$`, 'i');
}

function shouldSkipRelative(rel, patterns) {
  if (!patterns.length) return false;
  const normalized = rel.replace(/\\/g, '/');
  return patterns.some((pattern) => {
    try {
      return globToRegExp(pattern.replace(/\\/g, '/')).test(normalized);
    } catch {
      return false;
    }
  });
}

async function walk(root, visit, { maxFiles = MAX_SCAN_FILES } = {}) {
  let count = 0;
  const stack = [{ dir: root, rel: '' }];
  while (stack.length) {
    const { dir, rel } = stack.pop();
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const childRel = rel ? path.join(rel, entry.name) : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        stack.push({ dir: full, rel: childRel });
      } else if (entry.isFile()) {
        let stat;
        try { stat = await fsp.stat(full); } catch { continue; }
        await visit(full, childRel, stat);
        count += 1;
        if (count >= maxFiles) return;
      }
    }
  }
}

function scanProject(root) {
  const counts = {};
  const projectFiles = [];
  let files = 0;
  let truncated = false;
  const stack = [{ dir: root, rel: '', depth: 0 }];
  while (stack.length) {
    const { dir, rel, depth } = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || depth > 8) continue;
        stack.push({ dir: full, rel: path.join(rel, entry.name), depth: depth + 1 });
      } else if (entry.isFile()) {
        files += 1;
        const ext = path.extname(entry.name).toLowerCase();
        counts[ext] = (counts[ext] || 0) + 1;
        if (ext === '.csproj' || ext === '.sln' || ext === '.fsproj' || ext === '.vbproj') {
          projectFiles.push(full);
        }
        if (files >= MAX_SCAN_FILES) {
          truncated = true;
          return { counts, files, projectFiles, truncated };
        }
      }
    }
  }
  return { counts, files, projectFiles, truncated };
}

function findDotnetAssemblies(root) {
  const out = [];
  const skip = new Set(['obj', '.git', 'node_modules', '.vs']);
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length && out.length < 200) {
    const { dir, depth } = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skip.has(entry.name) || depth > 6) continue;
        stack.push({ dir: full, depth: depth + 1 });
      } else if (/\.(dll|exe)$/i.test(entry.name) && /(^|[\\/])(bin|release|publish|out|dist)([\\/]|$)/i.test(full)) {
        out.push(full);
      }
    }
  }
  return out.filter((p) => !/\.(resources|deps)\.json$/i.test(p));
}

function clearOutputDirectory(dir) {
  const resolved = path.resolve(dir);
  if (resolved === path.parse(resolved).root) {
    throw new Error('Refusing to clear a filesystem root.');
  }
  for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
    // Never follow links out of the validated output directory.
    if (entry.isSymbolicLink()) continue;
    fs.rmSync(path.join(resolved, entry.name), { recursive: true, force: true });
  }
}

function verifyDotnetOutput(outputDir, assemblies) {
  const expected = [...new Set(assemblies.map((assembly) => path.basename(assembly).toLowerCase()))];
  const present = new Set(
    fs.readdirSync(outputDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase() !== 'toolkit-confuser.crproj')
      .map((entry) => entry.name.toLowerCase()),
  );
  return expected.filter((name) => !present.has(name));
}

function resolveConfuserPath(configured) {
  if (!configured || typeof configured !== 'string') return null;
  try {
    return fs.statSync(configured).isFile() ? configured : null;
  } catch {
    return null;
  }
}

function buildConfuserConfig({ baseDir, outputDir, assemblies, preset }) {
  const protectionLines = ['rename', 'ctrlflow', 'constants']
    .map((id) => `    <protection id="${id}" />`);

  if (preset !== 'minimum') {
    protectionLines.push('    <protection id="refproxy" />');
    if (preset === 'maximum') {
      protectionLines.push(
        '    <protection id="resources">',
        '      <argument name="mode" value="dynamic" />',
        '    </protection>',
      );
    } else {
      protectionLines.push('    <protection id="resources" />');
    }
  }

  return `<?xml version="1.0" encoding="utf-8"?>\n<project outputDir="${xml(outputDir)}" baseDir="${xml(baseDir)}" xmlns="http://confuser.codeplex.com">\n${assemblies.map((a) => `  <module path="${xml(path.relative(baseDir, a))}" />`).join('\n')}\n  <rule pattern="true" inherit="false">\n${protectionLines.join('\n')}\n  </rule>\n</project>\n`;
}

function xml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

module.exports = {
  ObfuscatorService,
  normalizeJsOptions,
  resolveConfuserPath,
  buildConfuserConfig,
  clearOutputDirectory,
  verifyDotnetOutput,
};
