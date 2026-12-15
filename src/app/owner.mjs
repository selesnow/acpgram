// @ts-check
// Замок проекта приложения: один проект — один экземпляр бота. Два git-стража на одном репозитории делали бы снимки
// и откаты одновременно и стирали бы записи друг друга. Замок — файл <project>/.git/acpgram-owner.json
// (внутри .git: не попадает в рабочее дерево и в git status). Все зависимости — аргументами (для тестов).
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homeKey } from '../instances.mjs';

/** Heartbeat владельца старше этого срока считается потерянным: pid мог быть переиспользован системой. */
export const OWNER_STALE_MS = 10 * 60_000;

/**
 * @typedef {{home: string, instance: string|null, pid: number, at: number}} OwnerRecord
 * @typedef {{ok: true, skipped?: boolean} | {ok: false, owner: OwnerRecord}} ClaimResult
 */

/** Путь замка: <project>/.git/acpgram-owner.json. */
export const ownerPath = (/** @type {string} */ project) => join(project, '.git', 'acpgram-owner.json');

/** Процесс жив: kill(pid, 0). EPERM (чужая учётная запись) — считаем живым: безопасная сторона. */
export function defaultIsAlive(/** @type {number} */ pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM';
  }
}

/** Замок нужен только при обычном репозитории (.git — папка): без git стража нет, у worktree .git — файл. */
const hasGitDir = (/** @type {string} */ project) => {
  try {
    return statSync(join(project, '.git')).isDirectory();
  } catch {
    return false;
  }
};

/** Текущий владелец замка проекта (null — замка нет или файл повреждён). @returns {OwnerRecord|null} */
export function readOwner(/** @type {string} */ project) {
  try {
    const raw = JSON.parse(readFileSync(ownerPath(project), 'utf8'));
    if (raw && typeof raw.home === 'string' && Number.isInteger(raw.pid) && typeof raw.at === 'number') {
      return { home: raw.home, instance: typeof raw.instance === 'string' ? raw.instance : null, pid: raw.pid, at: raw.at };
    }
  } catch {
    /* нет файла или он повреждён — замок свободен */
  }
  return null;
}

function writeOwner(/** @type {string} */ project, /** @type {OwnerRecord} */ rec) {
  const file = ownerPath(project);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(rec)}\n`, 'utf8');
  try {
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Захват замка. Свободен, наш (папка данных совпадает) или владелец мёртв / не подаёт heartbeat → пишем себя.
 * Занят живым другим экземпляром → {ok:false, owner}. Нет папки .git — {ok:true, skipped:true}.
 * Ошибка записи не должна ронять бота: замок тогда пропускается.
 * @param {string} project
 * @param {{home: string, instance?: string|null, pid?: number, now?: number, isAlive?: (pid: number) => boolean, staleMs?: number}} o
 * @returns {ClaimResult}
 */
export function claimOwner(project, { home, instance = null, pid = process.pid, now = Date.now(), isAlive = defaultIsAlive, staleMs = OWNER_STALE_MS }) {
  if (!hasGitDir(project)) return { ok: true, skipped: true };
  const cur = readOwner(project);
  if (cur && homeKey(cur.home) !== homeKey(home) && isAlive(cur.pid) && now - cur.at < staleMs) return { ok: false, owner: cur };
  const rec = { home, instance, pid, at: now };
  if (!cur) {
    // свободный замок — эксклюзивным созданием файла: из двух одновременно стартующих экземпляров его получит один
    try {
      writeFileSync(ownerPath(project), `${JSON.stringify(rec)}
`, { encoding: 'utf8', flag: 'wx' });
      return { ok: true };
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') return { ok: true, skipped: true };
      const other = readOwner(project);
      if (other && homeKey(other.home) !== homeKey(home)) return { ok: false, owner: other };
      // файл есть, но повреждён или наш — перезаписываем ниже
    }
  }
  try {
    writeOwner(project, rec);
    // перехват мёртвого замка двумя процессами сразу: побеждает тот, чья запись осталась в файле
    const after = readOwner(project);
    if (after && homeKey(after.home) !== homeKey(home)) return { ok: false, owner: after };
  } catch {
    return { ok: true, skipped: true };
  }
  return { ok: true };
}

/** Обновление heartbeat — только если замок наш. @returns {boolean} */
export function touchOwner(/** @type {string} */ project, /** @type {{home: string, now?: number}} */ { home, now = Date.now() }) {
  const cur = readOwner(project);
  if (!cur || homeKey(cur.home) !== homeKey(home)) return false;
  try {
    writeOwner(project, { ...cur, at: now });
    return true;
  } catch {
    return false;
  }
}

/** Освобождение при остановке или смене проекта — только своего замка. @returns {boolean} */
export function releaseOwner(/** @type {string} */ project, /** @type {string} */ home) {
  const cur = readOwner(project);
  if (!cur || homeKey(cur.home) !== homeKey(home)) return false;
  try {
    rmSync(ownerPath(project), { force: true });
    return !existsSync(ownerPath(project));
  } catch {
    return false;
  }
}
