// Перезапуск бота после смены настроек из Telegram и откат, если новый .env не запускается.
// Бот завершается с кодом RESTART_EXIT_CODE, служба (nssm, systemd, launchd) поднимает его снова.
// Маркер data/cfg-restart.json пишется перед выходом и живёт до первого успешного старта. Если после двух попыток
// бот так и не стартовал, main.mjs возвращает прежний .env из data/.env.cfgbak.
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const RESTART_EXIT_CODE = 75;
export const MAX_START_ATTEMPTS = 2;

const markerPath = (dataDir) => join(dataDir, 'cfg-restart.json');
export const envBackupPath = (dataDir) => join(dataDir, '.env.cfgbak');

export function readRestartMarker(dataDir) {
  try {
    return JSON.parse(readFileSync(markerPath(dataDir), 'utf8'));
  } catch {
    return null;
  }
}

export function writeRestartMarker(dataDir, marker) {
  writeFileSync(markerPath(dataDir), `${JSON.stringify(marker)}\n`, { mode: 0o600 });
}

/**
 * Вызывается в main.mjs до загрузки .env. Без маркера ничего не делает. С маркером считает попытку старта и, если
 * попыток больше MAX_START_ATTEMPTS, возвращает копию .env из бэкапа.
 * @returns {{rolledBack: boolean}}
 */
export function beginRestartWatch({ dataDir, envPath }) {
  const marker = readRestartMarker(dataDir);
  if (!marker) return { rolledBack: false };
  const attempts = (Number(marker.attempts) || 0) + 1;
  const backup = envBackupPath(dataDir);
  if (attempts > MAX_START_ATTEMPTS && existsSync(backup)) {
    copyFileSync(backup, envPath);
    writeRestartMarker(dataDir, { ...marker, attempts: 0, rolledBack: true });
    return { rolledBack: true };
  }
  writeRestartMarker(dataDir, { ...marker, attempts });
  return { rolledBack: false };
}

/**
 * Вызывается ботом после успешного старта. Если был маркер перезапуска — убирает его и бэкап и возвращает маркер,
 * чтобы сообщить администратору. Без маркера (обычный запуск) ничего не трогает: несохранённый бэкап остаётся,
 * пока администратор не применит или не отменит изменения.
 */
export function finishRestartWatch({ dataDir }) {
  const marker = readRestartMarker(dataDir);
  if (!marker) return null;
  rmSync(markerPath(dataDir), { force: true });
  rmSync(envBackupPath(dataDir), { force: true });
  return marker;
}
