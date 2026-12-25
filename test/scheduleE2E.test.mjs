// Сквозная проверка подписок без LLM: метка агента → карточка → «Сохранить» → тема → запуск планировщиком →
// ответ в теме, история запусков и журнал аудита. Настоящие runTurn и планировщик, поддельный агент.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { closeTurn, consumeSuppressed, release, takeQueued } from '../src/dialogTurn.mjs';

const hasGit = spawnSync('git', ['--version']).status === 0;
const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-sch-e2e-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
const TOKEN = 'sk-live-sched-0123456789ABCDEF';
const ADMIN = 95100;
const APP = 95101;
const NOSCH = 95102;
const appJson = (schedule) => JSON.stringify({ name: 'Sched', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], schedule });
writeFileSync(join(appDir, '.acpgram', 'app.json'), appJson({ enabled: true, maxPerUser: 2, timezone: 'UTC', minIntervalMinutes: 60 }));
writeFileSync(join(appDir, 'AGENTS.md'), 'правила\n');
writeFileSync(join(appDir, '.gitignore'), '.env\n');
writeFileSync(join(appDir, '.env'), `LIVE_TEST_TOKEN=${TOKEN}\n`);
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = String(ADMIN);
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;
delete process.env.TURN_IDLE_MINUTES;
delete process.env.SCHEDULE_USERS;

const git = (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: appDir, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
};
if (hasGit) {
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
}

const calls = [];
const realFetch = globalThis.fetch;
let messageId = 100;
let threadId = 700;
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `[file:${v.name ?? ''}]`])) : JSON.parse(init.body);
  calls.push({ method, body });
  const result = method === 'createForumTopic' ? { message_thread_id: threadId++ } : /^send/.test(method) ? { message_id: messageId++ } : {};
  return { json: async () => ({ ok: true, result }) };
};

const { db } = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const { getEngine } = await import('../src/engines.mjs');
const { endAgent, getState, reserveSlot, topicsSupport } = await import('../src/state.mjs');
const { runTurn } = await import('../src/turn.mjs');
const { createScheduler } = await import('../src/scheduler.mjs');
const { scheduleAccess } = await import('../src/scheduleAccess.mjs');
const ui = await import('../src/scheduleUi.mjs');
const { audit } = await import('../src/appAudit.mjs');
const { denialText, limitDenial } = await import('../src/appLimits.mjs');
const { t } = await import('../src/i18n.mjs');
const { dest, tg } = await import('../src/telegram.mjs');

topicsSupport.enabled = true;
for (const id of [APP, NOSCH]) db.upsertUser({ user_id: id, username: `u${id}`, first_name: `U${id}`, level: 'app', added_by: ADMIN });
for (const id of [APP, NOSCH, ADMIN]) db.setSetting(`lang:${id}`, 'en');
db.setSetting('catalog:claude', JSON.stringify({ models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null, at: new Date().toISOString(), version: null, envSig: null }));

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** Поддельный агент: answer — что он «пишет» в ответ; blocks — что получил в запросе. */
function installAgent(st, answer, seen = []) {
  const engine = getEngine('claude');
  const a = {
    engine,
    cwd: cfg.appRoot(),
    sessionId: `s-${Math.random().toString(36).slice(2, 8)}`,
    mode: 'default',
    caps: {},
    applied: {},
    promptCount: 0,
    closed: false,
    request: () => Promise.resolve({}),
    cancel() {},
    close() {
      this.closed = true;
    },
    onPermission: () => ({ outcome: 'cancelled' }),
    async prompt(blocks) {
      seen.push(blocks.map((b) => b.text ?? '').join('\n'));
      const text = typeof answer === 'function' ? answer() : answer;
      st.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
      return { stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } };
    },
  };
  a.dbSessionId = db.startSession(a.sessionId, st.userId, st.chatId, 'default', cfg.appRoot(), 'claude');
  st.agent = a;
  st.engine = 'claude';
  st.project = cfg.appRoot();
  return a;
}

const resetState = (st) => {
  release(st);
  consumeSuppressed(st);
  takeQueued(st);
  closeTurn(st);
  Object.assign(st, { perms: new Map(), asks: new Map() });
};
const textOf = (b) => String(b.text ?? (b.rich_message ? JSON.stringify(b.rich_message) : ''));
const textsTo = (pred) => calls.filter((c) => /^send/.test(c.method) && pred(c.body)).map((c) => textOf(c.body));
const cb = (userId, data, messageId = 55) => ({ id: 'cb1', data, from: { id: userId }, message: { chat: { id: userId }, message_id: messageId } });
const cardId = () => {
  const card = calls.filter((c) => c.method === 'sendMessage' && /sch:ok:/.test(JSON.stringify(c.body.reply_markup ?? {}))).pop();
  return /sch:ok:(\w+)/.exec(JSON.stringify(card.body.reply_markup))[1];
};

test('подписка: метка → карточка → «Сохранить» → тема → запуск планировщиком → ответ в теме', { skip: !hasGit }, async () => {
  cfg.initApp(appDir, { engineIds: ['claude'] });
  assert.equal(cfg.appReady(), true);
  const st = getState(APP, APP, null);
  const seen = [];
  installAgent(st, 'Настрою.\n[[schedule: 0 9 * * 1-5 | Утренний отчёт | Собери отчёт по продажам за вчера]]\nГотово.', seen);
  await runTurn(st, 'присылай отчёт по будням в 9:00');

  // агент получил подсказку про метку, а часовой пояс — из app.json
  assert.match(seen[0], /\[\[schedule: <cron>/);
  assert.match(seen[0], /time zone is UTC/);
  // метки в ответе нет, карточка есть: название, расписание, промпт целиком, кнопки
  const answers = textsTo((b) => b.chat_id === APP).join('\n');
  assert.equal(/\[\[schedule/.test(answers), false);
  const card = calls.filter((c) => c.method === 'sendMessage' && /sch:ok:/.test(JSON.stringify(c.body.reply_markup ?? {}))).pop();
  assert.match(card.body.text, /Утренний отчёт/);
  assert.match(card.body.text, /on weekdays at 09:00 \(UTC\)/);
  assert.match(card.body.text, /Собери отчёт по продажам за вчера/);
  const id = cardId();
  assert.equal(db.getScheduleDraft(id).user_id, APP);
  assert.equal(db.countSchedules(APP), 0, 'до нажатия подписки нет');

  // «Сохранить»: создаётся тема и подписка, карточка заменяется итогом со ссылкой
  await ui.onScheduleCallback(st, cb(APP, `sch:ok:${id}`));
  assert.equal(db.getScheduleDraft(id), null);
  const [sub] = db.listSchedules(APP);
  assert.equal(sub.title, 'Утренний отчёт');
  assert.equal(sub.topic_id, 700);
  assert.equal(sub.tz, 'UTC');
  assert.equal(sub.status, 'active');
  assert.ok(sub.next_run_at);
  assert.equal(db.getTopic(APP, 700).named, 1);
  assert.ok(calls.some((c) => c.method === 'createForumTopic' && c.body.name.startsWith('⏰ ')));
  assert.ok(calls.some((c) => c.method === 'editMessageText' && /Subscription saved/.test(c.body.text)));
  // двойное нажатие подписку не дублирует
  await ui.onScheduleCallback(st, cb(APP, `sch:ok:${id}`));
  assert.equal(db.countSchedules(APP), 1);

  // запуск по подменённому времени: ответ в теме, секрет скрыт, запись в истории и аудите
  let now = Date.parse(sub.next_run_at) + 1000;
  const sched = createScheduler({
    db, now: () => now, access: scheduleAccess, getState, endAgent, reserveSlot,
    runTurn: (s, text, opts) => {
      installAgent(s, `Отчёт готов. LIVE_TEST_TOKEN=${TOKEN}`);
      return runTurn(s, text, opts);
    },
    sendHeader: (s, text) => tg('sendMessage', { ...dest(s.to), text }),
    isThreadGone: () => false, say: (to, text) => tg('sendMessage', { ...dest(to), text }), limitDenial, denialText, audit, t,
    langOf: () => 'en', adminId: ADMIN, concurrency: () => 2, dailyMax: () => 200, log: () => {},
  });
  const before = calls.length;
  await sched.tick();
  const toTopic = calls.slice(before).filter((c) => /^send/.test(c.method) && c.body.message_thread_id === 700);
  const topicText = toTopic.map((c) => textOf(c.body)).join('\n');
  assert.match(topicText, /Subscription «Утренний отчёт» · run \d\d\.\d\d 09:00/);
  assert.match(topicText, /Отчёт готов/);
  assert.equal(topicText.includes('0123456789ABCDEF'), false, 'секрет в ответе подписки скрыт');
  assert.equal(JSON.stringify(calls).includes('0123456789ABCDEF'), false);
  const row = db.getSchedule(sub.id);
  assert.equal(row.last_status, 'ok');
  assert.ok(Date.parse(row.next_run_at) > now);
  const [run] = db.scheduleRuns(sub.id);
  assert.equal(run.status, 'ok');
  assert.ok(run.request_id > 0, 'запуск связан с запросом');
  const kinds = db.userEvents(APP, 50).map((e) => e.kind);
  assert.ok(kinds.includes('schedule_created'));
  assert.ok(kinds.includes('schedule_run'));
  // свежая сессия: запрос запуска начат в новой сессии темы, а не в сессии обычного диалога
  assert.equal(db.requestRow(run.request_id).user_text, 'Собери отчёт по продажам за вчера');
  resetState(getState(APP, APP, 700));
});

test('метка пользователя без доступа к расписанию вырезается: ни карточки, ни подписки, ни подсказки агенту', { skip: !hasGit }, async () => {
  writeFileSync(join(appDir, '.acpgram', 'app.json'), appJson({ enabled: false }));
  cfg.reloadApp({ engineIds: ['claude'] });
  const st = getState(NOSCH, NOSCH, null);
  const seen = [];
  const before = calls.length;
  installAgent(st, 'Хорошо.\n[[schedule: 0 9 * * * | Тест | Сделай что-то]]', seen);
  await runTurn(st, 'присылай каждый день');
  assert.doesNotMatch(seen[0], /\[\[schedule: <cron>/);
  const sent = JSON.stringify(calls.slice(before));
  assert.equal(/\[\[schedule/.test(sent), false);
  assert.equal(/sch:ok:/.test(sent), false);
  assert.equal(db.countSchedules(NOSCH), 0);
  assert.equal(ui.scheduleDevOpen(), false);
  writeFileSync(join(appDir, '.acpgram', 'app.json'), appJson({ enabled: true, maxPerUser: 2, timezone: 'UTC', minIntervalMinutes: 60 }));
  cfg.reloadApp({ engineIds: ['claude'] });
  resetState(st);
});

test('«Сохранить» заново проверяет частоту и лимит подписок; «Изменить» отправляет просьбу агенту', { skip: !hasGit }, async () => {
  const st = getState(APP, APP, null);
  resetState(st);
  // слишком часто: карточка не показывается
  const before = calls.length;
  installAgent(st, '[[schedule: */5 * * * * | Часто | Каждые пять минут]]');
  await runTurn(st, 'каждые 5 минут');
  assert.match(textsTo((b) => b.chat_id === APP).slice(-1)[0], /at most once every 60 min/);
  assert.equal(calls.slice(before).some((c) => /sch:ok:/.test(JSON.stringify(c.body.reply_markup ?? {}))), false);

  // вторая подписка влезает (максимум 2), третью «Сохранить» отклоняет
  resetState(st);
  installAgent(st, '[[schedule: 0 8 * * * | Вторая | Задача два]]');
  await runTurn(st, 'вторая');
  const second = cardId();
  resetState(st);
  installAgent(st, '[[schedule: 0 7 * * * | Третья | Задача три]]');
  await runTurn(st, 'третья');
  const third = cardId();
  await ui.onScheduleCallback(st, cb(APP, `sch:ok:${second}`));
  assert.equal(db.countSchedules(APP), 2);
  const answersBefore = calls.length;
  await ui.onScheduleCallback(st, cb(APP, `sch:ok:${third}`));
  assert.equal(db.countSchedules(APP), 2, 'лимит maxPerUser проверен в момент нажатия');
  assert.ok(calls.slice(answersBefore).some((c) => c.method === 'answerCallbackQuery' && /maximum of 2 subscriptions/.test(c.body.text)));
  assert.ok(db.getScheduleDraft(third), 'черновик остался: можно сохранить после удаления другой');

  // «Изменить»: следующий текст уходит агенту с исходной подпиской, пока диалог не прервёт команда
  await ui.onScheduleCallback(st, cb(APP, `sch:ed:${third}`));
  assert.equal(db.getScheduleDraft(third), null);
  const text = ui.scheduleEditText(st, 'пусть будет в 10:00');
  assert.match(text, /title "Третья", cron "0 7 \* \* \*", prompt "Задача три"/);
  assert.match(text, /пусть будет в 10:00/);
  assert.equal(ui.scheduleEditText(st, 'ещё'), null, 'ожидание снято после одного сообщения');
  resetState(st);
});

test('/schedule: список, карточка, пауза, возобновление, история, удаление; чужую подписку трогает только администратор', { skip: !hasGit }, async () => {
  const st = getState(APP, APP, null);
  const adminSt = getState(ADMIN, ADMIN, null);
  const [first] = db.listSchedules(APP);
  let before = calls.length;
  await ui.handleSchedule(st);
  const list = calls.slice(before).pop();
  assert.match(list.body.text, /Your subscriptions: 2/);
  assert.match(list.body.text, /Утренний отчёт/);

  const press = async (who, data) => {
    before = calls.length;
    await ui.onScheduleCallback(who, cb(who.userId, data));
    return calls.slice(before);
  };
  let out = await press(st, `sch:v:${first.id}`);
  const view = out.find((c) => c.method === 'editMessageText');
  assert.match(view.body.text, /Active/);
  assert.match(JSON.stringify(view.body.reply_markup), /Run now/);

  const scheduler = createScheduler({ db, now: () => Date.now(), access: scheduleAccess, getState, endAgent, reserveSlot, runTurn, sendHeader: async () => {}, isThreadGone: () => false, say: () => {}, limitDenial, denialText, audit, t, langOf: () => 'en', adminId: ADMIN, concurrency: () => 2, dailyMax: () => 200, log: () => {} });
  ui.setScheduler(scheduler);
  await press(st, `sch:p:${first.id}`);
  assert.equal(db.getSchedule(first.id).status, 'paused');
  assert.equal(db.getSchedule(first.id).pause_reason, 'user');
  await press(st, `sch:s:${first.id}`);
  assert.equal(db.getSchedule(first.id).status, 'active');

  out = await press(st, `sch:h:${first.id}`);
  assert.match(out.find((c) => c.method === 'editMessageText').body.text, /done/);

  // другой пользователь чужую подписку не видит и не меняет
  const other = getState(NOSCH, NOSCH, null);
  out = await press(other, `sch:p:${first.id}`);
  assert.equal(db.getSchedule(first.id).status, 'active');
  assert.ok(out.some((c) => c.method === 'answerCallbackQuery' && /out of date/.test(c.body.text ?? '')));

  // администратор видит подписки всех, ставит на паузу, но не запускает чужую
  before = calls.length;
  await ui.handleSchedule(adminSt);
  assert.match(calls.slice(before).pop().body.text, /Subscriptions of all users: 2/);
  out = await press(adminSt, `sch:p:${first.id}`);
  assert.equal(db.getSchedule(first.id).pause_reason, 'admin');
  assert.doesNotMatch(JSON.stringify(out.find((c) => c.method === 'editMessageText').body.reply_markup), /Run now/);
  out = await press(adminSt, `sch:r:${first.id}`);
  assert.ok(out.some((c) => c.method === 'answerCallbackQuery'));
  assert.equal(db.scheduleRuns(first.id).length, 1, 'чужую подписку админ не запускает');
  out = await press(adminSt, `sch:u:${APP}`);
  assert.match(out.find((c) => c.method === 'editMessageText').body.text, /Утренний отчёт/);

  // у пользователя без прав кнопки действия закрыты: возобновление и запуск
  writeFileSync(join(appDir, '.acpgram', 'app.json'), appJson({ enabled: false }));
  cfg.reloadApp({ engineIds: ['claude'] });
  out = await press(st, `sch:s:${first.id}`);
  assert.equal(db.getSchedule(first.id).status, 'paused');
  assert.ok(out.some((c) => c.method === 'answerCallbackQuery' && /turned off/.test(c.body.text ?? '')));
  out = await press(st, `sch:r:${first.id}`);
  assert.ok(out.some((c) => c.method === 'answerCallbackQuery' && /turned off/.test(c.body.text ?? '')));
  writeFileSync(join(appDir, '.acpgram', 'app.json'), appJson({ enabled: true, maxPerUser: 2, timezone: 'UTC', minIntervalMinutes: 60 }));
  cfg.reloadApp({ engineIds: ['claude'] });

  // удаление с подтверждением: запись и история пропадают
  out = await press(st, `sch:d:${first.id}`);
  assert.match(out.find((c) => c.method === 'editMessageText').body.text, /Delete the subscription/);
  assert.ok(db.getSchedule(first.id));
  await press(st, `sch:y:${first.id}`);
  assert.equal(db.getSchedule(first.id), null);
  assert.equal(db.scheduleRuns(first.id).length, 0);
  assert.ok(db.userEvents(APP, 50).some((e) => e.kind === 'schedule_deleted'));
});

test('без режима приложения и при SCHEDULE_USERS=off нет ни доступа, ни подсказки, ни команды', () => {
  const { scheduleUsersMode } = { scheduleUsersMode: null };
  void scheduleUsersMode;
  assert.deepEqual(scheduleAccess(ADMIN, {}), { ok: false, reason: 'off' });
  assert.deepEqual(scheduleAccess(ADMIN, { SCHEDULE_USERS: 'bogus' }), { ok: false, reason: 'off' });
  assert.equal(scheduleAccess(ADMIN, { SCHEDULE_USERS: 'admin' }).ok, true);
  assert.equal(scheduleAccess(ADMIN, { SCHEDULE_USERS: 'all' }).kind, 'dev');
  assert.deepEqual(scheduleAccess(424242, { SCHEDULE_USERS: 'all' }), { ok: false, reason: 'inactive' });
  db.upsertUser({ user_id: 95110, username: 'dev', first_name: 'Dev', level: 'normal', added_by: ADMIN });
  assert.deepEqual(scheduleAccess(95110, { SCHEDULE_USERS: 'admin' }), { ok: false, reason: 'off' });
  assert.equal(scheduleAccess(95110, { SCHEDULE_USERS: 'all' }).ok, true);
});
