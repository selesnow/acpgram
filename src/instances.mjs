// @ts-check
// Реестр экземпляров на одном сервере: имя → папка данных, служба. Общий для учётной записи ОС (~/.acpgram/instances.json).
// Секретов в реестре нет: токен Telegram хранится только как короткий хеш — чтобы заранее заметить два экземпляра с одним токеном.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/**
 * @typedef {{name: string|null, home: string, service: string, tokenHash?: string|null, updatedAt?: string}} InstanceEntry
 */

/**
 * Путь реестра: не зависит от ACPGRAM_HOME — один файл для всех экземпляров учётной записи.
 * ACPGRAM_REGISTRY — явный путь (для тестов и нестандартных установок).
 */
export const registryPath = (home = undefined, env = process.env) => (home ? join(home, '.acpgram', 'instances.json') : env.ACPGRAM_REGISTRY || join(homedir(), '.acpgram', 'instances.json'));

/** Первые 16 символов sha256 токена; пустой токен — null. */
export const tokenHash = (/** @type {string|undefined|null} */ token) => (token ? createHash('sha256').update(String(token)).digest('hex').slice(0, 16) : null);

/** Ключ папки: реальный путь (если папки нет — абсолютный), на Windows без учёта регистра. */
export function homeKey(/** @type {string} */ path, platform = process.platform) {
  let p;
  try {
    p = realpathSync.native(path);
  } catch {
    p = resolve(path);
  }
  return platform === 'win32' ? p.toLowerCase() : p;
}

/**
 * Читает реестр. Нет файла → []; повреждённый → [] и предупреждение (не роняем ни бота, ни команды).
 * @returns {InstanceEntry[]}
 */
export function readRegistry(path = registryPath(), warn = console.warn) {
  if (!existsSync(path)) return [];
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    const list = Array.isArray(data) ? data : data?.instances;
    if (!Array.isArray(list)) throw new Error('not a list');
    return list.filter((e) => e && typeof e.home === 'string');
  } catch (e) {
    warn(`instances.json: ${e instanceof Error ? e.message : e} — реестр игнорируется (${path})`);
    return [];
  }
}

/** Атомарная запись: во временный файл рядом, затем rename. */
function writeRegistry(/** @type {InstanceEntry[]} */ list, path) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ instances: list }, null, 2)}\n`, 'utf8');
  try {
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Добавляет или обновляет запись; ключ — папка данных (имя можно сменить).
 * @param {{name?: string|null, home: string, service: string, tokenHash?: string|null}} entry
 */
export function upsertInstance(entry, path = registryPath(), now = new Date()) {
  const key = homeKey(entry.home);
  const list = readRegistry(path).filter((e) => homeKey(e.home) !== key);
  const prev = readRegistry(path).find((e) => homeKey(e.home) === key);
  list.push({
    name: entry.name ?? null,
    home: resolve(entry.home),
    service: entry.service,
    // новый хеш не передан (токен не менялся или не читали) — оставляем прежний
    tokenHash: entry.tokenHash === undefined ? (prev?.tokenHash ?? null) : entry.tokenHash,
    updatedAt: now.toISOString(),
  });
  writeRegistry(list, path);
}

/** Удаляет запись по папке данных. */
export function removeInstance(/** @type {string} */ home, path = registryPath()) {
  if (!existsSync(path)) return;
  const key = homeKey(home);
  const list = readRegistry(path);
  const next = list.filter((e) => homeKey(e.home) !== key);
  if (next.length !== list.length) writeRegistry(next, path);
}

/**
 * Проверки перед регистрацией.
 * - имя занято другой папкой → {ok:false, key:'inst.nameTaken', other};
 * - тот же токен у другой папки → ok:true, но warn=[{key:'inst.tokenShared', other}].
 * @param {{name: string|null, home: string, registry: InstanceEntry[], tokenHash?: string|null}} p
 * @returns {{ok: boolean, key?: string, other?: InstanceEntry, warn: {key: string, other: InstanceEntry}[]}}
 */
export function checkConflicts({ name, home, registry, tokenHash: hash = null }) {
  const key = homeKey(home);
  const others = registry.filter((e) => homeKey(e.home) !== key);
  const taken = name ? others.find((e) => e.name === name) : others.find((e) => !e.name);
  if (taken) return { ok: false, key: 'inst.nameTaken', other: taken, warn: [] };
  const warn = hash ? others.filter((e) => e.tokenHash === hash).map((other) => ({ key: 'inst.tokenShared', other })) : [];
  return { ok: true, warn };
}
