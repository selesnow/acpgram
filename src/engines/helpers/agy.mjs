// Antigravity CLI: каталоги сотрудника для своего входа Google.
// Вход и настройки Antigravity хранит в каталоге `.gemini` (по умолчанию — домашняя папка учётной записи). Бот даёт
// каждому сотруднику свой `.gemini` и свой каталог приложения, поэтому Google-вход у всех раздельный, а бот не хранит
// токенов: их пишет сам CLI. Из настроек бота переносится только `modelProvider`, чтобы вход по ключу Gemini работал
// как раньше (SECRET_KEYS и прочие настройки не копируются).
import { closeSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from '../../app.mjs';
import { homeDir } from './personal.mjs';
import { FileSafetyError, openRegular, writeNewText, writeTextAtomic } from '../../safeFs.mjs';

/** Каталог `.gemini` сотрудника — аналог домашнего `~/.gemini` для Antigravity. */
export const agyGeminiDir = (who, base = DATA_DIR) => homeDir(who, '.gemini', base);

/** Каталог приложения Antigravity сотрудника (по умолчанию — `antigravity-cli` рядом с настройками). */
export const agyAppDir = (who, base = DATA_DIR) => join(agyGeminiDir(who, base), 'antigravity-cli');

/** Отметка «вход из бота выполнен»: файл в каталоге сотрудника, по нему /engine показывает сохранённый вход. */
export const agyLoginMarker = (who, base = DATA_DIR) => join(agyGeminiDir(who, base), 'antigravity', '.acpgram-login');

/** Есть ли у сотрудника сохранённый вход Antigravity (по отметке бота или по данным CLI). */
export const agyHasLogin = (who, base = DATA_DIR) =>
  existsSync(agyLoginMarker(who, base)) || existsSync(join(agyGeminiDir(who, base), 'antigravity', 'state.json'));

const SETTINGS_KEYS = ['modelProvider'];
const MAX_SETTINGS_BYTES = 64 * 1024;
const seededMarker = (target) => `${target}.acpgram-seeded`;

/** Чтение JSON-настроек через один дескриптор (без гонки между проверкой пути и чтением). */
function readSettingsJson(file) {
  const { fd, stat } = openRegular(file);
  try {
    if (stat.size > MAX_SETTINGS_BYTES) throw new FileSafetyError('tooBig');
    return JSON.parse(readFileSync(fd, 'utf8'));
  } finally {
    closeSync(fd);
  }
}

/** Переносит безопасные настройки CLI в каталог сотрудника, если своих ещё нет. */
function seedSettings(target, source) {
  try {
    const parsed = readSettingsJson(source);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const copy = {};
    for (const key of SETTINGS_KEYS) if (parsed[key] !== undefined) copy[key] = parsed[key];
    if (!Object.keys(copy).length) return;
    try {
      writeNewText(target, `${JSON.stringify(copy, null, 2)}\n`, { mode: 0o600 });
    } catch (e) {
      if (/** @type {any} */ (e)?.code === 'EEXIST') return;
      throw e;
    }
    writeFileSync(seededMarker(target), `${JSON.stringify(copy)}\n`, { mode: 0o600 });
  } catch {
    /* чужие настройки не обязательны: без них Antigravity просто спросит вход */
  }
}

/**
 * Убирает из `settings.json` значения, перенесённые от администратора, при переходе на личный вход.
 * Собственные настройки сотрудника (и изменённый им самим `modelProvider`) не трогаются.
 */
function stripSeededSettings(target) {
  const marker = seededMarker(target);
  try {
    let seeded;
    try {
      seeded = readSettingsJson(marker);
    } catch (e) {
      if (/** @type {any} */ (e)?.code === 'ENOENT') return;
      throw e;
    }
    if (seeded && typeof seeded === 'object' && !Array.isArray(seeded)) {
      let parsed = null;
      try {
        parsed = readSettingsJson(target);
      } catch {
        parsed = null;
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        let changed = false;
        for (const key of SETTINGS_KEYS) {
          if (seeded[key] !== undefined && parsed[key] === seeded[key]) {
            delete parsed[key];
            changed = true;
          }
        }
        if (changed) {
          if (Object.keys(parsed).length) writeTextAtomic(target, `${JSON.stringify(parsed, null, 2)}\n`, { mode: 0o600 });
          else rmSync(target, { force: true });
        }
      }
    }
  } catch {
    /* повреждённый JSON не мешает запуску */
  }
  rmSync(marker, { force: true });
}

/**
 * Создаёт каталоги сотрудника (вход, настройки, сессии) и при первом запуске переносит `modelProvider`.
 * На личном входе (who.auth.mode === 'personal') настройки администратора не переносятся, а перенесённый ранее
 * `modelProvider` удаляется: `modelProvider: gemini` заставил бы Antigravity искать ключ Gemini API, которого у
 * сотрудника нет, а не входить под его учётной записью.
 * @returns {{geminiDir: string, appDir: string}}
 */
export function ensureAgyDirs(who = {}, base = DATA_DIR, globalHome = homedir()) {
  const geminiDir = agyGeminiDir(who, base);
  const appDir = agyAppDir(who, base);
  const legacyDir = join(geminiDir, 'antigravity');
  for (const dir of [geminiDir, appDir, legacyDir]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  // изолированная среда приложения: глобальные настройки администратора не копируются, шаблон проекта — в HOME
  if (who?.envHome) return { geminiDir, appDir };
  if (who?.auth?.mode === 'personal') {
    stripSeededSettings(join(appDir, 'settings.json'));
    stripSeededSettings(join(legacyDir, 'settings.json'));
    return { geminiDir, appDir };
  }
  seedSettings(join(appDir, 'settings.json'), join(globalHome, '.gemini', 'antigravity-cli', 'settings.json'));
  seedSettings(join(legacyDir, 'settings.json'), join(globalHome, '.gemini', 'antigravity', 'settings.json'));
  return { geminiDir, appDir };
}

/**
 * Флаги каталогов сотрудника без создания папок (папки создаёт processEnv или вход).
 * `--app-data-dir` не передаём: Antigravity принимает в нём только относительный путь и падает на абсолютном
 * (`language server failed to start: must not be absolute`). Относительное имя по умолчанию — `antigravity-cli`,
 * agy раскрывает его внутри `--gemini-dir`, то есть ровно в `agyAppDir` сотрудника.
 */
export const agyDirFlags = (who = {}, base = DATA_DIR) => ['--gemini-dir', agyGeminiDir(who, base)];

/** Флаги Antigravity с каталогами сотрудника: одинаковые для входа и для сессии. */
export const agyDirsArgs = (who = {}, base = DATA_DIR) => {
  ensureAgyDirs(who, base);
  return agyDirFlags(who, base);
};
