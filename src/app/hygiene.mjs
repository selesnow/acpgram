// @ts-check
// Мягкая гигиена контекста: когда предложить пользователю приложения новую тему. Модуль чистый: время и проценты
// передаются аргументами, ничего не сбрасывается автоматически — бот только показывает кнопку.

export const DEFAULT_CONTEXT_PCT = 80;
export const DEFAULT_IDLE_HOURS = 24;
/** Не чаще раза на тему за это время. */
export const HINT_EVERY_MS = 24 * 3600_000;

/**
 * @typedef {{contextPct: number, idleHours: number}} Hygiene
 * @typedef {{field: string, code: string, vars?: Record<string, string|number>}} HygieneError
 */

/**
 * Раздел hygiene: пороги подсказки. Ошибки дописываются в errors.
 * @param {unknown} raw @param {HygieneError[]} errors @returns {Hygiene}
 */
export function normalizeHygiene(raw, errors) {
  const isObj = raw !== null && typeof raw === 'object' && !Array.isArray(raw);
  if (raw !== undefined && !isObj) errors.push({ field: 'hygiene', code: 'notObject' });
  const h = isObj ? /** @type {Record<string, unknown>} */ (raw) : {};
  const num = (/** @type {'contextPct'|'idleHours'} */ key, /** @type {number} */ min, /** @type {number} */ max, /** @type {number} */ def) => {
    const v = h[key];
    if (v === undefined) return def;
    if (Number.isInteger(v) && /** @type {number} */ (v) >= min && /** @type {number} */ (v) <= max) return /** @type {number} */ (v);
    errors.push({ field: `hygiene.${key}`, code: 'badRange', vars: { min, max } });
    return def;
  };
  return { contextPct: num('contextPct', 10, 100, DEFAULT_CONTEXT_PCT), idleHours: num('idleHours', 1, 720, DEFAULT_IDLE_HOURS) };
}

/**
 * Нужна ли подсказка «новая тема»: контекст заполнен или тема долго простаивала.
 * @param {{contextPct?: number|null, prevTurnAt?: number|null, now: number, hygiene: Hygiene}} o
 * @returns {'context'|'idle'|null}
 */
export function hygieneReason({ contextPct, prevTurnAt, now, hygiene }) {
  if (Number.isFinite(contextPct) && /** @type {number} */ (contextPct) >= hygiene.contextPct) return 'context';
  if (Number.isFinite(prevTurnAt) && now - /** @type {number} */ (prevTurnAt) >= hygiene.idleHours * 3600_000) return 'idle';
  return null;
}

/** Прошло ли достаточно времени с прошлой подсказки в теме. @param {number|null|undefined} lastAt @param {number} now */
export const hintDue = (lastAt, now) => !Number.isFinite(lastAt) || now - /** @type {number} */ (lastAt) >= HINT_EVERY_MS;
