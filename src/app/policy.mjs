// @ts-check
// Политика приложения: что из выданного сотруднику реально доступно пользователю приложения. Всё — пересечение
// «рамка приложения (app.json) ∩ выданное в карточке сотрудника»: приложение задаёт рамку, администратор может её
// сузить, но не расширить. Модуль чистый: конфиг и права передаются аргументами.

/** @typedef {import('./config.mjs').AppConfig} AppConfig */

/**
 * Движки пользователя приложения: движок по умолчанию приложения (всегда) и разрешённые приложением движки,
 * выданные в карточке (extra). Нет конфига — пусто (fail-closed).
 * @param {AppConfig|null} config @param {string[]} extra движки, выданные в карточке сотрудника
 */
export function appGrantedEngines(config, extra) {
  if (!config) return [];
  const def = config.engines.default;
  const ids = Object.keys(config.engines.allowed).filter((id) => id !== def && extra.includes(id));
  return [def, ...ids];
}

/** Движок по умолчанию пользователя приложения или null. */
export const appDefaultEngine = (/** @type {AppConfig|null} */ config) => config?.engines.default ?? null;

/**
 * Ограничение моделей: список id или null (любые). Пересечение политики приложения и ограничения из карточки.
 * Нет конфига или движок не разрешён приложением — пустой список (ничего не разрешено).
 * @param {AppConfig|null} config @param {string} engineId @param {string[]|null} card ограничение из карточки (null — нет)
 * @returns {string[]|null}
 */
export function appModelRestriction(config, engineId, card) {
  const policy = config?.engines.allowed[engineId];
  if (!policy) return [];
  if (policy.models.mode === 'any') return card;
  return card ? policy.models.values.filter((id) => card.includes(id)) : [...policy.models.values];
}

/**
 * Способ входа пользователя приложения в движок: 'shared' | 'personal' | null («выбирает сам»).
 * shared / personal задаются жёстко; both — по выбору пользователя (null), умолчание общий вход.
 * @param {AppConfig|null} config @param {string} engineId @returns {'shared'|'personal'|null}
 */
export function appAuthMode(config, engineId) {
  const auth = config?.engines.allowed[engineId]?.auth;
  return auth === 'personal' ? 'personal' : auth === 'both' ? null : 'shared';
}

/**
 * Возможности интерфейса пользователя приложения — от них зависит маска команд.
 * @param {AppConfig|null} config @param {string[]} granted движки пользователя (appGrantedEngines ∩ доступные на сервере)
 * @param {{scheduleOpen?: boolean}} [opts]
 */
export function appCaps(config, granted, { scheduleOpen = false } = {}) {
  if (!config) return { engineChoice: false, modelChoice: false, login: false, schedule: false, templates: false };
  const allowed = config.engines.allowed;
  const engineChoice = config.engines.mode === 'choice' && granted.length > 1;
  const modelChoice = granted.some((id) => {
    const m = allowed[id]?.models;
    return m && (m.mode === 'any' || (m.mode === 'list' && m.values.length > 1));
  });
  const login = granted.some((id) => allowed[id]?.auth !== 'shared');
  return { engineChoice, modelChoice, login, schedule: scheduleOpen && config.schedule.enabled, templates: config.templates?.enabled === true };
}

/** Команды, которые пользователю приложения всегда доступны. */
export const APP_BASE_COMMANDS = Object.freeze(['start', 'help', 'new', 'stop', 'close', 'exit', 'sessions', 'topics', 'language', 'lang', 'profile', 'support', 'keyboard', 'skills']);

/**
 * Разрешена ли команда пользователю приложения. Список «белый»: всё, чего в нём нет (project, files, git,
 * административные и будущие команды), закрыто.
 * @param {string} name @param {ReturnType<typeof appCaps>} caps
 */
export function appCommandAllowed(name, caps) {
  if (APP_BASE_COMMANDS.includes(name)) return true;
  if (name === 'engine') return caps.engineChoice;
  if (name === 'model') return caps.modelChoice;
  if (name === 'login') return caps.login;
  if (name === 'schedule') return caps.schedule;
  if (name === 'templates') return caps.templates;
  return false;
}
