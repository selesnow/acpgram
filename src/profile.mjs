// @ts-check
// Профиль пользователя: проверка email и часового пояса. Модуль чистый: домены и пояса передаются аргументами,
// ключи i18n возвращаются как profile.err.<код> (язык подбирает вызывающий).
import { validTimezone } from './schedule/cron.mjs';

export const MAX_EMAIL = 254;
const MAX_LOCAL = 64;
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/** Частые пояса на экране выбора; пояс сервера добавляется первым вызывающим. */
export const COMMON_TIMEZONES = Object.freeze(['Europe/Kyiv', 'Europe/Warsaw', 'Europe/London', 'UTC', 'America/New_York']);

/** Домен из app.json → profile.emailDomains: «@company.com» → «company.com»; null — форма неверна. @param {unknown} raw */
export function normalizeDomain(raw) {
  const d = String(raw ?? '').trim().replace(/^@/, '').toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(d) ? d : null;
}

/**
 * Проверка адреса: форма (простая RFC-подобная), длина до 254 символов, домен из списка (если он задан).
 * @param {unknown} raw @param {{domains?: string[]}} [opts]
 * @returns {{ok: true, email: string} | {ok: false, key: string, vars?: Record<string, string>}}
 */
export function checkEmail(raw, { domains = [] } = {}) {
  const email = String(raw ?? '').trim();
  if (!email || email.length > MAX_EMAIL || email.split('@')[0].length > MAX_LOCAL || !EMAIL_RE.test(email)) return { ok: false, key: 'profile.err.email' };
  const lower = email.toLowerCase();
  if (domains.length && !domains.includes(lower.slice(lower.lastIndexOf('@') + 1))) return { ok: false, key: 'profile.err.emailDomain', vars: { domains: domains.map((d) => `@${d}`).join(', ') } };
  return { ok: true, email: lower };
}

/**
 * Проверка часового пояса IANA.
 * @param {unknown} raw @returns {{ok: true, tz: string} | {ok: false, key: string}}
 */
export function checkTimezone(raw) {
  const tz = String(raw ?? '').trim();
  return validTimezone(tz) ? { ok: true, tz } : { ok: false, key: 'profile.err.tz' };
}
