// Мягкая гигиена контекста (этап 4.5): пороги, раз в 24 часа на тему, кнопка → новая тема с тем же вопросом,
// метка агента [[topic:]] у пользователя приложения → кнопка вместо автоматического создания темы; у разработчиков — как раньше.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { DEFAULT_CONTEXT_PCT, DEFAULT_IDLE_HOURS, HINT_EVERY_MS, hintDue, hygieneReason, normalizeHygiene } from '../src/app/hygiene.mjs';
import { closeTurn, consumeSuppressed, release, takeQueued } from '../src/dialogTurn.mjs';

test('hygiene: умолчания и ошибки конфига', () => {
  const errors = [];
  assert.deepEqual(normalizeHygiene(undefined, errors), { contextPct: DEFAULT_CONTEXT_PCT, idleHours: DEFAULT_IDLE_HOURS });
  assert.deepEqual(errors, []);
  assert.deepEqual(normalizeHygiene({ contextPct: 70, idleHours: 6 }, errors), { contextPct: 70, idleHours: 6 });
  normalizeHygiene({ contextPct: 5, idleHours: 'x' }, errors);
  normalizeHygiene(7, errors);
  assert.deepEqual(errors.map((e) => `${e.field}:${e.code}`), ['hygiene.contextPct:badRange', 'hygiene.idleHours:badRange', 'hygiene:notObject']);
});

test('hygiene: пороги контекста и простоя, раз в сутки', () => {
  const hygiene = { contextPct: 80, idleHours: 24 };
  const now = 1_000_000_000_000;
  assert.equal(hygieneReason({ contextPct: 79, now, hygiene }), null);
  assert.equal(hygieneReason({ contextPct: 80, now, hygiene }), 'context');
  assert.equal(hygieneReason({ contextPct: null, prevTurnAt: now - 23 * 3600_000, now, hygiene }), null);
  assert.equal(hygieneReason({ contextPct: 10, prevTurnAt: now - 24 * 3600_000, now, hygiene }), 'idle');
  assert.equal(hygieneReason({ contextPct: 95, prevTurnAt: now - 48 * 3600_000, now, hygiene }), 'context', 'контекст важнее простоя');
  assert.equal(hygieneReason({ now, hygiene }), null);
  assert.equal(hintDue(null, now), true);
  assert.equal(hintDue(now - HINT_EVERY_MS + 1, now), false);
  assert.equal(hintDue(now - HINT_EVERY_MS, now), true);
});

// ---------- сквозная проверка ----------

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-hy-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
const ADMIN = 99100;
const APP = 99101;
const DEV = 99102;
const writeApp = (hygiene) =>
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'Гигиена', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], quickPrompts: ['Частый запрос'], ...(hygiene ? { hygiene } : {}) }));
writeApp();
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = String(ADMIN);
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;

const calls = [];
const realFetch = globalThis.fetch;
let messageId = 100;
let threadId = 500;
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '[file]'])) : JSON.parse(init.body);
  calls.push({ method, body });
  const result = method === 'createForumTopic' ? { message_thread_id: threadId++ } : /^send/.test(method) ? { message_id: messageId++ } : {};
  return { json: async () => ({ ok: true, result }) };
};

const { db, botInfo } = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const { getEngine } = await import('../src/engines.mjs');
const { getState, topicsSupport } = await import('../src/state.mjs');
const { runTurn } = await import('../src/turn.mjs');
const hy = await import('../src/hygieneUi.mjs');
const view = await import('../src/hygieneView.mjs');
const { replyKeyboardOffKey } = await import('../src/uiReply.mjs');
const { APP_TOPIC_NOTE } = await import('../src/app/notes.mjs');
const { TOPIC_NOTE } = await import('../src/topics.mjs');

topicsSupport.enabled = true;
botInfo.username = 'testbot';
db.upsertUser({ user_id: APP, username: 'app', first_name: 'App', level: 'app', added_by: ADMIN });
db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'normal', added_by: ADMIN });
for (const id of [APP, DEV, ADMIN]) {
  db.setSetting(`lang:${id}`, 'en');
  db.setSetting(replyKeyboardOffKey(id), '1');
}
db.setSetting('catalog:claude', JSON.stringify({ models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null, at: new Date().toISOString(), version: null, envSig: null }));
cfg.initApp(appDir, { engineIds: ['claude'] });

after(() => {
  cfg.initApp('', { engineIds: [] });
  topicsSupport.enabled = false;
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const cb = (userId, data, markup) => ({ id: 'cb1', data, from: { id: userId }, message: { chat: { id: userId }, message_id: 55, ...(markup ? { reply_markup: markup } : {}) } });
const markupOf = (c) => JSON.stringify(c.body.reply_markup ?? {});
const prompts = [];

let seq = 0;
/** Ставит поддельного агента в состояние диалога (настоящий CLI в тестах не запускается). */
function installAgent(st, userId, thread, usedPct = null) {
  st.agent = {
    engine: getEngine('claude'), cwd: cfg.appRoot(), sessionId: `s-${userId}-${thread}`, mode: 'default', caps: {}, applied: {}, promptCount: 0, closed: false,
    request: () => Promise.resolve({}), cancel() {}, close() {}, onPermission: () => ({ outcome: 'cancelled' }),
    async prompt(blocks) {
      prompts.push(blocks.map((b) => b.text ?? '').join('\n'));
      if (st.usedPct != null) st.onUpdate({ sessionUpdate: 'usage_update', used: st.usedPct, size: 100 });
      st.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: st.nextAnswer ?? 'Ответ.' } });
      return { stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } };
    },
  };
  st.usedPct = usedPct;
  st.agent.dbSessionId = db.startSession(st.agent.sessionId, userId, userId, 'default', cfg.appRoot(), 'claude');
  st.engine = 'claude';
  st.project = cfg.appRoot();
}

/** Ход в теме thread: usedPct — заполненность контекста, answer — ответ агента. */
async function turn(userId, thread, question, answer, { usedPct = null } = {}) {
  const st = getState(userId, userId, thread);
  release(st);
  consumeSuppressed(st);
  takeQueued(st);
  closeTurn(st);
  Object.assign(st, { perms: new Map(), asks: new Map() });
  if (!st.agent) installAgent(st, userId, thread);
  st.usedPct = usedPct;
  st.nextAnswer = answer ?? 'Ответ.';
  const from = calls.length;
  await runTurn(st, `${question} #${++seq}`);
  const sent = calls.slice(from).filter((c) => /^send/.test(c.method) && String(c.body.chat_id) === String(userId));
  return { st, sent, last: sent.at(-1), rid: db.userRequests(userId, 1)[0].id };
}

test('контекст ≥ 80 %: под ответом кнопка «Новая тема с этим вопросом» вместе с 👍/👎 и строка-подсказка; не чаще раза в сутки на тему', async () => {
  db.saveTopic(APP, 10, { name: 'Тема', named: true, project: cfg.appRoot(), engine: 'claude' });
  const calm = await turn(APP, 10, 'короткий вопрос', 'Ответ.', { usedPct: 40 });
  assert.equal(markupOf(calm.last).includes('hy:'), false, 'контекст в норме — подсказки нет');
  assert.match(markupOf(calm.last), /fb:\+:/, 'оценка при этом есть');
  const full = await turn(APP, 10, 'длинный вопрос', 'Ответ.', { usedPct: 85 });
  assert.match(markupOf(full.last), new RegExp(`hy:${full.rid}`));
  assert.match(markupOf(full.last), /fb:\+:/, 'оценка и подсказка вместе');
  assert.match(JSON.stringify(full.last.body), /new topic will answer faster/);
  const again = await turn(APP, 10, 'ещё вопрос', 'Ответ.', { usedPct: 90 });
  assert.equal(markupOf(again.last).includes('hy:'), false, 'в этой теме подсказка уже была сегодня');
  // другая тема — своя отметка
  db.saveTopic(APP, 11, { name: 'Другая', named: true, project: cfg.appRoot(), engine: 'claude' });
  const other = await turn(APP, 11, 'вопрос в другой теме', 'Ответ.', { usedPct: 90 });
  assert.match(markupOf(other.last), /hy:/);
  // не раньше чем через сутки: сдвигаем отметку назад
  db.setSetting(`hy:${APP}:10`, String(Date.now() - HINT_EVERY_MS - 1000));
  assert.match(markupOf((await turn(APP, 10, 'и ещё', 'Ответ.', { usedPct: 90 })).last), /hy:/);
});

test('возврат в тему после ≥ 24 ч простоя: подсказка по времени прошлого хода из базы', async () => {
  db.saveTopic(APP, 20, { name: 'Старая', named: true, project: cfg.appRoot(), engine: 'claude' });
  const first = await turn(APP, 20, 'первый вопрос', 'Ответ.', { usedPct: 10 });
  assert.equal(markupOf(first.last).includes('hy:'), false);
  assert.equal(view.lastTurnAt(first.st) > Date.now() - 60_000, true);
  // «прошлый ход был вчера»: подменяем время в базе напрямую через настройку порога — уменьшаем idleHours нельзя,
  // поэтому состаривать будем запрос: перезапись finished_at недоступна, проверяем решение функцией на подменённом времени
  const st = first.st;
  const decision = view.hygieneDecision({ st, contextPct: 10, prevTurnAt: Date.now() - 25 * 3600_000, stopReason: 'end_turn', answerText: 'x' });
  assert.deepEqual(decision, { reason: 'idle' });
  assert.equal(view.hygieneDecision({ st, contextPct: 10, prevTurnAt: Date.now() - 25 * 3600_000, stopReason: 'end_turn', answerText: 'x' }), null, 'повторно в сутки — нет');
  assert.equal(view.hygieneDecision({ st: getState(DEV, DEV, 20), contextPct: 99, stopReason: 'end_turn', answerText: 'x' }), null, 'разработчику — нет');
});

test('нет подсказки: у разработчика, для остановленного ответа, в теме подписки, без режима «диалоги», с reply-клавиатурой', async () => {
  db.saveTopic(DEV, 30, { name: 'Dev', named: true });
  assert.equal(markupOf((await turn(DEV, 30, 'вопрос', 'Ответ.', { usedPct: 99 })).last).includes('hy:'), false, 'разработчик');
  const st = getState(APP, APP, 40);
  const base = { st, contextPct: 99, stopReason: 'end_turn', answerText: 'x' };
  assert.equal(view.hygieneDecision({ ...base, stopReason: 'cancelled' }), null);
  assert.equal(view.hygieneDecision({ ...base, answerText: '' }), null);
  db.saveTopic(APP, 41, { name: '⏰ Подписка', named: true });
  db.createSchedule({ userId: APP, chatId: APP, topicId: 41, title: 'T', cron: '0 9 * * *', tz: 'UTC', prompt: 'P', next: '2030-01-01T09:00:00.000Z' });
  assert.equal(view.hygieneDecision({ ...base, st: getState(APP, APP, 41) }), null, 'тема подписки');
  assert.equal(view.hygieneDecision({ ...base, st: getState(APP, APP, null) }), null, 'не тема');
  db.setSetting(`topics:${APP}`, 'off');
  assert.equal(view.hygieneDecision(base), null, 'режим «диалоги» выключен');
  db.setSetting(`topics:${APP}`, 'on');
  // reply-клавиатура несёт сообщение: подсказка не добавляется
  db.setSetting(replyKeyboardOffKey(APP), '');
  db.saveTopic(APP, 42, { name: 'Клавиатура', named: true, project: cfg.appRoot(), engine: 'claude' });
  const kb = await turn(APP, 42, 'вопрос', 'Ответ.', { usedPct: 95 });
  assert.equal(markupOf(kb.last).includes('hy:'), false);
  db.setSetting(replyKeyboardOffKey(APP), '1');
});

test('порог из app.json: hygiene.contextPct = 50', async () => {
  writeApp({ contextPct: 50 });
  cfg.reloadApp({ engineIds: ['claude'] });
  db.saveTopic(APP, 50, { name: 'Порог', named: true, project: cfg.appRoot(), engine: 'claude' });
  assert.match(markupOf((await turn(APP, 50, 'вопрос', 'Ответ.', { usedPct: 55 })).last), /hy:/);
  writeApp();
  cfg.reloadApp({ engineIds: ['claude'] });
});

test('кнопка: создаётся тема, в неё первым сообщением уходит тот же вопрос; в старой теме — ссылка; двойное нажатие вторую тему не создаёт', async () => {
  db.saveTopic(APP, 60, { name: 'Длинная', named: true, project: cfg.appRoot(), engine: 'claude' });
  const q = await turn(APP, 60, 'сделай сводку по продажам', 'Ответ.', { usedPct: 95 });
  const markup = q.last.body.reply_markup;
  const from = calls.length;
  prompts.length = 0;
  installAgent(getState(APP, APP, threadId), APP, threadId); // новая тема получит этот поддельный агент
  await hy.onHygieneCallback(q.st, cb(APP, `hy:${q.rid}`, markup));
  const created = calls.slice(from).filter((c) => c.method === 'createForumTopic');
  assert.equal(created.length, 1);
  assert.match(created[0].body.name, /сделай сводку по продажам/);
  const newThread = threadId - 1;
  assert.equal(db.getTopic(APP, newThread).named, 1);
  assert.ok(prompts.some((p) => p.includes('сделай сводку по продажам')), 'тот же вопрос — первым сообщением новой темы');
  assert.ok(calls.slice(from).some((c) => c.method === 'editMessageReplyMarkup' && !markupOf(c).includes('hy:') && markupOf(c).includes('fb:')), 'в старом сообщении кнопка гигиены убрана, оценка осталась');
  const link = calls.slice(from).find((c) => c.method === 'sendMessage' && c.body.chat_id === APP && markupOf(c).includes(`t.me/testbot/${newThread}`));
  assert.ok(link, 'в старой теме — ссылка на новую');
  // повторное нажатие той же кнопки
  let again = calls.length;
  await hy.onHygieneCallback(q.st, cb(APP, `hy:${q.rid}`, markup));
  assert.equal(calls.slice(again).some((c) => c.method === 'createForumTopic'), false, 'вторая тема не создаётся');
  // чужой запрос и разработчик
  const before = calls.length;
  await hy.onHygieneCallback(getState(DEV, DEV, null), cb(DEV, `hy:${q.rid}`));
  assert.equal(calls.slice(before).some((c) => c.method === 'createForumTopic'), false);
});

test('метка [[topic:]] у пользователя приложения: подсказка агенту другая, вместо создания — кнопка; по нажатию тема создаётся; у разработчика — как раньше', async () => {
  db.saveTopic(APP, 70, { name: 'Метка', named: true, project: cfg.appRoot(), engine: 'claude' });
  prompts.length = 0;
  let from = calls.length;
  const r = await turn(APP, 70, 'теперь другая задача', 'Это отдельная задача.\n[[topic: Отчёт по рекламе]]');
  assert.ok(prompts[0].includes(APP_TOPIC_NOTE) && !prompts[0].includes(TOPIC_NOTE), 'у пользователя приложения — своя подсказка');
  assert.equal(calls.slice(from).some((c) => c.method === 'createForumTopic'), false, 'тема сама не создаётся');
  const offer = calls.slice(from).find((c) => c.method === 'sendMessage' && markupOf(c).includes('tpo:'));
  assert.ok(offer, 'кнопка «Открыть тему»');
  assert.match(markupOf(offer), /Отчёт по рекламе/);
  const data = offer.body.reply_markup.inline_keyboard[0][0].callback_data;
  from = calls.length;
  await hy.onTopicOfferCallback(r.st, cb(APP, data, offer.body.reply_markup));
  assert.equal(calls.slice(from).filter((c) => c.method === 'createForumTopic').length, 1);
  assert.match(calls.slice(from).find((c) => c.method === 'createForumTopic').body.name, /Отчёт по рекламе/);
  // тема, созданная по предложению агента, получает приветствие приложения и частые запросы (как и тема из /new)
  assert.ok(calls.slice(from).some((c) => /^send/.test(c.method) && c.body.message_thread_id === threadId - 1 && /qp:[0-9a-f]{6}:0/.test(JSON.stringify(c.body))), 'кнопки частых запросов в новой теме');
  from = calls.length;
  await hy.onTopicOfferCallback(r.st, cb(APP, data)); // повторное нажатие — запись уже использована
  assert.equal(calls.slice(from).some((c) => c.method === 'createForumTopic'), false);
  // разработчик: тема создаётся сразу, подсказка прежняя
  db.saveTopic(DEV, 80, { name: 'Dev', named: true });
  prompts.length = 0;
  from = calls.length;
  await turn(DEV, 80, 'создай тему', 'Хорошо.\n[[topic: Для разработки]]');
  assert.ok(prompts[0].includes(TOPIC_NOTE) && !prompts[0].includes(APP_TOPIC_NOTE));
  assert.equal(calls.slice(from).filter((c) => c.method === 'createForumTopic').length, 1, 'у разработчика тема создаётся как раньше');
});

test('очистка: устаревшие предложения тем и отметки подсказок удаляются, свежие остаются', () => {
  db.setSetting('tpo:old', JSON.stringify({ userId: APP, title: 'x', createdAt: Date.now() - 8 * 24 * 3600_000 }));
  db.setSetting('tpo:new', JSON.stringify({ userId: APP, title: 'y', createdAt: Date.now() }));
  db.setSetting('hy:1:2', String(Date.now() - 8 * 24 * 3600_000));
  db.setSetting('hy:1:3', String(Date.now()));
  assert.equal(view.cleanupHygiene(), 2);
  assert.equal(db.getSetting('tpo:old'), null);
  assert.ok(db.getSetting('tpo:new'));
  assert.equal(db.getSetting('hy:1:2'), null);
  assert.ok(db.getSetting('hy:1:3'));
});

test('гигиена не конфликтует с [[ask:]] и не рисуется без requestId', async () => {
  db.saveTopic(APP, 91, { name: 'С кнопками', named: true, project: cfg.appRoot(), engine: 'claude' });
  const from = calls.length;
  await turn(APP, 91, 'выбери вариант', 'Выбирай.\n[[ask: Да | Нет]]', { used: 90_000, size: 100_000 });
  const sent = calls.slice(from).filter((c) => c.method === 'sendRichMessage' && c.body.chat_id === APP);
  assert.equal(sent.some((c) => markupOf(c).includes('hy:')), false, 'кнопка гигиены не перебивает [[ask:]]');
  assert.equal(db.getSetting(`hy:${APP}:91`), null, 'отметка показа не записана, пока подсказка не показана');
});
