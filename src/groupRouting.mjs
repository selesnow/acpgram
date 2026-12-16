// Рабочие группы (этап 5D): бот в группе отвечает по упоминанию, реплаю на своё сообщение и команде /cmd@бот.
// Доступ — по членству в группе: участник получает уровень «приложение» с пометкой users.via_group, вышел из группы — доступ
// отзывается. Свой диалог у каждого участника в каждой группе (state.getState({group})); черновика в группах нет (turnStream.mjs).
// Группу подключает администратор (кнопки grp:*, /groups); при ⚠️ по правам или песочнице нужно второе подтверждение.
// Модуль без прямых зависимостей от Telegram и базы: всё приходит через d (createGroupRouting), поэтому тесты не поднимают бота.
import { GROUP_COMMANDS, SWEEP_BUDGET, addressing, createMembershipCache, dueMembers, isMemberStatus } from './app/groups.mjs';
import { hardeningWarnIds } from './hardening.mjs';

/** Префиксы кнопок, которые работают в группе: оценка ответа, [[ask:]], очередь. Остальные там закрыты. */
export const GROUP_CALLBACKS = Object.freeze(['fb', 'ask', 'q']);
const STATUS_ICON = { pending: '⏳', active: '✅', disabled: '⛔' };
const trunc = (/** @type {string} */ s, /** @type {number} */ n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * @typedef {object} GroupDeps
 * @property {any} db @property {(method: string, body?: any) => Promise<any>} tg
 * @property {(key: string, lang: string, vars?: any) => string} t @property {(userId: number) => string} langOf
 * @property {(to: any, text: string, extra?: any) => Promise<any>} say
 * @property {(userId: number, kind: string, detail?: any) => void} audit
 * @property {(...a: any[]) => void} log @property {() => number} now
 * @property {number} adminId @property {(id: number) => boolean} isAdmin
 * @property {() => {id: number, username: string}} bot
 * @property {() => boolean} groupsEnabled режим приложения готов и app.json → groups.enabled
 * @property {() => {id: string, status: string}[]} hardening проверка защиты сервера (5A)
 * @property {(userId: number) => Promise<void>} revokeAccess отзывает доступ и закрывает сессии (в том числе групповые)
 * @property {(userId: number) => boolean} needsProfile обязательный email не задан
 * @property {(userId: number, chatId: number, threadId: number|null, replyTo: number) => any} getGroupState
 * @property {(chatId: number, userId: number, threadId: number|null) => any} findGroupState
 * @property {(st: any, text: string, opts?: any) => any} handleText
 * @property {(st: any, cb: any) => any} dispatchCallback передаёт кнопку обычному разбору колбэков с этим состоянием
 * @property {(fn: () => void, ms: number) => void} [later] отложенный вызов (по умолчанию setTimeout); тесты подставляют свой
 * @property {number} [leaveGraceMs] сколько ждать после «бота удалили», прежде чем отключать группу (вдруг это переезд в супергруппу)
 * @property {number} [sweepBudget] сколько участников проверять за один проход плановой проверки
 */

/** Пауза перед отключением группы после выхода бота: сообщение о переезде в супергруппу может прийти следом. */
export const LEAVE_GRACE_MS = 30_000;

/** @param {GroupDeps} d */
export function createGroupRouting(d) {
  const cache = createMembershipCache({ now: d.now });
  /** Группы, где уже сказали «бот не подключён»: одно сообщение на группу и запуск бота. */
  const toldNotConnected = new Set();
  /** Когда участник последний раз обращался к боту в группе и когда его членство проверялось (плановая проверка берёт редкие и давние). */
  const seen = new Map();
  const checked = new Map();
  /** Старый id группы → новый (после превращения в супергруппу): кнопки администратора со старым id продолжают работать. */
  const moved = new Map();
  /** Отложенное отключение после «бота удалили»: поколение по chatId, чтобы повторное добавление или переезд отменяли старый таймер. */
  const pendingLeave = new Map();
  const later = d.later ?? ((/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms).unref?.());
  const isGroup = (/** @type {any} */ chat) => chat?.type === 'group' || chat?.type === 'supergroup';
  const ack = (/** @type {any} */ cb, /** @type {string} */ text) => d.tg('answerCallbackQuery', { callback_query_id: cb.id, ...(text ? { text } : {}) }).catch(() => {});

  /** Куда отвечать в группе: реплаем на сообщение (в нужной теме группы). */
  const replyTarget = (/** @type {any} */ msg) => ({
    chat_id: msg.chat.id,
    ...(msg.is_topic_message && msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {}),
    reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true },
  });

  // ---------- членство и доступ ----------

  /** Состоит ли пользователь в группе (кэш 10 минут). null — Telegram не ответил (решение остаётся прежним). */
  async function isMember(/** @type {number} */ chatId, /** @type {number} */ userId) {
    const hit = cache.get(chatId, userId);
    if (hit !== null) return hit;
    try {
      const m = await d.tg('getChatMember', { chat_id: chatId, user_id: userId });
      const member = isMemberStatus(m);
      cache.set(chatId, userId, member);
      checked.set(`${chatId}:${userId}`, d.now());
      return member;
    } catch (e) {
      d.log('группа: getChatMember', chatId, userId, ':', /** @type {Error} */ (e).message);
      return null;
    }
  }

  /**
   * Может ли участник работать с ботом в этой группе. Активный пользователь приложения — да (привязанный к группе —
   * пока состоит в ней); новый — если состоит в группе: получает уровень «приложение» через группу.
   * @returns {Promise<{ok: true} | {ok: false, why: 'admin'|'dev'|'revoked'|'notMember'|'unknown'}>}
   */
  async function accessFor(/** @type {any} */ from, /** @type {number} */ chatId) {
    if (d.isAdmin(from.id)) return { ok: false, why: 'admin' };
    const user = d.db.getUser(from.id);
    if (user?.status === 'active') {
      if (user.level !== 'app') return { ok: false, why: 'dev' };
      if (user.via_group) {
        const still = await isMember(user.via_group, user.user_id);
        if (still === false) {
          await dropMember(user.user_id, user.via_group, 'left');
          return { ok: false, why: 'notMember' };
        }
      }
      return { ok: true };
    }
    // отозванный администратором (via_group очищен) сам вернуться не может; отозванный за выход из группы — может, если вернулся
    if (user?.status === 'revoked' && user.via_group == null) return { ok: false, why: 'revoked' };
    const member = await isMember(chatId, from.id);
    if (member !== true) return { ok: false, why: member === null ? 'unknown' : 'notMember' };
    d.db.upsertUser({ user_id: from.id, username: from.username ?? null, first_name: from.first_name ?? null, level: 'app', added_by: d.adminId, via_group: chatId });
    d.audit(from.id, 'group_joined', { chat: chatId });
    d.log('доступ через группу', chatId, '| пользователь', from.id, from.username ?? '');
    return { ok: true };
  }

  /** Участник вышел из группы (или группу отключили): доступ отозван, сессии закрыты. */
  async function dropMember(/** @type {number} */ userId, /** @type {number} */ chatId, /** @type {string} */ reason) {
    if (d.db.getUser(userId)?.status === 'active') {
      d.audit(userId, 'group_left', { chat: chatId, reason }); // до отзыва: журнал пишется только для действующих пользователей приложения
      if (d.db.revokeUser(userId)?.changes !== 1) return;
      await d.revokeAccess(userId).catch((e) => d.log('группа: отзыв доступа:', e.message));
      d.log('доступ через группу отозван', chatId, '| пользователь', userId, '|', reason);
    }
    cache.delete(chatId, userId);
  }

  /**
   * Периодическая проверка: участники, получившие доступ через группу, всё ещё в ней. Спрашивает Telegram понемногу
   * (dueMembers): недавно активных раз в час, остальных раз в 12 часов, не больше sweepBudget за проход.
   * @returns {Promise<number>} сколько участников потеряли доступ
   */
  async function sweepMembers() {
    cache.sweep();
    const members = [];
    for (const g of d.db.listGroups()) {
      if (g.status !== 'active') continue;
      for (const u of d.db.groupUsers(g.chat_id)) members.push({ chatId: g.chat_id, userId: u.user_id });
    }
    const now = d.now();
    // забываем отметки тех, кого в списке уже нет (вышли, отозваны, группа отключена): карты не растут
    const live = new Set(members.map((m) => `${m.chatId}:${m.userId}`));
    for (const map of [seen, checked]) for (const k of map.keys()) if (!live.has(k) && now - (map.get(k) ?? 0) > 24 * 3600_000) map.delete(k);
    let dropped = 0;
    for (const m of dueMembers(members, { now, seen, checked, budget: d.sweepBudget ?? SWEEP_BUDGET })) {
      const answer = await isMember(m.chatId, m.userId);
      // время ставится и за неудачную попытку: участник, о котором Telegram всё время отвечает ошибкой (удалённый аккаунт),
      // иначе навсегда оставался бы «самым давним» и занимал бюджет каждого прохода, а остальных перестали бы проверять
      checked.set(`${m.chatId}:${m.userId}`, now);
      if (answer === false) {
        await dropMember(m.userId, m.chatId, 'left');
        dropped++;
      }
    }
    return dropped;
  }

  // ---------- сообщения и кнопки в группе ----------

  /** Сообщение из группы. Возвращает после обработки; ничего не бросает наружу из-за чужих сообщений. */
  async function onGroupMessage(/** @type {any} */ msg) {
    const from = msg.from;
    if (!from || from.is_bot || !isGroup(msg.chat)) return;
    const a = addressing(msg, d.bot());
    if (!a.addressed) return;
    if (!d.groupsEnabled()) return;
    const chatId = msg.chat.id;
    const group = d.db.getGroup(chatId);
    if (group?.status !== 'active') {
      if (!toldNotConnected.has(chatId)) {
        toldNotConnected.add(chatId);
        await d.say(replyTarget(msg), d.t('grp.notConnected', d.langOf(from.id)));
      }
      return;
    }
    const lang = d.langOf(from.id);
    const access = await accessFor(from, chatId);
    if (!access.ok) {
      if (access.why === 'admin' || access.why === 'dev') await d.say(replyTarget(msg), d.t('grp.useDm', lang));
      return; // чужие и вышедшие из группы остаются без ответа
    }
    d.db.touchUser(from.id, from.username, from.first_name);
    seen.set(`${chatId}:${from.id}`, d.now());
    const threadId = msg.is_topic_message && msg.message_thread_id ? msg.message_thread_id : null;
    let text = a.text;
    if (a.command) {
      if (!GROUP_COMMANDS.includes(a.command.name)) return d.say(replyTarget(msg), d.t('grp.useDm', lang));
      text = `/${a.command.name}${a.command.arg ? ` ${a.command.arg}` : ''}`;
    }
    if (!text) return;
    if (!a.command && d.needsProfile(from.id)) return d.say(replyTarget(msg), d.t('grp.needProfile', lang));
    const st = d.getGroupState(from.id, chatId, threadId, msg.message_id);
    return d.handleText(st, text, { messageId: msg.message_id });
  }

  /** Кнопка под сообщением бота в группе: только автору запроса и только из разрешённых префиксов. */
  async function onGroupCallback(/** @type {any} */ cb) {
    const from = cb.from;
    const chatId = cb.message?.chat?.id;
    if (!from || !chatId || !isGroup(cb.message.chat)) return;
    const lang = d.langOf(from.id);
    const group = d.db.getGroup(chatId);
    const prefix = String(cb.data ?? '').split(':')[0];
    if (!d.groupsEnabled() || group?.status !== 'active' || !GROUP_CALLBACKS.includes(prefix)) return ack(cb);
    const user = d.db.getUser(from.id);
    if (user?.status !== 'active' || user.level !== 'app') return ack(cb, d.t('grp.notYours', lang));
    const threadId = cb.message.is_topic_message && cb.message.message_thread_id ? cb.message.message_thread_id : null;
    const st = d.findGroupState(chatId, from.id, threadId);
    if (!st) return ack(cb, d.t('grp.notYours', lang));
    seen.set(`${chatId}:${from.id}`, d.now());
    // оценка ответа: чужой запрос — не ваша кнопка
    if (prefix === 'fb') {
      const rid = Number(String(cb.data).split(':')[2]);
      if (Number.isInteger(rid) && rid > 0 && d.db.requestRow(rid)?.user_id !== from.id) return ack(cb, d.t('grp.notYours', lang));
    }
    return d.dispatchCallback(st, cb);
  }

  // ---------- подключение группы: my_chat_member и кнопки администратора ----------

  /** Бота добавили в группу или удалили из неё. */
  async function onMyChatMember(/** @type {any} */ upd) {
    const chat = upd?.chat;
    if (!isGroup(chat)) return;
    const status = String(upd.new_chat_member?.status ?? '');
    if (status === 'member' || status === 'administrator') {
      pendingLeave.delete(chat.id);
      d.db.upsertGroup({ chatId: chat.id, title: chat.title ?? null, addedBy: upd.from?.id ?? null });
      toldNotConnected.delete(chat.id);
      const g = d.db.getGroup(chat.id);
      d.log('бота добавили в группу', chat.id, chat.title ?? '', '| кто', upd.from?.id ?? '?', '| статус', g?.status);
      if (g?.status === 'pending') await askAdmin(g, upd.from);
      return;
    }
    if (status === 'left' || status === 'kicked') {
      if (!d.db.getGroup(chat.id)) return;
      // при превращении группы в супергруппу бот «выходит» из старой: сообщение о переезде может прийти следом, поэтому сначала пауза
      const token = (pendingLeave.get(chat.id) ?? 0) + 1;
      pendingLeave.set(chat.id, token);
      later(() => {
        if (pendingLeave.get(chat.id) !== token) return;
        pendingLeave.delete(chat.id);
        if (d.db.getGroup(chat.id)) void disableGroup(chat.id, 'removed').catch((e) => d.log('группа: отключение:', e.message));
      }, d.leaveGraceMs ?? LEAVE_GRACE_MS);
    }
  }

  /**
   * Служебное сообщение о превращении группы в супергруппу (migrate_to_chat_id в старом чате, migrate_from_chat_id в новом): у чата новый id.
   * Подключение, решение администратора и привязка участников переходят на новый id; вызывать можно повторно с обеих сторон.
   * @param {any} msg
   */
  async function onGroupMigrate(msg) {
    const oldId = msg?.migrate_to_chat_id != null ? msg.chat?.id : msg?.migrate_from_chat_id;
    const newId = msg?.migrate_to_chat_id != null ? msg.migrate_to_chat_id : msg?.chat?.id;
    if (!Number.isFinite(oldId) || !Number.isFinite(newId) || oldId === newId) return;
    const title = msg.migrate_from_chat_id != null ? (msg.chat?.title ?? null) : null;
    const r = d.db.migrateGroup(oldId, newId, title);
    if (!r) return; // старая группа не подключалась: переносить нечего
    moved.set(oldId, newId);
    pendingLeave.delete(oldId);
    cache.deleteChat(oldId);
    toldNotConnected.delete(oldId);
    toldNotConnected.delete(newId);
    for (const [k, v] of [...seen]) if (k.startsWith(`${oldId}:`)) seen.set(`${newId}:${k.slice(String(oldId).length + 1)}`, v), seen.delete(k);
    for (const k of [...checked.keys()]) if (k.startsWith(`${oldId}:`)) checked.delete(k);
    d.log('группа стала супергруппой', oldId, '→', newId, '| статус', r.status, r.moved ? '' : '(новая запись уже была)');
    const g = d.db.getGroup(newId);
    await d.say(d.adminId, d.t('grp.migrated', adminLang(), { title: g?.title ?? newId, status: d.t(`grp.status.${g?.status ?? r.status}`, adminLang()) }));
  }

  const adminLang = () => d.langOf(d.adminId);

  async function askAdmin(/** @type {any} */ g, /** @type {any} */ by) {
    const al = adminLang();
    const who = by ? `${by.first_name ?? ''}${by.username ? ` (@${by.username})` : ''} id ${by.id}`.trim() : '—';
    if (!d.groupsEnabled()) return d.say(d.adminId, d.t('grp.needApp', al, { title: g.title ?? g.chat_id }));
    return d.say(d.adminId, d.t('grp.new', al, { title: g.title ?? g.chat_id, who }), {
      reply_markup: { inline_keyboard: [[{ text: d.t('grp.btn.ok', al), callback_data: `grp:ok:${g.chat_id}` }, { text: d.t('grp.btn.no', al), callback_data: `grp:no:${g.chat_id}` }]] },
    });
  }

  /** Отключение: участники, получившие доступ через группу, его теряют. */
  async function disableGroup(/** @type {number} */ chatId, /** @type {string} */ reason, by = null) {
    pendingLeave.delete(chatId);
    d.db.setGroupStatus(chatId, 'disabled', by);
    toldNotConnected.delete(chatId);
    for (const u of d.db.groupUsers(chatId)) await dropMember(u.user_id, chatId, reason);
    d.log('группа отключена', chatId, '|', reason);
  }

  async function activate(/** @type {number} */ chatId, /** @type {number} */ by) {
    pendingLeave.delete(chatId);
    d.db.setGroupStatus(chatId, 'active', by);
    toldNotConnected.delete(chatId);
    d.log('группа подключена', chatId, '| администратор', by);
    const bot = d.bot();
    await d.say(chatId, d.t('grp.hello', 'en', { bot: bot.username })).catch(() => {});
  }

  /** Предупреждающие пункты защиты сервера (⚠️ по правам администратора или песочнице). */
  const riskIds = () => hardeningWarnIds(d.hardening());

  const listMarkup = (/** @type {string} */ al) => {
    const rows = d.db.listGroups().map((g) => [{ text: trunc(`${STATUS_ICON[/** @type {'pending'|'active'|'disabled'} */ (g.status)] ?? '•'} ${g.title ?? g.chat_id}`, 60), callback_data: `grp:v:${g.chat_id}` }]);
    return { inline_keyboard: rows.length ? rows : [[{ text: d.t('grp.btn.refresh', al), callback_data: 'grp:l' }]] };
  };

  function listView() {
    const al = adminLang();
    const groups = d.db.listGroups();
    const lines = groups.map((g) => `${STATUS_ICON[/** @type {'pending'|'active'|'disabled'} */ (g.status)] ?? '•'} ${g.title ?? g.chat_id} — ${d.t(`grp.status.${g.status}`, al)}, ${d.t('grp.members', al, { n: d.db.groupUsers(g.chat_id).length })}`);
    return { text: groups.length ? `${d.t('grp.list', al, { n: groups.length })}\n\n${lines.join('\n')}` : d.t('grp.empty', al), markup: listMarkup(al) };
  }

  function cardView(/** @type {any} */ g) {
    const al = adminLang();
    const rows = [];
    if (g.status === 'active') rows.push([{ text: d.t('grp.btn.off', al), callback_data: `grp:off:${g.chat_id}` }]);
    else rows.push([{ text: d.t('grp.btn.ok', al), callback_data: `grp:ok:${g.chat_id}` }]);
    rows.push([{ text: d.t('grp.btn.back', al), callback_data: 'grp:l' }]);
    return {
      text: d.t('grp.card', al, { title: g.title ?? g.chat_id, id: g.chat_id, status: d.t(`grp.status.${g.status}`, al), members: d.db.groupUsers(g.chat_id).length }),
      markup: { inline_keyboard: rows },
    };
  }

  /** Команда /groups (только администратор). */
  async function handleGroups(/** @type {any} */ st) {
    const v = listView();
    return d.say(st.to, v.text, { reply_markup: v.markup });
  }

  /** Кнопки grp:* — вызывать только от администратора. */
  async function onGroupsCallback(/** @type {any} */ cb) {
    const al = adminLang();
    const [, action, arg] = String(cb.data ?? '').split(':');
    // кнопка со старым id группы, превратившейся в супергруппу, действует на новый id
    const chatId = moved.get(Number(arg)) ?? Number(arg);
    const edit = (/** @type {string} */ text, /** @type {any} */ markup = { inline_keyboard: [] }) =>
      d.tg('editMessageText', { chat_id: cb.message?.chat?.id, message_id: cb.message?.message_id, text, reply_markup: markup }).catch(() => {});
    if (action === 'l') {
      await ack(cb);
      const v = listView();
      return edit(v.text, v.markup);
    }
    const g = Number.isFinite(chatId) ? d.db.getGroup(chatId) : null;
    if (!g) return ack(cb, d.t('grp.gone', al));
    if (action === 'v') {
      await ack(cb);
      const v = cardView(g);
      return edit(v.text, v.markup);
    }
    if (action === 'no') {
      await ack(cb);
      await disableGroup(chatId, 'rejected', d.adminId);
      return edit(d.t('grp.rejected', al, { title: g.title ?? g.chat_id }));
    }
    if (action === 'off') {
      await ack(cb);
      const n = d.db.groupUsers(chatId).length;
      await disableGroup(chatId, 'disabled', d.adminId);
      return edit(d.t('grp.disabled', al, { title: g.title ?? g.chat_id, n }));
    }
    if (action === 'ok' || action === 'yy') {
      if (!d.groupsEnabled()) return ack(cb, d.t('grp.needApp', al, { title: g.title ?? g.chat_id }));
      const risks = riskIds();
      if (action === 'ok' && risks.length) {
        await ack(cb);
        return edit(d.t('grp.risk', al, { title: g.title ?? g.chat_id, list: risks.map((id) => d.t(`grp.risk.${id}`, al)).join('\n') }), {
          inline_keyboard: [[{ text: d.t('grp.btn.yy', al), callback_data: `grp:yy:${chatId}` }, { text: d.t('grp.btn.no', al), callback_data: `grp:no:${chatId}` }]],
        });
      }
      await ack(cb);
      await activate(chatId, d.adminId);
      return edit(d.t('grp.connected', al, { title: g.title ?? g.chat_id }));
    }
    return ack(cb);
  }

  return { onGroupMessage, onGroupCallback, onMyChatMember, onGroupMigrate, onGroupsCallback, handleGroups, sweepMembers, accessFor, isMember, riskIds, _cache: cache };
}
