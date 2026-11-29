/**
 * About Toolkit.
 * Version, system details, safety notes, third-party attribution and
 * keyboard shortcuts. All links go through the main-process allowlist.
 */
import { api, errorMessage } from '../api.js';
import { icon } from '../icons.js';
import {
  h, pageHeader, badge, notify, openModal, iconButton, shortPath, formatDateTime,
} from '../ui.js';
import { state } from '../state.js';
import { t } from '../i18n.js';

const CREDITS = [
  {
    name: 'Electron',
    license: 'MIT',
    url: 'https://www.electronjs.org/',
    text: t('Desktop application shell, window management and secure IPC bridge.'),
    iconName: 'monitor',
  },
  {
    name: 'resedit',
    license: 'MIT',
    url: 'https://github.com/jet2jet/resedit-js',
    text: t('PE resource parsing and icon-group replacement for EXE and DLL files.'),
    iconName: 'window',
  },
  {
    name: 'javascript-obfuscator',
    license: 'BSD-2-Clause',
    url: 'https://github.com/javascript-obfuscator/javascript-obfuscator',
    text: t('Documented JavaScript obfuscation engine used by the Code Protection module.'),
    iconName: 'code',
  },
  {
    name: 'UTIF.js',
    license: 'MIT',
    url: 'https://github.com/photopea/UTIF.js',
    text: t('TIFF decoding in the main process for the image conversion pipeline.'),
    iconName: 'image',
  },
  {
    name: 'IconConverter',
    license: 'MIT',
    url: 'https://github.com/dboycht/IconConverter',
    text: t('Reference implementation for the EXE icon workflow, © 2026 dboycht. Toolkit rebuilds the approach with added validation, backups and signature checks.'),
    iconName: 'book-open',
  },
  {
    name: 'ConfuserEx2',
    license: 'GPL-3.0',
    url: 'https://github.com/mkaring/ConfuserEx',
    text: t('Optional, separately installed .NET protector. Toolkit does not bundle or redistribute it.'),
    iconName: 'cpu',
  },
];

const SHORTCUTS = [
  ['Ctrl + K', t('Quick actions')],
  ['Ctrl + 1', t('Dashboard')],
  ['Ctrl + 2', t('Image → ICO')],
  ['Ctrl + 3', t('EXE Icon Changer')],
  ['Ctrl + 4', t('Code Protection')],
  ['Ctrl + ,', t('Settings')],
  ['Ctrl + O', t('Add images')],
  ['Ctrl + Shift + O', t('Open executable')],
  ['Esc', t('Close dialog')],
  ['Tab', t('Move focus')],
];

export default {
  async mount(root, ctx) {
    const info = state.appInfo || await api.app.info();
    const page = h('div', { className: 'page' });
    root.append(page);

    page.append(pageHeader({
      eyebrow: 'Toolkit',
      title: t('About'),
      subtitle: t('A local-first developer utility for icons, Windows resources and protected builds.'),
      actions: [
        h('button', { className: 'btn btn-secondary', onClick: () => openDocs(info) }, h('span', { html: icon('book', 15) }), t('Documentation')),
        h('button', { className: 'btn btn-primary', onClick: () => showNotices(info) }, h('span', { html: icon('file', 16) }), t('Third-party notices')),
      ],
    }));

    page.append(buildHero(info, ctx));

    page.append(h('div', { className: 'about-grid' },
      buildPurpose(ctx),
      buildSafety(ctx),
    ));

    page.append(h('div', { className: 'about-grid' },
      buildCredits(info),
      h('div', { className: 'stack' },
        buildShortcuts(),
        buildSystem(info),
      ),
    ));

    page.append(h('p', {
      className: 'muted tiny',
      style: { textAlign: 'center', marginTop: '4px' },
      text: t('Toolkit processes everything on this computer. There is no telemetry, account or network upload.'),
    }));
  },
  unmount() {},
};

function buildHero(info, ctx) {
  return h('section', { className: 'about-hero' },
    h('div', { className: 'about-mark', html: icon('app', 46) }),
    h('div', { className: 'about-copy' },
      h('h1', { className: 'about-title' }, 'Toolkit ', h('span', { className: 'gradient-text', text: `v${info.version || '1.0.0'}` })),
      h('p', { className: 'about-tagline', text: t('Create production-ready Windows icons, rebrand executable resources safely, and protect release builds with documented, legitimate tooling.') }),
      h('div', { className: 'about-meta' },
        badge(`Electron ${info.electron || '—'}`, 'info'),
        badge(`Chromium ${info.chrome || '—'}`, 'neutral'),
        badge(t('MIT licensed'), 'accent'),
        badge(t('Local only'), 'success', true),
      ),
      h('div', { className: 'hero-actions', style: { marginTop: '12px' } },
        h('button', { className: 'btn btn-primary', onClick: () => ctx.navigate('dashboard') }, t('Open dashboard'), h('span', { html: icon('arrow-right', 15) })),
        h('button', { className: 'btn btn-secondary', onClick: () => openDocs(info) }, h('span', { html: icon('book-open', 15) }), t('Read the docs')),
      ),
    ),
  );
}

function buildPurpose(ctx) {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('sparkles', 15) }), t('What Toolkit does')),
        h('p', { className: 'card-subtitle', text: t('Three focused modules, one hardened desktop shell') }),
      ),
    ),
  );

  const items = [
    { iconName: 'image', title: t('Image → ICO'), text: t('Crop, fit and render artwork at multiple resolutions, then export a standards-compliant ICO or PNG previews.'), action: () => ctx.navigate('ico') },
    { iconName: 'window', title: t('EXE Icon Changer'), text: t('Inspect and extract icon groups from PE files, and replace them in a copy or in place with a backup.'), action: () => ctx.navigate('exe') },
    { iconName: 'shield', title: t('Code Protection'), text: t('Obfuscate JavaScript builds, or generate and run a ConfuserEx2 configuration for compiled .NET assemblies.'), action: () => ctx.navigate('obfuscator') },
  ];

  card.append(h('div', { className: 'card-body stack', style: { gap: '9px' } },
    ...items.map((item) => h('button', {
      className: 'row-top',
      style: {
        width: '100%', textAlign: 'start', padding: '10px', borderRadius: '9px',
        border: '1px solid var(--border-subtle)', background: 'rgba(255,255,255,0.015)', cursor: 'pointer',
      },
      onClick: item.action,
    },
    h('span', { className: 'stat-icon', html: icon(item.iconName, 15) }),
    h('span', { className: 'flex-1' },
      h('span', { className: 'strong small', text: item.title, style: { display: 'block' } }),
      h('span', { className: 'muted tiny', text: item.text }),
    ),
    h('span', { className: 'muted', html: icon('chevron-right', 14) }),
    )),
  ));
  return card;
}

function buildSafety(ctx) {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('shield-check', 15) }), t('Safety and limitations')),
        h('p', { className: 'card-subtitle', text: t('What Toolkit guarantees, and what it cannot promise') }),
      ),
    ),
  );

  const items = [
    { tone: 'success', iconName: 'check-circle', text: t('Source files are never modified by the protection module. Output always goes to a separate folder.') },
    { tone: 'success', iconName: 'check-circle', text: t('In-place executable edits create a timestamped backup next to the original first.') },
    { tone: 'success', iconName: 'check-circle', text: t('Writing to a signed executable invalidates its Authenticode signature. Toolkit warns before writing.') },
    { tone: 'warning', iconName: 'warning', text: t('Obfuscation raises the cost of reverse engineering; it is not encryption and cannot make code unbreakable.') },
    { tone: 'warning', iconName: 'warning', text: t('Obfuscated JavaScript can be slower or larger, and reflection-heavy code may need exclusions. Always test the build.') },
    { tone: 'warning', iconName: 'warning', text: t('ConfuserEx2 is GPL-3.0 software installed separately. Toolkit generates a configuration and runs it only when configured.') },
    { tone: 'info', iconName: 'info', text: t('Toolkit contains no stealth, evasion, persistence or anti-analysis features, and no telemetry.') },
  ];

  card.append(h('div', { className: 'card-body stack', style: { gap: '7px' } },
    ...items.map((item) => h('div', { className: `alert ${item.tone}`.trim(), style: { padding: '9px 10px' } },
      h('span', { html: icon(item.iconName, 15) }),
      h('div', { className: 'flex-1' }, h('div', { className: 'alert-body', text: item.text })),
    )),
    h('button', {
      className: 'btn btn-ghost btn-sm',
      onClick: () => ctx.navigate('obfuscator'),
    }, t('Review protection limitations'), h('span', { html: icon('arrow-right', 13) })),
  ));
  return card;
}

function buildCredits(info) {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('package', 15) }), t('Credits and licenses')),
        h('p', { className: 'card-subtitle', text: t('Toolkit is built on open-source work') }),
      ),
      h('button', { className: 'btn btn-ghost btn-sm', onClick: () => showNotices(info) }, t('Notices')),
    ),
  );

  const list = h('div', { className: 'credit-list' });
  CREDITS.forEach((credit) => {
    list.append(h('div', { className: 'credit-item' },
      h('span', { className: 'credit-icon', html: icon(credit.iconName, 13) }),
      h('div', { className: 'flex-1' },
        h('div', { className: 'row', style: { gap: '6px' } },
          h('span', { className: 'credit-title', text: credit.name }),
          badge(credit.license, 'neutral'),
          h('button', {
            className: 'icon-button subtle',
            attrs: { 'aria-label': t('Open {name} website', { name: credit.name }), 'data-tip': t('Open project page') },
            html: icon('arrow-up-right', 12),
            onClick: () => api.app.openExternal(credit.url).catch((err) => notify.error(t('Could not open link'), errorMessage(err))),
          }),
        ),
        h('div', { className: 'credit-desc', text: credit.text }),
      ),
    ));
  });

  card.append(list);
  return card;
}

function buildShortcuts() {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('command', 15) }), t('Keyboard shortcuts')),
        h('p', { className: 'card-subtitle', text: t('Move quickly without leaving the keyboard') }),
      ),
    ),
  );
  const grid = h('div', { className: 'shortcut-grid', style: { padding: '10px 18px 16px' } });
  SHORTCUTS.forEach(([keys, label]) => {
    grid.append(h('div', { className: 'kbd-row' },
      h('span', { className: 'muted small', text: label }),
      h('kbd', { text: keys }),
    ));
  });
  card.append(grid);
  return card;
}

function buildSystem(info) {
  const card = h('section', { className: 'card' });
  card.append(
    h('div', { className: 'card-header' },
      h('div', {},
        h('h2', { className: 'card-title' }, h('span', { html: icon('cpu', 15) }), t('System information')),
        h('p', { className: 'card-subtitle', text: t('Useful when reporting a problem') }),
      ),
      iconButton('copy', t('Copy system information'), () => copySystemInfo(info)),
    ),
  );

  const rows = [
    [t('Version'), info.version || '—'],
    ['Electron', info.electron || '—'],
    ['Chromium', info.chrome || '—'],
    ['Node.js', info.node || '—'],
    [t('Platform'), `${info.platform || '—'} · ${info.arch || '—'}`],
    ['ConfuserEx2', info.confuser?.found ? t('Detected') : t('Not configured')],
  ];

  card.append(h('div', { className: 'card-body stack', style: { gap: '0' } },
    ...rows.map(([key, value]) => h('div', { className: 'kv' },
      h('span', { className: 'k', text: key }),
      h('span', { className: 'v mono', text: value }),
    )),
    h('div', { className: 'row', style: { gap: '6px', marginTop: '10px' } },
      h('button', {
        className: 'btn btn-secondary btn-sm',
        onClick: () => api.files.reveal(info.userData).catch((err) => notify.error(t('Could not open data folder'), errorMessage(err))),
      }, h('span', { html: icon('folder', 14) }), t('Data folder')),
      h('button', {
        className: 'btn btn-ghost btn-sm',
        onClick: () => api.files.reveal(info.logPath).catch((err) => notify.error(t('Could not open log file'), errorMessage(err))),
      }, h('span', { html: icon('file', 14) }), t('Log file')),
    ),
  ));
  return card;
}

async function openDocs(info) {
  const target = info.docsPath || info.readmePath;
  if (!target) {
    notify.info(t('Documentation is packaged with the app'), t('Look for the docs folder next to the application files.'));
    return;
  }
  try {
    await api.files.reveal(target);
  } catch (err) {
    notify.error(t('Could not open documentation'), errorMessage(err));
  }
}

function showNotices(info) {
  const body = h('div', { className: 'stack' });
  body.append(h('p', { className: 'muted small', text: t('Toolkit is distributed under the MIT license. The following components keep their own licenses and copyrights.') }));

  CREDITS.forEach((credit) => {
    body.append(h('div', {
      style: {
        padding: '10px 12px', borderRadius: '9px',
        border: '1px solid var(--border-subtle)', background: 'rgba(255,255,255,0.015)',
      },
    },
    h('div', { className: 'row', style: { gap: '7px' } },
      h('span', { className: 'strong small', text: credit.name }),
      badge(credit.license, 'neutral'),
      h('span', { className: 'spacer' }),
      h('button', {
        className: 'btn btn-ghost btn-sm',
        onClick: () => api.app.openExternal(credit.url).catch((err) => notify.error(t('Could not open link'), errorMessage(err))),
      }, t('Project page'), h('span', { html: icon('arrow-up-right', 12) })),
    ),
    h('p', { className: 'muted tiny', style: { marginTop: '4px' }, text: credit.text }),
    ));
  });

  body.append(h('div', { className: 'alert info' },
    h('span', { html: icon('info', 15) }),
    h('div', { className: 'flex-1' },
      h('div', { className: 'alert-body', text: t('The complete license texts are in THIRD_PARTY_NOTICES.md and the LICENSE file shipped with Toolkit.') }),
    ),
  ));

  const dialog = openModal({
    title: t('Third-party notices'),
    subtitle: t('Open-source components and their licenses'),
    iconName: 'package',
    width: 'wide',
    body,
    footer: [
      info.noticesPath ? h('button', {
        className: 'btn btn-secondary',
        onClick: () => api.files.reveal(info.noticesPath).catch((err) => notify.error(t('Could not open notices'), errorMessage(err))),
      }, h('span', { html: icon('file', 14) }), t('Open notices file')) : null,
      h('button', { className: 'btn btn-primary', text: t('Close'), onClick: () => dialog.close() }),
    ],
  });
}

async function copySystemInfo(info) {
  const text = [
    `Toolkit ${info.version || ''}`,
    `Electron ${info.electron || ''}`,
    `Chromium ${info.chrome || ''}`,
    `Node ${info.node || ''}`,
    t('Platform {platform} {arch}', { platform: info.platform || '', arch: info.arch || '' }),
    `ConfuserEx2 ${info.confuser?.found ? info.confuser.path : t('not configured')}`,
    t('Generated {date}', { date: formatDateTime(new Date().toISOString()) }),
  ].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    notify.success(t('System information copied'));
  } catch {
    notify.error(t('Could not copy system information'), t('Clipboard access was denied.'));
  }
}
