// @ts-check
// Рабочие группы (этап 5D): раздел app.json → groups и чистые правила разбора сообщений группы — адресовано ли оно боту,
// какая в нём команда, кэш членства. Модуль ничего не знает о Telegram-запросах и базе.

/**
 * @typedef {{enabled: boolean, filesInPrivate: boolean}} Groups
 * @typedef {{field: string, code: string, vars?: Record<string, string|number>}} GroupsError
 */

/** Команды, доступные в группе: остальное — «напишите боту в личку». */
export const GROUP_COMMANDS = Object.freeze(['new', 'stop', 'help', 'support']);
/** Сколько живёт результат проверки членства в группе. */
export const MEMBER_TTL_MS = 10 * 60_000;
/**
 * Плановая проверка членства (sweep): Telegram спрашивается не о каждом участнике каждые 10 минут, а понемногу.
 * Недавно активного участника проверяем раз в час, остальных — раз в 12 часов; за один проход — не больше SWEEP_BUDGET запросов,
 * самые давние проверки первыми. Нагрузка на большую группу ограничена бюджетом, а не числом участников.
 */
export const SWEEP_BUDGET = 30;
export const ACTIVE_WINDOW_MS = 24 * 3600_000;
export const ACTIVE_RECHECK_MS = 3600_000;
export const IDLE_RECHECK_MS = 12 * 3600_000;

/**
 * Кого проверять в этом проходе.
 * @param {{chatId: number, userId: number}[]} members участники групп, получившие доступ через группу
 * @param {{now: number, seen: Map<string, number>, checked: Map<string, number>, budget?: number}} o
 *   seen — когда участник последний раз обращался к боту в группе, checked — когда его членство проверяли в последний раз
 * @returns {{chatId: number, userId: number}[]} не больше budget участников, самые давно не проверявшиеся — первыми
 */
export function dueMembers(members, { now, seen, checked, budget = SWEEP_BUDGET }) {
  const key = (/** @type {{chatId: number, userId: number}} */ m) => `${m.chatId}:${m.userId}`;
  return members
    .map((m) => {
      const lastSeen = seen.get(key(m)) ?? -Infinity;
      const every = now - lastSeen < ACTIVE_WINDOW_MS ? ACTIVE_RECHECK_MS : IDLE_RECHECK_MS;
      const last = checked.get(key(m)) ?? -Infinity;
      return { m, last, due: now - last >= every };
    })
    .filter((x) => x.due)
    .sort((a, b) => (a.last === b.last ? 0 : a.last - b.last))
    .slice(0, Math.max(0, budget))
    .map((x) => x.m);
}

/** Статусы участника, дающие доступ. */
export const MEMBER_STATUSES = Object.freeze(['member', 'administrator', 'creator']);

/**
 * Раздел groups: включение и место отправки файлов. Ошибки дописываются в errors.
 * @param {unknown} raw @param {GroupsError[]} errors @returns {Groups}
 */
export function normalizeGroups(raw, errors) {
  const isObj = raw !== null && typeof raw === 'object' && !Array.isArray(raw);
  if (raw !== undefined && !isObj) errors.push({ field: 'groups', code: 'notObject' });
  const o = isObj ? /** @type {Record<string, unknown>} */ (raw) : {};
  for (const key of ['enabled', 'filesInPrivate']) if (o[key] !== undefined && typeof o[key] !== 'boolean') errors.push({ field: `groups.${key}`, code: 'notBoolean' });
  return { enabled: o.enabled === true, filesInPrivate: o.filesInPrivate === true };
}

/**
 * @typedef {{type: string, offset: number, length: number, user?: {id: number}}} Entity
 * @typedef {{text?: string, entities?: Entity[], reply_to_message?: {from?: {id?: number}}}} GroupMessage
 */

const escapeRe = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Адресовано ли сообщение группы боту и что в нём осталось после удаления @упоминания и суффикса команды.
 * Адресовано, если: есть упоминание @бота, это ответ (реплай) на сообщение бота или команда вида /cmd@бот.
 * @param {GroupMessage} msg @param {{id: number, username: string}} bot
 * @returns {{addressed: boolean, text: string, command: {name: string, arg: string}|null, reason: 'mention'|'reply'|'command'|null}}
 */
export function addressing(msg, bot) {
  const raw = String(msg?.text ?? '');
  const handle = `@${bot.username}`.toLowerCase();
  const entities = (msg?.entities ?? []).filter((e) => e && Number.isInteger(e.offset) && Number.isInteger(e.length));
  /** @type {'mention'|'reply'|'command'|null} */
  let reason = null;
  /** @type {{name: string, arg: string}|null} */
  let command = null;

  const cmdEntity = entities.find((e) => e.type === 'bot_command' && e.offset === 0);
  if (cmdEntity) {
    const token = raw.slice(cmdEntity.offset, cmdEntity.offset + cmdEntity.length); // «/new@bot» или «/new»
    const at = token.indexOf('@');
    const name = (at === -1 ? token : token.slice(0, at)).slice(1).toLowerCase();
    if (at !== -1 && token.slice(at).toLowerCase() === handle) {
      reason = 'command';
      command = { name, arg: raw.slice(cmdEntity.offset + cmdEntity.length).trim() };
    } else if (at === -1 && msg?.reply_to_message?.from?.id === bot.id) {
      reason = 'reply';
      command = { name, arg: raw.slice(cmdEntity.offset + cmdEntity.length).trim() };
    }
  }

  const mentions = entities.filter((e) => e.type === 'mention' && raw.slice(e.offset, e.offset + e.length).toLowerCase() === handle);
  if (!reason && mentions.length) reason = 'mention';
  if (!reason && msg?.reply_to_message?.from?.id === bot.id) reason = 'reply';
  if (!reason) return { addressed: false, text: raw, command: null, reason: null };

  // вырезаем упоминания справа налево, чтобы смещения не сдвигались
  let text = raw;
  for (const e of [...mentions].sort((a, b) => b.offset - a.offset)) text = `${text.slice(0, e.offset)}${text.slice(e.offset + e.length)}`;
  text = text.replace(new RegExp(`^(/[A-Za-z0-9_]+)${escapeRe(handle)}`, 'i'), '$1').replace(/\s+/g, ' ').trim();
  if (!command) {
    const m = /^\/([A-Za-z0-9_]+)(?:\s+([\s\S]*))?$/.exec(text);
    if (m) command = { name: m[1].toLowerCase(), arg: (m[2] ?? '').trim() };
  }
  return { addressed: true, text, command, reason };
}

/**
 * Кэш проверки членства: ключ «чат:пользователь», значение — признак членства; живёт ttlMs.
 * @param {{ttlMs?: number, now?: () => number}} [o]
 */
export function createMembershipCache({ ttlMs = MEMBER_TTL_MS, now = Date.now } = {}) {
  /** @type {Map<string, {member: boolean, at: number}>} */
  const map = new Map();
  const key = (/** @type {number} */ chat, /** @type {number} */ user) => `${chat}:${user}`;
  return {
    /** @returns {boolean|null} null — нет свежей записи */
    get(/** @type {number} */ chat, /** @type {number} */ user) {
      const hit = map.get(key(chat, user));
      return hit && now() - hit.at < ttlMs ? hit.member : null;
    },
    set(/** @type {number} */ chat, /** @type {number} */ user, /** @type {boolean} */ member) {
      map.set(key(chat, user), { member, at: now() });
    },
    delete(/** @type {number} */ chat, /** @type {number} */ user) {
      map.delete(key(chat, user));
    },
    /** Забывает всю группу (её id изменился при превращении в супергруппу). */
    deleteChat(/** @type {number} */ chat) {
      for (const k of map.keys()) if (k.startsWith(`${chat}:`)) map.delete(k);
    },
    /** Удаляет просроченные записи. */
    sweep() {
      for (const [k, v] of map) if (now() - v.at >= ttlMs) map.delete(k);
    },
    get size() {
      return map.size;
    },
  };
}

/** Состояние участника в ответе getChatMember → признак членства. @param {{status?: string, is_member?: boolean}|null|undefined} member */
export const isMemberStatus = (member) => {
  const status = String(member?.status ?? '');
  if (status === 'restricted') return member?.is_member === true;
  return MEMBER_STATUSES.includes(status);
};
