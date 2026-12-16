// @ts-check
// Проверка усиленной защиты сервера для режима приложения: чек-лист «насколько изолирован бот». Чистый модуль:
// всё, что зависит от системы, приходит аргументами, сетевых вызовов и чтения чужих файлов нет.
// Каждая проверка в try/catch: сбой даёт статус 'na', а не падение экрана.
import { existsSync, statSync } from 'node:fs';
import { userInfo } from 'node:os';

/** @typedef {{id: string, status: 'ok'|'warn'|'na', key: string, vars?: Record<string, string>}} Check */

export const HARDENING_IDS = ['admin', 'account', 'sandbox', 'dataDir'];

/** Встроенные служебные учётные записи Windows. */
const WINDOWS_SERVICE_ACCOUNTS = new Set(['system', 'local service', 'localservice', 'network service', 'networkservice']);

/**
 * Работает ли бот под личной учётной записью человека: true — личная, false — служебная, null — по системе не определить.
 * Только надёжные признаки. Linux: системные пользователи (uid < 1000) — служебные, обычные с домашней папкой в /home или
 * запуск через sudo — личные. macOS: LaunchAgent всегда работает под вошедшим пользователем (uid ≥ 501). Windows: служебны
 * только встроенные учётные записи; отличить отдельную учётную запись бота от личной по системе нельзя (у LocalSystem тоже
 * есть папка Desktop, у доменной служебной учётной записи домен не совпадает с компьютером) — null, проверка вручную.
 * @param {{platform?: NodeJS.Platform, env?: Record<string, string|undefined>, user?: {username: string, uid: number, homedir?: string}}} [o]
 * @returns {boolean|null}
 */
export function personalAccount({ platform = process.platform, env = process.env, user = safeUser() } = {}) {
  if (platform === 'win32') return WINDOWS_SERVICE_ACCOUNTS.has(String(user?.username ?? '').toLowerCase()) ? false : null;
  const uid = Number(user?.uid);
  if (!Number.isFinite(uid) || uid < 0) return null;
  if (platform === 'darwin') return uid >= 501;
  if (uid < 1000) return false;
  return Boolean(env.SUDO_USER) || /^\/home\//.test(String(user?.homedir ?? env.HOME ?? ''));
}

/**
 * @param {{
 *   platform?: NodeJS.Platform,
 *   user?: {username: string, uid: number},
 *   isAdmin?: () => boolean,
 *   sandbox?: string|null,
 *   dataDirMode?: number|null,
 *   windowsProtected?: boolean|null,
 *   inDocker?: boolean,
 *   personal?: () => boolean|null,
 * }} [o]
 * @returns {Check[]}
 */
export function hardeningChecks({
  platform = process.platform,
  user = safeUser(),
  isAdmin = () => false,
  sandbox = null,
  dataDirMode = null,
  windowsProtected = null,
  inDocker = existsSync('/.dockerenv'),
  personal = () => personalAccount({ platform, user }),
} = {}) {
  /** @type {(id: string, run: () => 'ok'|'warn'|'na', vars?: Record<string, string>) => Check} */
  const check = (id, run, vars) => {
    let status;
    try {
      status = run();
    } catch {
      status = 'na';
    }
    return { id, status, key: `hard.${id}.${status}`, ...(vars ? { vars } : {}) };
  };
  const vars = { user: String(user?.username ?? '?') };
  return [
    check('admin', () => (isAdmin() ? 'warn' : 'ok'), vars),
    check('account', () => {
      if (inDocker) return 'ok';
      const v = personal();
      return v === null ? 'na' : v ? 'warn' : 'ok';
    }, vars),
    check('sandbox', () => {
      if (sandbox === 'bwrap' || inDocker) return 'ok';
      return platform === 'linux' ? 'warn' : 'na';
    }),
    check('dataDir', () => {
      if (platform === 'win32') return windowsProtected === null ? 'na' : windowsProtected ? 'ok' : 'warn';
      if (dataDirMode === null) return 'na';
      return (dataDirMode & 0o077) === 0 ? 'ok' : 'warn';
    }),
  ];
}

/** @returns {{username: string, uid: number, homedir?: string}} */
function safeUser() {
  try {
    return userInfo();
  } catch {
    return { username: '?', uid: -1 };
  }
}

/** Права папки данных (только Linux/macOS): mode или null. */
export function dataDirModeOf(path, /** @type {NodeJS.Platform} */ platform = process.platform, stat = statSync) {
  if (platform === 'win32') return null;
  try {
    return stat(path).mode & 0o777;
  } catch {
    return null;
  }
}

/** Идентификаторы проблем (warn) среди проверок, о которых стоит сообщить администратору при старте. */
const NOTIFY_IDS = new Set(['admin', 'sandbox']);
export const hardeningWarnIds = (checks) => checks.filter((c) => c.status === 'warn' && NOTIFY_IDS.has(c.id)).map((c) => c.id);
