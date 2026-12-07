// @ts-check
// Текст терминальной команды по ключу на языке системы. Словарь собирается из src/i18n/cli/messages/.
import { getCliLang } from './lang.mjs';
import { CLI_MESSAGES } from './messages.mjs';

/** Подстановка {имя} в шаблоне. */
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

/** Текст для терминала на языке системы (или заданном lang). */
export function tc(key, vars = {}, lang = getCliLang()) {
  const entry = CLI_MESSAGES[key];
  if (!entry) throw new Error(`cli-i18n: нет ключа «${key}»`);
  return fill(entry[lang] ?? entry.en, vars);
}
