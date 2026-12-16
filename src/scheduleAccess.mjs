// Правила доступа к расписанию: кому можно создавать и запускать подписки и с какими ограничениями.
// Пользователю приложения — по app.json (schedule.*), разработчикам — по настройке SCHEDULE_USERS (off | admin | all).
import { ADMIN_ID, db, isAppUser } from './ctx.mjs';
import { appConfig, appReady } from './app/config.mjs';
import { serverTimezone } from './schedule/cron.mjs';
import { personalTz } from './profileAccess.mjs';

/** Режим для разработчиков и администратора: off (по умолчанию) | admin | all. */
export function scheduleUsersMode(env = process.env) {
  const v = String(env.SCHEDULE_USERS ?? '').trim().toLowerCase();
  return v === 'admin' || v === 'all' ? v : 'off';
}

const DEV_DEFAULTS = Object.freeze({ maxPerUser: 5, minIntervalMinutes: 60, catchUpHours: 12 });

/**
 * Что разрешено пользователю в расписании сейчас.
 * ok: true — можно (с лимитами); ok: false, reason: off (расписание выключено) | inactive (нет доступа) | appDown (приложение не готово).
 * @param {number} userId
 * tz — личный пояс из /profile, иначе пояс приложения или сервера; personal: true — пояс личный.
 * @returns {{ok: true, kind: 'app'|'dev', tz: string, personal: boolean, maxPerUser: number, minIntervalMinutes: number, catchUpHours: number, pinScripts: boolean}|{ok: false, reason: 'off'|'inactive'|'appDown'}}
 */
export function scheduleAccess(userId, env = process.env) {
  const isAdmin = userId === ADMIN_ID;
  const user = isAdmin ? null : db.getUser(userId);
  if (!isAdmin && user?.status !== 'active') return { ok: false, reason: 'inactive' };
  if (isAppUser(userId)) {
    const c = appConfig();
    if (!appReady() || !c) return { ok: false, reason: 'appDown' };
    if (!c.schedule.enabled) return { ok: false, reason: 'off' };
    const { maxPerUser, minIntervalMinutes, catchUpHours, timezone, pinScripts } = c.schedule;
    const own = personalTz(userId);
    return { ok: true, kind: 'app', tz: own || timezone || serverTimezone(), personal: Boolean(own), maxPerUser, minIntervalMinutes, catchUpHours, pinScripts };
  }
  const mode = scheduleUsersMode(env);
  if (mode === 'off' || (mode === 'admin' && !isAdmin)) return { ok: false, reason: 'off' };
  const own = personalTz(userId);
  return { ok: true, kind: 'dev', tz: own || serverTimezone(), personal: Boolean(own), ...DEV_DEFAULTS, pinScripts: String(env.SCHEDULE_PIN ?? '').trim() === '1' };
}
