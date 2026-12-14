// Лимиты пользователя приложения: действующие значения, проверка перед ходом и сообщения. Логика окон — app/limits.mjs.
import { appConfig } from './app/config.mjs';
import { checkLimits, effectiveLimits, normalizeLimits, waitMinutes } from './app/limits.mjs';
import { audit } from './appAudit.mjs';
import { ADMIN_ID, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';

/** Переопределение лимитов у пользователя (разобранный JSON из users.limits). */
export function userOverride(userId) {
  const raw = db.getUser(userId)?.limits;
  if (!raw) return {};
  try {
    return normalizeLimits(JSON.parse(raw), { allowZero: true }).limits;
  } catch {
    return {};
  }
}

/** Действующие лимиты пользователя приложения (не пользователю приложения — пусто: лимитов нет). */
export const limitsOf = (userId) => (isAppUser(userId) ? effectiveLimits(appConfig()?.limits ?? {}, userOverride(userId)) : {});

/** Расход за скользящие час и сутки, как его ждёт checkLimits. */
export function usageOf(userId, now = Date.now()) {
  const row = (ms) => db.userUsage(userId, new Date(now - ms).toISOString());
  const ts = (r) => (r.first_at ? Date.parse(r.first_at) : null);
  const h = row(3600_000);
  const d = row(24 * 3600_000);
  return { hour: { requests: h.requests, firstAt: ts(h) }, day: { requests: d.requests, tokens: d.tokens, cost: d.cost ?? null, firstAt: ts(d) } };
}

/** Текущее превышение лимита или null. */
export const limitDenial = (userId, now = Date.now()) => {
  const limits = limitsOf(userId);
  return Object.keys(limits).length ? checkLimits(limits, usageOf(userId, now)) : null;
};

/** Сообщение пользователю: какой лимит исчерпан и когда освободится. */
export function denialText(denial, lang, now = Date.now()) {
  const min = waitMinutes(denial.retryAt, now);
  const wait = min == null ? '' : min >= 120 ? t('limit.waitHours', lang, { n: Math.ceil(min / 60) }) : t('limit.waitMin', lang, { n: min });
  return t(`limit.denied.${denial.key}`, lang, { limit: denial.limit, wait });
}

/**
 * Отказ по лимиту: пользователю — сообщение, администратору — не чаще раза в сутки на пользователя. Возвращает true,
 * если отказано. Синхронная: вызывающий (runTurn) должен успеть занять диалог (st.busy) до первого await, иначе два
 * сообщения из одной пачки обновлений запустили бы два хода в одной сессии. Сообщения уходят без ожидания.
 */
export function denyIfOver(st, now = Date.now()) {
  if (!isAppUser(st.userId)) return false;
  const denial = limitDenial(st.userId, now);
  if (!denial) return false;
  log(`лимит приложения исчерпан (${denial.key}: ${denial.used}/${denial.limit}) | пользователь`, st.userId);
  audit(st.userId, 'budget_denied', { key: denial.key, used: denial.used, limit: denial.limit });
  say(st.to, denialText(denial, langOf(st.userId), now));
  const day = new Date(now).toISOString().slice(0, 10);
  if (db.getSetting(`limitnote:${st.userId}`) !== day) {
    db.setSetting(`limitnote:${st.userId}`, day);
    say(ADMIN_ID, t('limit.adminNote', langOf(ADMIN_ID), { user: st.userId, key: t(`limit.name.${denial.key}`, langOf(ADMIN_ID)), used: denial.used, limit: denial.limit }));
  }
  return true;
}
