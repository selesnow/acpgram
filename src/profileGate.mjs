// Обязательный email (app.json → profile.emailRequired): первый запрос пользователя приложения без email не уходит агенту.
// Бот просит указать адрес, запрос сохраняется и отправляется после ввода (profileUi.mjs). Без зависимости от хода агента.
import { appConfig } from './app/config.mjs';
import { db, isAppUser, langOf, say } from './ctx.mjs';
import { t } from './i18n.mjs';

const WAIT_MS = 30 * 60_000;
/** userId → {st, text, opts, at}: последний запрос, ждущий email. */
const waits = new Map();

/** Email нужен, но не задан. */
export const emailMissing = (/** @type {number} */ userId) => isAppUser(userId) && Boolean(appConfig()?.profile.emailRequired) && !db.getProfile(userId)?.email;

/**
 * Если у пользователя нет обязательного email — запоминает запрос, просит указать адрес и возвращает true (запрос не выполнять).
 * @param {any} st @param {string} text @param {object} opts параметры runTurn (файлы, цитата)
 */
export function emailGate(st, text, opts = {}) {
  if (!emailMissing(st.userId)) return false;
  waits.set(st.userId, { st, text, opts, at: Date.now() });
  const lang = langOf(st.userId);
  void say(st.to, t('profile.need', lang), { reply_markup: { inline_keyboard: [[{ text: t('profile.btn.setEmail', lang), callback_data: 'pf:em' }]] } });
  return true;
}

/** Забирает ожидавший запрос (после ввода email). Устаревший (старше 30 минут) — null. */
export function releaseEmailWait(/** @type {number} */ userId, now = Date.now()) {
  const w = waits.get(userId);
  waits.delete(userId);
  return w && now - w.at <= WAIT_MS ? w : null;
}

/** Есть ли ожидающий запрос (для тестов). */
export const hasEmailWait = (/** @type {number} */ userId) => waits.has(userId);
