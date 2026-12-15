// @ts-check
// Конфликт опроса Telegram (409): один токен у двух процессов. Паузы растут, сообщения не спамят.

/** Паузы между повторами при 409, секунды: 30 → 60 → 120 → 300 (дальше — 300). */
export const CONFLICT_STEPS_S = [30, 60, 120, 300];

/** Не чаще раза в час: повторная запись в лог и сообщение администратору. */
export const CONFLICT_NOTICE_EVERY_MS = 3600_000;

/** Пауза после n-го подряд 409 (n ≥ 1), миллисекунды. */
export const conflictBackoff = (/** @type {number} */ n) => CONFLICT_STEPS_S[Math.min(Math.max(n, 1), CONFLICT_STEPS_S.length) - 1] * 1000;

/** Ошибка getUpdates — 409 Conflict (в TelegramError код лежит в code). */
export const isConflict = (/** @type {any} */ e) => e?.code === 409;

/**
 * Причина 409: у токена включён webhook (Telegram отдаёт обновления на адрес, getUpdates запрещён) или токен опрашивает
 * другой процесс. Для webhook совет другой: удалить его, а не искать второй экземпляр.
 * @returns {'webhook'|'polling'}
 */
export const conflictKind = (/** @type {any} */ e) => (/webhook/i.test(String(e?.message ?? '')) ? 'webhook' : 'polling');

/**
 * Счётчик подряд идущих 409. onConflict() — что делать с очередным конфликтом; onSuccess() — первый успешный
 * getUpdates сбрасывает счётчик (но не «час тишины» для сообщений: при мерцании конфликта текст не повторяется).
 * @param {{now?: () => number}} [o]
 */
export function createConflictTracker({ now = Date.now } = {}) {
  let n = 0;
  let lastLog = -Infinity;
  let lastNotify = -Infinity;
  return {
    onConflict() {
      n += 1;
      const t = now();
      const log = t - lastLog >= CONFLICT_NOTICE_EVERY_MS;
      const notify = n === 1 && t - lastNotify >= CONFLICT_NOTICE_EVERY_MS;
      if (log) lastLog = t;
      if (notify) lastNotify = t;
      return { waitMs: conflictBackoff(n), log, notify, count: n };
    },
    onSuccess() {
      n = 0;
    },
    get count() {
      return n;
    },
  };
}
