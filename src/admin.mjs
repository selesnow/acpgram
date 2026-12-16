// Управление доступом: только главный администратор. Приглашения, запросы доступа, /users (уровни, движки, модели), /active.
// Экраны администратора — на языке администратора; сообщения сотрудникам — на языке каждого сотрудника.
import { randomBytes } from 'node:crypto';
import { allowAllModels, allowedCount, allowedModels, catalogOrShared, defaultEngineOf, forgetAllPersonalAuth, grantedEngines, modelRestriction, setEngineGrant, toggleModel } from './access.mjs';
import { ADMIN_ID, APP_LEVEL, MAX_AGENTS, botInfo, db, isAppUser, isLevel, isOfferedLevel, langOf, levelDescription, levelHint, levelKeys, levelLabel, levelName, log, say, who } from './ctx.mjs';
import { authButtons, authDefaultsButton, authLines, defaultAuthAction, userAuthAction } from './engineAuthUi.mjs';
import { ENGINES } from './engines.mjs';
import { appConfig } from './app/config.mjs';
import { pageInfo } from './pagination.mjs';
import { AUDIT_PAGE, auditListView, auditMarkdown, auditRequestView } from './auditUi.mjs';
import { LIMIT_PRESETS, presetOverride } from './app/limits.mjs';
import { limitsOf, usageOf, userOverride } from './appLimits.mjs';
import { refreshUserMenu } from './botRouting.mjs';
import { t } from './i18n.mjs';
import { activeSessions, applyAuthChange, applyRootChange, closeSession, markReplyKeyboard, needReplyKeyboard, replyKeyboardOpts, saveEngine, statesOf, stopAllUserSessions, stopUser } from './state.mjs';
import { showPath } from './projects.mjs';
import { adminEmailAction, emailCardButtons, emailCardLine } from './profileUi.mjs';
import { clearAdminInput, rootAskAction, rootButtons, rootLines, rootMenuAction, rootNavAction, rootPickAction, rootSetAction } from './userRootsUi.mjs';
import { activeSessionsView, appUsageBlock, engineGrants, limitsView, modelGrantsOverview, modelGrantsView, replyKeyboard, sessionStatus, usageView } from './ui.mjs';
import { cbCtx } from './uiActions.mjs';
import { sendBuffer } from './telegram.mjs';

const INVITE_TTL_MS = 24 * 3600_000;
const BOT_INVITE_TTL_MS = 15 * 60_000; // окно автоподключения после выбора уровня в /invite (t.me/botinvite/<bot>, до 10 контактов)
const BOT_INVITE_KEY = 'botInvite';
const REQUEST_COOLDOWN_MS = 3600_000; // повторный запрос доступа от одного человека — не чаще раза в час
const NOTICE_COOLDOWN_MS = 10 * 60_000; // напоминание «запрос уже отправлен» — не чаще раза в 10 минут
const STRANGER_REPLY_COOLDOWN_MS = 5 * 60_000; // незнакомцу — не больше одного ответа за любое число попыток, кроме входа по валидной ссылке
const lastNotice = new Map();
const lastStrangerReply = new Map();

/** Чистит кэши времени ответов и уведомлений, чтобы они не росли вместе с числом обращений. */
export function sweepUnknownUsers(maxAgeMs = 24 * 3600_000) {
  const until = Date.now() - maxAgeMs;
  let n = 0;
  for (const map of [lastNotice, lastStrangerReply]) {
    for (const [id, at] of map) {
      if (at > until) continue;
      map.delete(id);
      n++;
    }
  }
  return n;
}

/** Язык администратора: все его экраны и уведомления ему. */
const adminLang = () => langOf(ADMIN_ID);
const userName = (u) => (u.username ? `@${u.username}` : u.first_name || `id ${u.user_id}`);
const levelButtons = (prefix, current, lang, engine = null) => {
  const button = (key) => ({ text: `${key === current ? '✓ ' : ''}${levelLabel(key, lang, engine)}`, callback_data: `${prefix}:${key}` });
  const keys = levelKeys();
  // «Пользователь приложения» — отдельной строкой: это другая роль, а не ступень доступа разработчика
  return [keys.filter((k) => k !== APP_LEVEL).map(button), ...(keys.includes(APP_LEVEL) ? [[button(APP_LEVEL)]] : [])];
};

/** Приветствие-примечание для сотрудника: запросы журналируются. */
export const welcomeNote = (lang) => t('welcome.note', lang);

/** Текст о выданном доступе: при подключении по приглашению или по запросу. */
const grantedText = (level, lang, byAdmin) => t(byAdmin ? 'access.grantedByAdmin' : 'access.granted', lang, { level: levelName(level, lang), hint: levelHint(level, lang), note: welcomeNote(lang) });

async function sendGranted(chatId, userId, level, lang, byAdmin) {
  await refreshUserMenu(userId); // у пользователя приложения — своё меню команд
  const attach = needReplyKeyboard(userId, 0);
  const extra = attach ? { reply_markup: replyKeyboard(lang, replyKeyboardOpts(userId)) } : {};
  const sent = await say(chatId, grantedText(level, lang, byAdmin), extra);
  if (attach && sent !== undefined) markReplyKeyboard(userId, 0);
}

const botInviteLink = () => (botInfo.username ? `https://t.me/botinvite/${botInfo.username}` : null);

function activeBotInvite(now = Date.now()) {
  try {
    const raw = db.getSetting(BOT_INVITE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return isOfferedLevel(data?.level) && Number(data?.until) > now ? data.level : null;
  } catch {
    return null;
  }
}

/**
 * Сервисное сообщение WriteAccessAllowed с полем inviter (Bot API 10.5): владелец бота пригласил пользователя
 * из контактов по ссылке https://t.me/botinvite/<bot>. Доступ выдаётся только если inviter.id === ADMIN_ID:
 * - в течение 15 минут после выбора уровня в /invite — сразу выбранный уровень и приветствие сотруднику;
 * - иначе — карточка выбора уровня администратору (без сообщения «нет доступа» приглашённому).
 */
export async function handleBotInvite(from, chatId, inviter, { now = Date.now() } = {}) {
  if (!from || from.is_bot) return;
  if (inviter?.id !== ADMIN_ID) {
    log('botinvite: пригласил не администратор, пропуск | пользователь', from.id, '| inviter', inviter?.id);
    return;
  }
  const al = adminLang();
  const lang = langOf(from.id);
  const level = activeBotInvite(now);
  if (level) {
    if (!db.upsertUser({ user_id: from.id, username: from.username, first_name: from.first_name, level, added_by: ADMIN_ID })) {
      log('доступ через botinvite не сохранён (ошибка базы)', from.id);
      return say(ADMIN_ID, t('access.saveFail', al));
    }
    db.setRequestStatus(from.id, 'approved');
    lastStrangerReply.delete(from.id);
    log('подключён через botinvite', from.id, from.username, level);
    await sendGranted(chatId, from.id, level, lang, true);
    return say(ADMIN_ID, t('adm.joinedByBotInvite', al, { who: who(from), level: levelName(level, al) }));
  }
  db.saveRequest(from);
  const prev = db.getUser(from.id);
  log('приглашён через botinvite (ожидание выбора уровня)', from.id, from.username);
  return say(ADMIN_ID, t('adm.botInvitePick', al, { who: who(from), id: from.id, note: prev?.status === 'revoked' ? t('adm.reqRevokedBefore', al) : '' }), {
    reply_markup: {
      inline_keyboard: [
        ...levelKeys().map((key) => [{ text: t('adm.reqGrant', al, { level: levelName(key, al), hint: levelHint(key, al) }), callback_data: `adm:g:${from.id}:${key}` }]),
        [{ text: t('btn.reject', al), callback_data: `adm:d:${from.id}` }],
      ],
    },
  });
}

// ---------- незнакомые пользователи ----------

/** Сообщение от человека без доступа: подключение по приглашению или запрос доступа администратору. */
export async function handleUnknownUser(from, chatId, text) {
  const now = Date.now();
  const cooling = now - (lastStrangerReply.get(from.id) ?? 0) < STRANGER_REPLY_COOLDOWN_MS;
  const lang = langOf(from.id);
  const m = /^\/start(?:@\w+)?\s+(\S+)$/.exec(text || '');
  if (m) {
    const level = db.consumeInvite(m[1], from.id);
    if (!level) {
      if (cooling) return;
      lastStrangerReply.set(from.id, now);
      return say(chatId, t('access.inviteBad', lang));
    }
    lastStrangerReply.set(from.id, now);
    if (!db.upsertUser({ user_id: from.id, username: from.username, first_name: from.first_name, level, added_by: ADMIN_ID })) {
      log('доступ по приглашению не сохранён (ошибка базы)', from.id);
      return say(chatId, t('access.saveFail', lang));
    }
    db.setRequestStatus(from.id, 'approved');
    log('подключён по приглашению', from.id, from.username, level);
    await sendGranted(chatId, from.id, level, lang, false);
    return say(ADMIN_ID, t('adm.joinedByInvite', adminLang(), { who: who(from), level: levelName(level, adminLang()) }));
  }
  if (cooling) return;
  lastStrangerReply.set(from.id, now);

  const req = db.getRequest(from.id);
  if (req?.status === 'rejected') return; // отклонённого молча игнорируем
  if (req?.status === 'pending' && Date.now() - Date.parse(req.requested_at) < REQUEST_COOLDOWN_MS) {
    if (Date.now() - (lastNotice.get(from.id) ?? 0) > NOTICE_COOLDOWN_MS) {
      lastNotice.set(from.id, Date.now());
      await say(chatId, t('access.pending', lang));
    }
    return;
  }

  db.saveRequest(from);
  const prev = db.getUser(from.id);
  const al = adminLang();
  await say(chatId, t('access.requestSent', lang));
  return say(ADMIN_ID, t('adm.reqNew', al, { who: who(from), id: from.id, note: prev?.status === 'revoked' ? t('adm.reqRevokedBefore', al) : '', msg: (text || '').slice(0, 200) }), {
    reply_markup: {
      inline_keyboard: [
        ...levelKeys().map((key) => [{ text: t('adm.reqGrant', al, { level: levelName(key, al), hint: levelHint(key, al) }), callback_data: `adm:g:${from.id}:${key}` }]),
        [{ text: t('btn.reject', al), callback_data: `adm:d:${from.id}` }],
      ],
    },
  });
}

// ---------- команды администратора ----------

export async function adminCommand(chatId, command) {
  const al = adminLang();
  if (command === '/invite') {
    return say(chatId, t('adm.inviteAsk', al), {
      reply_markup: { inline_keyboard: levelKeys().map((key) => [{ text: `${levelName(key, al)} — ${levelHint(key, al)}`, callback_data: `adm:i:${key}` }]) },
    });
  }
  if (command === '/active' || command === '/users' || command === '/usage') {
    const v = command === '/active' ? activeView() : command === '/usage' ? usageScreen(1) : usersView();
    return say(chatId, v.text, { reply_markup: v.markup });
  }
}

/** Движок для подписей уровней доступа сотрудника: берём выданный движок со своим levelI18nPrefix. */
const levelEngine = (userId) => {
  const granted = grantedEngines(userId);
  return Object.values(ENGINES).find((engine) => engine.levelI18nPrefix && granted.includes(engine.id)) ?? null;
};

function usersView() {
  const al = adminLang();
  const users = db.listUsers();
  const active = users.filter((u) => u.status === 'active');
  const revoked = users.length - active.length;
  const text = active.length
    ? [t('adm.usersHeader', al, { n: active.length }), ...active.map((u) => `• ${userName(u)} — ${levelLabel(u.level, al, levelEngine(u.user_id))}`), ...(revoked ? ['', t('adm.usersRevoked', al, { n: revoked })] : [])].join('\n')
    : t('adm.usersEmpty', al);
  const rows = active.map((u) => [{ text: `${userName(u)} · ${levelLabel(u.level, al, levelEngine(u.user_id))}`, callback_data: `adm:u:${u.user_id}` }]);
  rows.push(authDefaultsButton(al)); // как сотрудники входят в движки по умолчанию: личный вход или общий
  return { text, markup: { inline_keyboard: rows } };
}

/** Как назвать владельца сессии в списке активных. */
const ownerName = (id) => (id === ADMIN_ID ? t('active.owner', adminLang()) : db.getUser(id) ? userName(db.getUser(id)) : `id ${id}`);

/** Активные сессии: кто занимает слоты, с кнопками точечного завершения (для сотрудников). */
const activeView = () => activeSessionsView({ sessions: activeSessions(), adminId: ADMIN_ID, maxAgents: MAX_AGENTS, nameOf: ownerName, projectOf: (p) => showPath(p, adminLang()), lang: adminLang() });

/** Расход по пользователям за days суток (экран /usage, кнопки периода adm:us:<дни>). */
const usageScreen = (days, now = Date.now()) => {
  const since = new Date(now - days * 24 * 3600_000).toISOString();
  const view = usageView({ rows: db.usageSummary(new Date(now - days * 24 * 3600_000).toISOString()), days, nameOf: ownerName, lang: adminLang() });
  // пользователи приложения: расход за сутки относительно их лимитов
  const apps = db.listUsers().filter((u) => u.status === 'active' && u.level === APP_LEVEL);
  const block = appUsageBlock({ rows: apps.map((u) => ({ name: userName(u), limits: limitsOf(u.user_id), usage: usageOf(u.user_id, now), votes: db.feedbackCounts(u.user_id, since) })), lang: adminLang() });
  return block ? { ...view, text: view.text + block } : view;
};

/** Экран лимитов пользователя приложения (карточка → «⏱ Лимиты»). */
const limitsScreen = (u) =>
  limitsView({ userId: u.user_id, name: userName(u), limits: limitsOf(u.user_id), override: Object.keys(userOverride(u.user_id)).length > 0, usage: usageOf(u.user_id), lang: adminLang() });

/** Движки сотрудника для карточки: все движки реестра, отметка выданных. */
const engineList = (userId) => {
  const granted = grantedEngines(userId);
  const def = defaultEngineOf(userId);
  // пользователю приложения показываются только движки в рамке приложения: расширить её из карточки нельзя
  const framed = isAppUser(userId) ? Object.keys(appConfig()?.engines.allowed ?? {}) : null;
  return Object.values(ENGINES)
    .filter((e) => !framed || framed.includes(e.id))
    .map((e) => ({ id: e.id, label: e.label, granted: granted.includes(e.id), isDefault: e.id === def }));
};

function userCard(u) {
  const al = adminLang();
  const s = activeSessions().find((x) => x.userId === u.user_id);
  const eg = engineGrants({ userId: u.user_id, engines: engineList(u.user_id), lang: al });
  const lev = isLevel(u.level) ? levelEngine(u.user_id) : null;
  // личные пространства: папка сотрудника в корне проектов (имя — его Telegram ID), путь — как видит администратор
  const folder = rootLines(u, al);
  return {
    text:
      t('adm.userLine', al, {
        name: userName(u),
        id: u.user_id,
        level: levelLabel(u.level, al, lev),
        hint: isLevel(u.level) ? levelDescription(u.level, al, lev) : '',
        engines: eg.line,
        date: u.added_at.slice(0, 10),
        status: sessionStatus(s, (p) => showPath(p, al), Date.now(), al),
      }) + `
${emailCardLine(u.user_id, al)}` + authLines(u, al) + folder,
    markup: {
      inline_keyboard: [
        ...levelButtons(`adm:l:${u.user_id}`, u.level, al, lev),
        ...eg.rows,
        ...authButtons(u, al),
        ...emailCardButtons(u.user_id, al),
        ...rootButtons(u, al),
        ...(u.level === APP_LEVEL ? [[{ text: t('limit.btn', al), callback_data: `adm:lm:${u.user_id}` }, { text: t('audit.btn', al), callback_data: `adm:jl:${u.user_id}:0` }], [{ text: t('sch.btn.userList', al), callback_data: `sch:u:${u.user_id}` }]] : []),
        ...(s ? [[{ text: t('adm.killUserBtn', al), callback_data: `adm:k:${u.user_id}` }]] : []),
        [{ text: t('adm.revokeBtn', al), callback_data: `adm:r:${u.user_id}` }],
        [{ text: t('adm.toList', al), callback_data: 'adm:list' }],
      ],
    },
  };
}

/** Открытая администратором группа и страница моделей сотрудника в движке (`${userId}:${движок}` → {group, page}). */
const grantsPage = new Map();

/** Все кнопки adm:* — только от главного администратора (проверяется в bot.mjs). */
export async function onAdminCallback(cb) {
  const [, action, a, b, c] = cb.data.split(':');
  const al = adminLang();
  const { ack, edit } = cbCtx({ chatId: cb.message?.chat?.id }, cb, { notModified: true, label: 'adm edit:' });
  const ctx = { action, al, ack, edit, id: Number(a), a, b, c, cb };
  // любая другая кнопка администратора отменяет ожидание названия папки или пути (экран «Папка проектов»)
  if (action !== 'rc' && action !== 'rp') clearAdminInput(cb);
  if (!NO_USER_ACTIONS.has(action) && !(await requireUser(ctx))) return undefined;
  const handler = ADMIN_ACTIONS.get(action) ?? noopAction;
  return handler(ctx);
}

const noopAction = async () => undefined;
const NO_USER_ACTIONS = new Set(['i', 'g', 'd', 'list', 'act', 'us', 'ed', 'jr', 'jx']);

async function requireUser(ctx) {
  ctx.user = db.getUser(ctx.id);
  if (ctx.user?.status === 'active') return true;
  await ctx.ack(t('adm.ackNoUser', ctx.al));
  await ctx.edit(usersView());
  return false;
}

async function inviteAction({ al, a, ack, edit }) {
  if (!isOfferedLevel(a)) return ack();
  const code = randomBytes(9).toString('base64url');
  db.createInvite(code, a, ADMIN_ID, new Date(Date.now() + INVITE_TTL_MS).toISOString());
  db.setSetting(BOT_INVITE_KEY, JSON.stringify({ level: a, until: Date.now() + BOT_INVITE_TTL_MS }));
  log('приглашение создано: уровень', a, '| администратор', ADMIN_ID);
  await ack();
  const link = botInviteLink();
  const text = `${t('adm.inviteMade', al, { level: levelName(a, al), bot: botInfo.username, code })}${link ? `\n\n${t('adm.inviteContactsNote', al)}` : ''}`;
  const markup = link ? { inline_keyboard: [[{ text: t('adm.inviteContactsBtn', al), url: link }]] } : { inline_keyboard: [] };
  return edit(text, markup);
}

async function requestAction({ action, al, id, b, ack, edit }) {
  const req = db.getRequest(id);
  if (!req) return (await ack(t('adm.ackNotFound', al)), edit(t('adm.reqNotFound', al)));
  if (req.status !== 'pending') return (await ack(), edit(t('adm.reqHandled', al, { status: req.status })));
  const name = userName({ user_id: id, username: req.username, first_name: req.first_name });
  if (action === 'd') {
    db.setRequestStatus(id, 'rejected');
    log('доступ отклонён:', id, '| администратор', ADMIN_ID);
    await ack();
    await say(id, t('access.rejectedByAdmin', langOf(id)));
    return edit(t('adm.reqRejected', al, { name }));
  }
  if (!isOfferedLevel(b)) return ack(t('adm.ackNoLevel', al));
  if (!db.upsertUser({ user_id: id, username: req.username, first_name: req.first_name, level: b, added_by: ADMIN_ID })) {
    log('доступ по запросу не сохранён (ошибка базы)', id);
    return ack(t('access.saveFail', al));
  }
  db.setRequestStatus(id, 'approved');
  log('доступ выдан по запросу', id, b);
  await ack();
  await sendGranted(id, id, b, langOf(id), true);
  return edit(t('adm.reqGranted', al, { name, level: levelName(b, al) }));
}

async function screenAction({ action, id, ack, edit }) {
  await ack();
  const v = action === 'list' ? usersView() : action === 'act' ? activeView() : usageScreen([1, 7, 30].includes(id) ? id : 1);
  return edit(v);
}

async function userAction({ ack, edit, user }) {
  await ack();
  return edit(userCard(user));
}

/** Данные одного запроса для журнала. */
const auditItem = (id) => {
  const req = db.requestRow(id);
  return { req, tools: db.requestTools(id), perms: db.requestPermissions(id), events: db.requestEvents(id), rating: req ? db.ratingOf(req.user_id, id) : null };
};
const nameById = (id) => (db.getUser(id) ? userName(db.getUser(id)) : `id ${id}`);

/** Журнал: список запросов пользователя (jl), карточка запроса (jr), выгрузка файлом (jx). */
async function auditAction({ al, action, id, a, b, ack, edit, cb }) {
  if (action === 'jl') {
    const total = db.countUserRequests(id);
    const { page } = pageInfo(total, AUDIT_PAGE, b);
    await ack();
    return edit(auditListView({ userId: id, name: nameById(id), rows: db.userRequests(id, AUDIT_PAGE, page * AUDIT_PAGE), total, page, events: db.userEvents(id, 5), lang: al }));
  }
  const reqId = Number(a);
  const item = auditItem(reqId);
  if (!item.req) return ack(t('audit.gone', al));
  if (action === 'jr') {
    await ack();
    return edit(auditRequestView({ ...item, name: nameById(item.req.user_id), lang: al }));
  }
  const ids = b === 's' ? db.sessionRequestIds(reqId) : [reqId];
  const items = ids.map(auditItem).filter((x) => x.req);
  const md = auditMarkdown({ name: nameById(item.req.user_id), userId: item.req.user_id, items, lang: al });
  await ack();
  return sendBuffer(cb.message?.chat?.id ?? ADMIN_ID, Buffer.from(md, 'utf8'), `journal-${b === 's' ? 'session' : 'request'}-${reqId}.md`).catch((e) => log('выгрузка журнала:', e.message));
}

async function limitsAction({ al, action, id, b, ack, edit, user }) {
  if (user.level !== APP_LEVEL) return ack();
  if (action === 'lp') {
    if (!LIMIT_PRESETS.includes(b)) return ack();
    if (!db.setUserLimits(id, presetOverride(b, appConfig()?.limits ?? {}))) return ack(t('access.saveFail', al));
    log('лимиты пользователя приложения изменены', id, b);
    await ack(t('limit.saved', al));
  } else await ack();
  return edit(limitsScreen(db.getUser(id)));
}

async function killAction({ al, id, b, ack, edit, user }) {
  // все диалоги сотрудника (в режиме «диалоги» их может быть несколько)
  const closed = statesOf(id).map((s) => closeSession(s, 'admin_close')).some(Boolean);
  if (closed) {
    log('сессия завершена администратором', id);
    await say(id, t('adm.killedByAdmin', langOf(id)));
  }
  await ack(closed ? t('adm.ackKilled', al) : t('adm.ackNotActive', al));
  return edit(b === 'a' ? activeView() : userCard(user));
}

async function engineAction({ al, id, b, ack, edit }) {
  if (!Object.hasOwn(ENGINES, b) || b === defaultEngineOf(id)) return ack();
  if (isAppUser(id) && !appConfig()?.engines.allowed[b]) return ack(); // вне рамки приложения не выдаётся
  const on = !grantedEngines(id).includes(b);
  // забрали движок, в котором сотрудник работает: сначала закрываем его сессии синхронно (иначе работающий агент мог
  // бы записать обновлённый вход обратно после удаления), затем отзыв удаляет личный вход
  if (!on) {
    applyAuthChange(id, b, { sync: true, reason: 'engine-revoked' });
    for (const st of statesOf(id)) if (st.engine === b) saveEngine(st, null);
  }
  setEngineGrant(id, b, on);
  await refreshUserMenu(id); // набор доступных команд (/engine, /model, /login) зависит от выданных движков
  const e = ENGINES[b];
  log(on ? 'движок выдан' : 'движок отозван', id, b);
  const ul = langOf(id);
  if (on) await say(id, t('access.engineGranted', ul, { engine: e.label }));
  else await say(id, t('access.engineRevoked', ul, { engine: e.label, default: ENGINES[defaultEngineOf(id)].label }));
  await ack(on ? t('adm.ackEngineOn', al, { engine: e.label }) : t('adm.ackEngineOff', al, { engine: e.label }));
  return edit(userCard(db.getUser(id)));
}

const modelsOverview = ({ id, user, al }) =>
  modelGrantsOverview({
    userId: id,
    name: userName(user),
    lang: al,
    // разрешено — только модели, которые есть в каталоге (исчезнувшие после обновления агента не считаются)
    engines: grantedEngines(id).map((eid) => ({ id: eid, label: ENGINES[eid].label, total: catalogOrShared(eid, id)?.models.length ?? 0, allowed: allowedCount(id, eid) })),
  });

const engineModels = ({ id, user, al }, eid) =>
  modelGrantsView({
    userId: id,
    name: userName(user),
    lang: al,
    engine: ENGINES[eid],
    models: catalogOrShared(eid, id)?.models ?? [],
    allowed: modelRestriction(id, eid) ? allowedModels(id, eid).map((m) => m.id) : null,
    // открытая группа моделей (OpenCode): после переключения модели остаёмся на той же странице
    ...(grantsPage.get(`${id}:${eid}`) ?? {}),
  });

async function modelsOverviewAction(ctx) {
  await ctx.ack();
  return ctx.edit(modelsOverview(ctx));
}

async function modelAction({ action, al, id, b, cb, user, ack, edit }) {
  if (!grantedEngines(id).includes(b)) return ack(t('adm.ackNoEngine', al));
  const models = catalogOrShared(b, id)?.models ?? [];
  if (!models.length) return ack(t('adm.ackNoCatalog', al));
  const ctx = { id, al, user, cb };
  if (action === 'me') grantsPage.delete(`${id}:${b}`); // к списку групп
  // группа (adm:mg:<id>:<движок>:<группа>:<стр>) или вендор в ней (adm:ms:<id>:<движок>:<группа>:<вендор>:<стр>)
  if (action === 'mg' || action === 'ms') {
    const parts = cb.data.split(':');
    const [group, sub, page] = action === 'mg' ? [parts[4], null, parts[5]] : [parts[4], parts[5], parts[6]];
    grantsPage.set(`${id}:${b}`, { group, sub, page: Number(page) || 0 });
    await ack();
    return edit(engineModels(ctx, b));
  }
  if (action === 'mt') {
    // id модели (или #номер для длинных id); модели нет в текущем каталоге — список изменился, показываем заново
    const key = cb.data.split(':').slice(4).join(':');
    const m = key.startsWith('#') ? models[Number(key.slice(1))] : models.find((x) => x.id === key);
    if (!m) {
      await ack(t('adm.ackListChanged', al));
      return edit(engineModels(ctx, b));
    }
    const r = toggleModel(id, b, m.id);
    if (!r.ok) return ack(t('adm.ackKeepOne', al));
    log('модели сотрудника изменены', id, b, r.restriction ? r.restriction.join(',') : 'все');
    await ack();
  } else if (action === 'ma') {
    allowAllModels(id, b);
    log('модели сотрудника: разрешены все', id, b);
    await ack(t('adm.ackModelsAll', al));
  } else await ack();
  // выбор сотрудника, ставший недоступным, сам заменится разрешённой моделью перед следующим запросом
  return edit(engineModels(ctx, b));
}

async function levelAction({ al, id, b, ack, edit, user }) {
  if (!isOfferedLevel(b) || b === user.level) return ack();
  if (db.setUserLevel(id, b)?.changes !== 1) {
    log('⚠️ уровень не изменён (ошибка базы)', id, b);
    return ack(t('access.saveFail', al));
  }
  for (const st of statesOf(id)) stopUser(st, 'level'); // режим агента задаётся при создании сессии — перезапускаем
  applyRootChange(id); // корень зависит от уровня: у пользователя приложения — проект приложения; проект вне корня заменяется им
  await refreshUserMenu(id); // со сменой уровня меню команд меняется (пользователь приложения ↔ разработчик)
  log('уровень изменён', id, b);
  await ack(t('adm.ackLevelChanged', al));
  const ul = langOf(id);
  const lev = levelEngine(id);
  await say(id, t('access.levelChanged', ul, { level: levelLabel(b, ul, lev), hint: levelDescription(b, ul, lev) }));
  return edit(userCard({ ...user, level: b }));
}

async function revokeAskAction({ al, id, ack, edit, user }) {
  await ack();
  return edit({
    text: t('adm.revokeAsk', al, { name: userName(user) }),
    markup: { inline_keyboard: [[{ text: t('adm.revokeYes', al), callback_data: `adm:ro:${id}` }, { text: t('btn.cancel', al), callback_data: `adm:u:${id}` }]] },
  });
}

async function revokeAction({ al, id, ack, edit, user }) {
  // запись не прошла (ошибка базы) — доступ остался: «отозван» сообщать нельзя
  if (db.revokeUser(id)?.changes !== 1) {
    log('⚠️ доступ не отозван (ошибка базы)', id);
    return ack(t('access.saveFail', al));
  }
  db.clearViaGroup(id); // отозванный вручную не должен вернуться по членству в группе
  // сессии закрываются синхронно: работающий CLI не должен успеть записать вход обратно после удаления его данных
  stopAllUserSessions(id, 'revoked', { sync: true });
  forgetAllPersonalAuth(id); // личные входы сотрудника в движках и его личные списки моделей удаляются вместе с доступом
  log('доступ отозван', id);
  await refreshUserMenu(id); // личное меню пользователя приложения снимается
  await ack(t('adm.ackRevoked', al));
  await say(id, t('access.revoked', langOf(id)));
  const v = usersView();
  return edit({ text: t('adm.revokedMsg', al, { name: userName(user), list: v.text }), markup: v.markup });
}

const ADMIN_ACTIONS = new Map([
  ['i', inviteAction],
  ['g', requestAction],
  ['d', requestAction],
  ['list', screenAction],
  ['act', screenAction],
  ['us', screenAction],
  ['u', userAction],
  ['jl', auditAction],
  ['jr', auditAction],
  ['jx', auditAction],
  ['lm', limitsAction],
  ['lp', limitsAction],
  ['k', killAction],
  ['et', engineAction],
  ['ea', userAuthAction],
  ['ed', defaultAuthAction],
  ['mm', modelsOverviewAction],
  ['me', modelAction],
  ['mt', modelAction],
  ['ma', modelAction],
  ['mg', modelAction],
  ['ms', modelAction],
  ['l', levelAction],
  ['em', (ctx) => adminEmailAction({ ...ctx, card: userCard })],
  ['ex', (ctx) => adminEmailAction({ ...ctx, card: userCard })],
  ['rt', rootMenuAction],
  ['rm', (ctx) => rootSetAction(ctx, userCard)],
  ['rn', rootNavAction],
  ['ra', (ctx) => rootPickAction(ctx, userCard)],
  ['rc', rootAskAction],
  ['rp', rootAskAction],
  ['r', revokeAskAction],
  ['ro', revokeAction],
]);
