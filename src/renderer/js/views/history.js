/**
 * History library.
 * A local, metadata-only audit trail of conversions, executable edits and
 * protection runs. Users can filter, inspect, reveal outputs and clear entries.
 */
import { api, errorMessage } from '../api.js';
import { icon } from '../icons.js';
import {
  h, clear, pageHeader, badge, notify, confirmDialog, openModal, emptyState,
  timeAgo, humanDuration, formatDateTime, formatNumber, shortPath, copyText,
  iconButton, debounce, kv,
} from '../ui.js';
import { refreshHistoryStats, on } from '../state.js';
import { t } from '../i18n.js';

const MODULE_OPTIONS = [
  { id: '', label: t('All modules') },
  { id: 'ico', label: t('Image → ICO') },
  { id: 'exe', label: t('EXE Icon Changer') },
  { id: 'obfuscator', label: t('Code Protection') },
  { id: 'system', label: t('System') },
];
const STATUS_OPTIONS = [
  { id: '', label: t('All statuses') },
  { id: 'success', label: t('Success') },
  { id: 'error', label: t('Failed') },
  { id: 'cancelled', label: t('Cancelled') },
  { id: 'info', label: t('Information') },
];

let dom = {};
let entries = [];
let stats = null;
let moduleFilter = '';
let statusFilter = '';
let search = '';
let loading = false;
let unsubs = [];
let searchDebounced = () => {};

export default {
  async mount(root, ctx) {
    unsubs = [];
    moduleFilter = '';
    statusFilter = '';
    search = '';
    entries = [];
    searchDebounced = debounce(() => loadHistory(), 180);

    const page = h('div', { className: 'page' });
    root.append(page);

    page.append(pageHeader({
      eyebrow: t('Library'),
      title: t('History'),
      subtitle: t('Every operation Toolkit performs is recorded locally. Open an entry to see its paths and details.'),
      actions: [
        h('button', { className: 'btn btn-secondary', onClick: () => loadHistory() }, h('span', { html: icon('refresh', 15) }), t('Refresh')),
        h('button', { className: 'btn btn-danger', onClick: clearAll }, h('span', { html: icon('trash', 15) }), t('Clear history')),
      ],
    }));

    dom.statsHost = h('div');
    dom.toolbarHost = h('div');
    dom.listHost = h('div');
    page.append(dom.statsHost, dom.toolbarHost, dom.listHost);

    unsubs.push(on('quick-action', (action) => {
      if (action === 'clear-history') clearAll();
    }));

    await Promise.all([loadStats(), loadHistory()]);
  },

  unmount() {
    unsubs.forEach((fn) => { try { fn(); } catch {} });
    unsubs = [];
    searchDebounced.cancel?.();
    dom = {};
  },
};

/* --------------------------------------------------------------- rendering */

async function loadStats() {
  stats = await refreshHistoryStats().catch(() => null);
  renderStats();
}

function renderStats() {
  if (!dom.statsHost) return;
  clear(dom.statsHost);
  const s = stats || { total: 0, success: 0, failed: 0, cancelled: 0 };
  const cards = [
    { label: t('Operations'), value: s.total, meta: s.lastAt ? t('Last {time}', { time: timeAgo(s.lastAt) }) : t('No activity yet'), iconName: 'layers', tone: '' },
    { label: t('Successful'), value: s.success, meta: s.total ? t('{percent}% of operations', { percent: Math.round((s.success / s.total) * 100) }) : t('Nothing recorded'), iconName: 'check-circle', tone: 'success' },
    { label: t('Failed'), value: s.failed, meta: s.failed ? t('Review error details') : t('No failures'), iconName: 'x-circle', tone: 'warning' },
    { label: t('Cancelled'), value: s.cancelled, meta: s.cancelled ? t('Stopped by the user') : t('No cancellations'), iconName: 'stop', tone: 'info' },
  ];
  dom.statsHost.append(h('section', { className: 'stats-grid compact' },
    ...cards.map((card) => h('div', { className: 'stat-card' },
      h('div', { className: 'stat-top' },
        h('span', { className: `stat-icon ${card.tone}`.trim(), html: icon(card.iconName, 15) }),
        h('span', { className: 'stat-meta', text: card.meta }),
      ),
      h('span', { className: 'stat-value', text: formatNumber(card.value) }),
      h('span', { className: 'stat-label', text: card.label }),
    )),
  ));
}

function renderToolbar() {
  if (!dom.toolbarHost) return;
  clear(dom.toolbarHost);

  const searchInput = h('input', {
    className: 'input',
    value: search,
    attrs: { placeholder: t('Search titles, messages and paths…'), 'aria-label': t('Search history'), spellcheck: 'false' },
  });
  searchInput.addEventListener('input', () => {
    search = searchInput.value;
    searchDebounced();
  });

  const moduleSelect = h('select', { className: 'select', attrs: { 'aria-label': t('Filter by module') } },
    ...MODULE_OPTIONS.map((opt) => h('option', { value: opt.id, text: opt.label })));
  moduleSelect.value = moduleFilter;
  moduleSelect.addEventListener('change', () => { moduleFilter = moduleSelect.value; loadHistory(); });

  const statusSelect = h('select', { className: 'select', attrs: { 'aria-label': t('Filter by status') } },
    ...STATUS_OPTIONS.map((opt) => h('option', { value: opt.id, text: opt.label })));
  statusSelect.value = statusFilter;
  statusSelect.addEventListener('change', () => { statusFilter = statusSelect.value; loadHistory(); });

  const clearFiltered = h('button', {
    className: 'btn btn-ghost btn-sm',
    attrs: { title: t('Clear entries matching the current module filter') },
    disabled: entries.length === 0,
    onClick: () => confirmClear(moduleFilter || undefined),
  }, h('span', { html: icon('trash', 13) }), moduleFilter ? t('Clear {module}', { module: labelForModule(moduleFilter) }) : t('Clear filtered'));

  dom.toolbarHost.append(h('div', { className: 'history-toolbar card' },
    h('div', { className: 'card-body tight row wrap' },
      h('div', { className: 'input-group search-field' },
        h('span', { className: 'input-group-addon', html: icon('search', 14) }),
        searchInput,
      ),
      h('div', { className: 'select-wrap' }, moduleSelect),
      h('div', { className: 'select-wrap' }, statusSelect),
      h('span', { className: 'spacer' }),
      h('span', { className: 'muted tiny', text: t('{count} shown', { count: entries.length }) }),
      h('button', { className: 'btn btn-ghost btn-sm', onClick: resetFilters }, t('Reset')),
      clearFiltered,
    ),
  ));
}

function renderList() {
  if (!dom.listHost) return;
  clear(dom.listHost);

  if (loading) {
    const card = h('div', { className: 'card' }, h('div', { className: 'card-body stack' },
      ...Array.from({ length: 4 }, () => h('div', { className: 'skeleton', style: { height: '40px', borderRadius: '8px' } })),
    ));
    dom.listHost.append(card);
    return;
  }

  if (!entries.length) {
    dom.listHost.append(h('div', { className: 'card' },
      emptyState({
        iconName: 'history',
        title: search || moduleFilter || statusFilter ? t('No matching entries') : t('No operations yet'),
        text: search || moduleFilter || statusFilter
          ? t('Try a different search, module or status filter.')
          : t('Convert an image, change an executable icon or run code protection and the operation will appear here.'),
        actions: search || moduleFilter || statusFilter
          ? [h('button', { className: 'btn btn-secondary btn-sm', onClick: resetFilters }, t('Reset filters'))]
          : null,
      }),
    ));
    return;
  }

  const list = h('div', { className: 'history-list' });
  entries.forEach((entry) => list.append(buildRow(entry)));
  dom.listHost.append(h('div', { className: 'card' }, list));
}

function buildRow(entry) {
  const module = entry.module || 'system';
  const moduleLabel = labelForModule(module);
  const iconName = module === 'ico' ? 'image' : module === 'exe' ? 'window' : module === 'obfuscator' ? 'shield' : 'cpu';
  const inputPath = entry.inputPaths?.[0] || '';
  const outputPath = entry.outputPaths?.[0] || '';

  const row = h('div', { className: 'history-row' },
    h('span', { className: `history-icon ${module}`.trim(), html: icon(iconName, 15) }),
    h('div', { className: 'history-main' },
      h('div', { className: 'history-title-row' },
        h('span', { className: 'history-title', text: entry.title || entry.action }),
        statusPill(entry.status),
        badge(moduleLabel, module === 'ico' ? 'accent' : module === 'exe' ? 'info' : module === 'obfuscator' ? 'success' : 'neutral'),
        entry.durationMs ? h('span', { className: 'muted tiny', text: humanDuration(entry.durationMs) }) : null,
      ),
      h('div', { className: 'history-meta' },
        h('span', { text: entry.action }),
        h('span', { text: '·' }),
        h('span', { attrs: { title: formatDateTime(entry.createdAt) }, text: timeAgo(entry.createdAt) }),
      ),
      entry.message ? h('div', { className: 'history-message', text: entry.message }) : null,
      (inputPath || outputPath) ? h('div', { className: 'history-paths' },
        inputPath ? pathRow('arrow-right', t('Input'), inputPath) : null,
        outputPath ? pathRow('check-circle', t('Output'), outputPath) : null,
      ) : null,
    ),
    h('div', { className: 'history-actions' },
      iconButton('eye', t('Entry details'), () => openDetails(entry)),
      outputPath ? iconButton('folder', t('Show output'), () => revealPath(outputPath)) : null,
      iconButton('trash', t('Remove entry'), () => removeEntry(entry), 'icon-button subtle danger'),
    ),
  );
  return row;
}

function pathRow(iconName, label, filePath) {
  return h('button', {
    className: 'history-path',
    attrs: { title: t('{label}: {path}', { label, path: filePath }) },
    onClick: async (event) => {
      event.stopPropagation();
      await revealPath(filePath);
    },
  },
  h('span', { html: icon(iconName, 10) }),
  h('span', { className: 'truncate', text: t('{label}: {path}', { label, path: shortPath(filePath, 74) }) }),
  );
}

function statusPill(status) {
  const label = { success: t('Success'), error: t('Failed'), cancelled: t('Cancelled'), info: t('Info') }[status] || status || t('Info');
  return h('span', { className: `status-pill ${status || 'info'}`.trim(), text: label });
}

/* -------------------------------------------------------------------- data */

async function loadHistory() {
  if (!dom.listHost) return;
  loading = true;
  renderList();
  try {
    entries = await api.history.list({
      module: moduleFilter || undefined,
      status: statusFilter || undefined,
      search: search || undefined,
      limit: 300,
    });
  } catch (err) {
    entries = [];
    notify.error(t('Could not load history'), errorMessage(err));
  } finally {
    loading = false;
    renderToolbar();
    renderList();
  }
}

function resetFilters() {
  moduleFilter = '';
  statusFilter = '';
  search = '';
  loadHistory();
}

/* ----------------------------------------------------------------- actions */

function openDetails(entry) {
  const details = entry.details && typeof entry.details === 'object' ? Object.entries(entry.details) : [];
  const body = h('div', { className: 'stack' });

  body.append(
    h('div', { className: 'row wrap', style: { gap: '6px' } },
      badge(labelForModule(entry.module), entry.module === 'ico' ? 'accent' : entry.module === 'exe' ? 'info' : entry.module === 'obfuscator' ? 'success' : 'neutral'),
      statusPill(entry.status),
      entry.durationMs ? badge(humanDuration(entry.durationMs), 'neutral') : null,
    ),
    h('div', { className: 'info-grid' },
      infoTile(t('Action'), entry.action),
      infoTile(t('Recorded'), formatDateTime(entry.createdAt)),
      infoTile(t('Module'), labelForModule(entry.module)),
      infoTile(t('Duration'), entry.durationMs ? humanDuration(entry.durationMs) : '—'),
    ),
  );

  if (entry.message) {
    body.append(h('div', { className: 'alert info' },
      h('span', { html: icon('info', 16) }),
      h('div', { className: 'flex-1' }, h('div', { className: 'alert-body', text: entry.message })),
    ));
  }

  const paths = [
    ...(entry.inputPaths || []).map((p) => ({ label: t('Input'), path: p })),
    ...(entry.outputPaths || []).map((p) => ({ label: t('Output'), path: p })),
  ];
  if (paths.length) {
    body.append(h('div', { className: 'stack', style: { gap: '6px' } },
      h('div', { className: 'section-heading', text: t('Paths') }),
      h('div', { className: 'stack', style: { gap: '4px' } },
        ...paths.map((item) => h('div', { className: 'row', style: { gap: '6px' } },
          h('span', { className: 'badge neutral', text: item.label }),
          h('span', { className: 'mono tiny flex-1 truncate', text: item.path, attrs: { title: item.path } }),
          iconButton('copy', t('Copy path'), async () => {
            const ok = await copyText(item.path);
            if (ok) notify.success(t('Path copied'));
            else notify.error(t('Could not copy path'));
          }, 'icon-button subtle'),
          iconButton('folder', t('Show in folder'), () => revealPath(item.path), 'icon-button subtle'),
        )),
      ),
    ));
  }

  if (details.length) {
    body.append(h('div', { className: 'stack', style: { gap: '6px' } },
      h('div', { className: 'section-heading', text: t('Details') }),
      h('div', { className: 'card-body tight', style: { border: '1px solid var(--border-subtle)', borderRadius: '9px' } },
        ...details.map(([key, value]) => kv(prettyKey(key), Array.isArray(value) ? value.join(', ') : String(value))),
      ),
    ));
  }

  body.append(h('p', { className: 'muted tiny', text: t('History stores metadata only. Toolkit never saves file contents or personal data.') }));

  const dialog = openModal({
    title: entry.title || entry.action,
    subtitle: `${formatDateTime(entry.createdAt)} · ${humanDuration(entry.durationMs)}`,
    iconName: 'history',
    width: 'wide',
    body,
    footer: [
      h('button', { className: 'btn btn-ghost', text: t('Close'), onClick: () => dialog.close() }),
      h('button', {
        className: 'btn btn-danger',
        onClick: async () => { dialog.close(); await removeEntry(entry); },
      }, h('span', { html: icon('trash', 14) }), t('Remove entry')),
    ],
  });
}

async function removeEntry(entry) {
  try {
    const result = await api.history.remove(entry.id);
    if (result?.removed) {
      notify.success(t('Entry removed'), t('The file on disk was not touched.'));
      await Promise.all([loadStats(), loadHistory()]);
    }
  } catch (err) {
    notify.error(t('Could not remove the entry'), errorMessage(err));
  }
}

async function clearAll() {
  await confirmClear(undefined);
}

async function confirmClear(module) {
  const scope = module ? labelForModule(module) : t('all operations');
  const { confirmed, checked } = await confirmDialog({
    title: module ? t('Clear {scope} history?', { scope }) : t('Clear all history?'),
    message: module
      ? t('This removes entries for {scope} from the local history file. Files on disk are never deleted.', { scope })
      : t('This removes every recorded operation from the local history file. Files on disk are never deleted.'),
    confirmLabel: t('Clear history'),
    tone: 'danger',
    iconName: 'trash',
    iconTone: 'danger',
    checkboxLabel: t('I understand this history cannot be recovered.'),
    requireCheckbox: true,
  });
  if (!confirmed || !checked) return;
  try {
    await api.history.clear(module);
    notify.success(t('History cleared'), t('Recorded metadata was removed. Your files were not touched.'));
    await Promise.all([loadStats(), loadHistory()]);
  } catch (err) {
    notify.error(t('Could not clear history'), errorMessage(err));
  }
}

async function revealPath(filePath) {
  try {
    await api.files.reveal(filePath);
  } catch (err) {
    notify.error(t('The file is unavailable'), errorMessage(err));
  }
}

/* ----------------------------------------------------------------- helpers */

function labelForModule(module) {
  return {
    ico: t('Image → ICO'),
    exe: t('EXE Icon Changer'),
    obfuscator: t('Code Protection'),
    system: t('System'),
  }[module] || t('System');
}

function prettyKey(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

function infoTile(key, value) {
  return h('div', { className: 'info-tile' },
    h('div', { className: 'k', text: key }),
    h('div', { className: 'v', text: value || '—' }),
  );
}
