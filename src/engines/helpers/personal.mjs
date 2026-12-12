// Личный вход сотрудников: у каждого свой каталог настроек и входа движка в data/homes/<id>/…
// Вход выполняет сам CLI и сам сохраняет его в этом каталоге: бот токены подписок не перехватывает и не хранит.
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../../app.mjs';

/** Каталог движка у сотрудника: data/homes/<id>/<имя> (например, `.claude`, `.codex`). */
export const personalDir = (userId, name, base = DATA_DIR) => join(base, 'homes', String(userId ?? 0), name);

/** Создаёт каталог сотрудника, доступный только владельцу учётной записи, и возвращает путь. */
export function ensurePersonalDir(userId, name, base = DATA_DIR) {
  const dir = personalDir(userId, name, base);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch (error) {
    if (process.platform !== 'win32') throw error;
  }
  return dir;
}

/**
 * Статус личных ключей для personal.status: 'apiKey', если у сотрудника задан хотя бы один из ключей names
 * (who.auth.keys кладёт бот из базы), иначе 'unknown'.
 */
export const personalKeyStatus = (names) => (who) => (names.some((name) => String(who?.auth?.keys?.[name] ?? '').trim()) ? 'apiKey' : 'unknown');

/** Удаляет файлы входа из каталога (выход из учётной записи); отсутствующие пропускаются. */
export function removePersonalFiles(dir, names) {
  for (const name of names) rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** Удаляет весь личный каталог движка у сотрудника (отзыв доступа): вход, настройки и данные. */
export const removePersonalDir = (userId, name, base = DATA_DIR) =>
  rmSync(personalDir(userId, name, base), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
