// @ts-check
// Частые запросы приложения (app.json → quickPrompts): разбор конфига, выбор языка, шаблоны с полями {поле}, версия списка.
// Модуль чистый: ничего не знает о Telegram и базе, язык и значения передаются аргументами.
import { createHash } from 'node:crypto';

export const MAX_QUICK_PROMPTS = 12;
export const MAX_PROMPT_TEXT = 2000;
export const MAX_PROMPT_LABEL = 40;
/** Сколько полей {поле} можно в одном шаблоне и сколько символов в названии поля. */
export const MAX_PROMPT_FIELDS = 5;
const MAX_FIELD_NAME = 40;
const LANG_KEYS = Object.freeze(['en', 'ru', 'uk']);

/**
 * Строка или перевод {"en": …, "ru": …, "uk": …}.
 * @typedef {string | Partial<Record<'en'|'ru'|'uk', string>>} Localized
 * @typedef {{text: Localized, label: Localized|null}} QuickPrompt
 * @typedef {{field: string, code: string, vars?: Record<string, string|number>}} PromptError
 */

const isObject = (/** @type {unknown} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (/** @type {string} */ field, /** @type {string} */ code, /** @type {Record<string, string|number>|undefined} */ vars = undefined) => ({ field, code, ...(vars ? { vars } : {}) });

/**
 * Проверяет строку или перевод; пустые значения отбрасываются.
 * @param {unknown} raw @param {string} field @param {number} max @param {PromptError[]} errors
 * @returns {Localized|null}
 */
function normalizeLocalized(raw, field, max, errors) {
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (s.length > max) {
      errors.push(fail(field, 'tooLong', { max }));
      return null;
    }
    return s || null;
  }
  if (!isObject(raw)) {
    errors.push(fail(field, 'notString'));
    return null;
  }
  /** @type {Record<string, string>} */
  const out = {};
  for (const [lang, value] of Object.entries(/** @type {Record<string, unknown>} */ (raw))) {
    if (!LANG_KEYS.includes(lang)) {
      errors.push(fail(`${field}.${lang}`, 'unknownLang'));
      continue;
    }
    if (typeof value !== 'string') {
      errors.push(fail(`${field}.${lang}`, 'notString'));
      continue;
    }
    const s = value.trim();
    if (s.length > max) errors.push(fail(`${field}.${lang}`, 'tooLong', { max }));
    else if (s) out[lang] = s;
  }
  return Object.keys(out).length ? out : null;
}

/** Все тексты перевода (для проверки полей). @param {Localized|null} v */
const valuesOf = (v) => (v === null ? [] : typeof v === 'string' ? [v] : Object.values(v).filter((s) => typeof s === 'string'));

/** Названия полей {поле} в тексте по порядку, без повторов. @param {string} text */
export function promptFields(text) {
  const names = [];
  for (const m of String(text).matchAll(/\{([^{}\n]{1,200})\}/g)) {
    const name = m[1].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * Раздел quickPrompts: до 12 элементов, каждый — строка или {"text", "label"}. Ошибки дописываются в errors.
 * @param {unknown} raw @param {PromptError[]} errors @returns {QuickPrompt[]}
 */
export function normalizeQuickPrompts(raw, errors) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    errors.push(fail('quickPrompts', 'notArray'));
    return [];
  }
  if (raw.length > MAX_QUICK_PROMPTS) errors.push(fail('quickPrompts', 'tooMany', { max: MAX_QUICK_PROMPTS }));
  /** @type {QuickPrompt[]} */
  const out = [];
  raw.slice(0, MAX_QUICK_PROMPTS).forEach((item, i) => {
    const where = `quickPrompts[${i}]`;
    const spec = typeof item === 'string' ? { text: item } : isObject(item) ? /** @type {Record<string, unknown>} */ (item) : null;
    if (!spec) {
      errors.push(fail(where, 'notPrompt'));
      return;
    }
    const before = errors.length;
    const text = spec.text === undefined ? null : normalizeLocalized(spec.text, `${where}.text`, MAX_PROMPT_TEXT, errors);
    if (!text && errors.length === before) errors.push(fail(`${where}.text`, 'textRequired'));
    const label = spec.label === undefined ? null : normalizeLocalized(spec.label, `${where}.label`, MAX_PROMPT_LABEL, errors);
    if (text) {
      for (const s of valuesOf(text)) {
        if (promptFields(s).length > MAX_PROMPT_FIELDS) {
          errors.push(fail(`${where}.text`, 'tooManyFields', { max: MAX_PROMPT_FIELDS }));
          break;
        }
        if (promptFields(s).some((n) => n.length > MAX_FIELD_NAME)) {
          errors.push(fail(`${where}.text`, 'fieldTooLong', { max: MAX_FIELD_NAME }));
          break;
        }
      }
    }
    if (text) out.push({ text, label });
  });
  return out;
}

/** Текст на языке пользователя → английский → первый доступный. @param {Localized|null|undefined} v @param {string} lang */
export function pickLocalized(v, lang) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  const map = /** @type {Record<string, string>} */ (v);
  return map[lang] ?? map.en ?? Object.values(map)[0] ?? '';
}

/** Подпись кнопки: label, иначе начало текста (одна строка, до 40 символов). @param {QuickPrompt} p @param {string} lang */
export function promptLabel(p, lang) {
  const raw = pickLocalized(p.label, lang) || pickLocalized(p.text, lang);
  const one = [...raw.replace(/\s+/g, ' ').trim()];
  return one.length > MAX_PROMPT_LABEL ? `${one.slice(0, MAX_PROMPT_LABEL - 1).join('')}…` : one.join('');
}

/** Короткая версия списка: колбэки старого списка после изменения конфига устаревают. @param {QuickPrompt[]} list */
export const promptsVersion = (list) => createHash('sha1').update(JSON.stringify(list)).digest('hex').slice(0, 6);

/**
 * Подставляет значения в {поле}; поле без значения остаётся как есть.
 * @param {string} text @param {Record<string, string>} values
 */
export const fillPrompt = (text, values) =>
  text.replace(/\{([^{}\n]{1,200})\}/g, (whole, raw) => {
    const name = String(raw).trim();
    return Object.hasOwn(values, name) ? values[name] : whole;
  });

/**
 * Кнопки частых запросов: по две в ряд, колбэк qp:<версия>:<номер>.
 * @param {QuickPrompt[]} list @param {string} lang
 * @returns {{text: string, data: string}[][]}
 */
export function promptRows(list, lang) {
  const v = promptsVersion(list);
  const buttons = list.map((p, i) => ({ text: promptLabel(p, lang), data: `qp:${v}:${i}` }));
  const rows = [];
  for (let i = 0; i < buttons.length; i += 2) rows.push(buttons.slice(i, i + 2));
  return rows;
}

/** @param {string} data @returns {{version: string, index: number}|null} */
export function parsePromptData(data) {
  const m = /^qp:([0-9a-f]{6}):(\d{1,2})$/.exec(data || '');
  return m ? { version: m[1], index: Number(m[2]) } : null;
}
