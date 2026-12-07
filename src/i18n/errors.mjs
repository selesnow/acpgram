// @ts-check
// Ошибки нижнего слоя с переводом и маскировкой серверных путей.
import { relative, resolve, sep } from 'node:path';
import { DEFAULT_LANG } from './lang.mjs';
import { MESSAGES } from './messages.mjs';
import { t } from './t.mjs';

/**
 * Ошибка нижнего слоя (процесс агента, запрос к Telegram), которую может увидеть пользователь. Там, где она возникает,
 * язык пользователя неизвестен: message — для журнала, а ключ и параметры — для перевода при показе (errText).
 * @param {string} message текст для журнала
 * @param {string} key ключ i18n
 * @param {object} [vars] параметры текста
 * @param {object} [extra] свои поля ошибки (code и т. п.)
 * @param {ErrorOptions} [opts] например {cause}
 */
export const i18nError = (message, key, vars = {}, extra = {}, opts = undefined) => Object.assign(new Error(message, opts), extra, { i18n: { key, vars } });

/**
 * Ошибка движка с переводом: адаптер объявляет форматтер (engine.formatError), ядро только применяет его.
 * Оставлено как обёртка, чтобы не ломать прежние импорты.
 */
export const grokError = (e, engine = null) => (typeof engine?.formatError === 'function' ? engine.formatError(e) : e);

/** Нормализация пути для сравнения по правилам текущей ОС (без обращения к projects.mjs: этот модуль не зависит от состояния бота). */
const normFsPath = (p) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);

/**
 * Заменяет абсолютные пути в тексте ошибки: внутри личного пространства — путём от папки сотрудника,
 * остальные пути — нейтральной подстановкой, чтобы серверные каталоги не уходили пользователю.
 */
export function maskErrorPaths(text, root, lang = DEFAULT_LANG) {
  if (!root || !text) return text;
  const rootN = normFsPath(resolve(root));
  const within = (p) => {
    const r = normFsPath(resolve(p));
    return r === rootN || r.startsWith(`${rootN}${sep}`);
  };
  return String(text).replace(/(?<![\w])(?:[A-Za-z]:[\\/]|\\\\|\/)[^\s"'<>|]+/g, (m, offset, all) => {
    if (all[offset - 1] === '/' || all[offset - 1] === ':') return m; // часть URL или схемы
    let p = m;
    let tail = '';
    while (/[.,;:!?)}\]]$/.test(p)) {
      tail = p.at(-1) + tail;
      p = p.slice(0, -1);
    }
    let shown;
    try {
      shown = within(p) ? (normFsPath(resolve(p)) === rootN ? t('proj.myRoot', lang) : relative(resolve(root), resolve(p))) : t('err.serverPath', lang);
    } catch {
      return m;
    }
    return `${shown}${tail}`;
  });
}

/** Текст ошибки для пользователя; root задан — абсолютные пути в нём маскируются (личные пространства сотрудников). */
export const errText = (e, lang = DEFAULT_LANG, root = null) => {
  const text = e?.i18n && MESSAGES[e.i18n.key] ? t(e.i18n.key, lang, e.i18n.vars) : String(e?.message ?? e);
  return root ? maskErrorPaths(text, root, lang) : text;
};
