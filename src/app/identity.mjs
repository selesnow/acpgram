// @ts-check
// Личность пользователя для агента: переменные ACPGRAM_*. Навыки, скрипты и MCP приложения сами решают по ним, какие
// данные доступны этому человеку (права проверяются на стороне источника данных, а не промптом). Задаёт только бот:
// агент и пользователь значения подменить не могут (extraEnv применяется последним), а унаследованные из окружения
// бота одноимённые переменные перекрываются.
import { isAppRecord } from './access.mjs';

/** Имена переменных личности (в песочницу проходят только они). */
export const IDENTITY_ENV_KEYS = Object.freeze(['ACPGRAM_USER_ID', 'ACPGRAM_USERNAME', 'ACPGRAM_FIRST_NAME', 'ACPGRAM_LEVEL', 'ACPGRAM_ROLE', 'ACPGRAM_LANG', 'ACPGRAM_WORKDIR', 'ACPGRAM_EMAIL', 'ACPGRAM_TZ']);

/** Значения для окружения: без переводов строк и управляющих символов, ограниченной длины. */
const clean = (/** @type {unknown} */ v) =>
  [...String(v ?? '')].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('').trim().slice(0, 200);

/**
 * workdir — абсолютный путь личной папки пользователя приложения (userFolders); без него переменная пустая (перекрывает унаследованную).
 * email — адрес из /profile (для доступа к документам), tz — действующий часовой пояс; пустые значения перекрывают унаследованные.
 * @param {{userId: number, username?: string|null, firstName?: string|null, level?: string|null, admin?: boolean, lang?: string|null, workdir?: string|null, email?: string|null, tz?: string|null}} u
 * @returns {Record<string, string>}
 */
export function identityEnv({ userId, username, firstName, level, admin = false, lang, workdir = null, email = null, tz = null }) {
  // роль: admin — главный администратор, app — пользователь приложения, иначе разработчик
  const role = admin ? 'admin' : isAppRecord({ level }) ? 'app' : 'developer';
  return {
    ACPGRAM_USER_ID: String(userId),
    ACPGRAM_USERNAME: clean(username),
    ACPGRAM_FIRST_NAME: clean(firstName),
    ACPGRAM_LEVEL: admin ? 'admin' : clean(level),
    ACPGRAM_ROLE: role,
    ACPGRAM_LANG: clean(lang),
    ACPGRAM_WORKDIR: workdir ? String(workdir) : '',
    ACPGRAM_EMAIL: clean(email),
    ACPGRAM_TZ: clean(tz),
  };
}
