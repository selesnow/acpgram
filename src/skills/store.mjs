// @ts-check
// Сохранённый список команд агента для пары «движок + проект»: по нему /skills отвечает без запуска агента.

/** @typedef {Record<string, (...args: any[]) => any>} SettingsDb */

export const skillListKey = (/** @type {number} */ userId, /** @type {string} */ engineId, /** @type {string} */ project) => `skills:list:${userId}:${engineId}:${project}`;

/**
 * Запоминает имена объявленных агентом команд. Пустой список не сохраняется.
 * @param {SettingsDb} db @param {number} userId @param {string} engineId @param {string} project @param {{name: string}[]} commands
 */
export function saveSkillList(db, userId, engineId, project, commands) {
  if (commands.length) db.setSetting(skillListKey(userId, engineId, project), JSON.stringify(commands.map((c) => ({ name: c.name }))));
}
