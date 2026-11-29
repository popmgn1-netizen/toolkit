/**
 * Code Protection.
 * Detects a project, explains what Toolkit can and cannot do, and runs a
 * documented protection pass: javascript-obfuscator for JavaScript builds,
 * or a ConfuserEx2 integration for compiled .NET assemblies.
 *
 * Sources are never modified. Output is always written to a separate folder.
 */
import { api, errorMessage } from '../api.js';
import { icon } from '../icons.js';
import {
  h, clear, pageHeader, badge, notify, progress, switchRow,
  basename, shortPath, formatNumber, emptyState, bindDropzone, alertBox, iconButton,
} from '../ui.js';
import { state, refreshHistoryStats, on } from '../state.js';
import { t } from '../i18n.js';

const PRESETS = [
  { id: 'minimum', label: t('Minimum'), hint: t('Rename, control flow and constants') },
  { id: 'normal', label: t('Normal'), hint: t('Adds proxy and resource protection') },
  { id: 'maximum', label: t('Maximum'), hint: t('Normal preset plus resource encryption') },
];

const DEFAULT_JS = {
  stringArray: true,
  stringArrayEncoding: 'base64',
  controlFlowFlattening: true,
  deadCodeInjection: false,
  numbersToExpressions: false,
  splitStrings: true,
  selfDefending: false,
  renameGlobals: false,
  transformObjectKeys: false,
  skipMinified: true,
  compact: true,
};

let dom = {};
let unsubs = [];
let navigateTo = () => {};
let project = null;
let projectPath = '';
let outputDir = '';
let jsOptions = { ...DEFAULT_JS };
let preset = 'normal';
let excludePatterns = '';
let overwriteOutput = false;
let toolInfo = null;
let running = false;
let operationId = '';
let logLines = [];
let lastResult = null;
let logUnsubscribe = null;
let progressUnsubscribe = null;

export default {
  async mount(root, ctx) {
    unsubs = [];
    navigateTo = ctx.navigate;
    project = null;
    projectPath = '';
    outputDir = '';
    jsOptions = { ...DEFAULT_JS };
    preset = 'normal';
    excludePatterns = '';
    overwriteOutput = false;
    running = false;
    operationId = '';
    logLines = [];
    lastResult = null;
    toolInfo = null;

    const settings = state.settings || await api.settings.get();
    const page = h('div', { className: 'page' });
    root.append(page);
    dom.page = page;

    page.append(pageHeader({
      eyebrow: t('Build pipeline'),
      title: t('Code Protection'),
      subtitle: t('Raise the cost of reverse engineering for JavaScript builds or compiled .NET assemblies — locally and transparently.'),
      actions: [
        h('button', { className: 'btn btn-secondary', onClick: pickProject }, h('span', { html: icon('folder', 15) }), t('Choose project')),
        h('button', { className: 'btn btn-primary', onClick: pickProject }, h('span', { html: icon('shield', 16) }), t('Protect a build')),
      ],
    }));

    dom.layout = h('div', {
      className: 'stack',
      style: {
        display: 'grid', gridTemplateColumns: 'minmax(0, 1.15fr) minmax(340px, 0.85fr)',
        gap: '14px', alignItems: 'start',
      },
    });
    page.append(dom.layout);
    dom.left = h('div', { className: 'stack' });
    dom.right = h('div', { className: 'stack' });
    dom.layout.append(dom.left, dom.right);

    unsubs.push(on('quick-action', (action) => {
      if (action === 'open-project') pickProject();
    }));

    progressUnsubscribe = api.events.onProgress((payload) => {
      if (!payload || payload.operationId !== operationId) return;
      if (typeof payload.percent === 'number') {
        progress.update(payload.percent, payload.message || '', labelForPhase(payload.phase));
      }
    });
    logUnsubscribe = api.events.onLog((payload) => {
      if (!payload || payload.operationId !== operationId) return;
      appendLog(payload.level, payload.message, payload.at);
    });
    unsubs.push(() => progressUnsubscribe?.());
    unsubs.push(() => logUnsubscribe?.());

    const initialOutputSuffix = settings.obfuscatorOutputSuffix || '-protected';
    dom.defaultSuffix = initialOutputSuffix;

    await refreshTool();
    renderAll();
  },

  unmount() {
    unsubs.forEach((fn) => { try { fn(); } catch {} });
    unsubs = [];
    progress.hide();
    dom = {};
  },
};

/* --------------------------------------------------------------- rendering */

function renderAll() {
  if (!dom.left) return;
  clear(dom.left);
  clear(dom.right);
  dom.left.append(buildProjectCard());
  if (project?.supported) dom.left.append(buildOptionsCard());
  dom.right.append(buildRunCard());
  dom.right.append(buildLogCard());
}

function buildProjectCard() {
  if (!project) return buildPicker();

  const panel = h('section', { className: 'panel' });
  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('scan', 14) }), t('Project')),
      h('div', { className: 'row', style: { gap: '4px' } },
        h('button', { className: 'btn btn-ghost btn-sm', onClick: pickProject }, h('span', { html: icon('folder', 14) }), t('Change')),
        iconButton('rotate', t('Detect again'), () => loadProject(projectPath)),
      ),
    ),
  );
  panel.append(h('div', { className: 'panel-body' }, buildDetection()));
  return panel;
}

function buildPicker() {
  const drop = h('div', { className: 'dropzone', attrs: { role: 'button', tabindex: '0' } },
    h('span', { className: 'dropzone-icon', html: icon('shield', 22) }),
    h('span', { className: 'dropzone-title', text: t('Drop a project folder') }),
    h('span', { className: 'dropzone-hint', text: t('JavaScript/Node projects and compiled .NET build folders are supported. Toolkit explains anything it cannot protect.') }),
    h('div', { className: 'dropzone-actions' },
      h('button', { className: 'btn btn-primary', onClick: pickProject }, h('span', { html: icon('folder', 16) }), t('Browse folders')),
    ),
    h('div', { className: 'dropzone-formats' },
      ...['JavaScript', 'Node.js', 'Electron', '.NET'].map((label) => h('span', { className: 'format-pill', text: label })),
    ),
  );
  drop.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    pickProject();
  });
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pickProject(); }
  });
  unsubs.push(bindDropzone(drop, { onPaths: (paths) => loadProject(paths[0]) }));

  const panel = h('section', { className: 'panel' },
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('package', 14) }), t('Choose a project')),
    ),
    h('div', { className: 'panel-body' }, drop),
    h('div', { className: 'panel-body', style: { paddingTop: '0' } },
      h('div', { className: 'alert info' },
        h('span', { html: icon('info', 16) }),
        h('div', { className: 'flex-1' },
          h('div', { className: 'alert-title', text: t('What this module does') }),
          h('div', { className: 'alert-body', text: t('Toolkit applies well-documented, legitimate obfuscation. It has no stealth, evasion, anti-debug or anti-analysis features, and it never touches your source files.') }),
        ),
      ),
    ),
  );
  return panel;
}

function buildDetection() {
  const type = project.type;
  const iconName = type === 'javascript' ? 'code' : type === 'dotnet' ? 'cpu' : 'warning';
  const tone = type === 'dotnet' ? 'dotnet' : type === 'unsupported' ? 'unsupported' : '';
  const statusBadge = project.supported
    ? badge(type === 'dotnet' ? '.NET assemblies' : 'JavaScript', type === 'dotnet' ? 'info' : 'accent')
    : badge(t('Not supported'), 'warning');

  const head = h('div', { className: 'detect-head' },
    h('span', { className: `detect-icon ${tone}`.trim(), html: icon(iconName, 18) }),
    h('div', { className: 'flex-1', style: { minWidth: 0 } },
      h('div', { className: 'detect-title truncate', text: project.name || basename(projectPath), attrs: { title: projectPath } }),
      h('div', { className: 'detect-sub', text: t('{language} · {count} file(s) scanned', { language: project.language || t('Unknown'), count: formatNumber(project.files || 0) }) }),
    ),
    statusBadge,
  );

  const body = h('div', { className: 'detect-body' });

  if (!project.supported) {
    body.append(alertBox({
      tone: 'warning',
      title: t('Toolkit cannot protect this project'),
      body: project.reason || t('No supported inputs were found.'),
      iconName: 'warning',
    }));
  }

  const files = project.counts || {};
  const tiles = [
    { k: t('Detected type'), v: labelForType(type) },
    { k: t('Files scanned'), v: formatNumber(project.files || 0) },
    { k: 'JavaScript', v: formatNumber((files['.js'] || 0) + (files['.mjs'] || 0) + (files['.cjs'] || 0)) },
    { k: 'TypeScript', v: formatNumber((files['.ts'] || 0) + (files['.tsx'] || 0)) },
  ];
  if (project.packageManager) tiles.push({ k: t('Package manager'), v: project.packageManager });
  if (project.frameworks?.length) tiles.push({ k: t('Frameworks'), v: project.frameworks.join(', ') });
  if (type === 'dotnet') tiles.push({ k: t('Assemblies'), v: String(project.assemblies?.length || 0) });

  body.append(h('div', { className: 'info-grid' }, ...tiles.map((tile) => h('div', { className: 'info-tile' },
    h('div', { className: 'k', text: tile.k }),
    h('div', { className: 'v', text: tile.v }),
  ))));

  if (project.truncated) {
    body.append(alertBox({
      tone: 'info',
      body: t('The folder scan stopped after 20,000 files. Only the counted subset is described here.'),
      iconName: 'info',
    }));
  }

  if (project.capabilities?.length) {
    body.append(h('div', { className: 'stack', style: { gap: '6px' } },
      h('div', { className: 'section-heading', text: t('What Toolkit can do') }),
      h('div', { className: 'capability-list' }, ...project.capabilities.map((capability) => h('span', { className: 'capability' },
        h('span', { html: icon('check', 10) }),
        capability,
      )))),
    );
  }

  if (project.limitations?.length) {
    body.append(h('div', { className: 'stack', style: { gap: '6px' } },
      h('div', { className: 'section-heading', text: t('Limitations and expectations') }),
      h('ul', { className: 'limitation-list' }, ...project.limitations.map((limit) => h('li', { text: limit }))),
    ));
  }

  return h('div', { className: 'detect-card' }, head, body);
}

function buildOptionsCard() {
  const config = h('div', { className: 'options-grid' });

  if (project.type === 'javascript') {
    config.append(
      switchRow({
        title: t('String array'),
        hint: t('Move literal strings into an encoded lookup table.'),
        checked: jsOptions.stringArray,
        onChange: (v) => { jsOptions.stringArray = v; renderAll(); },
      }),
      switchRow({
        title: t('Control-flow flattening'),
        hint: t('Restructure branches to obscure program flow. Slower output.'),
        checked: jsOptions.controlFlowFlattening,
        onChange: (v) => { jsOptions.controlFlowFlattening = v; },
      }),
      switchRow({
        title: t('Dead-code injection'),
        hint: t('Insert unreachable code to increase analysis effort.'),
        checked: jsOptions.deadCodeInjection,
        onChange: (v) => { jsOptions.deadCodeInjection = v; },
      }),
      switchRow({
        title: t('Split strings'),
        hint: t('Break string literals into smaller chunks.'),
        checked: jsOptions.splitStrings,
        onChange: (v) => { jsOptions.splitStrings = v; },
      }),
      switchRow({
        title: t('Numbers to expressions'),
        hint: t('Replace numeric constants with equivalent expressions.'),
        checked: jsOptions.numbersToExpressions,
        onChange: (v) => { jsOptions.numbersToExpressions = v; },
      }),
      switchRow({
        title: t('Self-defending output'),
        hint: t('Make formatting-based tampering break the code. Slightly fragile.'),
        checked: jsOptions.selfDefending,
        onChange: (v) => { jsOptions.selfDefending = v; },
      }),
      switchRow({
        title: t('Rename globals'),
        hint: t('Rename top-level identifiers. Can break libraries or hosts that expect names.'),
        checked: jsOptions.renameGlobals,
        onChange: (v) => { jsOptions.renameGlobals = v; },
      }),
      switchRow({
        title: t('Transform object keys'),
        hint: t('Obfuscate object property names. Avoid for data exchanged with other systems.'),
        checked: jsOptions.transformObjectKeys,
        onChange: (v) => { jsOptions.transformObjectKeys = v; },
      }),
      switchRow({
        title: t('Skip already-minified files'),
        hint: t('Copy *.min.js unchanged instead of processing it again.'),
        checked: jsOptions.skipMinified,
        onChange: (v) => { jsOptions.skipMinified = v; },
      }),
    );
  } else if (project.type === 'dotnet') {
    config.append(
      switchRow({
        title: t('Rename symbols'),
        hint: t('Included in every ConfuserEx preset Toolkit generates.'),
        checked: true,
        disabled: true,
        onChange: () => {},
      }),
      switchRow({
        title: t('Control-flow protection'),
        hint: t('Flattens method bodies. Included in all presets.'),
        checked: true,
        disabled: true,
        onChange: () => {},
      }),
      switchRow({
        title: t('Constants protection'),
        hint: t('Encodes literal values. Included in all presets.'),
        checked: true,
        disabled: true,
        onChange: () => {},
      }),
      switchRow({
        title: t('Resource protection'),
        hint: t('Encrypts embedded resources. Enabled by the Maximum preset.'),
        checked: preset === 'maximum',
        disabled: true,
        onChange: () => {},
      }),
    );
  }

  const panel = h('section', { className: 'panel' });
  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('sliders', 14) }), t('Protection options')),
    ),
    h('div', { className: 'panel-body', style: { paddingTop: '4px' } }, config),
  );

  if (project.type === 'javascript') {
    const encoding = h('select', { className: 'select', attrs: { 'aria-label': t('String array encoding') } },
      option('base64', 'Base64'),
      option('rc4', 'RC4'),
      option('none', t('None')),
    );
    encoding.value = jsOptions.stringArrayEncoding;
    encoding.addEventListener('change', () => {
      jsOptions.stringArrayEncoding = encoding.value;
      jsOptions.stringArray = encoding.value !== 'none';
    });

    const exclusions = h('input', {
      className: 'input mono',
      value: excludePatterns,
      attrs: { placeholder: t('e.g. scripts/vendor/**, *.test.js'), spellcheck: 'false' },
    });
    exclusions.addEventListener('input', () => { excludePatterns = exclusions.value; });

    panel.append(
      h('div', { className: 'panel-body', style: { paddingTop: '0' } },
        h('div', { className: 'divider', style: { margin: '2px 0 14px' } }),
        h('div', { className: 'setting-row' },
          h('div', { className: 'setting-copy' },
            h('span', { className: 't', text: t('String encoding') }),
            h('span', { className: 'h', text: t('How string values are stored in the lookup table.') }),
          ),
          h('div', { className: 'setting-control' }, h('div', { className: 'select-wrap' }, encoding)),
        ),
        h('div', { className: 'setting-row' },
          h('div', { className: 'setting-copy' },
            h('span', { className: 't', text: t('Exclude patterns') }),
            h('span', { className: 'h', text: t('Comma-separated globs matched against relative paths.') }),
          ),
          h('div', { className: 'setting-control wide' }, exclusions),
        ),
      ),
    );
  }

  return panel;
}

function buildRunCard() {
  const panel = h('section', { className: 'panel' });
  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('play', 14) }), t('Run protection')),
    ),
  );

  if (!project) {
    panel.append(h('div', { className: 'panel-body' },
      emptyState({
        iconName: 'shield',
        title: t('No project selected'),
        text: t('Choose a project folder to see protection options and start a build.'),
      }),
    ));
    return panel;
  }

  if (!project.supported) {
    panel.append(h('div', { className: 'panel-body stack' },
      alertBox({
        tone: 'warning',
        title: t('Protection is unavailable for this project'),
        body: project.reason || t('Choose a JavaScript project or a compiled .NET folder.'),
        iconName: 'warning',
      }),
      project.type === 'dotnet' ? h('div', { className: 'tool-status' }, h('span', { html: icon('info', 13) }), t('Build a Release output first, then select the folder that contains the compiled assemblies.')) : null,
      h('button', { className: 'btn btn-secondary full', onClick: pickProject }, t('Choose another project')),
    ));
    return panel;
  }

  // Output folder
  const outputInput = h('input', {
    className: 'input mono',
    value: outputDir,
    attrs: { placeholder: defaultOutputPath() },
    spellcheck: 'false',
  });
  outputInput.addEventListener('input', () => { outputDir = outputInput.value; });

  const outputRow = h('div', { className: 'stack', style: { gap: '6px' } },
    h('label', { className: 'field-label', text: t('Output folder') }),
    h('div', { className: 'output-path' },
      outputInput,
      h('button', { className: 'btn btn-sm btn-secondary', onClick: pickOutput }, h('span', { html: icon('folder', 14) }), t('Browse')),
    ),
    h('span', { className: 'field-hint', text: t('Sources are never modified. Toolkit copies the project, then protects the copy.') }),
  );

  const overwrite = h('label', { className: 'checkbox', style: { marginTop: '4px' } },
    h('input', {
      type: 'checkbox',
      checked: overwriteOutput,
      onChange: (event) => { overwriteOutput = event.target.checked; },
    }),
    h('span', { text: t('Replace the contents of an existing output folder') }),
  );

  const presetSelect = project.type === 'dotnet'
    ? h('div', { className: 'stack', style: { gap: '6px' } },
      h('label', { className: 'field-label', text: t('ConfuserEx preset') }),
      (() => {
        const select = h('select', { className: 'select', attrs: { 'aria-label': t('ConfuserEx preset') } },
          ...PRESETS.map((p) => option(p.id, t('{label} — {hint}', { label: t(p.label), hint: t(p.hint) }))));
        select.value = preset;
        select.addEventListener('change', () => { preset = select.value; renderAll(); });
        return h('div', { className: 'select-wrap' }, select);
      })(),
      h('span', { className: 'field-hint', text: t('Toolkit generates a documented .crproj file and runs it only if ConfuserEx2 is configured.') }),
    )
    : null;

  const toolStatus = project.type === 'dotnet' ? buildToolStatus() : null;

  dom.runButton = h('button', {
    className: 'btn btn-primary full',
    disabled: running,
    onClick: runProtection,
  }, h('span', { html: icon(running ? 'loader' : 'shield-check', 16) }), running ? t('Protecting…') : t('Start protection'));

  dom.cancelButton = h('button', {
    className: 'btn btn-secondary full',
    disabled: !running,
    onClick: cancelProtection,
  }, h('span', { html: icon('stop', 15) }), t('Cancel'));

  const resultBlock = buildResultBlock();

  panel.append(h('div', { className: 'panel-body stack' },
    outputRow,
    overwrite,
    presetSelect,
    toolStatus,
    running ? alertBox({
      tone: 'info',
      title: t('Protection in progress'),
      body: t('You can keep working in other modules, but cancel returns only after the current file finishes.'),
      iconName: 'loader',
    }) : null,
    resultBlock,
  ));

  panel.append(h('div', { className: 'run-bar' },
    h('div', { className: 'flex-1', style: { minWidth: 0 } },
      h('div', { className: 'muted tiny truncate', text: project.name }),
      h('div', { className: 'muted tiny', text: project.type === 'dotnet' ? t('Compiled assemblies · ConfuserEx2') : 'JavaScript · javascript-obfuscator' }),
    ),
    dom.cancelButton,
    dom.runButton,
  ));

  return panel;
}

function buildToolStatus() {
  if (!toolInfo) {
    return h('div', { className: 'tool-status' },
      h('span', { html: icon('loader', 13) }),
      t('Checking for ConfuserEx2…'),
    );
  }
  if (toolInfo.found) {
    return h('div', { className: 'tool-status', style: { color: 'var(--success)' } },
      h('span', { html: icon('check-circle', 13) }),
      h('span', { className: 'flex-1', title: toolInfo.path, text: t('ConfuserEx2 detected: {path}', { path: shortPath(toolInfo.path, 44) }) }),
    );
  }
  return h('div', { className: 'tool-status', style: { color: 'var(--warning)' } },
    h('span', { html: icon('alert', 13) }),
    h('span', { className: 'flex-1', text: t('ConfuserEx2 is not configured. Toolkit will generate the configuration but will not apply protection.') }),
    h('button', {
      className: 'btn btn-ghost btn-sm',
      onClick: () => navigateTo('settings'),
    }, t('Set path')),
  );
}

function buildResultBlock() {
  if (!lastResult) return h('div');
  const summary = lastResult.summary || {};
  const status = lastResult.status;
  const tone = status === 'success' ? 'success' : status === 'tool-required' ? 'warning' : status === 'cancelled' ? 'info' : 'info';
  const title = status === 'success' ? t('Protection complete')
    : status === 'partial' ? t('Protection completed with warnings')
      : status === 'cancelled' ? t('Protection cancelled')
        : status === 'tool-required' ? t('ConfuserEx2 is required')
          : t('Protection finished');
  const message = status === 'tool-required'
    ? t('The configuration file was generated. Install ConfuserEx2 and set its CLI path in Settings, then run again.')
    : summary.failed
      ? t('{protected} protected · {skipped} skipped · {failed} failed.', { protected: summary.protected || 0, skipped: summary.skipped || 0, failed: summary.failed })
      : t('{protected} protected · {skipped} skipped.', { protected: summary.protected || 0, skipped: summary.skipped || 0 });

  return h('div', { className: `alert ${tone}`.trim() },
    h('span', { html: icon(status === 'success' ? 'check-circle' : status === 'cancelled' ? 'info' : 'warning', 16) }),
    h('div', { className: 'flex-1' },
      h('div', { className: 'alert-title', text: title }),
      h('div', { className: 'alert-body', text: message }),
      lastResult.outputDir ? h('div', { className: 'code-block', style: { marginTop: '8px' }, text: lastResult.outputDir }) : null,
      h('div', { className: 'alert-actions' },
        lastResult.outputDir ? h('button', {
          className: 'btn btn-sm btn-secondary',
          onClick: () => api.files.reveal(lastResult.outputDir).catch((err) => notify.error(t('Could not open output folder'), err.message)),
        }, h('span', { html: icon('folder', 14) }), t('Open output')) : null,
        lastResult.reportPath ? h('button', {
          className: 'btn btn-sm btn-ghost',
          onClick: () => api.files.reveal(lastResult.reportPath).catch((err) => notify.error(t('Could not reveal report'), err.message)),
        }, h('span', { html: icon('file', 14) }), t('Show report')) : null,
      ),
    ),
  );
}

function buildLogCard() {
  const panel = h('section', { className: 'panel' });
  const clearBtn = h('button', {
    className: 'btn btn-ghost btn-sm',
    onClick: () => { logLines = []; renderLog(); },
    disabled: logLines.length === 0,
  }, h('span', { html: icon('trash', 13) }), t('Clear'));

  dom.logConsole = h('div', { className: 'log-console', attrs: { role: 'log', 'aria-live': 'polite' } });
  dom.logEmpty = h('div', { className: 'muted tiny', text: t('Build messages appear here. Nothing is uploaded.') });
  dom.logClear = clearBtn;

  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('terminal', 14) }), t('Build log')),
      clearBtn,
    ),
    h('div', { className: 'panel-body stack', style: { gap: '8px' } }, dom.logConsole, dom.logEmpty),
    h('p', { className: 'sources-tip', style: { padding: '0 14px 12px' }, text: t('The full log is also written to the protection report in the output folder.') }),
  );
  renderLog();
  return panel;
}

/* ------------------------------------------------------------------- state */

async function pickProject() {
  if (running) {
    notify.warning(t('Protection is running'), t('Cancel the current operation before switching projects.'));
    return;
  }
  try {
    const path = await api.dialogs.openDirectory(t('Choose a project folder'), projectPath || undefined);
    if (path) await loadProject(path);
  } catch (err) {
    notify.error(t('Could not open the folder picker'), errorMessage(err));
  }
}

async function loadProject(path) {
  if (!path || running) return;
  progress.start(t('Detecting project…'), shortPath(path, 56));
  try {
    const detection = await api.obfuscator.detect(path);
    project = detection;
    projectPath = detection.path || path;
    outputDir = '';
    lastResult = null;
    logLines = [];
    overwriteOutput = false;
    progress.done(t('{type} detected', { type: labelForType(detection.type) }));
    if (detection.supported) {
      notify.success(t('Project detected'), `${detection.name} · ${detection.language}`);
    } else {
      notify.warning(t('Project not supported'), detection.reason || t('See the explanation in the module.'));
    }
    await refreshTool();
    renderAll();
  } catch (err) {
    progress.fail(errorMessage(err));
    notify.error(t('Could not detect the project'), errorMessage(err));
  }
}

async function refreshTool() {
  try {
    toolInfo = await api.obfuscator.tool();
  } catch {
    toolInfo = { found: false, path: '' };
  }
}

async function pickOutput() {
  try {
    const path = await api.dialogs.openDirectory(t('Choose an output folder'), outputDir || defaultOutputPath());
    if (!path) return;
    outputDir = path;
    renderAll();
  } catch (err) {
    notify.error(t('Could not choose an output folder'), errorMessage(err));
  }
}

async function runProtection() {
  if (!project?.supported || running) return;
  const target = outputDir.trim() || defaultOutputPath();
  if (target.toLowerCase() === projectPath.toLowerCase()) {
    notify.warning(t('Choose a different output folder'), t('Toolkit never writes protection output over the source project.'));
    return;
  }

  running = true;
  operationId = generateOperationId();
  logLines = [];
  lastResult = null;
  renderAll();
  progress.start(t('Preparing protection…'), project.name);

  try {
    const payload = {
      projectDir: projectPath,
      outputDir: target,
      operationId,
    };
    let result;
    if (project.type === 'dotnet') {
      payload.options = { preset, overwriteOutput };
      result = await api.obfuscator.runDotnet(payload);
    } else {
      payload.options = {
        ...jsOptions,
        excludePatterns,
        overwriteOutput,
      };
      result = await api.obfuscator.runJavaScript(payload);
    }

    lastResult = result;
    if (result.log?.length) {
      const known = new Set(logLines.map((line) => `${line.at}|${line.message}`));
      result.log.forEach((line) => {
        if (!known.has(`${line.at}|${line.message}`)) logLines.push({ level: line.level, message: line.message, at: line.at });
      });
    }

    if (result.status === 'success') {
      progress.done(t('Protection complete'));
      notify.success(t('Protection complete'), t('{count} file(s) protected · {path}', { count: result.summary?.protected || 0, path: shortPath(result.outputDir, 48) }));
    } else if (result.status === 'partial') {
      progress.done(t('Protection completed with warnings'));
      notify.warning(t('Protection completed with warnings'), t('Some files could not be protected. Review the build log.'));
    } else if (result.status === 'cancelled') {
      progress.hide();
      notify.info(t('Protection cancelled'), t('Any files already processed remain in the output folder.'));
    } else if (result.status === 'tool-required') {
      progress.hide();
      notify.warning(t('ConfuserEx2 is required'), t('The configuration was generated. Set the CLI path in Settings to apply protection.'));
    } else {
      progress.done(t('Protection finished'));
    }
    refreshHistoryStats();
  } catch (err) {
    progress.fail(errorMessage(err));
    notify.error(t('Protection failed'), errorMessage(err));
  } finally {
    running = false;
    operationId = '';
    renderAll();
  }
}

async function cancelProtection() {
  if (!running || !operationId) return;
  try {
    const result = await api.obfuscator.cancel(operationId);
    if (result?.cancelled) notify.info(t('Cancel requested'), t('Toolkit stops after the current file or process.'));
    else notify.warning(t('Nothing to cancel'), t('The operation may have already finished.'));
  } catch (err) {
    notify.error(t('Could not cancel the operation'), errorMessage(err));
  }
}

/* --------------------------------------------------------------------- log */

function appendLog(level, message, at) {
  const text = String(message || '').slice(0, 2000);
  if (!text) return;
  logLines.push({ level: level === 'warn' || level === 'error' ? level : 'info', message: text, at: at || new Date().toISOString() });
  if (logLines.length > 500) logLines.splice(0, logLines.length - 500);
  renderLog();
}

function renderLog() {
  if (!dom.logConsole) return;
  clear(dom.logConsole);
  if (!logLines.length) {
    dom.logConsole.append(dom.logEmpty || h('div', { className: 'muted tiny', text: t('No messages yet.') }));
  } else {
    logLines.forEach((line) => {
      const time = new Date(line.at);
      dom.logConsole.append(h('div', { className: `log-line ${line.level}`.trim() },
        h('span', { className: 'ts', text: Number.isNaN(time.getTime()) ? '--:--:--' : time.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }),
        h('span', { className: 'msg', text: line.message }),
      ));
    });
  }
  if (dom.logClear) dom.logClear.disabled = logLines.length === 0;
  const consoleEl = dom.logConsole;
  requestAnimationFrame(() => { consoleEl.scrollTop = consoleEl.scrollHeight; });
}

/* ----------------------------------------------------------------- helpers */

function defaultOutputPath() {
  if (!projectPath) return '';
  return `${projectPath}${dom.defaultSuffix || '-protected'}`;
}

function generateOperationId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function labelForType(type) {
  if (type === 'javascript') return 'JavaScript / Node.js';
  if (type === 'dotnet') return '.NET assemblies';
  if (type === 'unsupported') return t('Unsupported project');
  return t('Unknown');
}

function labelForPhase(phase) {
  const labels = {
    copy: t('Copying and protecting files…'),
    protect: t('Running ConfuserEx…'),
    done: t('Protection complete'),
  };
  return labels[phase] || t('Protecting…');
}

function option(value, label) {
  return h('option', { value, text: label });
}
