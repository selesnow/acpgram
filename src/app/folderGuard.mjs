// @ts-check
// Страж личных папок (userFolders). Git-страж охраняет проект вне writable, но внутри writable не смотрит, а личные
// папки обычно ещё и в .gitignore (git видит их целиком, без отдельных файлов). Поэтому здесь — снимок файлов на диске
// (размер и время изменения) до хода и сравнение после.
//
// Удаляется только то, что ход точно не имел права создавать: новые файлы в личной папке другого пользователя
// приложения — и только после копии в карантин. Остальное (корень writable, прочие подпапки, правки и удаления)
// лишь сообщается администратору: туда же пишут разработчики, администратор и плановые скрипты приложения, а страж
// не знает, кто именно записал файл. Свои папки — пользователя и тех, чьи ходы шли одновременно.
import { cpSync, lstatSync, mkdirSync, rmSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export const MAX_SNAPSHOT_FILES = 20_000;
const MAX_QUARANTINE_BYTES = 5 * 1024 * 1024;

/** @typedef {{files: Map<string, string>, truncated: boolean}} FolderSnapshot путь от проекта (с «/») → «размер:время» */

/** Самая длинная папка writable, в которой лежит путь (папки могут быть вложены: «out/» и «out/sub/»). */
export function writableOf(/** @type {string} */ rel, /** @type {string[]} */ writable) {
  let best = null;
  for (const w of writable) if (rel.startsWith(w) && (!best || w.length > best.length)) best = w;
  return best;
}

/** Первый сегмент пути после папки writable (имя личной папки) или null. */
export function folderOf(/** @type {string} */ rel, /** @type {string[]} */ writable) {
  const w = writableOf(rel, writable);
  if (!w) return null;
  const rest = rel.slice(w.length).split('/');
  return rest.length > 1 ? rest[0] : null;
}

/** Снимок файлов во всех папках writable (асинхронно: обход больших папок не останавливает бота). */
export async function snapshotFolders(/** @type {string} */ project, /** @type {string[]} */ writable, max = MAX_SNAPSHOT_FILES) {
  /** @type {Map<string, string>} */
  const files = new Map();
  let truncated = false;
  const walk = async (/** @type {string} */ abs, /** @type {string} */ rel) => {
    const entries = await readdir(abs, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (files.size >= max) {
        truncated = true;
        return;
      }
      const a = join(abs, e.name);
      const r = `${rel}${e.name}`;
      if (e.isDirectory()) await walk(a, `${r}/`);
      else {
        const info = await lstat(a).catch(() => null);
        if (info) files.set(r, `${info.size}:${info.mtimeMs}`);
      }
    }
  };
  for (const w of writable) await walk(join(project, ...w.split('/').filter(Boolean)), w);
  return { files, truncated };
}

/**
 * Изменения хода вне своих папок.
 * removable — новые файлы в личной папке другого пользователя (isUserDir), их можно удалить; added — прочие новые
 * файлы вне своих папок (только сообщаются); changed, deleted — правки и удаления (только сообщаются).
 * При неполном снимке ничего не сравнивается: файлы за пределом обхода выглядели бы новыми или пропавшими.
 * @param {FolderSnapshot} before @param {FolderSnapshot} after
 * @param {{writable: string[], allowed: Set<string>, isUserDir: (name: string) => boolean}} o
 */
export function foreignChanges(before, after, { writable, allowed, isUserDir }) {
  const out = { removable: /** @type {string[]} */ ([]), added: /** @type {string[]} */ ([]), changed: /** @type {string[]} */ ([]), deleted: /** @type {string[]} */ ([]), truncated: before.truncated || after.truncated };
  if (out.truncated) return out;
  const own = (/** @type {string} */ p) => allowed.has(folderOf(p, writable) ?? '');
  for (const [p, sig] of after.files) {
    if (own(p)) continue;
    const was = before.files.get(p);
    if (was === undefined) {
      const owner = folderOf(p, writable);
      (owner && isUserDir(owner) ? out.removable : out.added).push(p);
    } else if (was !== sig) out.changed.push(p);
  }
  for (const p of before.files.keys()) if (!own(p) && !after.files.has(p)) out.deleted.push(p);
  return out;
}

/**
 * Удаляет файлы, сначала копируя их в карантин. Без копии (больше 5 МБ, ошибка копирования) файл не удаляется.
 * @returns {{removed: string[], skipped: string[], quarantine: string|null}}
 */
export function removeForeign(/** @type {string} */ project, /** @type {string[]} */ files, /** @type {string} */ quarantineDir) {
  const removed = [];
  const skipped = [];
  for (const rel of files) {
    const src = join(project, ...rel.split('/'));
    try {
      const info = lstatSync(src);
      if (!info.isFile() || info.size > MAX_QUARANTINE_BYTES) {
        skipped.push(rel);
        continue;
      }
      const dest = join(quarantineDir, ...rel.split('/'));
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(src, dest);
      rmSync(src, { force: true });
      removed.push(rel);
    } catch {
      skipped.push(rel);
    }
  }
  return { removed, skipped, quarantine: removed.length ? quarantineDir : null };
}
