/**
 * Minimal internationalisation layer.
 *
 * Translation keys are the original English UI strings. This keeps call sites
 * readable and lets any missing translation fall back to English safely.
 * Only plain text is translated; values such as file paths, log messages and
 * generated data are passed through with textContent as before.
 */
import { ARABIC } from './i18n.ar.js';

export const LANGUAGES = Object.freeze([
  { id: 'en', label: 'English', dir: 'ltr' },
  { id: 'ar', label: 'العربية', dir: 'rtl' },
]);

let language = 'en';
const listeners = new Set();

export function currentLanguage() {
  return language;
}

export function currentDirection() {
  return language === 'ar' ? 'rtl' : 'ltr';
}

/** Translate a source string. `{name}` placeholders are replaced from vars. */
export function t(source, vars = null) {
  let text = String(source ?? '');
  if (language === 'ar' && Object.prototype.hasOwnProperty.call(ARABIC, text)) {
    text = ARABIC[text];
  }
  if (vars && typeof vars === 'object') {
    text = text.replace(/\{(\w+)\}/g, (match, key) => (
      Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match
    ));
  }
  return text;
}

export function onLanguageChange(handler) {
  if (typeof handler !== 'function') return () => {};
  listeners.add(handler);
  return () => listeners.delete(handler);
}

/**
 * Apply a language to the document shell. Views listen for the change event
 * and re-render themselves; no HTML is ever injected.
 */
export function setLanguage(value, { emit = true } = {}) {
  const next = LANGUAGES.some((item) => item.id === value) ? value : 'en';
  language = next;
  const root = document.documentElement;
  root.lang = next;
  root.dir = currentDirection();
  root.dataset.language = next;
  translateStaticShell();
  if (emit) {
    for (const handler of listeners) {
      try { handler(next); } catch (err) { console.error('Language listener failed', err); }
    }
  }
  return next;
}

function translateStaticShell() {
  const nodes = document.querySelectorAll('[data-i18n], [data-i18n-aria-label], [data-i18n-title], [data-i18n-placeholder]');
  for (const node of nodes) {
    if (node.dataset.i18n !== undefined) node.textContent = t(node.dataset.i18n);
    if (node.dataset.i18nAriaLabel !== undefined) node.setAttribute('aria-label', t(node.dataset.i18nAriaLabel));
    if (node.dataset.i18nTitle !== undefined) {
      const text = t(node.dataset.i18nTitle);
      node.setAttribute('title', text);
      if (node.hasAttribute('data-tip')) node.setAttribute('data-tip', text);
    }
    if (node.dataset.i18nPlaceholder !== undefined) node.setAttribute('placeholder', t(node.dataset.i18nPlaceholder));
  }
}
