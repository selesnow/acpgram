// @ts-check
// Режим входа сотрудников в движки: личный (у каждого своя учётная запись) или общий (вход и ключи администратора).
//
// Порядок: переопределение у сотрудника (users.auth_modes) → настройка движка (settings `engineAuth:<id>`) → умолчание.
// Умолчание — личный вход там, где движок его поддерживает (adapter.personal), иначе общий. Администратор всегда
// работает на своём входе. Бот на общий вход сам не переключается: если личного входа нет, сотрудник получает
// просьбу войти (/login), а ключи администратора процессу не передаются.
//
// Условия провайдеров: общий вход по подписке (Claude Pro/Max, ChatGPT, Copilot) передавать другим людям нельзя, а по
// API-ключу можно. Администратор вправе выдать общий режим и по подписке, но бот предупреждает об этом (sharedKind).
import { ADMIN_ID, db, isAppUser } from './ctx.mjs';
import { appConfig } from './app/config.mjs';
import { appEnvHome } from './app/environment.mjs';
import { appAuthMode } from './app/policy.mjs';
import { ENGINES, sharedKind } from './engines.mjs';

/** @typedef {'personal'|'shared'} AuthMode */

const MODES = new Set(['personal', 'shared']);
const isMode = (value) => typeof value === 'string' && MODES.has(value);
const settingKey = (engineId) => `engineAuth:${engineId}`;

/** JSON из строки; пусто или не разобралось — fallback. */
function parseMap(text) {
  try {
    const value = text ? JSON.parse(text) : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** Движок умеет личный вход сотрудника (у адаптера есть personal). */
export const supportsPersonal = (engine) => Boolean(engine?.personal);

/** Движок принимает от сотрудника только личный ключ API (входа в учётную запись из бота у него нет). */
export const keyOnly = (engine) => Boolean(engine?.personal?.keys && !engine.personal.login);

/** Настройка движка по умолчанию для сотрудников без своей: сохранённая или личный вход (если поддержан). */
export function authDefault(engineId) {
  /** @type {any} */
  const engine = ENGINES[engineId];
  if (!supportsPersonal(engine)) return 'shared';
  const saved = db.getSetting(settingKey(engineId));
  // движки без входа в учётную запись (только личные ключи API) по умолчанию общие: личный ключ сотрудник задаёт сам
  return isMode(saved) ? saved : engine.personal.defaultMode ?? 'personal';
}

/** Сохраняет настройку движка по умолчанию; null — вернуть умолчание (личный вход). */
export function setAuthDefault(engineId, mode) {
  if (!supportsPersonal(ENGINES[engineId])) return authDefault(engineId);
  if (isMode(mode)) db.setSetting(settingKey(engineId), mode);
  else db.deleteSetting(settingKey(engineId));
  return authDefault(engineId);
}

/** Переопределение сотрудника для движка: 'personal' | 'shared' | null («по настройке движка»). */
export function userAuthOverride(userId, engineId) {
  const value = parseMap(db.getUser(userId)?.auth_modes)[engineId];
  return isMode(value) ? value : null;
}

/** Отметка «личный режим включил сам сотрудник своим ключом» (а не администратор) — в той же карте режимов. */
const byKeyMark = (engineId) => `${engineId}@key`;

/**
 * Задаёт режим сотрудника для движка (null — по настройке движка). Возвращает итоговый режим.
 * byKey — режим включает сам сотрудник, задав личный ключ: «Выйти» вернёт его к настройке движка. Настройка
 * администратора (без byKey) снимает эту отметку и выходом сотрудника не отменяется.
 */
export function setUserAuthMode(userId, engineId, mode, { byKey = false } = {}) {
  const engine = ENGINES[engineId];
  if (!supportsPersonal(engine)) return 'shared';
  const map = parseMap(db.getUser(userId)?.auth_modes);
  if (isMode(mode)) map[engineId] = mode;
  else delete map[engineId];
  if (byKey && mode === 'personal') map[byKeyMark(engineId)] = true;
  else delete map[byKeyMark(engineId)];
  db.setUserAuthModes(userId, map);
  return authMode(userId, engine);
}

/** Личный режим сотрудника включён им самим (своим ключом), а не администратором. */
export const modeSetByKey = (userId, engineId) => parseMap(db.getUser(userId)?.auth_modes)[byKeyMark(engineId)] === true;

/**
 * Забывает режим сотрудника для движка (движок отозван): при повторной выдаче снова действует настройка движка, а не
 * прежний выбор администратора или отметка «включил сам ключом».
 */
export function clearUserAuthMode(userId, engineId) {
  const map = parseMap(db.getUser(userId)?.auth_modes);
  if (!(engineId in map) && !(byKeyMark(engineId) in map)) return;
  delete map[engineId];
  delete map[byKeyMark(engineId)];
  db.setUserAuthModes(userId, map);
}

/** Итоговый режим входа пользователя в движок. */
export function authMode(userId, engine) {
  if (!engine || userId === ADMIN_ID || !supportsPersonal(engine)) return 'shared';
  if (isAppUser(userId)) {
    // политика приложения: shared / personal заданы жёстко; both — выбирает сам пользователь, по умолчанию общий вход
    return appAuthMode(appConfig(), engine.id) ?? userAuthOverride(userId, engine.id) ?? 'shared';
  }
  return userAuthOverride(userId, engine.id) ?? authDefault(engine.id);
}

/** Работает ли пользователь в движке на личном входе. */
export const isPersonal = (userId, engine) => authMode(userId, engine) === 'personal';

/** Личные ключи API сотрудника в движке ({ИМЯ: значение}); у движка без личных ключей — пусто. */
export const personalKeys = (userId, engine) => (engine?.personal?.keys ? db.getEngineKeys(userId, engine.id) : {});

/** Изолированный HOME пользователя приложения (когда включена изоляция настроек) или null. */
export function appEnvHomeOf(userId) {
  if (!isAppUser(userId)) return null;
  return appConfig()?.isolated === true ? appEnvHome(userId) : null;
}

/** Часть who для процесса агента: режим входа и, на личном входе, личные ключи (createAgent берёт каталог входа из engine.personal.env). */
export function authWho(userId, engine) {
  const mode = authMode(userId, engine);
  const envHome = appEnvHomeOf(userId);
  return { auth: mode === 'personal' ? { mode, keys: personalKeys(userId, engine) } : { mode }, ...(envHome ? { envHome } : {}) };
}

const withEnvHome = (userId, rest = {}) => {
  const envHome = appEnvHomeOf(userId);
  return { ...rest, ...(envHome ? { envHome } : {}) };
};

/**
 * Состояние личного входа сотрудника: 'login' (вошёл), 'apiKey' (задан личный ключ) или 'unknown'.
 * Для движка без личного входа — null.
 */
export const personalStatus = (userId, engine) => (supportsPersonal(engine) ? engine.personal.status(withEnvHome(userId, { userId, auth: { mode: 'personal', keys: personalKeys(userId, engine) } })) : null);

/** Личный вход нужен, но ещё не выполнен: движок без входа не запускаем (у OpenCode бесплатные модели идут и так). */
export const personalNeedsLogin = (userId, engine) =>
  isPersonal(userId, engine) && engine.personal.loginRequired !== false && personalStatus(userId, engine) === 'unknown';

/**
 * Ключ текста «сначала войдите»: движку со входом в учётную запись — войти, движку только с личным ключом API
 * (Gemini, Qwen, Copilot) — прислать ключ. short — короткое предупреждение для экрана /engine.
 */
export const needLoginKey = (engine, short = false) =>
  `auth.${engine?.personal?.login ? 'needLogin' : 'needKey'}${short ? 'Short' : ''}`;

/** Сохраняет личный ключ сотрудника (только имя из personal.keys); true — записано. */
export function savePersonalKey(userId, engine, name, value) {
  if (!engine?.personal?.keys?.some((key) => key.name === name)) return false;
  return Boolean(db.saveEngineKey(userId, engine.id, name, String(value).trim()));
}

/** Удаляет личные ключи сотрудника в движке. */
export const clearPersonalKeys = (userId, engine) => {
  if (engine?.personal?.keys) db.deleteEngineKeys(userId, engine.id);
};

/**
 * Способ входа из бота для пользователя: администратор входит в общий вход (loginFromBot), сотрудник — в свой
 * (personal.login), а у движков без личного входа — в loginFromBot, если он доступен не только администратору.
 * @returns {object|null}
 */
export function loginSpecFor(userId, engine) {
  if (!engine) return null;
  if (userId === ADMIN_ID) return engine.loginFromBot ?? null;
  if (engine.personal) return engine.personal.login ?? null;
  return engine.loginFromBot && !engine.loginFromBot.admin ? engine.loginFromBot : null;
}

/** Вид общего входа администратора в движке: 'key' | 'subscription' | null (см. sharedKind). */
export const sharedAuthKind = (engine) => sharedKind(engine);

/**
 * Единовременный перенос на версии с режимами входа: кто уже работает с движками, продолжает на общем входе, как раньше
 * (владелец сам решает, кого перевести на личный вход). Новые сотрудники и новые выдачи получают умолчание — личный вход.
 * Закрепляются только движки, где умолчание — личный вход: у общих по умолчанию (Gemini, Qwen, Copilot) явная отметка
 * лишь помешала бы администратору позже сделать личный ключ обязательным. Метка в settings не даёт переносу
 * повториться; если какая-то запись не прошла, метка не ставится и перенос повторится при следующем запуске.
 * @param {(userId: number) => string[]} grantedFor движки, выданные сотруднику (с движком по умолчанию)
 * @returns {number} сколько сотрудников получили явный общий режим
 */
export function migrateAuthModes(grantedFor) {
  if (db.getSetting('engineAuthMigrated')) return 0;
  let changed = 0;
  let failed = false;
  for (const user of db.listUsers()) {
    if (user.status !== 'active' || user.user_id === ADMIN_ID) continue;
    const map = parseMap(user.auth_modes);
    let touched = false;
    for (const id of grantedFor(user.user_id)) {
      if (!supportsPersonal(ENGINES[id]) || isMode(map[id]) || authDefault(id) !== 'personal') continue;
      map[id] = 'shared';
      touched = true;
    }
    if (!touched) continue;
    if (db.setUserAuthModes(user.user_id, map)?.changes === 1) changed += 1;
    else failed = true; // ошибка базы: сотрудник иначе молча оказался бы на личном входе
  }
  if (!failed) db.setSetting('engineAuthMigrated', new Date().toISOString());
  return changed;
}
