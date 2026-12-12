// @ts-check
// Папка проектов сотрудника: что администратор может назначить и как назначение применяется.
// Режимы (ROOT_MODES в projects.mjs): shared — весь корень, id — <корень>/<Telegram ID>, custom — своя папка внутри корня.
import { realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { APP_DIR, DATA_DIR, ENV_PATH } from './app.mjs';
import { ADMIN_ID, db, log } from './ctx.mjs';
import { CASE_INSENSITIVE_FS, ROOT, ROOT_MODES, customSegments, isWithin, prefOfUser, rootRel, samePath } from './projects.mjs';
import { exposedSecret } from './sandbox.mjs';
import { applyRootChange } from './state.mjs';

/**
 * Что не должно попасть в папку сотрудника: .env, данные бота (база, токены) и каталог приложения (исходники бота:
 * под песочницей сотрудник получил бы в них запись). Папка внутри любого из них или содержащая его — отказ.
 */
export const BOT_PATHS = Object.freeze([ENV_PATH, DATA_DIR, APP_DIR]);

/**
 * Можно ли назначить папку (путь от корня проектов) своей папкой сотрудника.
 * Нельзя: нет корня проектов, путь небезопасен, папки нет или она не каталог, в пути есть ссылка или junction (по ней
 * можно выйти за корень), папка лежит в данных бота или содержит секреты бота (`.env`, база, токены) — через `/files`
 * сотруднику открылись бы они.
 * @param {string} rel
 * @returns {{ok: true, rel: string, path: string} | {ok: false, code: 'noRoot'|'path'|'missing'|'link'|'secret'}}
 */
export function checkCustomRoot(rel, root = ROOT, secrets = BOT_PATHS) {
  if (!root) return { ok: false, code: 'noRoot' };
  const parts = customSegments(rel);
  if (!parts) return { ok: false, code: 'path' };
  const path = join(root, ...parts);
  let real;
  try {
    real = realpathSync.native(path);
    if (!statSync(real).isDirectory()) return { ok: false, code: 'missing' };
  } catch {
    return { ok: false, code: 'missing' };
  }
  if (!samePath(real, path)) return { ok: false, code: 'link' };
  // папка внутри данных бота (secrets содержит и их каталог) или содержащая секрет (.env, база) — нельзя
  if (secrets.some((s) => s && isWithin(path, s)) || exposedSecret(path, secrets)) return { ok: false, code: 'secret' };
  return { ok: true, rel: parts.join('/'), path };
}

/**
 * Пересечения папки rel (путь от корня проектов) с папками других сотрудников: outer — их папка совпадает с rel или
 * содержит её (сотрудник увидит и эту папку, и всё в ней), inner — их папка лежит внутри rel (эти пользователи
 * окажутся видны тому, кому назначают rel). Учитываются личные папки по ID и свои; общий корень — не пересечение.
 * @returns {{outer: object[], inner: object[]}} строки users
 */
export function overlaps(userId, rel) {
  const key = (x) => (CASE_INSENSITIVE_FS ? x.toLowerCase() : x);
  const mine = key(rel);
  const outer = [];
  const inner = [];
  for (const u of db.listUsers()) {
    if (u.user_id === userId || u.status !== 'active') continue;
    const theirs = rootRel(u.user_id, prefOfUser(u));
    if (!theirs) continue;
    const other = key(theirs);
    if (mine === other || mine.startsWith(`${other}/`)) outer.push(u);
    else if (other.startsWith(`${mine}/`)) inner.push(u);
  }
  return { outer, inner };
}

/** Результат проверки для папки на диске (навигатор администратора): путь от корня проектов. */
export const checkRootDir = (dir, root = ROOT, secrets = BOT_PATHS) =>
  root && dir && isWithin(dir, root) && !samePath(dir, root) ? checkCustomRoot(relative(root, dir), root, secrets) : { ok: false, code: /** @type {const} */ ('path') };

/**
 * Назначает сотруднику папку проектов и применяет её: сессии закрываются, лишний проект сбрасывается.
 * @param {number} userId
 * @param {string|null} mode shared | id | custom; null — по общей настройке USER_WORKSPACES
 * @param {string} [rel] для custom — путь от корня проектов
 * @returns {{ok: true, unchanged?: true} | {ok: false, code: string}}
 */
export function assignRoot(userId, mode, rel = '', root = ROOT) {
  const user = db.getUser(userId);
  // администратор всегда видит весь корень: его настройка ни на что не влияла бы, а смена закрыла бы его сессии
  if (userId === ADMIN_ID || !user || user.status !== 'active') return { ok: false, code: 'noUser' };
  if (mode !== null && !ROOT_MODES.includes(mode)) return { ok: false, code: 'mode' };
  let path = null;
  if (mode === 'custom') {
    const check = checkCustomRoot(rel, root);
    if (!check.ok) return check;
    path = check.rel;
  } else if (mode === 'id' && !root) return { ok: false, code: 'noRoot' };
  // то же самое уже назначено: ничего не меняем — сессии сотрудника не трогаем и не уведомляем
  if ((user.root_mode ?? null) === mode && (mode !== 'custom' || user.root_path === path)) return { ok: true, unchanged: true };
  if (db.setUserRoot(userId, mode, path)?.changes !== 1) return { ok: false, code: 'save' };
  applyRootChange(userId);
  log('папка проектов сотрудника', userId, '→', mode ?? 'по умолчанию', path ?? '');
  return { ok: true };
}
