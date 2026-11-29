/**
 * Application bootstrap and hash router.
 */
import { api } from './api.js';
import { hydrateIcons, icon } from './icons.js';
import {
  h, clear, toast, notify, openModal, iconSpan, installGlobalDropGuard, emptyState,
} from './ui.js';
import {
  bootstrapState, state, emit, setStatus, refreshHistoryStats, updateChrome,
} from './state.js';
import { t, onLanguageChange } from './i18n.js';

// Titles are English keys; they are translated when rendered so a language
// change can be applied without reloading the application.
const ROUTES = [
  { id: 'dashboard', title: 'Dashboard', eyebrow: 'Overview', load: () => import('./views/dashboard.js') },
  { id: 'ico', title: 'Image → ICO', eyebrow: 'Assets', load: () => import('./views/ico.js') },
  { id: 'exe', title: 'EXE Icon Changer', eyebrow: 'Windows resources', load: () => import('./views/exe.js') },
  { id: 'obfuscator', title: 'Code Protection', eyebrow: 'Build pipeline', load: () => import('./views/obfuscator.js') },
  { id: 'history', title: 'History', eyebrow: 'Library', load: () => import('./views/history.js') },
  { id: 'settings', title: 'Settings', eyebrow: 'Preferences', load: () => import('./views/settings.js') },
  { id: 'about', title: 'About', eyebrow: 'Toolkit', load: () => import('./views/about.js') },
];

let currentView = null;
let currentRoute = null;
let booted = false;
const diagnostics = { booted: false, route: 'dashboard', errors: [] };
window.__toolkitDiagnostics = diagnostics;

start();

async function start() {
  hydrateIcons();
  installGlobalDropGuard();
  wireWindowEvents();

  onLanguageChange(() => {
    if (!booted) return;
    updateChrome();
    navigate(state.route, { replace: true });
  });

  try {
    const { settings } = await bootstrapState();
    refreshHistoryStats();
    applyInitialRoute(settings);
    booted = true;
    diagnostics.booted = true;
    window.__toolkitReady = true;
    setStatus(t('Ready'), t('All processing runs locally'));
  } catch (err) {
    renderFatal(err);
  }
}

function applyInitialRoute(settings) {
  const hashRoute = location.hash.replace(/^#\/?/, '').split('?')[0];
  const route = ROUTES.some((r) => r.id === hashRoute) ? hashRoute : (settings.startupPage || 'dashboard');
  navigate(route, { replace: true });
}

function findRoute(id) {
  return ROUTES.find((route) => route.id === id) || ROUTES[0];
}

export async function navigate(routeId, { replace = false, action = null } = {}) {
  const route = findRoute(routeId);
  if (currentView && typeof currentView.unmount === 'function') {
    try { currentView.unmount(); } catch (err) { console.error('View unmount failed', err); }
  }
  currentView = null;
  currentRoute = route;
  state.route = route.id;
  diagnostics.route = route.id;

  if (replace) {
    history.replaceState(null, '', `#/${route.id}`);
  } else if (location.hash !== `#/${route.id}`) {
    location.hash = `#/${route.id}`;
  }

  document.querySelectorAll('.nav-item').forEach((item) => {
    const active = item.dataset.route === route.id;
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  });

  const title = t(route.title);
  const titlebar = document.getElementById('titlebar-title');
  if (titlebar) titlebar.textContent = title;
  const breadcrumbs = document.getElementById('breadcrumbs');
  if (breadcrumbs) {
    clear(breadcrumbs);
    breadcrumbs.append(h('span', { text: 'Toolkit' }), h('span', { text: title }));
  }
  document.title = `${title} — Toolkit`;
  setStatus(t('Ready · {page}', { page: title }), t('All processing runs locally'));

  const root = document.getElementById('view-root');
  if (!root) return;
  clear(root);
  const host = h('div', { className: 'page-host' });
  root.append(host);

  try {
    const module = await route.load();
    const view = module.default || module;
    currentView = view;
    await view.mount(host, { navigate, route });
    if (action) setTimeout(() => emit('quick-action', action), 60);
    root.scrollTop = 0;
    hydrateIcons(host);
  } catch (err) {
    console.error(`Failed to render view ${route.id}`, err);
    diagnostics.errors.push(String(err?.stack || err?.message || err));
    clear(host);
    host.append(h('div', { className: 'page' },
      emptyState({
        iconName: 'alert',
        title: t('This module could not be loaded'),
        text: err?.message || t('An unexpected error occurred while opening this view.'),
        actions: [
          h('button', { className: 'btn btn-primary', text: t('Back to dashboard'), onClick: () => navigate('dashboard') }),
          h('button', { className: 'btn btn-secondary', text: t('Reload application'), onClick: () => location.reload() }),
        ],
      }),
    ));
  }
}

function wireWindowEvents() {
  window.addEventListener('hashchange', () => {
    if (!booted) return;
    const id = location.hash.replace(/^#\/?/, '').split('?')[0];
    if (id && id !== currentRoute?.id) navigate(id, { replace: true });
  });

  window.addEventListener('keydown', (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (!mod) return;
    const key = event.key.toLowerCase();
    const map = { '1': 'dashboard', '2': 'ico', '3': 'exe', '4': 'obfuscator' };
    if (map[key] && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      navigate(map[key]);
      return;
    }
    if (key === ',') {
      event.preventDefault();
      navigate('settings');
      return;
    }
    if (key === 'k') {
      event.preventDefault();
      openCommandPalette();
    }
  });

  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-external]');
    if (link) {
      event.preventDefault();
      api.app.openExternal(link.dataset.external).catch((err) => notify.error(t('Could not open link'), err.message));
    }
  });

  const paletteBtn = document.getElementById('open-palette-btn');
  const paletteBtn2 = document.getElementById('open-command-palette');
  paletteBtn?.addEventListener('click', openCommandPalette);
  paletteBtn2?.addEventListener('click', openCommandPalette);

  api.events.onMenu((payload) => {
    const action = payload?.action;
    if (!action) return;
    if (action.startsWith('navigate-')) {
      navigate(action.replace('navigate-', ''));
    } else if (action === 'open-images') {
      navigate('ico', { action: 'add-images' });
    } else if (action === 'open-executable') {
      navigate('exe', { action: 'open-executable' });
    }
  });

  window.addEventListener('error', (event) => {
    diagnostics.errors.push(String(event.message || 'Script error'));
  });
  window.addEventListener('unhandledrejection', (event) => {
    diagnostics.errors.push(String(event.reason?.message || event.reason || 'Unhandled rejection'));
  });
}

function openCommandPalette() {
  const input = h('input', {
    className: 'input command-input',
    attrs: { placeholder: t('Search modules and actions…'), 'aria-label': t('Search commands'), autocomplete: 'off' },
  });
  const list = h('div', { className: 'command-list' });

  const commands = [
    ...ROUTES.map((route) => ({
      label: t(route.title),
      hint: t(route.eyebrow),
      iconName: route.id === 'dashboard' ? 'dashboard' : route.id === 'ico' ? 'image' : route.id === 'exe' ? 'window' : route.id === 'obfuscator' ? 'shield' : route.id === 'history' ? 'history' : route.id === 'settings' ? 'settings' : 'info',
      run: () => navigate(route.id),
    })),
    { label: t('Add images to ICO converter'), hint: t('Action'), iconName: 'upload', run: () => navigate('ico', { action: 'add-images' }) },
    { label: t('Open executable for icon editing'), hint: t('Action'), iconName: 'window', run: () => navigate('exe', { action: 'open-executable' }) },
    { label: t('Choose a project to protect'), hint: t('Action'), iconName: 'shield', run: () => navigate('obfuscator', { action: 'open-project' }) },
    { label: t('Open output folder'), hint: t('Action'), iconName: 'folder', run: () => openOutputFolder() },
    { label: t('Clear operation history'), hint: t('Action'), iconName: 'trash', run: () => navigate('history', { action: 'clear-history' }) },
    { label: t('Settings'), hint: t('Preferences'), iconName: 'settings', run: () => navigate('settings') },
    { label: t('About Toolkit'), hint: t('Information'), iconName: 'info', run: () => navigate('about') },
  ];

  let filtered = commands;
  let selected = 0;

  const render = () => {
    clear(list);
    if (!filtered.length) {
      list.append(h('div', { className: 'command-empty', text: t('No matching commands') }));
      return;
    }
    filtered.forEach((cmd, index) => {
      const item = h('button', {
        className: `command-item ${index === selected ? 'selected' : ''}`.trim(),
        onClick: () => { dialog.close(); cmd.run(); },
        onMouseEnter: () => { selected = index; render(); },
      },
      iconSpan(cmd.iconName, 15),
      h('span', { className: 'command-label', text: cmd.label }),
      h('span', { className: 'command-hint', text: cmd.hint }),
      index === selected ? h('kbd', { text: '↵' }) : null,
      );
      list.append(item);
    });
  };

  const runSelected = () => {
    const cmd = filtered[selected];
    if (!cmd) return;
    dialog.close();
    cmd.run();
  };

  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    filtered = commands.filter((cmd) => `${cmd.label} ${cmd.hint}`.toLowerCase().includes(q));
    selected = 0;
    render();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      selected = Math.min(filtered.length - 1, selected + 1);
      render();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      selected = Math.max(0, selected - 1);
      render();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runSelected();
    }
  });

  render();
  const dialog = openModal({
    title: t('Quick actions'),
    subtitle: t('Jump to a module or start a task without leaving the keyboard.'),
    iconName: 'command',
    width: 'wide',
    body: h('div', { className: 'command-palette' }, input, list),
    footer: [h('div', { className: 'command-footer' },
      h('span', {}, h('kbd', { text: '↑↓' }), t(' navigate')),
      h('span', {}, h('kbd', { text: '↵' }), t(' select')),
      h('span', {}, h('kbd', { text: 'esc' }), t(' close')),
    )],
  });
  setTimeout(() => input.focus(), 40);
}

async function openOutputFolder() {
  try {
    const settings = state.settings || await api.settings.get();
    await api.files.reveal(settings.outputDirectory);
  } catch (err) {
    notify.error(t('Output folder unavailable'), err.message);
  }
}

function renderFatal(err) {
  console.error(err);
  const root = document.getElementById('view-root');
  if (!root) return;
  clear(root);
  root.append(h('div', { className: 'page' },
    h('div', { className: 'card fatal-card' },
      h('div', { className: 'card-body stack' },
        h('span', { className: 'empty-icon', html: icon('alert', 22) }),
        h('h1', { className: 'page-title', text: t('Toolkit could not start') }),
        h('p', { className: 'muted', text: err?.message || t('The desktop bridge did not respond.') }),
        h('p', { className: 'muted small', text: t('Close Toolkit and start it again. If the problem persists, check the log file in the application data folder.') }),
        h('div', { className: 'row' },
          h('button', { className: 'btn btn-primary', text: t('Retry'), onClick: () => location.reload() }),
        ),
      ),
    ),
  ));
  setStatus(t('Startup failed'), t('Check the application log'), 'warn');
}
