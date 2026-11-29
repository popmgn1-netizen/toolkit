/**
 * Shared renderer state, theme, language application and a tiny event bus.
 */
import { api } from './api.js';
import { formatNumber } from './ui.js';
import { setLanguage, t } from './i18n.js';

export const THEMES = [
  { id: 'graphite', name: 'Graphite', description: 'Neutral charcoal with cyan accents', swatch: ['#0b1118', '#22d3ee'] },
  { id: 'midnight', name: 'Midnight', description: 'Deep navy, high contrast', swatch: ['#05070d', '#38bdf8'] },
  { id: 'slate', name: 'Slate', description: 'Soft blue-grey surfaces', swatch: ['#10161d', '#5eead4'] },
];

const TITLEBAR_COLORS = { graphite: '#0b1118', midnight: '#070b12', slate: '#11161d' };

export const state = {
  settings: null,
  appInfo: null,
  route: 'dashboard',
  historyStats: null,
  lastOperation: null,
};

const listeners = new Map();

export function on(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => listeners.get(event)?.delete(handler);
}

export function emit(event, payload) {
  for (const handler of listeners.get(event) || []) {
    try { handler(payload); } catch (err) { console.error(`Event handler failed (${event})`, err); }
  }
}

export async function bootstrapState() {
  const [settings, appInfo] = await Promise.all([api.settings.get(), api.app.info()]);
  state.settings = settings;
  state.appInfo = appInfo;
  applyTheme(settings.theme, false);
  setLanguage(settings.language, { emit: false });
  document.documentElement.dataset.motion = settings.reducerMotion ? 'reduced' : 'full';
  updateChrome();
  return { settings, appInfo };
}

export function updateChrome() {
  const version = document.getElementById('app-version');
  if (version && state.appInfo) version.textContent = `v${state.appInfo.version}`;
  const engine = document.getElementById('status-engine');
  if (engine && state.appInfo) engine.textContent = `Electron ${state.appInfo.electron}`;
}

export function applyTheme(theme, notifyMain = true) {
  const next = THEMES.some((t) => t.id === theme) ? theme : 'graphite';
  document.documentElement.dataset.theme = next;
  if (state.settings) state.settings.theme = next;
  if (notifyMain) api.app.setTheme(next, TITLEBAR_COLORS[next] || TITLEBAR_COLORS.graphite).catch(() => {});
}

export async function updateSettings(patch, { silent = false } = {}) {
  const previous = state.settings || {};
  const settings = await api.settings.update(patch);
  state.settings = settings;
  if (settings.theme !== previous.theme) applyTheme(settings.theme);
  if (settings.language !== previous.language) setLanguage(settings.language);
  emit('settings-changed', settings);
  return settings;
}

export function setStatus(text, detail = null, tone = 'cyan') {
  const textEl = document.getElementById('status-text');
  if (textEl) textEl.textContent = text;
  if (detail !== null) {
    const detailEl = document.getElementById('status-detail');
    if (detailEl) detailEl.textContent = detail;
  }
  const chip = document.getElementById('titlebar-status');
  if (chip) {
    const label = chip.querySelector('span:last-child');
    if (label) label.textContent = text;
    const dot = chip.querySelector('.status-dot');
    if (dot) dot.className = `status-dot ${tone === 'cyan' ? '' : tone}`.trim();
  }
}

export async function refreshHistoryStats() {
  try {
    state.historyStats = await api.history.stats();
    emit('history-changed', state.historyStats);
    return state.historyStats;
  } catch {
    return null;
  }
}

export function historySummary(stats) {
  if (!stats) return t('No operations yet');
  return t('{count} operations recorded', { count: formatNumber(stats.total) });
}
