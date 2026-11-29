/**
 * UI primitives: DOM builder, toasts, modal dialogs, progress, formatting.
 * All user-provided text is inserted with textContent (never innerHTML).
 */
import { icon, iconElement } from './icons.js';
import { t, currentLanguage } from './i18n.js';

/* --------------------------------------------------------------------- DOM */

export function h(tag, props = null, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'className' || key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key === 'html') el.innerHTML = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === 'value') el.value = value;
      else if (key === 'checked' || key === 'disabled' || key === 'selected' || key === 'multiple' || key === 'readOnly') {
        el[key] = Boolean(value);
      } else if (key === 'attrs' && typeof value === 'object') {
        for (const [a, v] of Object.entries(value)) {
          if (v !== false && v !== null && v !== undefined) el.setAttribute(a, String(v));
        }
      } else if (key === 'ref' && typeof value === 'function') value(el);
      else if (key in el) {
        try { el[key] = value; } catch { el.setAttribute(key, String(value)); }
      } else {
        el.setAttribute(key === 'htmlFor' ? 'for' : key, String(value));
      }
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function iconSpan(name, size = 16, className = '') {
  const span = h('span', { className: `icon-slot ${className}`.trim() });
  span.innerHTML = icon(name, size);
  return span;
}

/* ------------------------------------------------------------------ format */

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function numberLocale() {
  return currentLanguage() === 'ar' ? 'ar-EG' : 'en-US';
}

export function formatNumber(value) {
  return Number(value || 0).toLocaleString(numberLocale());
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(numberLocale(), {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export function timeAgo(iso) {
  if (!iso) return t('Never');
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 45) return t('Just now');
  if (seconds < 90) return t('1 min ago');
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('{count} min ago', { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('{count} hr ago', { count: hours });
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? t('{count} day ago', { count: days }) : t('{count} days ago', { count: days });
  if (days < 30) return t('{count} wk ago', { count: Math.round(days / 7) });
  return formatDateTime(iso);
}

export function humanDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  if (ms < 1000) return t('{count} ms', { count: Math.round(ms) });
  if (ms < 60_000) return t('{seconds} s', { seconds: (ms / 1000).toFixed(1) });
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return t('{minutes} min {seconds}s', { minutes, seconds });
}

export function basename(filePath = '') {
  const parts = String(filePath).split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function dirname(filePath = '') {
  const normalized = String(filePath).replace(/[\\/]+$/, '');
  const index = Math.max(normalized.lastIndexOf('\\'), normalized.lastIndexOf('/'));
  return index <= 0 ? '' : normalized.slice(0, index);
}

export function extname(filePath = '') {
  const base = basename(filePath);
  const index = base.lastIndexOf('.');
  return index <= 0 ? '' : base.slice(index).toLowerCase();
}

export function stripExt(filePath = '') {
  const base = basename(filePath);
  const index = base.lastIndexOf('.');
  return index <= 0 ? base : base.slice(0, index);
}

export function joinPath(...parts) {
  return parts
    .filter((p) => typeof p === 'string' && p.length)
    .map((part, index) => {
      let value = part;
      if (index > 0) value = value.replace(/^[\\/]+/, '');
      if (index < parts.length - 1) value = value.replace(/[\\/]+$/, '');
      return value;
    })
    .join('\\');
}

export function shortPath(filePath, max = 52) {
  const text = String(filePath || '');
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) * 0.55);
  const tail = Math.floor((max - 1) * 0.45);
  return `${text.slice(0, head)}…${text.slice(-tail)}`;
}

export function debounce(fn, wait = 180) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export async function copyText(text) {
  const value = String(text ?? '');
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/* -------------------------------------------------------------------- toast */

let toastCounter = 0;

export function toast(titleOrOptions, message = '', type = 'info') {
  const host = document.getElementById('toast-host');
  if (!host) return () => {};
  const options = typeof titleOrOptions === 'object' && titleOrOptions
    ? titleOrOptions
    : { title: titleOrOptions, message, type };
  const tone = options.type || 'info';
  const title = options.title || 'Toolkit';
  const details = options.message || '';
  const duration = Number.isFinite(options.duration) ? options.duration : (tone === 'error' ? 7500 : 4600);
  const id = `toast-${++toastCounter}`;

  const iconName = {
    success: 'check-circle',
    error: 'x-circle',
    warning: 'warning',
    info: 'info',
  }[tone] || 'info';

  const close = () => {
    const node = document.getElementById(id);
    if (!node) return;
    node.classList.add('removing');
    setTimeout(() => node.remove(), 190);
  };

  const node = h('div', { className: `toast ${tone}`, id, attrs: { role: tone === 'error' ? 'alert' : 'status' } },
    h('span', { className: 'toast-icon', html: icon(iconName, 16) }),
    h('div', { className: 'toast-content' },
      h('div', { className: 'toast-title', text: title }),
      details ? h('div', { className: 'toast-message', text: details }) : null,
    ),
    h('button', { className: 'toast-close', attrs: { 'aria-label': t('Dismiss notification') }, onClick: close, html: icon('x', 12) }),
  );

  host.append(node);
  const existing = host.querySelectorAll('.toast');
  if (existing.length > 4) existing[0].remove();
  if (duration > 0) setTimeout(close, duration);
  return close;
}

export const notify = {
  success: (title, message) => toast({ title, message, type: 'success' }),
  error: (title, message) => toast({ title, message, type: 'error', duration: 8000 }),
  warning: (title, message) => toast({ title, message, type: 'warning', duration: 6500 }),
  info: (title, message) => toast({ title, message, type: 'info' }),
};

/* -------------------------------------------------------------------- modal */

export function openModal({
  title,
  subtitle = '',
  iconName = 'info',
  iconTone = '',
  body = null,
  footer = null,
  width = '',
  dismissible = true,
  onClose = null,
} = {}) {
  const root = document.getElementById('modal-root');
  if (!root) return { close: () => {}, el: null };
  const previousFocus = document.activeElement;

  const close = () => {
    if (!root.firstElementChild) return;
    clear(root);
    document.removeEventListener('keydown', onKeyDown, true);
    if (previousFocus && typeof previousFocus.focus === 'function') {
      try { previousFocus.focus(); } catch {}
    }
    if (onClose) onClose();
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape' && dismissible) {
      event.preventDefault();
      close();
    }
    if (event.key === 'Tab') {
      const focusables = root.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])');
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };

  const backdrop = h('div', {
    className: 'modal-backdrop',
    onMouseDown: (event) => {
      if (event.target === backdrop && dismissible) close();
    },
  },
  h('div', { className: `modal ${width}`.trim(), attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': title } },
    h('div', { className: 'modal-header' },
      h('span', { className: `modal-header-icon ${iconTone}`.trim(), html: icon(iconName, 18) }),
      h('div', { className: 'modal-heading' },
        h('h2', { className: 'modal-title', text: title }),
        subtitle ? h('p', { className: 'modal-subtitle', text: subtitle }) : null,
      ),
      dismissible
        ? h('button', { className: 'modal-close', attrs: { 'aria-label': t('Close dialog') }, onClick: close, html: icon('x', 14) })
        : null,
    ),
    h('div', { className: 'modal-body' }, body),
    footer ? h('div', { className: 'modal-footer' }, footer) : null,
  ));

  clear(root);
  root.append(backdrop);
  document.addEventListener('keydown', onKeyDown, true);
  setTimeout(() => {
    const focusTarget = root.querySelector('.modal-footer .btn-primary, .modal-footer .btn-danger, .modal-footer .btn-secondary, .modal-close');
    focusTarget?.focus();
  }, 30);

  return { close, el: backdrop };
}

/**
 * Confirmation dialog. Resolves `{ confirmed, checked }`.
 * `requireCheckbox` disables the confirm button until checked.
 */
export function confirmDialog({
  title,
  message,
  confirmLabel = '',
  cancelLabel = '',
  tone = 'primary',
  iconName = 'alert',
  iconTone = 'warning',
  checkboxLabel = '',
  requireCheckbox = false,
  details = null,
} = {}) {
  const confirmText = confirmLabel || t('Continue');
  const cancelText = cancelLabel || t('Cancel');
  return new Promise((resolve) => {
    let settled = false;
    const finish = (confirmed, checked) => {
      if (settled) return;
      settled = true;
      dialog.close();
      resolve({ confirmed, checked });
    };
    const body = h('div', { className: 'stack' },
      h('p', { text: message }),
      details,
      checkboxLabel ? h('label', { className: 'modal-check' },
        h('input', { type: 'checkbox', id: 'modal-confirm-check' }),
        h('span', { text: checkboxLabel }),
      ) : null,
    );
    const confirmBtn = h('button', {
      className: `btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`,
      disabled: requireCheckbox,
      onClick: () => {
        const checked = Boolean(body.querySelector('#modal-confirm-check')?.checked);
        finish(true, checked);
      },
    }, confirmText);
    if (requireCheckbox) {
      body.querySelector('#modal-confirm-check')?.addEventListener('change', (event) => {
        confirmBtn.disabled = !event.target.checked;
      });
    }
    const dialog = openModal({
      title,
      iconName,
      iconTone,
      body,
      footer: [
        h('button', { className: 'btn btn-ghost', text: cancelText, onClick: () => finish(false, false) }),
        confirmBtn,
      ],
      onClose: () => finish(false, false),
    });
  });
}

export function alertDialog({ title, message, body = null, iconName = 'info', iconTone = '' } = {}) {
  return new Promise((resolve) => {
    const dialog = openModal({
      title,
      iconName,
      iconTone,
      body: body || h('p', { text: message }),
      footer: [h('button', { className: 'btn btn-primary', text: t('Close'), onClick: () => { dialog.close(); resolve(); } })],
      onClose: () => resolve(),
    });
  });
}

/* ----------------------------------------------------------------- progress */

let progressTimer = null;

export const progress = {
  start(label = 'Working…', detail = '') {
    if (progressTimer) clearTimeout(progressTimer);
    const host = document.getElementById('progress-host');
    if (!host) return;
    host.classList.add('active');
    host.classList.remove('indeterminate');
    host.setAttribute('aria-hidden', 'false');
    this.setLabel(label);
    this.setDetail(detail);
    this.setPercent(null);
  },
  setLabel(label) {
    const el = document.getElementById('progress-label');
    if (el) el.textContent = label;
  },
  setDetail(detail) {
    const el = document.getElementById('progress-detail');
    if (el) el.textContent = detail || '';
  },
  setPercent(percent) {
    const host = document.getElementById('progress-host');
    const fill = document.getElementById('progress-fill');
    const text = document.getElementById('progress-percent');
    if (!host || !fill) return;
    if (percent === null || percent === undefined || Number.isNaN(percent)) {
      host.classList.add('indeterminate');
      if (text) text.textContent = '';
      return;
    }
    host.classList.remove('indeterminate');
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    fill.style.width = `${value}%`;
    if (text) text.textContent = `${value}%`;
  },
  update(percent, detail, label) {
    if (label) this.setLabel(label);
    if (detail !== undefined) this.setDetail(detail);
    this.setPercent(percent);
  },
  done(detail = '') {
    this.setPercent(100);
    this.setDetail(detail);
    progressTimer = setTimeout(() => this.hide(), 1100);
  },
  fail(detail = '') {
    this.setDetail(detail);
    progressTimer = setTimeout(() => this.hide(), 2200);
  },
  hide() {
    const host = document.getElementById('progress-host');
    if (!host) return;
    host.classList.remove('active');
    host.setAttribute('aria-hidden', 'true');
    progressTimer = setTimeout(() => this.setPercent(0), 250);
  },
};

/* --------------------------------------------------------------- components */

export function badge(text, variant = '', withDot = false) {
  return h('span', { className: `badge ${variant}`.trim() },
    withDot ? h('span', { className: 'dot' }) : null,
    h('span', { text }),
  );
}

export function pageHeader({ eyebrow = '', title, subtitle = '', actions = [] }) {
  const actionList = Array.isArray(actions) ? actions.filter(Boolean) : [];
  return h('div', { className: 'page-head' },
    h('div', { className: 'page-head-copy' },
      eyebrow ? h('span', { className: 'eyebrow', text: eyebrow }) : null,
      h('h1', { className: 'page-title', text: title }),
      subtitle ? h('p', { className: 'page-subtitle', text: subtitle }) : null,
    ),
    actionList.length ? h('div', { className: 'page-actions' }, actionList) : null,
  );
}

export function emptyState({ iconName = 'package', title, text, actions = [] }) {
  const actionList = Array.isArray(actions) ? actions.filter(Boolean) : [];
  return h('div', { className: 'empty-state' },
    h('span', { className: 'empty-icon', html: icon(iconName, 22) }),
    h('div', { className: 'empty-title', text: title }),
    text ? h('p', { className: 'empty-text', text }) : null,
    actionList.length ? h('div', { className: 'empty-actions' }, actionList) : null,
  );
}

export function alertBox({ tone = 'info', title = '', body = '', iconName = 'info', actions = [] }) {
  const actionList = Array.isArray(actions) ? actions.filter(Boolean) : [];
  return h('div', { className: `alert ${tone}` },
    h('span', { html: icon(iconName, 16) }),
    h('div', { className: 'flex-1' },
      title ? h('div', { className: 'alert-title', text: title }) : null,
      body ? h('div', { className: 'alert-body', text: body }) : null,
      actionList.length ? h('div', { className: 'alert-actions' }, actionList) : null,
    ),
  );
}

export function kv(key, value, mono = false) {
  return h('div', { className: 'kv' },
    h('span', { className: 'k', text: key }),
    h('span', { className: `v ${mono ? 'mono' : ''}`.trim(), text: value, attrs: { title: String(value) } }),
  );
}

export function switchRow({ title, hint, checked = false, onChange, disabled = false }) {
  const input = h('input', { type: 'checkbox', checked, disabled });
  input.addEventListener('change', () => onChange?.(input.checked));
  return h('label', { className: 'switch-row' },
    h('div', { className: 'switch-copy' },
      h('span', { className: 'title', text: title }),
      hint ? h('span', { className: 'hint', text: hint }) : null,
    ),
    h('span', { className: 'switch' },
      input,
      h('span', { className: 'switch-track' }),
    ),
  );
}

export function setButtonLoading(button, loading, loadingLabel = '') {
  if (!button) return;
  const label = loadingLabel || t('Working…');
  if (loading) {
    if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '';
    button.append(
      h('span', { className: 'btn-spinner' }),
      document.createTextNode(label),
    );
  } else {
    button.disabled = false;
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
  }
}

/* ---------------------------------------------------------------- dropzone */

export function bindDropzone(element, { onPaths, onFiles, acceptExtensions = null, activeClass = 'is-dragover' } = {}) {
  let depth = 0;
  const isDrag = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
  const enter = (event) => {
    if (!isDrag(event)) return;
    event.preventDefault();
    depth += 1;
    element.classList.add(activeClass);
  };
  const over = (event) => {
    if (!isDrag(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const leave = (event) => {
    if (!isDrag(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) element.classList.remove(activeClass);
  };
  const drop = (event) => {
    if (!isDrag(event)) return;
    event.preventDefault();
    depth = 0;
    element.classList.remove(activeClass);
    const files = Array.from(event.dataTransfer.files || []);
    if (!files.length) return;
    const accepted = acceptExtensions
      ? files.filter((file) => acceptExtensions.includes(extname(file.name)))
      : files;
    if (!accepted.length) return;
    const paths = accepted.map((file) => apiPath(file)).filter(Boolean);
    if (onFiles) onFiles(accepted);
    if (onPaths && paths.length) onPaths(paths, accepted);
  };
  element.addEventListener('dragenter', enter);
  element.addEventListener('dragover', over);
  element.addEventListener('dragleave', leave);
  element.addEventListener('drop', drop);
  return () => {
    element.removeEventListener('dragenter', enter);
    element.removeEventListener('dragover', over);
    element.removeEventListener('dragleave', leave);
    element.removeEventListener('drop', drop);
  };
}

function apiPath(file) {
  try {
    return window.toolkit?.getPathForFile?.(file) || '';
  } catch {
    return '';
  }
}

/** Prevent the window from navigating when files are dropped outside a zone. */
export function installGlobalDropGuard() {
  const prevent = (event) => {
    if (Array.from(event.dataTransfer?.types || []).includes('Files')) event.preventDefault();
  };
  window.addEventListener('dragover', prevent);
  window.addEventListener('drop', prevent);
}

export function iconButton(name, label, onClick, className = 'icon-button') {
  const button = h('button', { className, attrs: { 'aria-label': label, 'data-tip': label }, html: icon(name, 15) });
  if (onClick) button.addEventListener('click', onClick);
  return button;
}

export { icon };
