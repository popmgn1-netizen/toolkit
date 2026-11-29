/**
 * Settings.
 * Preferences are validated in the main process and stored atomically in the
 * userData folder. Theme changes preview immediately; everything else is
 * applied when the user saves.
 */
import { api, errorMessage } from '../api.js';
import { icon } from '../icons.js';
import {
  h, clear, pageHeader, badge, notify, confirmDialog, switchRow, formatNumber,
  iconButton, shortPath,
} from '../ui.js';
import {
  state, updateSettings, applyTheme, THEMES, refreshHistoryStats,
} from '../state.js';
import { t, LANGUAGES, currentLanguage } from '../i18n.js';

const STANDARD_SIZES = [16, 24, 32, 48, 64, 128, 256];
const START_PAGES = [
  ['dashboard', 'Dashboard'],
  ['ico', 'Image → ICO'],
  ['exe', 'EXE Icon Changer'],
  ['obfuscator', 'Code Protection'],
  ['history', 'History'],
  ['settings', 'Settings'],
  ['about', 'About'],
];

let dom = {};
let form = null;
let saved = null;
let initialTheme = 'graphite';
let dirty = false;
let toolInfo = null;
let navigateTo = () => {};
let sizeChips = null;

export default {
  async mount(root, ctx) {
    navigateTo = ctx.navigate;
    const settings = state.settings || await api.settings.get();
    form = { ...settings, icoSizes: [...(settings.icoSizes || STANDARD_SIZES)] };
    saved = { ...settings, icoSizes: [...(settings.icoSizes || STANDARD_SIZES)] };
    initialTheme = settings.theme || 'graphite';
    dirty = false;
    toolInfo = null;

    const page = h('div', { className: 'page' });
    root.append(page);

    dom.saveButton = h('button', {
      className: 'btn btn-primary',
      disabled: true,
      onClick: saveSettings,
    }, h('span', { html: icon('save', 16) }), t('Save changes'));

    dom.dirtyBadge = h('span', { className: 'badge warning', text: t('Unsaved changes'), style: { display: 'none' } });

    page.append(pageHeader({
      eyebrow: t('Preferences'),
      title: t('Settings'),
      subtitle: t('Tune output, naming, history and protection defaults. Everything is stored on this computer.'),
      actions: [
        dom.dirtyBadge,
        h('button', { className: 'btn btn-secondary', onClick: resetSettings }, h('span', { html: icon('undo', 15) }), t('Restore defaults')),
        dom.saveButton,
      ],
    }));

    dom.grid = h('div', { className: 'settings-layout' });
    page.append(dom.grid);
    const left = h('div', { className: 'settings-column' });
    const right = h('div', { className: 'settings-column' });
    dom.grid.append(left, right);

    left.append(buildAppearance(), buildOutput(), buildNaming());
    right.append(buildIcoDefaults(), buildHistory(), buildProtection(), buildData());

    await refreshToolStatus();
    renderSizes();
    renderToolStatus();
  },

  unmount() {
    if (dirty) applyTheme(saved?.theme || initialTheme, false);
    dom = {};
    form = null;
    saved = null;
    sizeChips = null;
  },
};

/* ------------------------------------------------------------------- cards */

function buildAppearance() {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('palette', 15) }), t('Appearance')),
        h('p', { className: 'card-subtitle', text: t('Themes apply to the entire desktop shell') }),
      ),
    ),
  );

  const grid = h('div', { className: 'theme-grid' });
  THEMES.forEach((theme) => {
    const active = form.theme === theme.id;
    const el = h('button', {
      className: `theme-card ${active ? 'active' : ''}`.trim(),
      type: 'button',
      onClick: () => {
        form.theme = theme.id;
        applyTheme(theme.id, false);
        markDirty();
        renderThemes();
      },
    },
    h('div', { className: 'theme-preview' },
      h('div', { className: 'tp-side', style: { background: theme.swatch[0] } }),
      h('div', { className: 'tp-main', style: { background: `linear-gradient(135deg, ${theme.swatch[0]}, ${shade(theme.swatch[0])} 65%)` } }),
    ),
    h('div', { className: 'theme-name', text: t(theme.name) }),
    h('div', { className: 'theme-sub', text: t(theme.description) }),
    );
    grid.append(el);
  });
  dom.themeGrid = grid;

  const languageSelect = h('select', {
    className: 'select',
    attrs: { 'aria-label': t('Interface language') },
  }, ...LANGUAGES.map((language) => h('option', {
    value: language.id,
    text: t(language.label),
  })));
  languageSelect.value = form.language || currentLanguage();
  languageSelect.addEventListener('change', () => {
    form.language = languageSelect.value;
    markDirty();
  });

  card.append(h('div', { className: 'card-body stack', style: { gap: '12px' } },
    grid,
    h('div', { className: 'divider', style: { margin: '2px 0' } }),
    settingRow({
      title: t('Interface language'),
      hint: t('Language applies after saving changes.'),
      control: h('div', { className: 'select-wrap' }, languageSelect),
    }),
    switchRow({
      title: t('Reduce motion'),
      hint: t('Limit background glow and decorative animations.'),
      checked: form.reducerMotion,
      onChange: (value) => {
        form.reducerMotion = value;
        document.documentElement.dataset.motion = value ? 'reduced' : 'full';
        markDirty();
      },
    }),
  ));
  return card;
}

function buildOutput() {
  const startup = h('select', { className: 'select', attrs: { 'aria-label': t('Startup page') } },
    ...START_PAGES.map(([value, label]) => h('option', { value, text: t(label) })));
  startup.value = form.startupPage;
  startup.addEventListener('change', () => { form.startupPage = startup.value; markDirty(); });

  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('folder', 15) }), t('Output and files')),
        h('p', { className: 'card-subtitle', text: t('Defaults used by conversion and saving dialogs') }),
      ),
    ),
    h('div', { className: 'card-body stack', style: { gap: '0' } },
      h('div', { className: 'setting-row' },
        h('div', { className: 'setting-copy' },
          h('span', { className: 't', text: t('Default output folder') }),
          h('span', { className: 'h', text: t('Suggested whenever Toolkit saves a generated file.') }),
        ),
        h('div', { className: 'setting-control wide' },
          h('div', { className: 'input-group' },
            h('input', {
              className: 'input mono',
              value: form.outputDirectory,
              attrs: { placeholder: t('Default output folder'), spellcheck: 'false', title: form.outputDirectory },
              ref: (el) => {
                dom.outputPath = el;
                el.addEventListener('input', () => { form.outputDirectory = el.value; markDirty(); });
              },
            }),
            h('button', {
              className: 'input-group-addon clickable',
              attrs: { title: t('Choose folder'), 'aria-label': t('Choose output folder') },
              html: icon('folder', 14),
              onClick: pickOutputDirectory,
            }),
          ),
        ),
      ),
      settingRow({
        title: t('Startup page'),
        hint: t('The module that opens when Toolkit starts.'),
        control: h('div', { className: 'select-wrap' }, startup),
      }),
      switchRow({
        title: t('Confirm before overwriting files'),
        hint: t('Ask before replacing an existing file in batch output.'),
        checked: form.confirmOverwrite,
        onChange: (value) => { form.confirmOverwrite = value; markDirty(); },
      }),
      switchRow({
        title: t('Keep backups of edited executables'),
        hint: t('Always create a timestamped backup for in-place executable edits.'),
        checked: form.autoBackup,
        onChange: (value) => { form.autoBackup = value; markDirty(); },
      }),
    ),
  );
  return card;
}

function buildNaming() {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('file-code', 15) }), t('Naming')),
        h('p', { className: 'card-subtitle', text: t('Use {name} and {size} as placeholders') }),
      ),
    ),
  );

  const rows = [
    { key: 'icoNamePattern', label: t('ICO file name'), hint: t('Example: {name} → logo.ico'), placeholder: '{name}' },
    { key: 'pngNamePattern', label: t('PNG file name'), hint: t('Example: {name}-{size} → logo-256.png'), placeholder: '{name}-{size}' },
    { key: 'exeNameSuffix', label: t('Modified executable suffix'), hint: t('Added before the extension. Example: -iconized'), placeholder: '-iconized' },
    { key: 'obfuscatorOutputSuffix', label: t('Protection output suffix'), hint: t('Added to the project folder name. Example: -protected'), placeholder: '-protected' },
  ];

  card.append(h('div', { className: 'card-body stack' },
    ...rows.map((row) => {
      const input = h('input', {
        className: 'input mono',
        value: form[row.key],
        attrs: { placeholder: row.placeholder, spellcheck: 'false' },
      });
      input.addEventListener('input', () => { form[row.key] = input.value; markDirty(); });
      return h('div', { className: 'field' },
        h('label', { className: 'field-label', text: row.label }),
        input,
        h('span', { className: 'field-hint', text: row.hint }),
      );
    }),
  ));
  return card;
}

function buildIcoDefaults() {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('image', 15) }), t('ICO defaults')),
        h('p', { className: 'card-subtitle', text: t('Resolutions selected when the converter opens') }),
      ),
      h('button', {
        className: 'btn btn-ghost btn-sm',
        onClick: () => { form.icoSizes = [...STANDARD_SIZES]; markDirty(); renderSizes(); },
      }, t('Reset')),
    ),
  );

  sizeChips = h('div', { className: 'chip-row' });
  const customInput = h('input', {
    className: 'input',
    attrs: { type: 'number', min: '1', max: '256', placeholder: 'px', 'aria-label': t('Custom size in pixels') },
  });
  const addCustom = () => {
    const value = Number(customInput.value);
    if (!Number.isInteger(value) || value < 1 || value > 256) {
      notify.warning(t('Invalid size'), t('Enter a whole number between 1 and 256 pixels.'));
      return;
    }
    if (form.icoSizes.includes(value)) {
      notify.info(t('Already included'), t('{value}px is already in the default set.', { value }));
      return;
    }
    form.icoSizes = [...form.icoSizes, value].sort((a, b) => a - b);
    customInput.value = '';
    markDirty();
    renderSizes();
  };
  customInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); addCustom(); }
  });

  card.append(h('div', { className: 'card-body stack', style: { gap: '10px' } },
    sizeChips,
    h('div', { className: 'custom-size-form' },
      customInput,
      h('button', { className: 'btn btn-secondary btn-sm', onClick: addCustom }, h('span', { html: icon('plus', 13) }), t('Add')),
    ),
    h('p', { className: 'export-note' },
      h('span', { html: icon('info', 12) }),
      t('Windows icons support up to 256×256 pixels. A balanced default set is 16, 32, 48, 256.'),
    ),
  ));
  return card;
}

function buildHistory() {
  const historyInput = h('input', {
    className: 'input',
    value: String(form.historyLimit),
    attrs: { type: 'number', min: '20', max: '1000', 'aria-label': t('History entry limit') },
  });
  historyInput.addEventListener('input', () => { form.historyLimit = Number(historyInput.value) || 100; markDirty(); });

  const recentInput = h('input', {
    className: 'input',
    value: String(form.recentLimit),
    attrs: { type: 'number', min: '0', max: '50', 'aria-label': t('Recent file limit') },
  });
  recentInput.addEventListener('input', () => { form.recentLimit = Number(recentInput.value) || 0; markDirty(); });

  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('history', 15) }), t('History')),
        h('p', { className: 'card-subtitle', text: t('Local metadata only — contents are never stored') }),
      ),
      h('button', {
        className: 'btn btn-ghost btn-sm',
        onClick: () => navigateTo('history'),
      }, t('Open history')),
    ),
    h('div', { className: 'card-body stack', style: { gap: '0' } },
      settingRow({
        title: t('Maximum history entries'),
        hint: t('Older operations are pruned automatically (20–1000).'),
        control: historyInput,
      }),
      settingRow({
        title: t('Recent files to show'),
        hint: t('Used by the dashboard (0–50).'),
        control: recentInput,
      }),
    ),
    h('div', { className: 'card-footer', style: { justifyContent: 'space-between' } },
      h('span', { className: 'muted tiny', text: state.historyStats ? t('{count} operation(s) recorded', { count: formatNumber(state.historyStats.total) }) : t('No history yet') }),
      h('button', { className: 'btn btn-ghost btn-sm', onClick: () => refreshHistoryStats() }, t('Refresh count')),
    ),
  );
  return card;
}

function buildProtection() {
  const pathInput = h('input', {
    className: 'input mono',
    value: form.dotnetToolPath,
    attrs: { placeholder: 'C:\\Tools\\ConfuserEx\\Confuser.CLI.exe', spellcheck: 'false' },
  });
  pathInput.addEventListener('input', () => { form.dotnetToolPath = pathInput.value; markDirty(); });

  const card = h('section', { className: 'card' });
  dom.toolStatus = h('div', { className: 'tool-status' }, h('span', { html: icon('loader', 13) }), t('Checking for ConfuserEx2…'));

  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('cpu', 15) }), t('Code protection')),
        h('p', { className: 'card-subtitle', text: t('Optional .NET integration') }),
      ),
    ),
    h('div', { className: 'card-body stack' },
      h('div', { className: 'field' },
        h('label', { className: 'field-label', text: t('ConfuserEx2 CLI path') }),
        h('div', { className: 'output-path' },
          pathInput,
          h('button', { className: 'btn btn-sm btn-secondary', onClick: pickConfuser }, h('span', { html: icon('folder', 14) }), t('Browse')),
        ),
        h('span', { className: 'field-hint', text: t('Toolkit does not bundle ConfuserEx2 (GPL-3.0). Install it separately and point to Confuser.CLI.exe.') }),
      ),
      h('div', { className: 'row', style: { gap: '6px' } },
        h('button', {
          className: 'btn btn-secondary btn-sm',
          onClick: async () => { await refreshToolStatus(); renderToolStatus(); },
        }, h('span', { html: icon('scan', 14) }), t('Detect')),
        h('button', {
          className: 'btn btn-ghost btn-sm',
          onClick: () => navigateTo('obfuscator'),
        }, t('Open module')),
      ),
      h('div', { ref: (el) => { dom.toolStatusHost = el; } }),
      h('p', { className: 'export-note' },
        h('span', { html: icon('info', 12) }),
        t('JavaScript protection needs no external tool. It is built into Toolkit.'),
      ),
    ),
  );
  return card;
}

function buildData() {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('hard-drive', 15) }), t('Application data')),
        h('p', { className: 'card-subtitle', text: t('Settings, history, logs and window state') }),
      ),
    ),
    h('div', { className: 'card-body stack' },
      h('div', { className: 'setting-row', style: { paddingTop: '0' } },
        h('div', { className: 'setting-copy' },
          h('span', { className: 't', text: t('Data folder') }),
          h('span', { className: 'h truncate', text: state.appInfo?.userData || t('Application data'), attrs: { title: state.appInfo?.userData || '' } }),
        ),
        h('div', { className: 'setting-control' },
          h('button', {
            className: 'btn btn-secondary btn-sm',
            onClick: () => openDataFolder(),
          }, h('span', { html: icon('folder', 14) }), t('Open')),
        ),
      ),
      h('div', { className: 'setting-row' },
        h('div', { className: 'setting-copy' },
          h('span', { className: 't', text: t('Log file') }),
          h('span', { className: 'h truncate', text: state.appInfo?.logPath || 'logs/toolkit.log', attrs: { title: state.appInfo?.logPath || '' } }),
        ),
        h('div', { className: 'setting-control' },
          h('button', {
            className: 'btn btn-secondary btn-sm',
            onClick: () => openLogFolder(),
          }, h('span', { html: icon('file', 14) }), t('Show')),
        ),
      ),
      h('div', { className: 'alert danger' },
        h('span', { html: icon('warning', 16) }),
        h('div', { className: 'flex-1' },
          h('div', { className: 'alert-title', text: t('Restore defaults') }),
          h('div', { className: 'alert-body', text: t('Resets every preference on this page. History and generated files are kept.') }),
          h('div', { className: 'alert-actions' },
            h('button', { className: 'btn btn-danger btn-sm', onClick: resetSettings }, t('Restore defaults')),
          ),
        ),
      ),
    ),
  );
  return card;
}

/* --------------------------------------------------------------- behaviours */

function settingRow({ title, hint, control }) {
  return h('div', { className: 'setting-row' },
    h('div', { className: 'setting-copy' },
      h('span', { className: 't', text: title }),
      hint ? h('span', { className: 'h', text: hint }) : null,
    ),
    h('div', { className: 'setting-control' }, control),
  );
}

function renderThemes() {
  if (!dom.themeGrid) return;
  const buttons = dom.themeGrid.querySelectorAll('.theme-card');
  THEMES.forEach((theme, index) => {
    buttons[index]?.classList.toggle('active', form.theme === theme.id);
  });
}

function renderSizes() {
  if (!sizeChips) return;
  clear(sizeChips);
  form.icoSizes.forEach((size) => {
    const chip = h('button', {
      className: 'chip selected removable',
      type: 'button',
      attrs: { title: t('Remove {size}px', { size }) },
      onClick: () => {
        if (form.icoSizes.length === 1) {
          notify.warning(t('Keep one size'), t('At least one default resolution is required.'));
          return;
        }
        form.icoSizes = form.icoSizes.filter((s) => s !== size);
        markDirty();
        renderSizes();
      },
    },
    h('span', { text: `${size}px` }),
    h('span', { className: 'chip-x', html: icon('x', 10) }),
    );
    sizeChips.append(chip);
  });
}

function markDirty() {
  dirty = true;
  if (dom.saveButton) dom.saveButton.disabled = false;
  if (dom.dirtyBadge) dom.dirtyBadge.style.display = '';
}

async function pickOutputDirectory() {
  try {
    const path = await api.dialogs.openDirectory(t('Choose the default output folder'), form.outputDirectory);
    if (!path) return;
    form.outputDirectory = path;
    if (dom.outputPath) dom.outputPath.value = path;
    markDirty();
  } catch (err) {
    notify.error(t('Could not choose a folder'), errorMessage(err));
  }
}

async function pickConfuser() {
  try {
    const paths = await api.dialogs.openConfuser();
    if (!paths?.length) return;
    form.dotnetToolPath = paths[0];
    markDirty();
    await refreshToolStatus();
    renderToolStatus();
  } catch (err) {
    notify.error(t('Could not choose the tool'), errorMessage(err));
  }
}

async function refreshToolStatus() {
  try {
    toolInfo = await api.obfuscator.tool();
  } catch {
    toolInfo = { found: false, path: '' };
  }
}

function renderToolStatus() {
  const host = dom.toolStatusHost;
  if (!host) return;
  clear(host);
  const status = h('div', { className: 'tool-status' });
  if (toolInfo?.found) {
    status.style.color = 'var(--success)';
    status.append(
      h('span', { html: icon('check-circle', 13) }),
      h('span', { className: 'flex-1', attrs: { title: toolInfo.path }, text: t('Detected: {path}', { path: shortPath(toolInfo.path, 52) }) }),
      badge(t('Ready'), 'success'),
    );
  } else {
    status.style.color = 'var(--warning)';
    status.append(
      h('span', { html: icon('alert', 13) }),
      h('span', { className: 'flex-1', text: form.dotnetToolPath ? t('No CLI was found at the configured path. Check the file name.') : t('Not configured. .NET protection will prepare a configuration but cannot run.') }),
    );
  }
  host.append(status);
}

async function saveSettings() {
  if (!form) return;
  if (!form.icoSizes.length) {
    notify.warning(t('Choose at least one ICO size'), t('The converter needs a default resolution set.'));
    return;
  }
  if (!form.outputDirectory?.trim()) {
    notify.warning(t('Choose an output folder'), t('A default output folder is required.'));
    return;
  }
  const patch = {
    theme: form.theme,
    language: form.language,
    outputDirectory: form.outputDirectory.trim(),
    icoSizes: [...form.icoSizes].sort((a, b) => a - b),
    confirmOverwrite: Boolean(form.confirmOverwrite),
    autoBackup: Boolean(form.autoBackup),
    recentLimit: clamp(form.recentLimit, 0, 50, 12),
    historyLimit: clamp(form.historyLimit, 20, 1000, 100),
    startupPage: form.startupPage,
    icoNamePattern: form.icoNamePattern,
    pngNamePattern: form.pngNamePattern,
    exeNameSuffix: form.exeNameSuffix,
    obfuscatorOutputSuffix: form.obfuscatorOutputSuffix,
    dotnetToolPath: form.dotnetToolPath.trim(),
    reducerMotion: Boolean(form.reducerMotion),
  };
  dom.saveButton.disabled = true;
  try {
    const updated = await updateSettings(patch);
    form = { ...updated, icoSizes: [...updated.icoSizes] };
    saved = { ...updated, icoSizes: [...updated.icoSizes] };
    dirty = false;
    if (dom.dirtyBadge) dom.dirtyBadge.style.display = 'none';
    applyTheme(updated.theme);
    document.documentElement.dataset.motion = updated.reducerMotion ? 'reduced' : 'full';
    notify.success(t('Settings saved'), t('Preferences are stored locally.'));
    await refreshToolStatus();
    renderToolStatus();
    renderSizes();
  } catch (err) {
    notify.error(t('Could not save settings'), errorMessage(err));
    dom.saveButton.disabled = false;
  }
}

async function resetSettings() {
  const { confirmed, checked } = await confirmDialog({
    title: t('Restore default settings?'),
    message: t('Every preference returns to its default value. History, logs and generated files are kept.'),
    confirmLabel: t('Restore defaults'),
    tone: 'danger',
    iconName: 'undo',
    iconTone: 'warning',
    checkboxLabel: t('I understand my current preferences will be replaced.'),
    requireCheckbox: true,
  });
  if (!confirmed || !checked) return;
  try {
    const updated = await api.settings.reset();
    state.settings = updated;
    dirty = false;
    applyTheme(updated.theme);
    document.documentElement.dataset.motion = updated.reducerMotion ? 'reduced' : 'full';
    notify.success(t('Defaults restored'), t('Toolkit settings were reset.'));
    navigateTo('settings');
  } catch (err) {
    notify.error(t('Could not reset settings'), errorMessage(err));
  }
}

async function openDataFolder() {
  try {
    await api.files.reveal(state.appInfo?.userData || '');
  } catch (err) {
    notify.error(t('Could not open the data folder'), errorMessage(err));
  }
}

async function openLogFolder() {
  try {
    const logPath = state.appInfo?.logPath;
    if (logPath) await api.files.reveal(logPath);
    else await api.files.reveal(state.appInfo?.userData || '');
  } catch (err) {
    notify.error(t('Could not open the log file'), errorMessage(err));
  }
}

function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function shade(hex) {
  try {
    const value = hex.replace('#', '');
    const r = Math.round(parseInt(value.slice(0, 2), 16) * 1.6);
    const g = Math.round(parseInt(value.slice(2, 4), 16) * 1.6);
    const b = Math.round(parseInt(value.slice(4, 6), 16) * 1.6);
    return `rgb(${Math.min(255, r)}, ${Math.min(255, g)}, ${Math.min(255, b)})`;
  } catch {
    return hex;
  }
}
