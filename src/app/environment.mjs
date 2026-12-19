// @ts-check
// Изолированная среда пользователя приложения: свой HOME и каталоги настроек движков на каждого пользователя
// (data/app-homes/<id>, отдельно от личных каталогов разработчиков data/homes/<id>) и синхронизация общих
// настроек приложения из проекта (.acpgram/home → изолированный HOME).
import { chmodSync, closeSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { DATA_DIR } from '../app.mjs';
import { readRegularBuffer } from '../safeFs.mjs';

/** Относительный путь шаблона общих настроек приложения в проекте. */
export const APP_HOME_TEMPLATE = '.acpgram/home';
const MAX_TEMPLATE_FILES = 1000;
const MAX_TEMPLATE_DEPTH = 12;
const MAX_TEMPLATE_BYTES = 512 * 1024;

/** Изолированный домашний каталог пользователя приложения: data/app-homes/<id>. */
export const appEnvHome = (/** @type {number|string} */ userId, /** @type {string} */ base = DATA_DIR) =>
  join(base, 'app-homes', String(userId ?? 0));

/** Создаёт каталог с правами владельца (на Windows chmod не критичен). */
function ensurePrivateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch (error) {
    if (process.platform !== 'win32') throw error;
  }
  return dir;
}

/** Создаёт корень изолированной среды и стандартные каталоги (XDG и Windows AppData) внутри него. */
export function ensureIsolatedHome(home) {
  const dir = ensurePrivateDir(String(home));
  for (const rel of ['AppData/Roaming', 'AppData/Local', '.config', '.cache', '.local/share', '.local/state']) {
    ensurePrivateDir(join(dir, ...rel.split('/')));
  }
  return dir;
}

/** Переменные, которые в изолированной среде допустимы только из настроек самого приложения (не из окружения бота). */
const ISOLATION_ENV_NAMES = new Set([
  'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME',
  'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME', 'GEMINI_CLI_SYSTEM_SETTINGS_PATH',
  'GROK_HOME', 'QWEN_HOME', 'QWEN_SETTINGS_FILE', 'COPILOT_HOME',
  'OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR', 'OPENCODE_CONFIG_CONTENT',
]);

/** Убирает из унаследованного окружения пути глобальных настроек движков (имена без учёта регистра). */
export function stripIsolationEnv(env) {
  for (const key of Object.keys(env ?? {})) {
    if (ISOLATION_ENV_NAMES.has(key.toUpperCase())) delete env[key];
  }
  return env;
}

/**
 * Переменные окружения для изолированного HOME (на всех платформах): движки и утилиты, использующие os.homedir()
 * или стандартные каталоги, не видят домашнюю папку учётной записи бота.
 * @param {string} home
 * @returns {Record<string, string>}
 */
export function appIsolationEnv(home) {
  const dir = String(home);
  ensureIsolatedHome(dir);
  return {
    HOME: dir,
    USERPROFILE: dir,
    APPDATA: join(dir, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(dir, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(dir, '.config'),
    XDG_DATA_HOME: join(dir, '.local', 'share'),
    XDG_CACHE_HOME: join(dir, '.cache'),
    XDG_STATE_HOME: join(dir, '.local', 'state'),
  };
}

/** Создаёт каталог назначения безопасно: ни один компонент не ссылка и не файл. */
function targetDir(root, relParts) {
  const rootInfo = lstatSync(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error('app env home is not a directory');
  let cur = root;
  for (const part of relParts) {
    cur = join(cur, part);
    try {
      const info = lstatSync(cur);
      if (info.isSymbolicLink() || !info.isDirectory()) return null;
    } catch (e) {
      if (/** @type {any} */ (e)?.code !== 'ENOENT') throw e;
      try {
        mkdirSync(cur, { mode: 0o700 });
      } catch (err) {
        if (/** @type {any} */ (err)?.code !== 'EEXIST') throw err;
      }
    }
  }
  return cur;
}

/** Атомарная запись буфера в новый/существующий файл внутри каталога изолированного HOME. */
function writeFileAtomic(file, data, mode) {
  const tmp = join(dirname(file), `.acpgram-${randomBytes(8).toString('hex')}.tmp`);
  let fd;
  try {
    fd = openSync(tmp, 'wx', mode);
    let offset = 0;
    while (offset < data.length) offset += writeSync(fd, data, offset, data.length - offset);
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, file);
  } catch (e) {
    if (fd != null) {
      try {
        closeSync(fd);
      } catch {
        /* уже закрыт */
      }
    }
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* временный файл не создан */
    }
    throw e;
  }
}

/**
 * Обходит шаблон .acpgram/home в проекте без перехода по ссылкам. Возвращает список обычных файлов
 * [{rel, parts, size, mode}] и замечания [{rel, code}].
 * @param {string} project
 */
export function inspectAppHomeTemplate(project) {
  const root = join(project, ...APP_HOME_TEMPLATE.split('/'));
  /** @type {{rel: string, parts: string[], size: number, mode: number}[]} */
  const files = [];
  /** @type {{rel: string, code: string}[]} */
  const issues = [];
  let rootInfo;
  try {
    rootInfo = lstatSync(root);
  } catch (e) {
    if (/** @type {any} */ (e)?.code === 'ENOENT') return { state: /** @type {const} */ ('none'), files, issues };
    return { state: /** @type {const} */ ('bad'), files, issues: [{ rel: APP_HOME_TEMPLATE, code: 'unreadable' }] };
  }
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return { state: /** @type {const} */ ('bad'), files, issues: [{ rel: APP_HOME_TEMPLATE, code: 'notDir' }] };
  const walk = (dir, relParts, depth) => {
    if (depth > MAX_TEMPLATE_DEPTH) {
      issues.push({ rel: relParts.join('/') || APP_HOME_TEMPLATE, code: 'tooDeep' });
      return;
    }
    let names;
    try {
      names = readdirSync(dir, { withFileTypes: true });
    } catch {
      issues.push({ rel: relParts.join('/') || APP_HOME_TEMPLATE, code: 'unreadable' });
      return;
    }
    for (const entry of names.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.name || entry.name === '.' || entry.name === '..') continue;
      const full = join(dir, entry.name);
      const parts = [...relParts, entry.name];
      let info;
      try {
        info = lstatSync(full);
      } catch {
        issues.push({ rel: parts.join('/'), code: 'unreadable' });
        continue;
      }
      if (info.isSymbolicLink()) {
        issues.push({ rel: parts.join('/'), code: 'link' });
        continue;
      }
      if (info.isDirectory()) {
        walk(full, parts, depth + 1);
        continue;
      }
      if (!info.isFile()) {
        issues.push({ rel: parts.join('/'), code: 'notFile' });
        continue;
      }
      if (files.length >= MAX_TEMPLATE_FILES) {
        if (!issues.some((i) => i.code === 'tooMany')) issues.push({ rel: APP_HOME_TEMPLATE, code: 'tooMany' });
        return;
      }
      if (info.size > MAX_TEMPLATE_BYTES) {
        issues.push({ rel: parts.join('/'), code: 'tooBig' });
        continue;
      }
      files.push({ rel: parts.join('/'), parts, size: info.size, mode: info.mode & 0o777 });
    }
  };
  walk(root, [], 0);
  return { state: /** @type {const} */ ('ok'), files, issues };
}

/**
 * Синхронизирует общие настройки приложения из .acpgram/home в изолированный HOME пользователя.
 * Файлы шаблона перезаписывают одноимённые файлы в HOME (настройки приложения авторитетны),
 * личные файлы (вход, сессии, история), которых нет в шаблоне, не трогаются.
 * @param {{project: string, userId: number|string, base?: string}} opts
 * @returns {{files: number, skipped: number, issues: {rel: string, code: string}[]}}
 */
export function syncAppHome({ project, userId, base = DATA_DIR }) {
  const home = ensureIsolatedHome(appEnvHome(userId, base));
  const scanned = inspectAppHomeTemplate(project);
  if (scanned.state !== 'ok') return { files: 0, skipped: 0, issues: scanned.issues };
  let copied = 0;
  const issues = [...scanned.issues];
  for (const file of scanned.files) {
    const dirParts = file.parts.slice(0, -1);
    const name = file.parts[file.parts.length - 1];
    if (!name) continue;
    let dir;
    try {
      dir = targetDir(home, dirParts);
    } catch {
      issues.push({ rel: file.rel, code: 'badTarget' });
      continue;
    }
    if (!dir) {
      issues.push({ rel: file.rel, code: 'badTarget' });
      continue;
    }
    const target = join(dir, name);
    let data;
    try {
      data = readRegularBuffer(join(project, ...APP_HOME_TEMPLATE.split('/'), ...file.parts), { maxBytes: MAX_TEMPLATE_BYTES });
    } catch {
      issues.push({ rel: file.rel, code: 'unreadable' });
      continue;
    }
    try {
      const existing = lstatSync(target);
      if (existing.isDirectory() || existing.isSymbolicLink()) {
        issues.push({ rel: file.rel, code: 'badTarget' });
        continue;
      }
    } catch (e) {
      if (/** @type {any} */ (e)?.code !== 'ENOENT') {
        issues.push({ rel: file.rel, code: 'badTarget' });
        continue;
      }
    }
    try {
      // права только владельца (минимум rw для повторной синхронизации на Windows), бит +x для хуков сохраняется
      writeFileAtomic(target, data, (file.mode & 0o700) | 0o600);
      copied += 1;
    } catch {
      issues.push({ rel: file.rel, code: 'writeFailed' });
    }
  }
  return { files: copied, skipped: issues.length, issues };
}

/**
 * Подготовка изолированной среды перед запуском агента/входом: каталоги и (если передан project) синхронизация
 * общих настроек приложения.
 * @param {{userId: number|string, project?: string|null, base?: string}} opts
 */
export function prepareAppEnv({ userId, project = null, base = DATA_DIR }) {
  const home = ensureIsolatedHome(appEnvHome(userId, base));
  if (!project) return { home, files: 0, skipped: 0, issues: [] };
  return { home, ...syncAppHome({ project, userId, base }) };
}
