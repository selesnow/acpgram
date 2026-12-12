// Antigravity CLI: каталоги сотрудника для своего входа Google.
// Вход и настройки Antigravity хранит в каталоге `.gemini` (по умолчанию — домашняя папка учётной записи). Бот даёт
// каждому сотруднику свой `.gemini` и свой каталог приложения, поэтому Google-вход у всех раздельный, а бот не хранит
// токенов: их пишет сам CLI. Из настроек бота переносится только `modelProvider`, чтобы вход по ключу Gemini работал
// как раньше (SECRET_KEYS и прочие настройки не копируются).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from '../../app.mjs';

/** Каталог `.gemini` сотрудника — аналог домашнего `~/.gemini` для Antigravity. */
export const agyGeminiDir = (userId, base = DATA_DIR) => join(base, 'homes', String(userId ?? 0), '.gemini');

/** Каталог приложения Antigravity сотрудника (по умолчанию — `antigravity-cli` рядом с настройками). */
export const agyAppDir = (userId, base = DATA_DIR) => join(agyGeminiDir(userId, base), 'antigravity-cli');

/** Отметка «вход из бота выполнен»: файл в каталоге сотрудника, по нему /engine показывает сохранённый вход. */
export const agyLoginMarker = (userId, base = DATA_DIR) => join(agyGeminiDir(userId, base), 'antigravity', '.acpgram-login');

/** Есть ли у сотрудника сохранённый вход Antigravity (по отметке бота или по данным CLI). */
export const agyHasLogin = (userId, base = DATA_DIR) =>
  existsSync(agyLoginMarker(userId, base)) || existsSync(join(agyGeminiDir(userId, base), 'antigravity', 'state.json'));

const SETTINGS_KEYS = ['modelProvider'];

/** Переносит безопасные настройки CLI в каталог сотрудника, если своих ещё нет. */
function seedSettings(target, source) {
  if (existsSync(target) || !existsSync(source)) return;
  try {
    const parsed = JSON.parse(readFileSync(source, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    const copy = {};
    for (const key of SETTINGS_KEYS) if (parsed[key] !== undefined) copy[key] = parsed[key];
    if (!Object.keys(copy).length) return;
    writeFileSync(target, `${JSON.stringify(copy, null, 2)}\n`, { mode: 0o600 });
  } catch {
    /* чужие настройки не обязательны: без них Antigravity просто спросит вход */
  }
}

/**
 * Создаёт каталоги сотрудника (вход, настройки, сессии) и при первом запуске переносит `modelProvider`.
 * @returns {{geminiDir: string, appDir: string}}
 */
export function ensureAgyDirs(who = {}, base = DATA_DIR, globalHome = homedir()) {
  const geminiDir = agyGeminiDir(who?.userId, base);
  const appDir = agyAppDir(who?.userId, base);
  const legacyDir = join(geminiDir, 'antigravity');
  for (const dir of [geminiDir, appDir, legacyDir]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  seedSettings(join(appDir, 'settings.json'), join(globalHome, '.gemini', 'antigravity-cli', 'settings.json'));
  seedSettings(join(legacyDir, 'settings.json'), join(globalHome, '.gemini', 'antigravity', 'settings.json'));
  return { geminiDir, appDir };
}

/** Флаги каталогов сотрудника без создания папок (папки создаёт processEnv или вход). */
export const agyDirFlags = (who = {}, base = DATA_DIR) => ['--gemini-dir', agyGeminiDir(who?.userId, base), '--app-data-dir', agyAppDir(who?.userId, base)];

/** Флаги Antigravity с каталогами сотрудника: одинаковые для входа и для сессии. */
export const agyDirsArgs = (who = {}, base = DATA_DIR) => {
  ensureAgyDirs(who, base);
  return agyDirFlags(who, base);
};
