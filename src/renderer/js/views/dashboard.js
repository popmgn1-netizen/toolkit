/**
 * Dashboard: welcome hero, quick actions, activity and module status.
 */
import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  h, pageHeader, badge, emptyState, timeAgo, shortPath, formatNumber, notify,
} from '../ui.js';
import { state, refreshHistoryStats, on } from '../state.js';
import { t } from '../i18n.js';

let unsubscribers = [];

export default {
  async mount(root, { navigate }) {
    unsubscribers = [];
    const page = h('div', { className: 'page' });
    root.append(page);

    const stats = await refreshHistoryStats().catch(() => null);
    const [recentFiles, recentOps] = await Promise.all([
      api.history.recent(6).catch(() => []),
      api.history.list({ limit: 6 }).catch(() => []),
    ]);

    page.append(
      pageHeader({
        eyebrow: t('Command center'),
        title: t('Dashboard'),
        subtitle: t('A local-first workspace for icons, Windows resources and protected builds.'),
        actions: [
          h('button', {
            className: 'btn btn-secondary',
            onClick: () => openOutputFolder(),
          }, h('span', { html: icon('folder', 16) }), t('Output folder')),
          h('button', {
            className: 'btn btn-primary',
            onClick: () => navigate('ico', { action: 'add-images' }),
          }, h('span', { html: icon('upload', 16) }), t('Add images')),
        ],
      }),
      buildHero(navigate),
      buildStats(stats),
      h('div', { className: 'quick-grid' },
        quickCard({
          iconName: 'image', tone: '',
          title: t('Image → ICO'),
          text: t('Craft crisp multi-resolution icons from any image, with crop, fit and batch export controls.'),
          action: t('Open converter'),
          onClick: () => navigate('ico'),
        }),
        quickCard({
          iconName: 'window', tone: 'violet',
          title: t('EXE Icon Changer'),
          text: t('Inspect icon groups inside EXE and DLL files, then replace or extract them safely.'),
          action: t('Open changer'),
          onClick: () => navigate('exe'),
        }),
        quickCard({
          iconName: 'shield', tone: 'green',
          title: t('Code Protection'),
          text: t('Protect JavaScript builds or integrate ConfuserEx2 for compiled .NET assemblies.'),
          action: t('Open protection'),
          onClick: () => navigate('obfuscator'),
        }),
      ),
      h('div', { className: 'dashboard-grid' },
        buildRecentFiles(recentFiles, navigate),
        buildRecentOperations(recentOps, navigate),
      ),
      buildModuleStatus(navigate),
    );

    unsubscribers.push(on('history-changed', () => { /* refreshed on next visit */ }));
  },
  unmount() {
    unsubscribers.forEach((fn) => { try { fn(); } catch {} });
    unsubscribers = [];
  },
};

function buildHero(navigate) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? t('Good morning') : hour < 18 ? t('Good afternoon') : t('Good evening');
  return h('section', { className: 'hero' },
    h('div', { className: 'hero-copy' },
      h('span', { className: 'hero-badge' }, h('span', { className: 'dot', style: { width: '5px', height: '5px', borderRadius: '50%', background: 'currentColor' } }), t('Local-first developer suite')),
      h('h1', { className: 'hero-title' },
        `${greeting}. `,
        h('span', { className: 'gradient-text', text: t('Build sharper Windows apps.') }),
      ),
      h('p', {
        className: 'hero-text',
        text: t('Convert artwork into production-ready icons, rebrand executable resources with confidence, and protect release builds — all without a single file leaving this machine.'),
      }),
      h('div', { className: 'hero-actions' },
        h('button', { className: 'btn btn-primary btn-lg', onClick: () => navigate('ico', { action: 'add-images' }) },
          h('span', { html: icon('image', 17) }), t('Create an icon')),
        h('button', { className: 'btn btn-secondary btn-lg', onClick: () => navigate('exe', { action: 'open-executable' }) },
          h('span', { html: icon('window', 17) }), t('Change an EXE icon')),
      ),
      h('div', { className: 'hero-points' },
        point('shield-check', t('Context-isolated Electron shell')),
        point('hard-drive', t('Files processed locally')),
        point('layers', t('Modular, extensible modules')),
      ),
    ),
    h('div', { className: 'hero-visual' },
      h('div', { className: 'hero-orb' },
        h('div', { className: 'hero-orb-inner', html: icon('app', 42) }),
      ),
      h('span', { className: 'hero-float a' }, h('span', { html: icon('check', 12) }), t('7 ICO sizes')),
      h('span', { className: 'hero-float b' }, h('span', { html: icon('shield-check', 12) }), t('Safe backups')),
    ),
  );
}

function point(iconName, text) {
  return h('span', { className: 'hero-point' }, h('span', { html: icon(iconName, 13) }), text);
}

function buildStats(stats) {
  const items = [
    { iconName: 'layers', tone: '', value: stats ? formatNumber(stats.total) : '—', label: t('Operations recorded'), meta: stats?.lastAt ? t('Last {time}', { time: timeAgo(stats.lastAt) }) : t('No activity yet') },
    { iconName: 'check-circle', tone: 'success', value: stats ? formatNumber(stats.success) : '—', label: t('Successful builds'), meta: stats?.failed ? t('{count} failed', { count: stats.failed }) : t('No failed operations') },
    { iconName: 'image', tone: 'info', value: stats ? formatNumber(stats.byModule?.ico || 0) : '—', label: t('ICO conversions'), meta: t('Image → ICO jobs') },
    { iconName: 'shield', tone: 'warning', value: stats ? formatNumber(stats.byModule?.obfuscator || 0) : '—', label: t('Protection runs'), meta: t('JavaScript and .NET') },
  ];
  return h('section', { className: 'stats-grid' },
    ...items.map((item) => h('div', { className: 'stat-card' },
      h('div', { className: 'stat-top' },
        h('span', { className: `stat-icon ${item.tone}`.trim(), html: icon(item.iconName, 15) }),
        h('span', { className: 'stat-meta', text: item.meta }),
      ),
      h('span', { className: 'stat-value', text: item.value }),
      h('span', { className: 'stat-label', text: item.label }),
    )),
  );
}

function quickCard({ iconName, tone, title, text, action, onClick }) {
  return h('button', { className: 'quick-card', type: 'button', onClick },
    h('span', { className: `quick-icon ${tone}`.trim(), html: icon(iconName, 19) }),
    h('span', { className: 'quick-title', text: title }),
    h('span', { className: 'quick-text', text }),
    h('span', { className: 'quick-link' }, action, h('span', { html: icon('arrow-right', 13) })),
  );
}

function buildRecentFiles(files, navigate) {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('history', 15) }), t('Recent files')),
        h('p', { className: 'card-subtitle', text: t('Files touched by your latest operations') }),
      ),
      h('button', { className: 'btn btn-ghost btn-sm', onClick: () => navigate('history') }, t('View all')),
    ),
  );

  if (!files.length) {
    card.append(emptyState({
      iconName: 'folder',
      title: t('No recent files'),
      text: t('Convert an image or open an executable to see it here.'),
      actions: [h('button', { className: 'btn btn-secondary btn-sm', text: t('Image → ICO'), onClick: () => navigate('ico') })],
    }));
    return card;
  }

  const list = h('div', { className: 'recent-list' });
  files.forEach((file) => {
    const ext = file.name.split('.').pop()?.toLowerCase();
    const iconName = file.module === 'ico' ? 'file-image' : file.module === 'exe' ? 'window' : file.module === 'obfuscator' ? 'file-code' : 'file';
    const moduleLabel = file.module === 'ico'
      ? t('Icon conversion')
      : file.module === 'exe'
        ? t('Executable')
        : file.module === 'obfuscator'
          ? t('Protected project')
          : t('File');
    const row = h('div', { className: 'recent-item' },
      h('span', { className: `file-icon ${file.module}`.trim(), html: icon(iconName, 15) }),
      h('div', { className: 'file-meta' },
        h('div', { className: 'file-name', text: file.name }),
        h('div', { className: 'file-sub', text: `${moduleLabel} · ${shortPath(file.path, 48)}` }),
      ),
      h('button', {
        className: 'icon-button',
        attrs: { 'aria-label': t('Show in folder'), 'data-tip': t('Show in folder') },
        html: icon('folder', 14),
        onClick: async () => {
          try { await api.files.reveal(file.path); } catch (err) { notify.error(t('File unavailable'), err.message); }
        },
      }),
    );
    list.append(row);
  });
  card.append(list);
  return card;
}

function buildRecentOperations(entries, navigate) {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('clock', 15) }), t('Recent operations')),
        h('p', { className: 'card-subtitle', text: t('A quick audit trail of what changed') }),
      ),
      h('button', { className: 'btn btn-ghost btn-sm', onClick: () => navigate('history') }, t('History')),
    ),
  );
  if (!entries.length) {
    card.append(emptyState({
      iconName: 'history',
      title: t('Nothing recorded yet'),
      text: t('Every conversion, icon replacement and protection run is logged locally.'),
    }));
    return card;
  }
  const timeline = h('div', { className: 'timeline' });
  entries.forEach((entry) => {
    timeline.append(h('div', { className: 'timeline-item' },
      h('span', { className: `timeline-dot ${entry.status}`.trim() }),
      h('div', { className: 'timeline-body' },
        h('div', { className: 'timeline-title', text: entry.title || entry.action }),
        h('div', { className: 'timeline-meta' },
          badge(entry.action, moduleBadge(entry.module)),
          h('span', { text: timeAgo(entry.createdAt) }),
          entry.durationMs ? h('span', { text: `${(entry.durationMs / 1000).toFixed(1)}s` }) : null,
        ),
      ),
    ));
  });
  card.append(timeline);
  return card;
}

function moduleBadge(module) {
  return module === 'ico' ? 'accent' : module === 'exe' ? 'info' : module === 'obfuscator' ? 'success' : 'neutral';
}

function buildModuleStatus(navigate) {
  const confuser = state.appInfo?.confuser;
  return h('section', { className: 'card' },
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('cpu', 15) }), t('Module status')),
        h('p', { className: 'card-subtitle', text: t('Everything runs inside the hardened desktop shell') }),
      ),
    ),
    h('div', { className: 'card-body' },
      h('div', { className: 'module-status-grid' },
        moduleStatus('image', t('ICO engine'), t('Canvas + custom encoder'), true, () => navigate('ico')),
        moduleStatus('window', t('PE resources'), t('resedit · ready'), true, () => navigate('exe')),
        moduleStatus('shield', 'ConfuserEx2', confuser?.found ? t('Detected on this system') : t('Not configured'), Boolean(confuser?.found), () => navigate('settings')),
      ),
      h('div', { className: 'divider' }),
      h('div', { className: 'row wrap' },
        h('span', { className: 'inline-note' },
          h('span', { html: icon('info', 12) }),
          t('Modifying signed executables invalidates their digital signature. Toolkit always warns before writing.'),
        ),
        h('span', { className: 'spacer' }),
        h('button', { className: 'btn btn-ghost btn-sm', onClick: () => navigate('about') }, t('Safety notes'), h('span', { html: icon('chevron-right', 13) })),
      ),
    ),
  );
}

function moduleStatus(iconName, title, subtitle, ok, onClick) {
  return h('button', {
    className: 'module-status',
    type: 'button',
    onClick,
    style: { textAlign: 'start' },
  },
  h('span', { className: `module-status-icon ${ok ? 'success' : 'warning'}`.trim(), html: icon(iconName, 14) }),
  h('span', { className: 'module-status-copy' },
    h('span', { className: 't', text: title }),
    h('span', { className: 's', text: subtitle }),
  ),
  );
}

async function openOutputFolder() {
  try {
    const settings = state.settings || await api.settings.get();
    await api.files.reveal(settings.outputDirectory);
  } catch (err) {
    notify.error(t('Could not open output folder'), err.message);
  }
}
