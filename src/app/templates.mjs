// @ts-check
// Шаблоны из удачных запросов (этап 5C): раздел app.json → templates и чистые правила — подпись кнопки, проверка текста, лимиты.
// Модуль ничего не знает о Telegram и базе.
import { MAX_PROMPT_FIELDS, MAX_PROMPT_LABEL, MAX_PROMPT_TEXT, promptFields } from './quickPrompts.mjs';

export const DEFAULT_MAX_PER_USER = 10;
export const MAX_SHARED = 20;
const FIELD_NAME_MAX = 40;

/**
 * @typedef {{enabled: boolean, maxPerUser: number, scripts: boolean}} Templates
 * @typedef {{field: string, code: string, vars?: Record<string, string|number>}} TemplatesError
 */

/**
 * Раздел templates: включение и лимит личных шаблонов. Ошибки дописываются в errors.
 * @param {unknown} raw @param {TemplatesError[]} errors @returns {Templates}
 */
export function normalizeTemplates(raw, errors) {
  const isObj = raw !== null && typeof raw === 'object' && !Array.isArray(raw);
  if (raw !== undefined && !isObj) errors.push({ field: 'templates', code: 'notObject' });
  const o = isObj ? /** @type {Record<string, unknown>} */ (raw) : {};
  if (o.enabled !== undefined && typeof o.enabled !== 'boolean') errors.push({ field: 'templates.enabled', code: 'notBoolean' });
  if (o.scripts !== undefined && typeof o.scripts !== 'boolean') errors.push({ field: 'templates.scripts', code: 'notBoolean' });
  let maxPerUser = DEFAULT_MAX_PER_USER;
  if (o.maxPerUser !== undefined) {
    if (Number.isInteger(o.maxPerUser) && /** @type {number} */ (o.maxPerUser) >= 1 && /** @type {number} */ (o.maxPerUser) <= 50) maxPerUser = /** @type {number} */ (o.maxPerUser);
    else errors.push({ field: 'templates.maxPerUser', code: 'badRange', vars: { min: 1, max: 50 } });
  }
  return { enabled: o.enabled === true, maxPerUser, scripts: o.scripts === true };
}

/** Подпись кнопки из текста запроса: первые слова в одну строку, до 40 символов. @param {string} text */
export function labelFromText(text) {
  const chars = [...String(text ?? '').replace(/\s+/g, ' ').trim()];
  return chars.length > MAX_PROMPT_LABEL ? `${chars.slice(0, MAX_PROMPT_LABEL - 1).join('').trimEnd()}…` : chars.join('');
}

/** Подпись, введённая пользователем: одна строка до 40 символов; пусто — null. @param {string} raw */
export function cleanLabel(raw) {
  const s = [...String(raw ?? '').replace(/\s+/g, ' ').trim()];
  if (!s.length) return null;
  return s.length > MAX_PROMPT_LABEL ? `${s.slice(0, MAX_PROMPT_LABEL - 1).join('').trimEnd()}…` : s.join('');
}

/**
 * Годится ли текст шаблона: не пустой, до 2000 символов, до 5 полей {поле} с названиями до 40 символов.
 * @param {string} text @returns {{ok: true, text: string} | {ok: false, error: 'empty'|'tooLong'|'tooManyFields'|'fieldTooLong'}}
 */
export function validateTemplateText(text) {
  const s = String(text ?? '').trim();
  if (!s) return { ok: false, error: 'empty' };
  if ([...s].length > MAX_PROMPT_TEXT) return { ok: false, error: 'tooLong' };
  const fields = promptFields(s);
  if (fields.length > MAX_PROMPT_FIELDS) return { ok: false, error: 'tooManyFields' };
  if (fields.some((n) => [...n].length > FIELD_NAME_MAX)) return { ok: false, error: 'fieldTooLong' };
  return { ok: true, text: s };
}

/**
 * Порядок кнопок: сначала общие, затем личные пользователя.
 * @template {{owner_id: number|null}} T
 * @param {T[]} list @param {number} userId
 */
export const orderForUser = (list, userId) => [...list.filter((x) => x.owner_id === null), ...list.filter((x) => x.owner_id === userId)];

/** Может ли пользователь запустить шаблон: общий или свой. @param {{owner_id: number|null}|null|undefined} tpl @param {number} userId */
export const templateVisibleTo = (tpl, userId) => Boolean(tpl) && (tpl?.owner_id === null || tpl?.owner_id === userId);

/** Кнопки шаблонов по две в ряд, колбэк tp:<id>; личные — с ⭐, со скриптом — с ⚙️. @param {{id: number, label: string, owner_id: number|null, scripted?: boolean}[]} list */
export function templateRows(list) {
  const buttons = list.map((x) => ({ text: x.owner_id === null ? x.label : `${x.scripted ? '⚙️' : '⭐'} ${x.label}`, data: `tp:${x.id}` }));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return rows;
}
