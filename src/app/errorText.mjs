// @ts-check
// Текст ошибки конфига приложения: строка «поле: описание» на нужном языке (ключи app.err.<код> в i18n).
// Отдельно от config.mjs, чтобы тот не зависел от языков.

/** @typedef {import('./config.mjs').AppError} AppError */

/**
 * @param {AppError} e
 * @param {(key: string, lang: string, vars?: Record<string, unknown>) => string} t
 * @param {string} lang
 */
export const errorLine = (e, t, lang) => `${e.field}: ${t(`app.err.${e.code}`, lang, e.vars ?? {})}`;

/** Без перевода — для журнала: «поле: код {значения}». */
export const errorPlain = (/** @type {AppError} */ e) => `${e.field}: ${e.code}${e.vars ? ` ${JSON.stringify(e.vars)}` : ''}`;
