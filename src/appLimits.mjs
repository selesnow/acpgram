// Лимиты пользователя приложения: действующие значения, проверка перед ходом и сообщения. Логика окон — app/limits.mjs.
import { appConfig } from './app/config.mjs';
import { checkLimits, effectiveLimits, normalizeLimits, waitMinutes } from './app/limits.mjs';
import { audit } from './appAudit.mjs';
import { ADMIN_ID, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { statesOf } from './state.mjs';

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

/**
 * Ходы пользователя, которые уже идут, но ещё не записаны в базу (запрос пишется, когда агент запустился). Без них
 * два сообщения в разных темах прошли бы проверку оба: «замок» лимитов — считать их сразу, как диалог занят.
 * Проверка (denyIfOver) и занятие диалога (st.busy в runTurn) идут синхронно, поэтому между ними никто не вклинится.
 */
export const inflightTurns = (userId) => statesOf(userId).filter((s) => s.busy && !s.requestId).length;

/** Расход за скользящие час и сутки, как его ждёт checkLimits. inflight — начатые, но ещё не записанные ходы. */
export function usageOf(userId, now = Date.now(), { inflight = 0 } = {}) {
  const row = (ms) => db.userUsage(userId, new Date(now - ms).toISOString());
  const ts = (r) => (r.first_at ? Date.parse(r.first_at) : null);
  const h = row(3600_000);
  const d = row(24 * 3600_000);
  return { hour: { requests: h.requests + inflight, firstAt: ts(h) ?? (inflight ? now : null) }, day: { requests: d.requests + inflight, tokens: d.tokens, cost: d.cost ?? null, firstAt: ts(d) ?? (inflight ? now : null) } };
}

/** Текущее превышение лимита или null. */
export const limitDenial = (userId, now = Date.now()) => {
  const limits = limitsOf(userId);
  return Object.keys(limits).length ? checkLimits(limits, usageOf(userId, now, { inflight: inflightTurns(userId) })) : null;
};

/**
 * Проверка дневного бюджета по ходу работы агента. Лимит денег проверяется перед ходом, но один длинный ход может
 * уйти далеко за него: движки, которые сообщают стоимость (Claude Code, OpenCode), присылают её накопленной по сессии
 * в usage_update. Стоимость хода = накопленная − стоимость сессии до хода (a.costSoFar). Возобновлённая сессия, у которой
 * прежняя стоимость неизвестна (costBaseUnknown), не проверяется. Токены по ходу работы не приходят — только в конце хода.
 * @returns {((u: any, a: any) => boolean)|null} null — проверять нечего (нет лимита денег)
 */
export function costWatch(userId, now = Date.now()) {
  const limit = limitsOf(userId).costPerDayUsd;
  if (!limit) return null;
  const spent = usageOf(userId, now).day.cost ?? 0;
  return (u, a) => {
    const total = u?.cost?.amount;
    if (!Number.isFinite(total) || !a || a.costBaseUnknown) return false;
    return spent + Math.max(0, total - (a.costSoFar ?? 0)) >= limit;
  };
}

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
