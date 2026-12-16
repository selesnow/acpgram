// Рабочие группы (этап 5D): маршрутизация сообщений и кнопок группы, доступ по членству, подключение группы администратором.
// Настоящая база, поддельные Telegram, состояния и разбор текста.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openDb } from '../src/db.mjs';
import { createGroupRouting } from '../src/groupRouting.mjs';

const dir = mkdtempSync(join(tmpdir(), 'acp-grp-'));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
let n = 0;

const ADMIN = 1;
const BOT = { id: 777, username: 'AcmeBot' };
const CHAT = -1001;
const U1 = 11;
const U2 = 12;
const mentionMsg = (userId, text = 'отчёт', extra = {}) => {
  const full = `@AcmeBot ${text}`;
  return { message_id: 50, from: { id: userId, username: `u${userId}`, first_name: `U${userId}` }, chat: { id: CHAT, type: 'supergroup', title: 'Продажи' }, text: full, entities: [{ type: 'mention', offset: 0, length: 8 }], ...extra };
};
const memberOf = (map) => (id) => map[id] ?? 'left';

function setup({ enabled = true, members = { [U1]: 'member', [U2]: 'member' }, hardening = [] } = {}) {
  const db = openDb(join(dir, `g${++n}.db`));
  const ctl = { enabled, members: { ...members }, hardening, tgFail: false, now: 1_000_000 };
  const log = { tg: [], say: [], text: [], dispatched: [], revoked: [], audits: [], states: [], later: [] };
  const deps = {
    db,
    later: (fn, ms) => log.later.push({ fn, ms }),
    tg: async (method, body) => {
      log.tg.push({ method, body });
      if (method === 'getChatMember') {
        if (ctl.tgFail) throw new Error('chat not found');
        return { status: memberOf(ctl.members)(body.user_id) };
      }
      return {};
    },
    t: (key, _lang, vars) => `${key}${vars ? ` ${JSON.stringify(vars)}` : ''}`,
    langOf: () => 'ru',
    say: async (to, text, extra) => {
      log.say.push({ to, text, extra });
    },
    audit: (userId, kind, detail) => log.audits.push({ userId, kind, detail, app: db.getUser(userId)?.level === 'app' }),
    log: () => {},
    now: () => ctl.now,
    adminId: ADMIN,
    isAdmin: (id) => id === ADMIN,
    bot: () => BOT,
    groupsEnabled: () => ctl.enabled,
    hardening: () => ctl.hardening,
    revokeAccess: async (id) => {
      log.revoked.push(id);
    },
    needsProfile: (id) => ctl.needProfile === id,
    getGroupState: (userId, chatId, threadId, replyTo) => {
      const st = { userId, chatId, threadId, group: { chatId, replyTo } };
      log.states.push(st);
      return st;
    },
    findGroupState: (chatId, userId) => log.states.findLast((s) => s.chatId === chatId && s.userId === userId) ?? null,
    handleText: async (st, text, opts) => {
      log.text.push({ st, text, opts });
    },
    dispatchCallback: async (st, cb) => {
      log.dispatched.push({ st, data: cb.data });
    },
  };
  const routing = createGroupRouting(deps);
  routing._deps = deps;
  const connect = (status = 'active') => {
    db.upsertGroup({ chatId: CHAT, title: 'Продажи', addedBy: 5 });
    db.setGroupStatus(CHAT, status, ADMIN);
  };
  return { db, ctl, log, routing, connect };
}

test('группа не подключена: на упоминание одно сообщение «не подключён», дальше тишина; доступ не выдаётся', async () => {
  const { db, log, routing } = setup();
  await routing.onGroupMessage(mentionMsg(U1));
  await routing.onGroupMessage(mentionMsg(U1, 'ещё раз'));
  assert.equal(log.say.length, 1);
  assert.match(log.say[0].text, /grp\.notConnected/);
  assert.deepEqual(log.say[0].to.reply_parameters, { message_id: 50, allow_sending_without_reply: true });
  assert.equal(log.text.length, 0);
  assert.equal(db.getUser(U1), null);
  db.close();
});

test('сообщение без упоминания, реплая и команды с именем бота — молчание (в том числе в подключённой группе)', async () => {
  const { db, log, routing, connect } = setup();
  connect();
  await routing.onGroupMessage({ ...mentionMsg(U1), text: 'просто болтаем', entities: [] });
  await routing.onGroupMessage({ ...mentionMsg(U1), text: '/new', entities: [{ type: 'bot_command', offset: 0, length: 4 }] });
  assert.deepEqual([log.say.length, log.text.length, log.tg.length], [0, 0, 0]);
  db.close();
});

test('группы выключены в app.json: молчание, база не трогается', async () => {
  const { db, log, routing, connect } = setup({ enabled: false });
  connect();
  await routing.onGroupMessage(mentionMsg(U1));
  assert.deepEqual([log.say.length, log.text.length], [0, 0]);
  assert.equal(db.getUser(U1), null);
  db.close();
});

test('участник группы при первом упоминании получает доступ «приложение» через группу; запрос уходит в его групповой диалог без @упоминания', async () => {
  const { db, log, routing, connect } = setup();
  connect();
  await routing.onGroupMessage(mentionMsg(U1, 'выгрузи продажи за май'));
  const user = db.getUser(U1);
  assert.deepEqual([user.level, user.status, user.via_group, user.added_by], ['app', 'active', CHAT, ADMIN]);
  assert.deepEqual(log.audits.map((a) => [a.kind, a.app]), [['group_joined', true]], 'событие пишется, когда пользователь уже «приложение»');
  assert.equal(log.text.length, 1);
  assert.equal(log.text[0].text, 'выгрузи продажи за май');
  assert.deepEqual([log.text[0].st.userId, log.text[0].st.chatId, log.text[0].st.group.replyTo], [U1, CHAT, 50]);
  assert.equal(log.tg.filter((c) => c.method === 'getChatMember').length, 1);
  // повторное упоминание: пользователь уже есть, но привязан к группе — членство берётся из кэша
  await routing.onGroupMessage(mentionMsg(U1, 'и за июнь'));
  assert.equal(log.text.length, 2);
  assert.equal(log.tg.filter((c) => c.method === 'getChatMember').length, 1, 'кэш 10 минут');
  db.close();
});

test('не участник группы (вышел, исключён): без ответа и без записи в базу; ошибка Telegram — тоже отказ', async () => {
  const { db, ctl, log, routing, connect } = setup({ members: {} });
  connect();
  await routing.onGroupMessage(mentionMsg(U1));
  assert.deepEqual([log.say.length, log.text.length, db.getUser(U1)], [0, 0, null]);
  ctl.tgFail = true;
  await routing.onGroupMessage(mentionMsg(U2));
  assert.deepEqual([log.say.length, log.text.length, db.getUser(U2)], [0, 0, null]);
  db.close();
});

test('администратор и разработчик в группе: «пишите в личку», запрос не выполняется', async () => {
  const { db, log, routing, connect } = setup();
  connect();
  db.upsertUser({ user_id: U2, username: 'dev', level: 'normal', added_by: ADMIN });
  await routing.onGroupMessage(mentionMsg(ADMIN));
  await routing.onGroupMessage(mentionMsg(U2));
  assert.equal(log.text.length, 0);
  assert.equal(log.say.length, 2);
  assert.ok(log.say.every((s) => /grp\.useDm/.test(s.text)));
  db.close();
});

test('команды в группе: /new@бот и /stop разрешены, /project и /files — «в личку»', async () => {
  const { db, log, routing, connect } = setup();
  connect();
  const withCmd = (text) => mentionMsg(U1, '', { text, entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] });
  await routing.onGroupMessage(withCmd('/new@AcmeBot'));
  await routing.onGroupMessage(withCmd('/support@AcmeBot не работает выгрузка'));
  assert.deepEqual(log.text.map((x) => x.text), ['/new', '/support не работает выгрузка']);
  await routing.onGroupMessage(withCmd('/project@AcmeBot'));
  await routing.onGroupMessage(withCmd('/files@AcmeBot'));
  assert.equal(log.text.length, 2);
  assert.equal(log.say.filter((s) => /grp\.useDm/.test(s.text)).length, 2);
  db.close();
});

test('обязательный email не задан: в группе просят заполнить профиль в личке, запрос не уходит', async () => {
  const { db, ctl, log, routing, connect } = setup();
  connect();
  ctl.needProfile = U1;
  await routing.onGroupMessage(mentionMsg(U1, 'отчёт'));
  assert.equal(log.text.length, 0);
  assert.match(log.say.at(-1).text, /grp\.needProfile/);
  db.close();
});

test('вышел из группы: следующее упоминание отзывает доступ и закрывает сессии; вернулся — доступ снова', async () => {
  const { db, ctl, log, routing, connect } = setup();
  connect();
  await routing.onGroupMessage(mentionMsg(U1));
  assert.equal(db.getUser(U1).status, 'active');
  ctl.members[U1] = 'left';
  ctl.now += 11 * 60_000; // кэш устарел
  await routing.onGroupMessage(mentionMsg(U1, 'ещё'));
  assert.equal(db.getUser(U1).status, 'revoked');
  assert.deepEqual(log.revoked, [U1]);
  assert.equal(log.text.length, 1, 'второй запрос не выполнен');
  assert.deepEqual(log.audits.map((a) => [a.kind, a.app]), [['group_joined', true], ['group_left', true]], 'событие записано до отзыва');
  ctl.members[U1] = 'member';
  ctl.now += 11 * 60_000;
  await routing.onGroupMessage(mentionMsg(U1, 'я вернулся'));
  assert.equal(db.getUser(U1).status, 'active');
  assert.equal(log.text.length, 2);
  db.close();
});

test('периодическая проверка: вышедшие участники теряют доступ, остальные — нет', async () => {
  const { db, ctl, log, routing, connect } = setup();
  connect();
  await routing.onGroupMessage(mentionMsg(U1));
  await routing.onGroupMessage(mentionMsg(U2));
  ctl.members[U2] = 'kicked';
  ctl.now += 61 * 60_000; // активных проверяют раз в час (кэш давно устарел)
  assert.equal(await routing.sweepMembers(), 1);
  assert.deepEqual([db.getUser(U1).status, db.getUser(U2).status], ['active', 'revoked']);
  assert.deepEqual(log.revoked, [U2]);
  db.close();
});

test('отозванный администратором вручную (via_group очищен) сам через группу не возвращается; приглашённый администратором вне группы не проверяется', async () => {
  const { db, log, routing, connect } = setup();
  connect();
  await routing.onGroupMessage(mentionMsg(U1));
  db.revokeUser(U1);
  db.clearViaGroup(U1);
  await routing.onGroupMessage(mentionMsg(U1, 'вернусь'));
  assert.equal(db.getUser(U1).status, 'revoked');
  assert.equal(log.text.length, 1);
  // приглашён в личку: членство в группе не проверяется, но в группе тоже работает
  db.upsertUser({ user_id: U2, username: 'inv', level: 'app', added_by: ADMIN });
  const before = log.tg.filter((c) => c.method === 'getChatMember').length;
  await routing.onGroupMessage(mentionMsg(U2, 'привет'));
  assert.equal(log.text.length, 2);
  assert.equal(log.tg.filter((c) => c.method === 'getChatMember').length, before);
  db.close();
});

test('my_chat_member: бота добавили — pending и вопрос администратору с кнопками; группы выключены — только сообщение без кнопок; удалили — отключена', async () => {
  const { db, ctl, log, routing } = setup();
  const upd = { chat: { id: CHAT, type: 'supergroup', title: 'Продажи' }, from: { id: 5, username: 'boss', first_name: 'Boss' }, new_chat_member: { status: 'member' } };
  await routing.onMyChatMember(upd);
  assert.equal(db.getGroup(CHAT).status, 'pending');
  const ask = log.say.at(-1);
  assert.equal(ask.to, ADMIN);
  assert.deepEqual(ask.extra.reply_markup.inline_keyboard[0].map((b) => b.callback_data), [`grp:ok:${CHAT}`, `grp:no:${CHAT}`]);
  assert.match(ask.text, /@boss/);

  ctl.enabled = false;
  await routing.onMyChatMember({ ...upd, chat: { ...upd.chat, id: -1002, title: 'Другая' } });
  const noApp = log.say.at(-1);
  assert.match(noApp.text, /grp\.needApp/);
  assert.equal(noApp.extra, undefined);

  db.setGroupStatus(CHAT, 'active', ADMIN);
  db.upsertUser({ user_id: U1, username: 'a', level: 'app', added_by: ADMIN, via_group: CHAT });
  await routing.onMyChatMember({ ...upd, new_chat_member: { status: 'kicked' } });
  assert.equal(db.getGroup(CHAT).status, 'active', 'сразу не отключается: вдруг это переезд в супергруппу');
  assert.equal(log.later.length, 1);
  log.later[0].fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(db.getGroup(CHAT).status, 'disabled');
  assert.equal(db.getUser(U1).status, 'revoked', 'участники через группу теряют доступ');
  assert.deepEqual(log.revoked, [U1]);
  await routing.onMyChatMember({ chat: { id: 5, type: 'private' }, new_chat_member: { status: 'member' } });
  assert.equal(db.getGroup(5), null, 'личные чаты не группы');
  db.close();
});

const adminCb = (data) => ({ id: 'c1', data, from: { id: ADMIN }, message: { chat: { id: ADMIN }, message_id: 9 } });
const edits = (log) => log.tg.filter((c) => c.method === 'editMessageText').map((c) => c.body.text);

test('подключение: без рисков — сразу активна и приветствие в группе; отклонить — отключена', async () => {
  const { db, log, routing } = setup();
  db.upsertGroup({ chatId: CHAT, title: 'Продажи', addedBy: 5 });
  await routing.onGroupsCallback(adminCb(`grp:ok:${CHAT}`));
  assert.deepEqual([db.getGroup(CHAT).status, db.getGroup(CHAT).approved_by], ['active', ADMIN]);
  assert.match(edits(log).at(-1), /grp\.connected/);
  assert.ok(log.say.some((s) => s.to === CHAT && /grp\.hello/.test(s.text)));
  await routing.onGroupsCallback(adminCb(`grp:no:${CHAT}`));
  assert.equal(db.getGroup(CHAT).status, 'disabled');
  db.close();
});

test('подключение при ⚠️ по правам администратора или песочнице требует второго подтверждения', async () => {
  const { db, log, routing } = setup({ hardening: [{ id: 'admin', status: 'warn' }, { id: 'sandbox', status: 'warn' }, { id: 'dataDir', status: 'warn' }] });
  db.upsertGroup({ chatId: CHAT, title: 'Продажи', addedBy: 5 });
  await routing.onGroupsCallback(adminCb(`grp:ok:${CHAT}`));
  assert.equal(db.getGroup(CHAT).status, 'pending', 'ещё не подключена');
  const ask = log.tg.filter((c) => c.method === 'editMessageText').at(-1).body;
  assert.match(ask.text, /grp\.risk/);
  assert.match(ask.text, /grp\.risk\.admin/);
  assert.match(ask.text, /grp\.risk\.sandbox/);
  assert.ok(!/dataDir/.test(ask.text), 'только admin и sandbox');
  assert.deepEqual(ask.reply_markup.inline_keyboard[0].map((b) => b.callback_data), [`grp:yy:${CHAT}`, `grp:no:${CHAT}`]);
  await routing.onGroupsCallback(adminCb(`grp:yy:${CHAT}`));
  assert.equal(db.getGroup(CHAT).status, 'active');
  db.close();
});

test('подключение невозможно без режима приложения/groups.enabled; неизвестная группа — «нет в списке»', async () => {
  const { db, ctl, log, routing } = setup();
  db.upsertGroup({ chatId: CHAT, title: 'Продажи', addedBy: 5 });
  ctl.enabled = false;
  await routing.onGroupsCallback(adminCb(`grp:ok:${CHAT}`));
  assert.equal(db.getGroup(CHAT).status, 'pending');
  assert.match(log.tg.filter((c) => c.method === 'answerCallbackQuery').at(-1).body.text, /grp\.needApp/);
  await routing.onGroupsCallback(adminCb('grp:ok:-555'));
  assert.match(log.tg.filter((c) => c.method === 'answerCallbackQuery').at(-1).body.text, /grp\.gone/);
  db.close();
});

test('/groups: список со статусом и числом участников; «Отключить» снимает доступ участников через группу', async () => {
  const { db, log, routing, connect } = setup();
  connect();
  db.upsertUser({ user_id: U1, username: 'a', level: 'app', added_by: ADMIN, via_group: CHAT });
  db.upsertUser({ user_id: U2, username: 'b', level: 'app', added_by: ADMIN });
  await routing.handleGroups({ to: ADMIN });
  const list = log.say.at(-1);
  assert.match(list.text, /Продажи/);
  assert.match(list.text, /grp\.members \{"n":1\}/);
  assert.equal(list.extra.reply_markup.inline_keyboard[0][0].callback_data, `grp:v:${CHAT}`);
  await routing.onGroupsCallback(adminCb(`grp:v:${CHAT}`));
  assert.ok(log.tg.filter((c) => c.method === 'editMessageText').at(-1).body.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `grp:off:${CHAT}`));
  await routing.onGroupsCallback(adminCb(`grp:off:${CHAT}`));
  assert.equal(db.getGroup(CHAT).status, 'disabled');
  assert.deepEqual([db.getUser(U1).status, db.getUser(U2).status], ['revoked', 'active'], 'приглашённые администратором не затронуты');
  assert.match(edits(log).at(-1), /grp\.disabled/);
  db.close();
});

const groupCb = (userId, data, extra = {}) => ({ id: 'c2', data, from: { id: userId }, message: { chat: { id: CHAT, type: 'supergroup' }, message_id: 60, ...extra } });

test('кнопки в группе: только у автора запроса, только оценка, [[ask:]] и очередь; чужая кнопка — «не для вас»', async () => {
  const { db, log, routing, connect } = setup();
  connect();
  await routing.onGroupMessage(mentionMsg(U1));
  db.upsertUser({ user_id: U2, username: 'b', level: 'app', added_by: ADMIN });
  const session = db.startSession('s', U1, CHAT, 'default', '/p', 'claude');
  const rid = db.startRequest(session, 'вопрос U1');
  const answers = () => log.tg.filter((c) => c.method === 'answerCallbackQuery').map((c) => c.body.text ?? '');

  await routing.onGroupCallback(groupCb(U1, `fb:+:${rid}`));
  assert.deepEqual(log.dispatched.map((x) => x.data), [`fb:+:${rid}`]);
  assert.equal(log.dispatched[0].st.userId, U1);

  await routing.onGroupCallback(groupCb(U2, `fb:+:${rid}`)); // у U2 нет группового диалога
  assert.match(answers().at(-1), /grp\.notYours/);
  await routing.onGroupMessage(mentionMsg(U2, 'свой вопрос'));
  await routing.onGroupCallback(groupCb(U2, `fb:-:${rid}`)); // диалог есть, но запрос чужой
  assert.match(answers().at(-1), /grp\.notYours/);
  assert.equal(log.dispatched.length, 1);

  for (const data of ['ask:1:2', 'q:run']) await routing.onGroupCallback(groupCb(U1, data));
  assert.equal(log.dispatched.length, 3);
  for (const data of ['cfg:a', 'sch:pin:1', 'tm:n:1', 'ui:project', 'sp:send']) await routing.onGroupCallback(groupCb(U1, data));
  assert.equal(log.dispatched.length, 3, 'остальные кнопки в группе закрыты (в том числе «📌 Закрепить»)');
  db.close();
});

// ---------- плановая проверка членства: нагрузка на Telegram ограничена (1.54.1) ----------

test('плановая проверка: не больше бюджета за проход, давние первыми, недавно проверенные пропускаются; активных проверяют чаще остальных', async () => {
  const { db, ctl, log, routing, connect } = setup({ members: {} });
  connect();
  const ids = Array.from({ length: 10 }, (_, i) => 500 + i);
  for (const id of ids) {
    db.upsertUser({ user_id: id, username: `m${id}`, level: 'app', added_by: ADMIN, via_group: CHAT });
    ctl.members[id] = 'member';
  }
  const asked = () => log.tg.filter((c) => c.method === 'getChatMember').length;
  const routingSmall = createGroupRouting({ ...routing._deps, sweepBudget: 4 });
  // первый проход: бюджет 4 из 10
  await routingSmall.sweepMembers();
  assert.equal(asked(), 4);
  // сразу второй проход: недавно проверенные пропускаются, добираем следующих
  await routingSmall.sweepMembers();
  assert.equal(asked(), 8);
  await routingSmall.sweepMembers();
  assert.equal(asked(), 10, 'остальные двое, больше запросов нет');
  await routingSmall.sweepMembers();
  assert.equal(asked(), 10, 'все проверены недавно — к Telegram не обращаемся');
  // прошло 13 часов: все стали «давними», снова по бюджету
  ctl.now += 13 * 3600_000;
  await routingSmall.sweepMembers();
  assert.equal(asked(), 14);
  db.close();
});

test('плановая проверка: активный участник — раз в час, неактивный — раз в 12 часов; вышедший теряет доступ', async () => {
  const { db, ctl, log, routing, connect } = setup();
  connect();
  await routing.onGroupMessage(mentionMsg(U1)); // U1 активен
  db.upsertUser({ user_id: U2, username: 'idle', level: 'app', added_by: ADMIN, via_group: CHAT }); // U2 в группе не писал
  const asked = (id) => log.tg.filter((c) => c.method === 'getChatMember' && c.body.user_id === id).length;
  const base = asked(U1);
  await routing.sweepMembers();
  assert.equal(asked(U2), 1, 'первая проверка неактивного');
  ctl.now += 61 * 60_000;
  await routing.sweepMembers();
  assert.equal(asked(U1), base + 1, 'активного — через час');
  assert.equal(asked(U2), 1, 'неактивного час не прошёл');
  ctl.now += 12 * 3600_000;
  ctl.members[U2] = 'left';
  assert.equal(await routing.sweepMembers(), 1);
  assert.equal(db.getUser(U2).status, 'revoked');
  assert.equal(db.getUser(U1).status, 'active');
  db.close();
});

// ---------- группа стала супергруппой (1.54.1) ----------

const OLD = -555;
const NEW = -1001555;
const migrateTo = { message_id: 1, from: { id: U1 }, chat: { id: OLD, type: 'group', title: 'Старая' }, migrate_to_chat_id: NEW };
const migrateFrom = { message_id: 1, from: { id: U1 }, chat: { id: NEW, type: 'supergroup', title: 'Новая' }, migrate_from_chat_id: OLD };

test('переезд группы: подключение, решение администратора и участники переходят на новый id; повторное сообщение безвредно; администратору — сообщение', async () => {
  const { db, ctl, log, routing } = setup();
  db.upsertGroup({ chatId: OLD, title: 'Старая', addedBy: 5 });
  db.setGroupStatus(OLD, 'active', ADMIN);
  db.upsertUser({ user_id: U1, username: 'a', level: 'app', added_by: ADMIN, via_group: OLD });
  await routing.onGroupMigrate(migrateTo);
  assert.equal(db.getGroup(OLD), null);
  const g = db.getGroup(NEW);
  assert.deepEqual([g.status, g.approved_by, g.added_by], ['active', ADMIN, 5]);
  assert.equal(db.getUser(U1).via_group, NEW);
  assert.equal(db.getUser(U1).status, 'active');
  assert.match(log.say.at(-1).text, /grp\.migrated/);
  assert.equal(log.say.at(-1).to, ADMIN);
  await routing.onGroupMigrate(migrateFrom); // то же событие из нового чата
  assert.equal(db.getGroup(NEW).status, 'active');
  assert.equal(db.getGroup(NEW).title, 'Новая', 'название берётся из нового чата');
  assert.equal(db.listGroups().length, 1);

  // в новом чате бот работает без повторного подключения, членство проверяется по новому id
  ctl.members[U1] = 'member';
  await routing.onGroupMessage({ ...mentionMsg(U1, 'работает'), chat: { id: NEW, type: 'supergroup', title: 'Новая' } });
  assert.equal(log.text.at(-1).text, 'работает');
  assert.ok(log.tg.some((c) => c.method === 'getChatMember' && c.body.chat_id === NEW));
  db.close();
});

test('переезд: старая группа не подключалась — ничего не происходит; новая уже активна — её решение остаётся, участники переходят', async () => {
  const { db, log, routing } = setup();
  await routing.onGroupMigrate(migrateTo);
  assert.deepEqual([db.listGroups().length, log.say.length], [0, 0]);

  db.upsertGroup({ chatId: OLD, title: 'Старая' });
  db.upsertGroup({ chatId: NEW, title: 'Новая' });
  db.setGroupStatus(NEW, 'active', ADMIN);
  db.upsertUser({ user_id: U2, username: 'b', level: 'app', added_by: ADMIN, via_group: OLD });
  await routing.onGroupMigrate(migrateTo);
  assert.equal(db.getGroup(OLD), null);
  assert.deepEqual([db.getGroup(NEW).status, db.getGroup(NEW).title, db.getUser(U2).via_group], ['active', 'Новая', NEW]);
  db.close();
});

test('переезд: бота «удалили» из старой группы — отключение откладывается и не срабатывает, если пришёл переезд; без переезда группа отключается', async () => {
  const { db, log, routing } = setup();
  db.upsertGroup({ chatId: OLD, title: 'Старая' });
  db.setGroupStatus(OLD, 'active', ADMIN);
  db.upsertUser({ user_id: U1, username: 'a', level: 'app', added_by: ADMIN, via_group: OLD });
  await routing.onMyChatMember({ chat: { id: OLD, type: 'group', title: 'Старая' }, new_chat_member: { status: 'left' } });
  assert.equal(log.later.length, 1);
  assert.ok(log.later[0].ms >= 10_000, 'пауза перед отключением');
  await routing.onGroupMigrate(migrateTo); // переезд пришёл следом
  log.later[0].fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(db.getGroup(NEW).status, 'active', 'группа не отключена');
  assert.equal(db.getUser(U1).status, 'active', 'участники сохранили доступ');
  assert.deepEqual(log.revoked, []);

  // настоящее удаление бота: без переезда отключается после паузы
  db.upsertGroup({ chatId: -777, title: 'Другая' });
  db.setGroupStatus(-777, 'active', ADMIN);
  await routing.onMyChatMember({ chat: { id: -777, type: 'group' }, new_chat_member: { status: 'kicked' } });
  assert.equal(db.getGroup(-777).status, 'active');
  log.later.at(-1).fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(db.getGroup(-777).status, 'disabled');
  db.close();
});

test('переезд: кнопки администратора со старым id продолжают работать на новый', async () => {
  const { db, routing } = setup();
  db.upsertGroup({ chatId: OLD, title: 'Старая', addedBy: 5 });
  await routing.onGroupMigrate(migrateTo);
  assert.equal(db.getGroup(NEW).status, 'pending');
  await routing.onGroupsCallback(adminCb(`grp:ok:${OLD}`));
  assert.equal(db.getGroup(NEW).status, 'active');
  db.close();
});

test('плановая проверка: участник, о котором Telegram отвечает ошибкой, не занимает бюджет каждого прохода', async () => {
  const { db, ctl, log, routing, connect } = setup({ members: {} });
  connect();
  const broken = [600, 601];
  const ok = [602, 603];
  for (const id of [...broken, ...ok]) {
    db.upsertUser({ user_id: id, username: `m${id}`, level: 'app', added_by: ADMIN, via_group: CHAT });
    ctl.members[id] = 'member';
  }
  const deps = { ...routing._deps, sweepBudget: 2 };
  const realTg = deps.tg;
  // для «сломанных» (удалённый аккаунт) Telegram всегда отвечает ошибкой
  deps.tg = async (method, body) => (method === 'getChatMember' && broken.includes(body.user_id) ? Promise.reject(new Error('user not found')) : realTg(method, body));
  const r = createGroupRouting(deps);
  const asked = (id) => log.tg.filter((c) => c.method === 'getChatMember' && c.body.user_id === id).length;
  await r.sweepMembers(); // первыми идут двое (порядок одинаково давних не важен)
  await r.sweepMembers(); // второй проход обязан дойти до остальных, а не повторять сбойных
  for (const id of ok) assert.equal(asked(id), 1, `участник ${id} проверен`);
  for (const id of broken) assert.equal(db.getUser(id).status, 'active', 'ошибка Telegram не отзывает доступ');
  db.close();
});

test('my_chat_member: повторное добавление бота в течение паузы отменяет отложенное отключение', async () => {
  const { db, log, routing, connect } = setup();
  connect();
  db.upsertUser({ user_id: U1, username: 'm1', level: 'app', added_by: ADMIN, via_group: CHAT });
  await routing.onMyChatMember({ chat: { id: CHAT, type: 'group', title: 'Отдел' }, new_chat_member: { status: 'kicked' } });
  assert.equal(log.later.length, 1);
  // бота вернули в ту же группу до истечения паузы
  await routing.onMyChatMember({ chat: { id: CHAT, type: 'group', title: 'Отдел' }, from: { id: 5 }, new_chat_member: { status: 'member' } });
  // старый таймер срабатывает, но не должен отключать группу
  log.later[0].fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(db.getGroup(CHAT).status, 'active', 'группа осталась активной');
  assert.equal(db.getUser(U1).status, 'active', 'участник сохранил доступ');
  assert.deepEqual(log.revoked, []);
  db.close();
});
