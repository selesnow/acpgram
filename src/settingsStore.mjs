// Настройки бота в .env: чтение, сравнение с тем, с чем бот запущен, запись с резервной копией и отмена изменений.
import { chmodSync, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { readRegularText, writeTextAtomic } from './safeFs.mjs';
import { DATA_DIR, ENV_PATH } from './app.mjs';
import { setEnvValue } from './envFile.mjs';
import { envBackupPath, writeRestartMarker } from './configRestart.mjs';
import { protectWindowsPath } from './protect.mjs';
import { SETTINGS, normalize } from './settingsSchema.mjs';

/** Значения, с которыми бот запущен: снимок process.env при загрузке модуля (main.mjs уже прочитал .env). */
const RUNNING = Object.freeze(Object.fromEntries(SETTINGS.map((s) => [s.key, process.env[s.key]])));

export const fileText = () => (existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '');

/** Значение переменной в .env, приведённое к виду бота (см. normalize). */
export function savedValue(s, text = fileText()) {
  return normalize(s, parseEnv(text)[s.key]);
}

export const runningValue = (s) => normalize(s, RUNNING[s.key]);

/** Настройки, в которых .env отличается от запущенной конфигурации, — ждут перезапуска. */
export function pendingSettings(text = fileText()) {
  return SETTINGS.filter((s) => savedValue(s, text) !== runningValue(s));
}

export const hasBackup = () => existsSync(envBackupPath(DATA_DIR));

/**
 * Записывает значение в .env (null — убрать строку, значение станет по умолчанию). Перед первым изменением
 * сохраняет прежний .env в бэкап, чтобы отмена и откат вернули его целиком.
 * @returns {boolean} false, если значение уже такое
 */
export function applySetting(key, value) {
  const text = fileText();
  const next = setEnvValue(text, key, value);
  if (next === text) return false;
  const backup = envBackupPath(DATA_DIR);
  if (!hasBackup() && existsSync(ENV_PATH)) {
    copyFileSync(ENV_PATH, backup);
    chmodSync(backup, 0o600);
    protectWindowsPath(backup);
  }
  writeFileSync(ENV_PATH, next, { encoding: 'utf8', mode: 0o600 });
  chmodSync(ENV_PATH, 0o600);
  protectWindowsPath(ENV_PATH);
  if (!pendingSettings(next).length && hasBackup()) rmSync(backup, { force: true });
  return true;
}

/**
 * Пишет ключ в .env сразу, без резервной копии и без учёта «ожидает перезапуска». Для настроек, которые бот применяет
 * на лету (APP_PROJECT: режим приложения включается без перезапуска). Пустое значение убирает строку.
 * @returns {boolean} изменился ли файл
 */
export function setEnvKey(key, value) {
  // то же изменение вносится и в резервную копию несохранённых настроек: иначе «Отменить» (или откат после неудачного
  // перезапуска) вернул бы старый .env и молча убрал бы уже применённую настройку
  const backup = envBackupPath(DATA_DIR);
  let old = null;
  try {
    old = readRegularText(backup);
  } catch (e) {
    if (/** @type {any} */ (e)?.code !== 'ENOENT') throw e;
  }
  if (old !== null) {
    const patched = setEnvValue(old, key, value);
    if (patched !== old) writeTextAtomic(backup, patched, { mode: 0o600 });
  }
  const text = fileText();
  const next = setEnvValue(text, key, value);
  if (next === text) return false;
  writeFileSync(ENV_PATH, next, { encoding: 'utf8', mode: 0o600 });
  chmodSync(ENV_PATH, 0o600);
  protectWindowsPath(ENV_PATH);
  return true;
}

/** Отменяет все несохранённые изменения: возвращает .env из бэкапа. @returns {boolean} true, если было что отменять */
export function revertSettings() {
  const backup = envBackupPath(DATA_DIR);
  if (!hasBackup()) return false;
  copyFileSync(backup, ENV_PATH);
  chmodSync(ENV_PATH, 0o600);
  protectWindowsPath(ENV_PATH);
  rmSync(backup, { force: true });
  return true;
}

/** Просит перезапуск: маркер с перечнем изменений, затем бот завершается с кодом RESTART_EXIT_CODE. */
export function requestRestartMarker(now = Date.now()) {
  const keys = pendingSettings().map((s) => s.key);
  writeRestartMarker(DATA_DIR, { keys, at: new Date(now).toISOString(), attempts: 0 });
  return keys;
}
