// Личный вход сотрудников: у каждого свой каталог настроек и входа движка в data/homes/<id>/…
// Пользователю приложения (who.envHome) каталоги даёт изолированная среда data/app-homes/<id>/…: там же лежит
// HOME и каталоги движков, поэтому глобальные настройки учётной записи бота не читаются.
// Вход выполняет сам CLI и сам сохраняет его в этом каталоге: бот токены подписок не перехватывает и не хранит.
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from '../../app.mjs';

/** Домашний каталог пользователя: изолированный envHome (пользователь приложения) или data/homes/<id>. */
export function userHome(who, base = DATA_DIR) {
  const o = who && typeof who === 'object' ? who : { userId: who };
  if (o.envHome) return String(o.envHome);
  return join(base, 'homes', String(o.userId ?? 0));
}

/** Каталог движка у сотрудника: data/homes/<id>/<имя> или <envHome>/<имя> в изолированной среде приложения. */
export const homeDir = (who, name, base = DATA_DIR) => join(userHome(who, base), name);

/** Каталог движка у сотрудника: data/homes/<id>/<имя> (например, `.claude`, `.codex`). */
export const personalDir = (userId, name, base = DATA_DIR) => homeDir({ userId }, name, base);

function makePrivate(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch (error) {
    if (process.platform !== 'win32') throw error;
  }
  return dir;
}

/** Создаёт домашний каталог пользователя (изолированный или личный), доступный только владельцу учётной записи. */
export function ensureUserHome(who, base = DATA_DIR) {
  return makePrivate(userHome(who, base));
}

/** Создаёт каталог сотрудника, доступный только владельцу учётной записи, и возвращает путь. */
export function ensurePersonalDir(userId, name, base = DATA_DIR) {
  return ensureHomeDir({ userId }, name, base);
}

/** Создаёт каталог движка внутри домашнего каталога пользователя (изолированного или личного). */
export function ensureHomeDir(who, name, base = DATA_DIR) {
  return makePrivate(homeDir(who, name, base));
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

/** Удаляет каталог движка внутри домашнего каталога пользователя (изолированного или личного). */
export const removeHomeDir = (who, name, base = DATA_DIR) =>
  rmSync(homeDir(who, name, base), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
