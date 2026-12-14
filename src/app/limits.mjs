// @ts-check
// Лимиты пользователя приложения: чистая логика без базы и Telegram. Общие лимиты берутся из app.json → limits,
// администратор может переопределить их для человека (users.limits): значение 0 в переопределении — «без лимита».
// Окна скользящие: час и сутки назад от текущего момента.

export const LIMIT_KEYS = Object.freeze(['requestsPerHour', 'requestsPerDay', 'tokensPerDay', 'costPerDayUsd', 'turnMinutes']);
/** Верхние границы значений (защита от опечаток вроде лишних нулей). */
const MAX = Object.freeze({ requestsPerHour: 10_000, requestsPerDay: 100_000, tokensPerDay: 10_000_000_000, costPerDayUsd: 1_000_000, turnMinutes: 24 * 60 });
const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** @typedef {{requestsPerHour?: number, requestsPerDay?: number, tokensPerDay?: number, costPerDayUsd?: number, turnMinutes?: number}} Limits */
/** @typedef {{key: string, limit: number, used: number, retryAt: number|null}} Denial */

/**
 * Приводит набор лимитов к допустимому виду. Лишние и неверные поля отбрасываются (в bad — имена неверных полей).
 * allowZero — для переопределения у пользователя: 0 означает «без лимита».
 * @param {unknown} raw @param {{allowZero?: boolean}} [o]
 * @returns {{limits: Limits, bad: string[]}}
 */
export function normalizeLimits(raw, { allowZero = false } = {}) {
  /** @type {Record<string, number>} */
  const limits = {};
  /** @type {string[]} */
  const bad = [];
  if (raw === undefined || raw === null) return { limits, bad };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { limits, bad: ['.'] };
  const o = /** @type {Record<string, unknown>} */ (raw);
  for (const key of LIMIT_KEYS) {
    if (o[key] === undefined) continue;
    const v = o[key];
    const max = MAX[/** @type {keyof typeof MAX} */ (key)];
    const integer = key !== 'costPerDayUsd';
    const ok = typeof v === 'number' && Number.isFinite(v) && v <= max && (allowZero ? v >= 0 : v > 0) && (!integer || Number.isInteger(v));
    if (ok) limits[key] = /** @type {number} */ (v);
    else bad.push(key);
  }
  return { limits, bad };
}

/** Действующие лимиты: общие, поверх них переопределение (0 снимает лимит). */
export function effectiveLimits(/** @type {Limits} */ base = {}, /** @type {Limits} */ override = {}) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const key of LIMIT_KEYS) {
    const k = /** @type {keyof Limits} */ (key);
    const v = override[k] !== undefined ? override[k] : base[k];
    if (typeof v === 'number' && v > 0) out[key] = v;
  }
  return /** @type {Limits} */ (out);
}

/** Пресеты карточки: «по умолчанию» (убрать переопределение), расширение в k раз, «без лимитов». */
export const LIMIT_PRESETS = Object.freeze(['default', 'x2', 'x5', 'none']);

/**
 * Переопределение для пресета. null — убрать переопределение. Для «x2/x5» умножаются общие лимиты (если общих нет —
 * умножать нечего, переопределение пустое → null).
 * @param {string} preset @param {Limits} base @returns {Limits|null}
 */
export function presetOverride(preset, base = {}) {
  if (preset === 'none') return /** @type {Limits} */ (Object.fromEntries(LIMIT_KEYS.map((k) => [k, 0])));
  const m = /^x(\d+)$/.exec(preset);
  if (!m) return null;
  const k = Number(m[1]);
  /** @type {Record<string, number>} */
  const out = {};
  for (const key of LIMIT_KEYS) {
    const v = base[/** @type {keyof Limits} */ (key)];
    if (typeof v !== 'number') continue;
    const scaled = v * k;
    out[key] = key === 'costPerDayUsd' ? Math.round(scaled * 100) / 100 : Math.min(Math.ceil(scaled), MAX[/** @type {keyof typeof MAX} */ (key)]);
  }
  return Object.keys(out).length ? /** @type {Limits} */ (out) : null;
}

/**
 * Проверка перед запросом.
 * @param {Limits} limits
 * @param {{hour: {requests: number, firstAt: number|null}, day: {requests: number, tokens: number, cost: number|null, firstAt: number|null}}} usage
 *   firstAt — время (мс) самого раннего запроса в окне: когда он выйдет из окна, лимит освободится
 * @returns {Denial|null}
 */
export function checkLimits(limits, usage) {
  const h = usage.hour;
  const d = usage.day;
  /** @type {Denial|null} */
  let hit = null;
  const test = (/** @type {string} */ key, /** @type {number|undefined} */ limit, /** @type {number|null} */ used, /** @type {number|null} */ firstAt, /** @type {number} */ window) => {
    if (hit || typeof limit !== 'number' || used == null || used < limit) return;
    hit = { key, limit, used, retryAt: firstAt == null ? null : firstAt + window };
  };
  test('requestsPerHour', limits.requestsPerHour, h.requests, h.firstAt, HOUR);
  test('requestsPerDay', limits.requestsPerDay, d.requests, d.firstAt, DAY);
  test('tokensPerDay', limits.tokensPerDay, d.tokens, d.firstAt, DAY);
  // стоимость есть не у всех движков: если расхода нет (null), лимит по деньгам не действует
  test('costPerDayUsd', limits.costPerDayUsd, d.cost, d.firstAt, DAY);
  return hit;
}

/** Через сколько показывать «освободится»: округление вверх до минуты, не меньше одной. */
export const waitMinutes = (/** @type {number|null} */ retryAt, /** @type {number} */ now = Date.now()) => (retryAt == null ? null : Math.max(1, Math.ceil((retryAt - now) / 60_000)));
