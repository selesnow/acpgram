// Очистка личных папок пользователей приложения (userFolders): файлы старше retentionDays удаляются раз в сутки,
// как загрузки по FILES_KEEP_DAYS. Личная папка — подпапка writable с числовым именем (Telegram ID): прочие подпапки
// и файлы writable (шаблоны, данные приложения) не трогаются. Удаляются отдельные старые файлы, а не каталоги целиком:
// у каталога время изменения не меняется при правке файла внутри. Опустевшие каталоги внутри личной папки убираются.
import { lstat, readdir, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { appConfig, appProject } from './app/config.mjs';
import { db } from './ctx.mjs';

/** Имя личной папки: Telegram ID пользователя. */
export const isUserFolderName = (/** @type {string} */ name) => /^\d{1,20}$/.test(name);

/** Личная папка известного пользователя бота (есть запись в базе): числовые папки данных приложения («2024/») — не личные. */
export const isKnownUserFolder = (/** @type {string} */ name) => isUserFolderName(name) && Boolean(db.getUser(Number(name)));

/** Удаляет старые файлы в каталоге рекурсивно (ссылки не разыменовываются). @returns {Promise<number>} */
async function sweepDir(dir, maxAgeMs, now) {
  let removed = 0;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = join(dir, e.name);
    try {
      if (e.isDirectory()) {
        removed += await sweepDir(p, maxAgeMs, now);
        await rmdir(p).catch(() => {}); // только пустой каталог
        continue;
      }
      const info = await lstat(p);
      if (now - info.mtimeMs > maxAgeMs) {
        await rm(p, { force: true });
        removed++;
      }
    } catch {
      /* файл исчез или занят — пропускаем */
    }
  }
  return removed;
}

/** @returns {Promise<number>} число удалённых файлов */
export async function cleanupUserFolders(config = appConfig(), project = appProject(), now = Date.now(), isUserDir = isKnownUserFolder) {
  if (!config?.userFolders || !project) return 0;
  const age = config.retentionDays * 24 * 3600_000;
  let removed = 0;
  for (const w of config.writable) {
    const root = join(project, ...w.split('/').filter(Boolean));
    const dirs = await readdir(root, { withFileTypes: true }).catch(() => []);
    for (const d of dirs) if (d.isDirectory() && isUserDir(d.name)) removed += await sweepDir(join(root, d.name), age, now);
  }
  return removed;
}
