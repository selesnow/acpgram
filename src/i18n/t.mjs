// @ts-check
// Тексты по ключу и языку. Словарь собирается из src/i18n/messages/ по доменам.
import { DEFAULT_LANG } from './lang.mjs';
import { MESSAGES } from './messages.mjs';

/** Текст по ключу и языку; {имя} подставляется из vars. Нет перевода — английский. */
export function t(key, lang = DEFAULT_LANG, vars = {}) {
  const entry = MESSAGES[key];
  if (!entry) throw new Error(`i18n: нет ключа «${key}»`);
  const text = entry[lang] ?? entry.en;
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
