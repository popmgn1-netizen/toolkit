/**
 * EXE Icon Changer.
 * Inspects Windows PE resources, previews icon groups, imports an ICO and
 * replaces selected groups either in a saved copy (default) or in place with
 * an explicit backup and signature-risk acknowledgement.
 */
import { api, errorMessage } from '../api.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import {
  h, clear, pageHeader, badge, notify, confirmDialog, progress,
  formatBytes, basename, emptyState, bindDropzone, iconButton, alertBox,
} from '../ui.js';
import { refreshHistoryStats, on, state } from '../state.js';

const PE_EXTENSIONS = ['.exe', '.dll', '.scr', '.cpl', '.ocx'];
const ICO_EXTENSIONS = ['.ico', '.cur'];

let dom = {};
let executable = null;
let icoInfo = null;
let selectedGroups = new Set();
let activeGroup = 0;
let inPlace = false;
let busy = false;
let lastResult = null;
let unsubs = [];

export default {
  async mount(root, ctx) {
    unsubs = [];
    executable = null;
    icoInfo = null;
    selectedGroups = new Set();
    activeGroup = 0;
    inPlace = false;
    busy = false;
    lastResult = null;

    const page = h('div', { className: 'page' });
    root.append(page);

    page.append(pageHeader({
      eyebrow: t('Windows resources'),
      title: t('EXE Icon Changer'),
      subtitle: t('Inspect icon groups in EXE and DLL files, extract them, or replace them with a custom ICO.'),
      actions: [
        h('button', { className: 'btn btn-secondary', onClick: openExecutable }, h('span', { html: icon('folder', 15) }), t('Open executable')),
        h('button', { className: 'btn btn-primary', onClick: openIco }, h('span', { html: icon('image', 16) }), t('Choose icon')),
      ],
    }));

    dom.body = h('div', { className: 'stack', style: { gap: '14px' } });
    page.append(dom.body);

    unsubs.push(on('quick-action', (action) => {
      if (action === 'open-executable') openExecutable();
    }));

    render();
  },

  unmount() {
    unsubs.forEach((fn) => { try { fn(); } catch {} });
    unsubs = [];
    progress.hide();
    dom = {};
  },
};

/* --------------------------------------------------------------- rendering */

function render() {
  if (!dom.body) return;
  clear(dom.body);

  if (!executable) {
    dom.body.append(buildWelcome());
    return;
  }

  dom.body.append(buildFileSummary());

  const layout = h('div', { className: 'exe-layout' },
    h('div', { className: 'stack' }, buildGroupsPanel(), buildGroupPreview(), buildResult()),
    h('div', { className: 'stack' }, buildIcoPanel(), buildActionsPanel()),
  );
  dom.body.append(layout);
}

function buildWelcome() {
  const drop = h('div', { className: 'dropzone', attrs: { role: 'button', tabindex: '0' } },
    h('span', { className: 'dropzone-icon', html: icon('window', 22) }),
    h('span', { className: 'dropzone-title', text: t('Drop an EXE or DLL here') }),
    h('span', { className: 'dropzone-hint', text: t('Toolkit reads the icon resources locally. Nothing is written until you confirm.') }),
    h('div', { className: 'dropzone-actions' },
      h('button', { className: 'btn btn-primary', onClick: openExecutable }, h('span', { html: icon('folder', 16) }), t('Browse files')),
    ),
    h('div', { className: 'dropzone-formats' },
      ...['EXE', 'DLL', 'SCR', 'CPL', 'OCX'].map((ext) => h('span', { className: 'format-pill', text: ext })),
    ),
  );
  drop.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    openExecutable();
  });
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openExecutable();
    }
  });
  const unbind = bindDropzone(drop, { acceptExtensions: PE_EXTENSIONS, onPaths: (paths) => loadExecutable(paths[0]) });
  unsubs.push(unbind);

  return h('div', { className: 'stack' },
    h('div', { className: 'card' }, h('div', { className: 'card-body' }, drop)),
    h('div', { className: 'card' },
      h('div', { className: 'card-header' },
        h('div', {},
          h('h2', { className: 'card-title' }, h('span', { html: icon('shield-check', 15) }), t('Safe by default')),
          h('p', { className: 'card-subtitle', text: t('How Toolkit handles executable resources') }),
        ),
      ),
      h('div', { className: 'card-body stack' },
        safetyRow('copy', t('Save a new copy'), t('Replacement is written to a new file you choose. The original stays untouched.')),
        safetyRow('hard-drive', t('Backups for in-place edits'), t('Before an in-place write, Toolkit copies the original next to it with a timestamped name.')),
        safetyRow('warning', t('Signatures are checked'), t('If the executable is digitally signed, Toolkit warns you before changing resources.')),
      ),
    ),
  );
}

function safetyRow(iconName, title, text) {
  return h('div', { className: 'row-top' },
    h('span', { className: 'stat-icon', html: icon(iconName, 15) }),
    h('div', { className: 'flex-1' },
      h('div', { className: 'strong small', text: title }),
      h('div', { className: 'muted tiny', text }),
    ),
  );
}

function buildFileSummary() {
  const exe = executable;
  return h('div', { className: 'file-summary' },
    h('span', { className: 'file-summary-icon', html: icon('window', 22) }),
    h('div', { className: 'file-summary-copy' },
      h('div', { className: 'file-summary-name', text: exe.name, attrs: { title: exe.path } }),
      h('div', { className: 'file-summary-path', text: exe.path }),
    ),
    h('div', { className: 'file-summary-meta' },
      badge(exe.architecture, 'info'),
      exe.signed ? badge(t('Digitally signed'), 'warning') : badge(t('Unsigned'), 'neutral'),
      badge(formatBytes(exe.size), 'neutral'),
      Number.isFinite(exe.checksum)
        ? h('span', {
          className: 'badge neutral',
          attrs: { title: t('Raw PE header checksum. Toolkit does not compute or verify the Windows checksum.') },
          text: t('PE checksum 0x{checksum}', { checksum: exe.checksum.toString(16).padStart(8, '0').toUpperCase() }),
        })
        : null,
      exe.version?.productName ? badge(exe.version.productName, 'accent') : null,
    ),
    h('div', { className: 'row', style: { gap: '4px', marginLeft: 'auto' } },
      h('button', {
        className: 'btn btn-sm btn-secondary',
        onClick: () => api.files.reveal(exe.path).catch((err) => notify.error(t('Could not open folder'), err.message)),
      }, h('span', { html: icon('folder', 14) }), t('Show')),
      iconButton('rotate', t('Inspect again'), () => loadExecutable(exe.path)),
      iconButton('x', t('Close executable'), () => {
        executable = null;
        icoInfo = null;
        selectedGroups = new Set();
        lastResult = null;
        render();
      }),
    ),
  );
}

function buildGroupsPanel() {
  const groups = executable.groups || [];
  const panel = h('section', { className: 'panel' });
  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('grid', 14) }), t('Icon groups'),
        h('span', { className: 'badge neutral', text: String(groups.length) }),
      ),
      h('div', { className: 'row', style: { gap: '4px' } },
        h('button', {
          className: 'btn btn-ghost btn-sm',
          attrs: { title: t('Select every group') },
          onClick: () => { selectedGroups = new Set(groups.map((g) => g.index)); render(); },
        }, t('All')),
        h('button', {
          className: 'btn btn-ghost btn-sm',
          attrs: { title: t('Clear the selection') },
          onClick: () => { selectedGroups = new Set(); render(); },
        }, t('None')),
      ),
    ),
  );

  if (!groups.length) {
    panel.append(h('div', { className: 'panel-body' },
      emptyState({
        iconName: 'alert',
        title: t('No icon resources found'),
        text: t('This file has no RT_GROUP_ICON resources. You can still apply an icon: Toolkit will create a new group.'),
      }),
    ));
    return panel;
  }

  const list = h('div', { className: 'group-list', style: { padding: '10px' } });
  groups.forEach((group) => {
    const checked = selectedGroups.has(group.index);
    const input = h('input', {
      type: 'checkbox',
      className: 'check',
      checked,
      attrs: { 'aria-label': t('Select icon group {id}', { id: group.id }) },
    });
    input.addEventListener('click', (event) => event.stopPropagation());
    input.addEventListener('change', () => {
      if (input.checked) selectedGroups.add(group.index);
      else selectedGroups.delete(group.index);
      updateActionState();
    });

    const row = h('div', {
      className: `group-item ${activeGroup === group.index ? 'active' : ''}`.trim(),
      onClick: () => { activeGroup = group.index; render(); },
    },
    input,
    h('div', { className: 'group-info' },
      h('div', { className: 'group-name', text: group.index === 0
        ? t('Group {id} · primary', { id: group.id })
        : t('Group {id}', { id: group.id }) }),
      h('div', { className: 'group-meta', text: (group.icons || []).length === 1
        ? t('{count} image · language {lang}', { count: (group.icons || []).length, lang: group.lang ?? t('neutral') })
        : t('{count} images · language {lang}', { count: (group.icons || []).length, lang: group.lang ?? t('neutral') }) }),
    ),
    h('span', { className: 'group-count', text: summarizeSizes(group.icons) }),
    h('button', {
      className: 'icon-button subtle',
      attrs: { 'aria-label': t('Extract group {id}', { id: group.id }), 'data-tip': t('Extract as ICO') },
      html: icon('extract', 14),
      onClick: (event) => { event.stopPropagation(); extractGroup(group.index); },
    }),
    );
    list.append(row);
  });

  panel.append(h('div', { className: 'panel-body flush' }, list));
  panel.append(h('p', { className: 'sources-tip', style: { padding: '0 12px 10px' },
    text: selectedGroups.size === 0
      ? t('No groups selected. Choose at least one group to replace.')
      : t('{selected} of {total} group(s) selected for replacement.', { selected: selectedGroups.size, total: groups.length }) }));
  return panel;
}

function buildGroupPreview() {
  const group = (executable.groups || []).find((g) => g.index === activeGroup) || executable.groups?.[0];
  if (!group) return h('div');
  const panel = h('section', { className: 'panel' },
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('eye', 14) }), t('Group {id}', { id: group.id })),
      h('button', {
        className: 'btn btn-ghost btn-sm',
        onClick: () => extractGroup(group.index),
      }, h('span', { html: icon('extract', 14) }), t('Extract ICO')),
    ),
  );
  const grid = h('div', { className: 'icon-grid' });
  (group.icons || []).forEach((img) => {
    grid.append(h('div', { className: 'icon-swatch', attrs: { title: t('{width}×{height} · {bpp}-bit · {size}', { width: img.width, height: img.height, bpp: img.bpp, size: formatBytes(img.bytes) }) } },
      h('div', { className: 'preview-box' }, img.preview
        ? h('img', { src: img.preview, alt: t('{width} by {height} icon', { width: img.width, height: img.height }), loading: 'lazy' })
        : h('span', { html: icon('image', 18) })),
      h('span', { className: 'dim', text: `${img.width}×${img.height}` }),
      h('span', { className: 'bpp', text: t('{bpp}-bit · {size}', { bpp: img.bpp, size: formatBytes(img.bytes) }) }),
    ));
  });
  if (!(group.icons || []).length) {
    grid.append(emptyState({ iconName: 'alert', title: t('Group is empty'), text: t('The group references image resources that are missing from this file.') }));
  }
  panel.append(h('div', { className: 'panel-body' }, grid));
  return panel;
}

function buildIcoPanel() {
  if (!icoInfo) {
    const drop = h('div', { className: 'dropzone compact', attrs: { role: 'button', tabindex: '0' } },
      h('span', { className: 'dropzone-icon', html: icon('image', 20) }),
      h('span', { className: 'dropzone-title', text: t('Drop a replacement ICO') }),
      h('span', { className: 'dropzone-hint', text: t('Multi-resolution ICO files are recommended.') }),
      h('div', { className: 'dropzone-actions' },
        h('button', { className: 'btn btn-secondary btn-sm', onClick: openIco }, t('Choose icon')),
      ),
    );
    drop.addEventListener('click', (event) => {
      if (event.target.closest('button')) return;
      openIco();
    });
    drop.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openIco(); }
    });
    unsubs.push(bindDropzone(drop, { acceptExtensions: ICO_EXTENSIONS, onPaths: (paths) => loadIco(paths[0]) }));
    return h('section', { className: 'panel' },
      h('div', { className: 'panel-header' },
        h('div', { className: 'panel-title' }, h('span', { html: icon('image', 14) }), t('Replacement icon')),
      ),
      h('div', { className: 'panel-body' }, drop),
    );
  }

  const panel = h('section', { className: 'panel' },
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('check-circle', 14) }), t('Replacement icon')),
      h('div', { className: 'row', style: { gap: '4px' } },
        h('button', { className: 'btn btn-ghost btn-sm', onClick: openIco }, t('Change')),
        iconButton('x', t('Remove icon'), () => { icoInfo = null; lastResult = null; render(); }),
      ),
    ),
  );
  const sizes = summarizeSizes(icoInfo.images);
  panel.append(h('div', { className: 'panel-body stack', style: { gap: '10px' } },
    h('div', { className: 'ico-summary' },
      h('span', { className: 'file-summary-icon', style: { width: '36px', height: '36px' }, html: icon('image', 18) }),
      h('div', { className: 'flex-1', style: { minWidth: 0 } },
        h('div', { className: 'strong small truncate', text: icoInfo.name, attrs: { title: icoInfo.path } }),
        h('div', { className: 'muted tiny', text: icoInfo.images.length === 1
          ? t('{count} image · {sizes} · {size}', { count: icoInfo.images.length, sizes, size: formatBytes(icoInfo.size) })
          : t('{count} images · {sizes} · {size}', { count: icoInfo.images.length, sizes, size: formatBytes(icoInfo.size) }) }),
      ),
    ),
    h('div', { className: 'info-grid' },
      infoTile(t('Images'), String(icoInfo.images.length)),
      infoTile(t('Largest'), largestSize(icoInfo.images)),
      infoTile(t('Format'), icoInfo.images.some((i) => i.png) ? 'PNG + DIB' : 'DIB'),
      infoTile(t('File size'), formatBytes(icoInfo.size)),
    ),
    h('div', { className: 'icon-grid' }, ...icoInfo.images.map((img) => h('div', {
      className: 'icon-swatch',
      attrs: { title: t('{width}×{height} · {bpp}-bit', { width: img.width, height: img.height, bpp: img.bpp }) },
    },
    h('div', { className: 'preview-box' }, h('img', { src: img.preview, alt: t('{width} by {height}', { width: img.width, height: img.height }), loading: 'lazy' })),
    h('span', { className: 'dim', text: `${img.width}×${img.height}` }),
    h('span', { className: 'bpp', text: img.png ? 'PNG' : t('{bpp}-bit', { bpp: img.bpp }) }),
    ))),
  ));
  return panel;
}

function buildActionsPanel() {
  const groups = executable.groups || [];
  const selectedCount = selectedGroups.size;
  const panel = h('section', { className: 'panel' });
  panel.append(
    h('div', { className: 'panel-header' },
      h('div', { className: 'panel-title' }, h('span', { html: icon('replace', 14) }), t('Apply replacement')),
    ),
  );

  if (executable.warnings?.length) {
    panel.append(h('div', { className: 'panel-body', style: { paddingBottom: '0' } },
      ...executable.warnings.map((warning, index) => alertBox({
        tone: executable.signed && index === 0 ? 'warning' : 'info',
        body: warning,
        iconName: executable.signed && index === 0 ? 'warning' : 'info',
      })),
    ));
  }

  const copyCard = radioCard({
    value: false,
    title: t('Save a new copy'),
    hint: t('Recommended. Writes the modified executable to a location you choose.'),
    badgeText: t('Default'),
  });
  const backupEnabled = state.settings?.autoBackup !== false;
  const inPlaceCard = radioCard({
    value: true,
    title: t('Modify in place'),
    hint: executable.signed
      ? (backupEnabled
        ? t('The original is backed up first, but its digital signature will be invalidated.')
        : t('No backup will be created, and the digital signature will be invalidated.'))
      : (backupEnabled
        ? t('The original is backed up first, then overwritten.')
        : t('The original will be overwritten without a backup.')),
    tone: 'warning',
  });

  dom.copyCard = copyCard;
  dom.inPlaceCard = inPlaceCard;
  dom.applyButton = h('button', {
    className: 'btn btn-primary full',
    disabled: true,
    onClick: applyReplacement,
  }, h('span', { html: icon('save', 16) }), inPlace ? t('Replace in place') : t('Save modified copy'));

  const info = h('div', { className: 'muted tiny' },
    !icoInfo ? t('Choose a replacement ICO to continue.')
      : selectedCount ? t('{count} group(s) will be replaced.', { count: selectedCount })
        : groups.length ? t('Select at least one icon group to replace.')
          : t('A new icon group will be created.'));

  panel.append(h('div', { className: 'panel-body stack' },
    h('div', { className: 'replace-modes' }, copyCard.el, inPlaceCard.el),
    inPlace ? alertBox({
      tone: 'warning',
      title: t('In-place edits change the original file'),
      body: backupEnabled
        ? t('A timestamped backup is created next to the executable first. Code signing hashes will no longer match.')
        : t('No backup will be created. Code signing hashes will no longer match.'),
      iconName: 'warning',
    }) : null,
    info,
    dom.applyButton,
    h('p', { className: 'export-note' },
      h('span', { html: icon('info', 12) }),
      t('Toolkit preserves unrelated resources. Always test a modified executable before distributing it.'),
    ),
  ));

  updateActionState();
  return panel;
}

function buildResult() {
  if (!lastResult) return h('div');
  const result = lastResult;
  const card = h('div', { className: 'result-card' },
    h('span', { className: 'result-icon', html: icon('check-circle', 17) }),
    h('div', { className: 'flex-1', style: { minWidth: 0 } },
      h('div', { className: 'result-title', text: result.inPlace ? t('Executable updated in place') : t('Modified copy saved') }),
      h('div', { className: 'result-text', text: result.path }),
      result.backupPath ? h('div', { className: 'result-text', text: t('Backup: {path}', { path: result.backupPath }) }) : null,
      h('div', { className: 'result-text', text: t('{count} icon image(s) written · {size}', { count: result.iconCount, size: formatBytes(result.bytes) }) }),
      h('div', { className: 'row wrap', style: { marginTop: '8px', gap: '6px' } },
        h('button', {
          className: 'btn btn-sm btn-secondary',
          onClick: () => api.files.reveal(result.path).catch((err) => notify.error(t('Could not open folder'), err.message)),
        }, h('span', { html: icon('folder', 14) }), t('Show in folder')),
        result.backupPath ? h('button', {
          className: 'btn btn-sm btn-ghost',
          onClick: () => api.files.reveal(result.backupPath).catch((err) => notify.error(t('Backup unavailable'), err.message)),
        }, h('span', { html: icon('undo', 14) }), t('Show backup')) : null,
        h('button', {
          className: 'btn btn-sm btn-ghost',
          onClick: () => { lastResult = null; render(); },
        }, t('Dismiss')),
      ),
    ),
  );
  return card;
}

/* ---------------------------------------------------------------- controls */

function radioCard({ value, title, hint, tone = '', badgeText = '' }) {
  const input = h('input', { type: 'radio', name: 'replace-mode', checked: inPlace === value });
  input.addEventListener('change', () => {
    inPlace = value;
    render();
  });
  const el = h('label', { className: `radio-card ${inPlace === value ? 'active' : ''}`.trim() },
    input,
    h('div', { className: 'flex-1' },
      h('div', { className: 'rc-title' }, title, tone === 'warning' ? h('span', { html: icon('warning', 12), style: { color: 'var(--warning)' } }) : null,
        badgeText ? badge(badgeText, 'neutral') : null),
      h('div', { className: 'rc-hint', text: hint }),
    ),
  );
  return { el, input };
}

function infoTile(key, value) {
  return h('div', { className: 'info-tile' },
    h('div', { className: 'k', text: key }),
    h('div', { className: 'v', text: value }),
  );
}

function updateActionState() {
  const button = dom.applyButton;
  if (!button) return;
  const groups = executable?.groups || [];
  const ready = Boolean(executable && icoInfo && !busy
    && (groups.length === 0 || selectedGroups.size > 0));
  button.disabled = !ready;
  clear(button);
  button.append(
    h('span', { html: icon(inPlace ? 'warning' : 'save', 16) }),
    inPlace ? t('Replace in place') : t('Save modified copy'),
  );
}

/* -------------------------------------------------------------------- load */

async function openExecutable() {
  try {
    const paths = await api.dialogs.openExecutable();
    if (!paths?.length) return;
    await loadExecutable(paths[0]);
  } catch (err) {
    notify.error(t('Could not open the file picker'), errorMessage(err));
  }
}

async function loadExecutable(path) {
  if (!path || busy) return;
  busy = true;
  progress.start(t('Reading executable…'), basename(path));
  try {
    const info = await api.pe.inspect(path);
    executable = info;
    icoInfo = icoInfo || null;
    selectedGroups = new Set((info.groups || []).map((g) => g.index));
    activeGroup = info.groups?.[0]?.index ?? 0;
    lastResult = null;
    progress.done(t('{count} icon group(s) found', { count: info.groups?.length || 0 }));
    if (!info.groups?.length) {
      notify.info(t('No icon groups found'), t('Toolkit can create a new icon group when you apply an ICO.'));
    } else {
      notify.success(
        t('Executable inspected'),
        info.signed
          ? t('{file} · {arch} · signed', { file: basename(path), arch: info.architecture })
          : t('{file} · {arch}', { file: basename(path), arch: info.architecture }),
      );
    }
    render();
  } catch (err) {
    progress.fail(errorMessage(err));
    notify.error(t('Could not inspect executable'), errorMessage(err));
  } finally {
    busy = false;
    updateActionState();
  }
}

async function openIco() {
  try {
    const paths = await api.dialogs.openIcons();
    if (!paths?.length) return;
    await loadIco(paths[0]);
  } catch (err) {
    notify.error(t('Could not open the file picker'), errorMessage(err));
  }
}

async function loadIco(path) {
  if (!path || busy) return;
  busy = true;
  progress.start(t('Validating icon…'), basename(path));
  try {
    const info = await api.ico.inspect(path);
    icoInfo = info;
    lastResult = null;
    progress.done(t('{count} icon image(s) ready', { count: info.images.length }));
    notify.success(t('Icon ready'), t('{name} · {sizes}', { name: info.name, sizes: summarizeSizes(info.images) }));
    render();
  } catch (err) {
    progress.fail(errorMessage(err));
    notify.error(t('This ICO cannot be used'), errorMessage(err));
  } finally {
    busy = false;
    updateActionState();
  }
}

/* ----------------------------------------------------------------- actions */

async function extractGroup(groupIndex) {
  if (!executable || busy) return;
  const group = (executable.groups || []).find((g) => g.index === groupIndex);
  busy = true;
  progress.start(t('Extracting icon group…'), group ? t('Group {id}', { id: group.id }) : '');
  try {
    const result = await api.pe.extract(executable.path, groupIndex);
    if (result?.canceled) {
      progress.hide();
      return;
    }
    progress.done(t('Icon extracted'));
    notify.success(t('Icon extracted'), t('{file} · {size}', { file: basename(result.path), size: formatBytes(result.bytes) }));
    refreshHistoryStats();
    lastResult = null;
    render();
    api.files.reveal(result.path).catch(() => {});
  } catch (err) {
    progress.fail(errorMessage(err));
    notify.error(t('Could not extract the icon'), errorMessage(err));
  } finally {
    busy = false;
  }
}

async function applyReplacement() {
  if (!executable || !icoInfo || busy) return;
  const backupEnabled = state.settings?.autoBackup !== false;
  const groups = executable.groups || [];
  if (groups.length && selectedGroups.size === 0) return;
  const replaceAllGroups = groups.length > 0 && selectedGroups.size === groups.length;
  const groupIndices = [...selectedGroups].sort((a, b) => a - b);

  if (inPlace) {
    const { confirmed, checked } = await confirmDialog({
      title: t('Replace the original file?'),
      message: backupEnabled
        ? (executable.signed
          ? t('Toolkit will write the new icon into {path}. A timestamped backup is created first. This file is digitally signed — the signature will be invalidated.', { path: executable.path })
          : t('Toolkit will write the new icon into {path}. A timestamped backup is created first.', { path: executable.path }))
        : (executable.signed
          ? t('Toolkit will write the new icon into {path}. No backup will be created. This file is digitally signed — the signature will be invalidated.', { path: executable.path })
          : t('Toolkit will write the new icon into {path}. No backup will be created.', { path: executable.path })),
      confirmLabel: t('Replace in place'),
      tone: 'danger',
      iconName: 'alert',
      iconTone: 'warning',
      checkboxLabel: t('I understand the original file is modified and its signature may be invalidated.'),
      requireCheckbox: true,
      details: h('div', { className: 'code-block', text: executable.path }),
    });
    if (!confirmed || !checked) return;
  }

  busy = true;
  updateActionState();
  progress.start(inPlace ? t('Updating executable…') : t('Building modified copy…'), basename(executable.path));
  try {
    const result = await api.pe.apply({
      targetPath: executable.path,
      icoPath: icoInfo.path,
      replaceAllGroups,
      groupIndices,
      inPlace,
      acknowledgeRisk: inPlace,
    });
    if (result?.canceled) {
      progress.hide();
      return;
    }
    progress.done(t('Icon resources replaced'));
    lastResult = result;
    notify.success(
      inPlace ? t('Executable updated') : t('Modified copy saved'),
      result.backupPath ? t('{file} · backup created', { file: basename(result.path) }) : basename(result.path),
    );
    refreshHistoryStats();
    render();
  } catch (err) {
    progress.fail(errorMessage(err));
    notify.error(t('Could not replace the icon'), errorMessage(err));
  } finally {
    busy = false;
    updateActionState();
  }
}

/* ------------------------------------------------------------------ helpers */

function summarizeSizes(images = []) {
  if (!images.length) return t('No images');
  const sizes = [...new Set(images.map((img) => `${img.width}×${img.height}`))];
  if (sizes.length <= 4) return sizes.join(', ');
  return `${sizes.slice(0, 3).join(', ')} +${sizes.length - 3}`;
}

function largestSize(images = []) {
  if (!images.length) return '—';
  const largest = images.reduce((best, img) => (img.width * img.height > best.width * best.height ? img : best), images[0]);
  return `${largest.width}×${largest.height}`;
}
