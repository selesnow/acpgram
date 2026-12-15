// Чтение профиля пользователя: email и часовой пояс, которые учитывают расписание, переменные ACPGRAM_* и подсказки агенту.
import { appConfig } from './app/config.mjs';
import { db, isAppUser } from './ctx.mjs';
import { serverTimezone, validTimezone } from './schedule/cron.mjs';

/** Email пользователя или null. */
export const userEmail = (/** @type {number} */ userId) => db.getProfile(userId)?.email || null;

/** Личный часовой пояс (только заданный и корректный) или null. */
export function personalTz(/** @type {number} */ userId) {
  const tz = db.getProfile(userId)?.tz;
  return tz && validTimezone(tz) ? tz : null;
}

/** Пояс по умолчанию без личного: пояс приложения (для пользователя приложения), иначе пояс сервера. */
export const defaultTz = (/** @type {number} */ userId) => (isAppUser(userId) ? appConfig()?.schedule.timezone : null) || serverTimezone();

/** Действующий пояс: личный → пояс приложения → пояс сервера. */
export const effectiveTz = (/** @type {number} */ userId) => personalTz(userId) ?? defaultTz(userId);
