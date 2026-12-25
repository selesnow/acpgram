// Оценка ответа 👍/👎 (этап 4.3) и «позвать человека» (этап 4.4): кнопки под ответом и когда их нет, оценка и комментарий,
// повторная оценка, маскирование, недоступный чат → администратору, /usage и журнал, /support: карточка, файл, лимит, аудит.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { closeTurn, consumeSuppressed, release, takeQueued } from '../src/dialogTurn.mjs';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-fb-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
const TOKEN = 'sk-live-feedback-0123456789ABCDEF';
const ADMIN = 98100;
const APP = 98101;
const APP2 = 98102;
const DEV = 98103;
const CHAT = -1001111111111; // чат отзывов
const ESC = -1002222222222; // чат обращений
const BAD = -1009999999999; // недоступный
const writeApp = (feedback) =>
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'Отзывы', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], feedback }));
writeApp({ chat: String(CHAT), escalate: String(ESC) });
writeFileSync(join(appDir, '.env'), `LIVE_TEST_TOKEN=${TOKEN}\n`);
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = String(ADMIN);
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;

const calls = [];
const files = [];
const realFetch = globalThis.fetch;
let messageId = 100;
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  let body;
  if (init.body instanceof FormData) {
    body = {};
    for (const [k, v] of init.body.entries()) {
      if (typeof v === 'string') body[k] = v;
      else {
        body[k] = `[file:${v.name ?? ''}]`;
        files.push({ chat: body.chat_id, name: v.name, text: await v.text() });
      }
    }
  } else body = JSON.parse(init.body);
  calls.push({ method, body });
  if (String(body.chat_id) === String(BAD) || (method === 'getChat' && String(body.chat_id) === String(BAD))) return { json: async () => ({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }) };
  const result =
    method === 'getChat' ? { id: Number(body.chat_id), type: 'supergroup' }
    : method === 'getMe' ? { id: 777, username: 'bot' }
    : method === 'getChatMember' ? { status: 'administrator', can_post_messages: true }
    : /^send/.test(method) ? { message_id: messageId++ }
    : {};
  return { json: async () => ({ ok: true, result }) };
};

const { db } = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const { getEngine } = await import('../src/engines.mjs');
const { getState } = await import('../src/state.mjs');
const { runTurn } = await import('../src/turn.mjs');
const fb = await import('../src/feedbackUi.mjs');
const sp = await import('../src/supportUi.mjs');
const { onAdminCallback } = await import('../src/admin.mjs');
const { replyKeyboardOffKey } = await import('../src/uiReply.mjs');
const { validateAppConfig } = await import('../src/app/config.mjs');

for (const id of [APP, APP2]) db.upsertUser({ user_id: id, username: `u${id}`, first_name: `U${id}`, level: 'app', added_by: ADMIN });
db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'normal', added_by: ADMIN });
for (const id of [APP, APP2, DEV, ADMIN]) {
  db.setSetting(`lang:${id}`, 'en');
  db.setSetting(replyKeyboardOffKey(id), '1'); // reply-клавиатура отключена: под ответом может стоять оценка
}
db.setSetting('catalog:claude', JSON.stringify({ models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null, at: new Date().toISOString(), version: null, envSig: null }));
cfg.initApp(appDir, { engineIds: ['claude'] });

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const cb = (userId, data, messageId = 55) => ({ id: 'cb1', data, from: { id: userId }, message: { chat: { id: userId }, message_id: messageId } });
const to = (chat, from = 0) => calls.slice(from).filter((c) => /^send/.test(c.method) && String(c.body.chat_id) === String(chat));
const text = (c) => String(c.body.text ?? JSON.stringify(c.body.rich_message ?? ''));
const markupOf = (c) => JSON.stringify(c.body.reply_markup ?? {});

let seq = 0;
/** Один ход пользователя с поддельным агентом. Возвращает id запроса и сообщения, отправленные пользователю. */
async function turn(userId, question, answer, { stop = 'end_turn' } = {}) {
  const st = getState(userId, userId, null);
  release(st);
  consumeSuppressed(st);
  takeQueued(st);
  closeTurn(st);
  Object.assign(st, { perms: new Map(), asks: new Map() });
  st.agent = {
    engine: getEngine('claude'), cwd: cfg.appRoot(), sessionId: `s-${userId}`, mode: 'default', caps: {}, applied: {}, promptCount: 0, closed: false,
    request: () => Promise.resolve({}), cancel() {}, close() {}, onPermission: () => ({ outcome: 'cancelled' }),
    async prompt() {
      if (answer) st.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer } });
      return { stopReason: stop, usage: { inputTokens: 1, outputTokens: 1 } };
    },
  };
  st.agent.dbSessionId = db.startSession(st.agent.sessionId, userId, userId, 'default', cfg.appRoot(), 'claude');
  st.engine = 'claude';
  st.project = cfg.appRoot();
  const from = calls.length;
  await runTurn(st, `${question} #${++seq}`);
  const sent = to(userId, from);
  const rid = db.userRequests(userId, 1)[0].id;
  return { st, rid, sent, last: sent.at(-1) };
}

test('под ответом пользователя приложения — 👍/👎; у разработчика, при пустом/остановленном ответе и с кнопками [[ask:]] — нет', async () => {
  const ok = await turn(APP, 'вопрос', 'Ответ агента.');
  assert.match(markupOf(ok.last), new RegExp(`fb:\\+:${ok.rid}`));
  assert.match(markupOf(ok.last), new RegExp(`fb:-:${ok.rid}`));
  assert.equal(markupOf((await turn(DEV, 'вопрос', 'Ответ.')).last).includes('fb:'), false, 'разработчик');
  assert.equal(markupOf((await turn(APP, 'вопрос', 'Ответ.', { stop: 'cancelled' })).last).includes('fb:'), false, 'остановленный');
  assert.equal(markupOf((await turn(APP, 'вопрос', '')).last).includes('fb:'), false, 'пустой');
  assert.equal(markupOf((await turn(APP, 'вопрос', 'Выберите.\n[[ask: Да | Нет]]')).last).includes('fb:'), false, 'с кнопками ask');
  // первый ответ с reply-клавиатурой: Telegram не совмещает — оценки нет
  db.setSetting(replyKeyboardOffKey(APP2), '');
  const kb = await turn(APP2, 'вопрос', 'Ответ.');
  assert.equal(markupOf(kb.last).includes('fb:'), false, 'ответ с reply-клавиатурой');
  assert.equal(markupOf((await turn(APP2, 'вопрос', 'Ответ.')).last).includes('fb:+:'), true, 'следующий ответ — с оценкой');
  db.setSetting(replyKeyboardOffKey(APP2), '1');
});

test('👍: запись, отметка на кнопках, сообщение в чат отзывов с вопросом и началом ответа, секрет скрыт', async () => {
  const { st, rid } = await turn(APP, 'какой отчёт', 'Готово, отчёт сформирован.');
  db.finishRequest(rid, { stopReason: 'end_turn', answer: `Ответ с секретом ${TOKEN}` }); // в базе мог остаться секрет: маскируется повторно
  const from = calls.length;
  await fb.onFeedbackCallback(st, cb(APP, `fb:+:${rid}`));
  assert.equal(db.ratingOf(APP, rid).rating, 1);
  assert.ok(calls.slice(from).some((c) => c.method === 'editMessageReplyMarkup' && markupOf(c).includes('✅ 👍')), 'выбранная кнопка отмечена');
  const [msg] = to(CHAT, from);
  assert.ok(msg, 'сообщение в чат отзывов');
  assert.match(text(msg), /👍 Feedback — Отзывы/);
  assert.match(text(msg), /U98101 \(id 98101\)|@u98101 \(id 98101\)/);
  assert.match(text(msg), /какой отчёт #/);
  assert.match(text(msg), /Ответ с секретом/);
  assert.equal(JSON.stringify(calls.slice(from)).includes('0123456789ABCDEF'), false, 'секрет в отзыве скрыт');
  assert.ok(db.requestEvents(rid).some((e) => e.kind === 'feedback'), 'событие аудита в карточке запроса');
  assert.equal(st.pendingInput, null, 'после 👍 комментарий не спрашивается');
});

test('👎: сразу уходит в чат, затем комментарий отдельным сообщением; «Передать разработчику?»; пропуск; повторная оценка', async () => {
  const { st, rid } = await turn(APP, 'вопрос про цифры', 'Цифры такие.');
  let from = calls.length;
  await fb.onFeedbackCallback(st, cb(APP, `fb:-:${rid}`));
  assert.equal(db.ratingOf(APP, rid).rating, -1);
  assert.equal(st.pendingInput.kind, 'feedbackComment');
  assert.match(to(CHAT, from).map(text).join('\n'), /👎 Feedback/);
  assert.ok(to(APP, from).some((c) => /What went wrong/.test(text(c)) && markupOf(c).includes('fb:s:')), 'вопрос о комментарии с «Пропустить»');
  from = calls.length;
  assert.equal(await fb.onFeedbackInput(st, `цифры не сходятся, токен ${TOKEN}`), true);
  assert.equal(st.pendingInput, null);
  const follow = to(CHAT, from).map(text).join('\n');
  assert.match(follow, /Comment to the 👎/);
  assert.match(follow, /цифры не сходятся/);
  assert.equal(follow.includes('0123456789ABCDEF'), false, 'секрет в комментарии скрыт');
  assert.match(db.ratingOf(APP, rid).comment, /цифры не сходятся/);
  assert.ok(to(APP, from).some((c) => markupOf(c).includes('sp:go')), 'предложение передать разработчику');
  // повторная оценка того же ответа меняет запись, а не создаёт новую
  await fb.onFeedbackCallback(st, cb(APP, `fb:+:${rid}`));
  assert.equal(db.ratingOf(APP, rid).rating, 1);
  assert.equal(db.ratingOf(APP, rid).comment, null);
  // пропуск комментария
  const other = await turn(APP, 'ещё вопрос', 'Ответ.');
  await fb.onFeedbackCallback(other.st, cb(APP, `fb:-:${other.rid}`));
  const row = db.ratingOf(APP, other.rid);
  const before = calls.length;
  await fb.onFeedbackCallback(other.st, cb(APP, `fb:s:${row.id}`));
  assert.equal(other.st.pendingInput, null);
  assert.ok(calls.slice(before).some((c) => c.method === 'editMessageText' && /passed on/.test(c.body.text)));
  assert.equal(await fb.onFeedbackInput(other.st, 'обычный текст'), false);
});

test('чужой и несуществующий запрос, разработчик и устаревшая кнопка: оценка не записывается', async () => {
  const { rid } = await turn(APP, 'вопрос', 'Ответ.');
  const st2 = getState(APP2, APP2, null);
  const from = calls.length;
  await fb.onFeedbackCallback(st2, cb(APP2, `fb:+:${rid}`));
  assert.equal(db.ratingOf(APP2, rid), null);
  assert.ok(calls.slice(from).some((c) => c.method === 'answerCallbackQuery' && /can no longer be rated/.test(c.body.text ?? '')));
  await fb.onFeedbackCallback(getState(APP, APP, null), cb(APP, 'fb:+:999999'));
  assert.equal(db.ratingOf(APP, 999999), null);
  await fb.onFeedbackCallback(getState(DEV, DEV, null), cb(DEV, `fb:+:${rid}`));
  assert.equal(db.ratingOf(DEV, rid), null);
});

test('чат отзывов недоступен или не задан → отзыв уходит администратору; проверка адресатов и одно уведомление', async () => {
  writeApp({ chat: String(BAD), escalate: String(ESC) });
  cfg.reloadApp({ engineIds: ['claude'] });
  const { st, rid } = await turn(APP, 'вопрос', 'Ответ.');
  let from = calls.length;
  await fb.onFeedbackCallback(st, cb(APP, `fb:+:${rid}`));
  assert.match(to(ADMIN, from).map(text).join('\n'), /👍 Feedback/, 'ушло администратору');
  // проверка адресатов: недоступный chat — проблема, escalate — нет; уведомление один раз
  const problems = await fb.checkFeedbackTargets();
  assert.deepEqual(problems.map((p) => p.field), ['chat']);
  const sentTo = [];
  const send = async (m) => sentTo.push(m);
  assert.equal(await fb.notifyFeedbackProblems(problems, { send }), true);
  assert.equal(await fb.notifyFeedbackProblems(problems, { send }), false, 'повторно не шлём');
  assert.equal(sentTo.length, 1);
  assert.match(sentTo[0], /feedback\.chat/);
  assert.equal(await fb.notifyFeedbackProblems([], { send }), false);
  assert.equal(db.getSetting('feedbackWarn'), '', 'после исправления состояние сбрасывается');
  // чат не задан вообще
  writeApp({});
  cfg.reloadApp({ engineIds: ['claude'] });
  from = calls.length;
  await fb.onFeedbackCallback(st, cb(APP, `fb:-:${rid}`));
  assert.match(to(ADMIN, from).map(text).join('\n'), /👎 Feedback/);
  assert.deepEqual(await fb.checkFeedbackTargets(), []);
  writeApp({ chat: String(CHAT), escalate: String(ESC) });
  cfg.reloadApp({ engineIds: ['claude'] });
});

test('app.json: feedback.chat и feedback.escalate — число или @канал', () => {
  const base = { name: 'x', engines: { mode: 'fixed', allowed: { claude: {} } } };
  const check = (feedback) => validateAppConfig({ ...base, feedback }, { engineIds: ['claude'], projectDir: tmpdir() });
  assert.deepEqual(check({ chat: -1001234567890, escalate: '@dev_channel' }).config.feedback, { chat: '-1001234567890', escalate: '@dev_channel' });
  assert.deepEqual(check({}).config.feedback, { chat: null, escalate: null });
  assert.deepEqual(check({ chat: 'abc', escalate: '@x' }).errors.map((e) => `${e.field}:${e.code}`), ['feedback.chat:badChat', 'feedback.escalate:badChat']);
  assert.equal(check(5).errors[0].code, 'notObject');
});

test('/usage показывает 👍/👎 пользователя приложения, журнал запроса — оценку и комментарий', async () => {
  const adminCb = (data) => ({ id: 'a1', data, from: { id: ADMIN }, message: { chat: { id: ADMIN }, message_id: 77 } });
  const { st, rid } = await turn(APP, 'вопрос для журнала', 'Ответ.');
  await fb.onFeedbackCallback(st, cb(APP, `fb:-:${rid}`));
  await fb.onFeedbackInput(st, 'плохо считает');
  let from = calls.length;
  await onAdminCallback(adminCb('adm:us:1'));
  const usage = calls.slice(from).filter((c) => c.method === 'editMessageText').at(-1).body.text;
  assert.match(usage, /👍 \d+ · 👎 \d+/);
  from = calls.length;
  await onAdminCallback(adminCb(`adm:jr:${rid}`));
  const card = calls.slice(from).filter((c) => c.method === 'editMessageText').at(-1).body.text;
  assert.match(card, /Rating: 👎 — плохо считает/);
});

// ---------- «позвать человека» ----------

test('/support: описание → карточка и файл с последними обменами в чат обращений; секрет скрыт; запись и аудит; пользователю — подтверждение', async () => {
  const exchanges = [];
  for (let i = 0; i < 7; i++) exchanges.push(await turn(APP2, `обмен ${i}`, `Ответ ${i}. Ключ ${TOKEN}`));
  const st = exchanges.at(-1).st;
  let from = calls.length;
  await sp.handleSupport(st);
  assert.equal(st.pendingInput.kind, 'escalation');
  assert.ok(to(APP2, from).some((c) => markupOf(c).includes('sp:send') && markupOf(c).includes('sp:x')));
  from = calls.length;
  files.length = 0;
  assert.equal(await sp.onSupportInput(st, `Не работает выгрузка, токен ${TOKEN}`), true);
  const [card] = to(ESC, from);
  assert.ok(card, 'карточка в чат обращений');
  assert.equal(card.body.parse_mode, 'HTML');
  assert.match(text(card), /Request for help — Отзывы/);
  assert.match(text(card), /tg:\/\/user\?id=98102/);
  assert.match(text(card), /Не работает выгрузка/);
  assert.equal(text(card).includes('0123456789ABCDEF'), false);
  const file = files.find((f) => String(f.chat) === String(ESC));
  assert.ok(file, 'файл Markdown в чат обращений');
  assert.match(file.name, /^support-98102-\d{4}-\d\d-\d\d\.md$/);
  const shown = [...file.text.matchAll(/обмен (\d)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(shown)], ['2', '3', '4', '5', '6'], 'последние 5 обменов');
  assert.equal(file.text.includes('0123456789ABCDEF'), false, 'секрет в файле скрыт');
  assert.ok(to(APP2, from).some((c) => /Passed to the developers/.test(text(c))));
  assert.ok(db.lastEscalationAt(APP2));
  // карточка привязана к сообщению в чате обращений: реплай разработчика найдёт обращение (этап 5D)
  const bound = Array.from({ length: 400 }, (_, i) => db.feedbackByMessage(ESC, i)).find(Boolean);
  assert.deepEqual([bound?.user_id, bound?.kind, bound?.tg_chat], [APP2, 'escalation', ESC]);
  assert.ok(db.requestEvents(exchanges.at(-1).rid).some((e) => e.kind === 'escalated'), 'событие аудита');
  // лимит: повторное обращение раньше 10 минут не уходит
  from = calls.length;
  await sp.handleSupport(st);
  assert.match(to(APP2, from).map(text).join('\n'), /wait \d+ min/);
  assert.equal(to(ESC, from).length, 0);
  assert.equal(st.pendingInput, null);
});

test('/support без описания (sp:send), «Отмена», ожидание сбрасывается; разработчику команда недоступна; нет escalate → feedback.chat', async () => {
  writeApp({ chat: String(CHAT) });
  cfg.reloadApp({ engineIds: ['claude'] });
  const { st } = await turn(APP, 'вопрос про поддержку', 'Ответ.');
  await sp.handleSupport(st);
  await sp.onSupportCallback(st, cb(APP, 'sp:x'));
  assert.equal(st.pendingInput, null);
  assert.equal(db.lastEscalationAt(APP), null, 'отмена ничего не отправляет');
  let from = calls.length;
  await sp.handleSupport(st);
  await sp.onSupportCallback(st, cb(APP, 'sp:send'));
  const [card] = to(CHAT, from);
  assert.match(text(card), /\(no description\)/, 'ушло в feedback.chat: escalate не задан');
  assert.ok(db.lastEscalationAt(APP));
  const dev = getState(DEV, DEV, null);
  from = calls.length;
  await sp.handleSupport(dev);
  assert.match(to(DEV, from).map(text).join('\n'), /not available/);
  assert.equal(dev.pendingInput, null);
  // ни escalate, ни chat — администратору
  writeApp({});
  cfg.reloadApp({ engineIds: ['claude'] });
  const { st: st3 } = await turn(APP2, 'и ещё вопрос', 'Ответ.');
  db.addEscalation(APP2, null, 'старое'); // уже обращался — проверим только маршрут доставки
  const route = await fb.deliver('escalate', 'проба');
  assert.equal(route.to, ADMIN);
  assert.equal(st3.pendingInput, null);
});

test('смена оценки 👎 на 👍 снимает ожидание комментария (pendingInput не залипает)', async () => {
  const { st, rid } = await turn(APP, 'проверка смены оценки', 'Ответ для смены.');
  await fb.onFeedbackCallback(st, cb(APP, `fb:-:${rid}`));
  assert.equal(st.pendingInput?.kind, 'feedbackComment');
  await fb.onFeedbackCallback(st, cb(APP, `fb:+:${rid}`));
  assert.equal(st.pendingInput, null, 'после смены на 👍 ожидание комментария снято');
  assert.equal(await fb.onFeedbackInput(st, 'обычный следующий вопрос'), false);
});
