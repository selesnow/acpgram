// @ts-check
// Доступ пользователей приложения (уровень «app») и уведомление администратора о закрытом доступе.
// Правило fail-closed: пока приложение не готово (APP_PROJECT не задан или app.json не прошёл проверку), пользователи
// уровня «app» не допускаются — ни к боту, ни к чужим данным. Записи пользователей не удаляются.
import { createHash } from 'node:crypto';
import { appReady } from './config.mjs';

/** Уровень пользователя приложения. */
export const APP_USER_LEVEL = 'app';

/** Пользователь приложения по записи из базы (главного администратора отсеивает isAppUser в ctx.mjs). */
export const isAppRecord = (/** @type {{level?: string|null}|null|undefined} */ user) => user?.level === APP_USER_LEVEL;

/** Действующие пользователи приложения из списка записей. */
export const activeAppUsers = (/** @type {{status?: string, level?: string}[]} */ users) => users.filter((u) => u.status === 'active' && isAppRecord(u));

/** Может ли пользователь с этим уровнем работать прямо сейчас. Уровни разработчика приложения не касаются. */
export const levelUsable = (/** @type {string|undefined|null} */ level, ready = appReady()) => level !== APP_USER_LEVEL || ready;

/**
 * Что не так с приложением, если от этого страдают пользователи. Нет пользователей уровня «app» — проблемы нет:
 * администратор увидит ошибку в /settings и в журнале запуска.
 * @param {{enabled: boolean, ready: boolean, errors: string[], appUsers: number}} s
 * @returns {{kind: 'disabled'|'invalid', errors: string[], users: number}|null}
 */
export function appProblem({ enabled, ready, errors, appUsers }) {
  if (appUsers <= 0 || (enabled && ready)) return null;
  return enabled ? { kind: 'invalid', errors, users: appUsers } : { kind: 'disabled', errors: [], users: appUsers };
}

/** Подпись проблемы: одно и то же уведомление администратору приходит один раз, пока ничего не изменилось. */
export const problemSignature = (/** @type {{kind: string, errors: string[], users: number}} */ p) =>
  createHash('sha256').update(`${p.kind}\n${p.users}\n${p.errors.join('\n')}`).digest('hex').slice(0, 16);

const SETTING_KEY = 'appWarning';

/**
 * Уведомляет администратора о закрытом доступе пользователей приложения. Повторно — только если изменились причина,
 * ошибки или число пользователей; когда проблема исчезла, запоминание сбрасывается (следующая снова придёт).
 * @param {{
 *   problem: ReturnType<typeof appProblem>,
 *   db: {getSetting: (k: string) => string|null|undefined, setSetting: (k: string, v: string) => unknown, deleteSetting: (k: string) => unknown},
 *   send: (text: string) => unknown,
 *   t: (key: string, lang: string, vars?: Record<string, unknown>) => string,
 *   lang: string,
 * }} o
 * @returns {boolean} отправлено ли уведомление
 */
export function notifyAppProblem({ problem, db, send, t, lang }) {
  if (!problem) {
    if (db.getSetting(SETTING_KEY)) db.deleteSetting(SETTING_KEY);
    return false;
  }
  const sig = problemSignature(problem);
  if (db.getSetting(SETTING_KEY) === sig) return false;
  db.setSetting(SETTING_KEY, sig);
  const errors = problem.errors.slice(0, 8).map((e) => `• ${e}`).join('\n');
  send(t(`app.warn.${problem.kind}`, lang, { n: problem.users, errors }));
  return true;
}
