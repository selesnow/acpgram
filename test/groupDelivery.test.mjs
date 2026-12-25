// Рабочие группы (этап 5D), доставка и состояние: ключи диалогов не пересекаются с личными, адрес ответа с реплаем,
// в группе нет черновика (sendMessageDraft), а есть редактируемый статус, который удаляется; файлы по groups.filesInPrivate.
import { release } from '../src/dialogTurn.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-grpdel-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
const ADMIN = 95100;
const APP = 95101;
const OTHER = 95102;
const GROUP = -100777;
const writeApp = (groups) =>
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'GRP', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], schedule: { enabled: true }, groups }));
writeApp({ enabled: true, filesInPrivate: false });
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = String(ADMIN);
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;
delete process.env.TURN_IDLE_MINUTES;

const calls = [];
const realFetch = globalThis.fetch;
let messageId = 100;
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '[file]'])) : JSON.parse(init.body);
  calls.push({ method, body });
  return { json: async () => ({ ok: true, result: /^send/.test(method) ? { message_id: messageId++, chat: { id: body.chat_id } } : {} }) };
};

const { db } = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const { getEngine } = await import('../src/engines.mjs');
const state = await import('../src/state.mjs');
const { runTurn } = await import('../src/turn.mjs');
const { createTurnStream, GROUP_STATUS_MS } = await import('../src/turnStream.mjs');
const { dest } = await import('../src/telegram.mjs');
const { replyKeyboardOffKey } = await import('../src/uiReply.mjs');

for (const id of [APP, OTHER]) db.upsertUser({ user_id: id, username: `u${id}`, first_name: `U${id}`, level: 'app', added_by: ADMIN });
for (const id of [APP, OTHER, ADMIN]) {
  db.setSetting(`lang:${id}`, 'ru');
  db.setSetting(replyKeyboardOffKey(id), '1');
}
db.setSetting('catalog:claude', JSON.stringify({ models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null, at: new Date().toISOString(), version: null, envSig: null }));
cfg.initApp(appDir, { engineIds: ['claude'] });

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const stub = (st, reply) => {
  release(st);
  st.agent = {
    engine: getEngine('claude'), cwd: cfg.appRoot(), sessionId: `s${Math.random()}`, mode: 'default', caps: {}, applied: {}, promptCount: 0, closed: false,
    request: () => Promise.resolve({}), cancel() {}, close() {}, onPermission: () => ({ outcome: 'cancelled' }),
    async prompt() {
      st.onUpdate({ sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'execute', title: 'ls', content: [] });
      st.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply } });
      return { stopReason: 'end_turn', usage: {} };
    },
  };
  st.agent.dbSessionId = db.startSession(st.agent.sessionId, st.userId, st.chatId, 'default', cfg.appRoot(), 'claude');
  st.engine = 'claude';
  st.project = cfg.appRoot();
};

test('dest: reply_parameters и тема группы доходят до Telegram; личный и обычный адрес не изменились', () => {
  assert.deepEqual(dest(5), { chat_id: 5 });
  assert.deepEqual(dest({ chat_id: 5, message_thread_id: 9 }), { chat_id: 5, message_thread_id: 9 });
  const reply = { message_id: 3, allow_sending_without_reply: true };
  assert.deepEqual(dest({ chat_id: -1, message_thread_id: 9, reply_parameters: reply }), { chat_id: -1, message_thread_id: 9, reply_parameters: reply });
  assert.deepEqual(dest({ chat_id: -1, reply_parameters: reply }), { chat_id: -1, reply_parameters: reply });
});

test('состояние: групповой диалог не пересекается с личным; у каждого участника и темы свой; statesOf видит групповые, findState — нет', () => {
  const priv = state.getState(APP, APP, null);
  const g1 = state.getState(APP, GROUP, null, { group: true, replyTo: 11 });
  const g1again = state.getState(APP, GROUP, null, { group: true, replyTo: 12 });
  const g2 = state.getState(OTHER, GROUP, null, { group: true, replyTo: 13 });
  const g3 = state.getState(APP, -100888, null, { group: true, replyTo: 14 });
  const gThread = state.getState(APP, GROUP, 42, { group: true, replyTo: 15 });
  assert.ok(g1 !== priv && g1 === g1again && g1 !== g2 && g1 !== g3 && g1 !== gThread);
  assert.equal(g1.group.replyTo, 12, 'replyTo обновляется на последнее сообщение');
  assert.equal(state.findState(APP, null), priv, 'личный поиск находит только личное');
  assert.equal(state.findGroupState(GROUP, APP, null), g1);
  assert.equal(state.findGroupState(GROUP, APP, 42), gThread);
  assert.equal(state.findGroupState(GROUP, 1, null), undefined);
  const mine = state.statesOf(APP);
  assert.ok([priv, g1, g3, gThread].every((s) => mine.includes(s)), 'лимиты и остановка видят и групповые диалоги');
  assert.ok(!mine.includes(g2));
  assert.deepEqual([priv.topic, g1.topic], [0, 0], 'темы бота и их база в группе не используются');
});

test('состояние: адрес ответа в группе — реплай на последнее сообщение (и тема группы); ожидание ввода у группы и лички раздельное', () => {
  const g = state.getState(APP, GROUP, 42, { group: true, replyTo: 77 });
  assert.deepEqual(g.to, { chat_id: GROUP, message_thread_id: 42, reply_parameters: { message_id: 77, allow_sending_without_reply: true } });
  const plain = state.getState(APP, GROUP, null, { group: true, replyTo: 78 });
  assert.deepEqual(plain.to, { chat_id: GROUP, reply_parameters: { message_id: 78, allow_sending_without_reply: true } });
  const priv = state.getState(APP, APP, null);
  assert.equal(priv.to, APP);
  priv.pendingInput = { kind: 'quickPrompt', at: Date.now() };
  assert.equal(plain.pendingInput, null, 'ввод, который ждёт личный диалог, группе не виден');
  plain.pendingInput = { kind: 'escalation', at: Date.now() };
  assert.equal(priv.pendingInput.kind, 'quickPrompt');
  assert.equal(plain.pendingInput.kind, 'escalation');
  priv.pendingInput = null;
  plain.pendingInput = null;
});

test('ход в группе: черновика нет — один статус «Работаю», он редактируется не чаще раза в 5 с и удаляется перед ответом', async () => {
  const session = db.startSession('s-group-stream', APP, GROUP, 'default', home, 'claude');
  const rid = db.startRequest(session, 'тест');
  const st = state.getState(APP, GROUP, null, { group: true, replyTo: 5 });
  const from = calls.length;
  const stream = createTurnStream({ st, to: st.to, clean: (s) => s, engine: getEngine('claude'), lang: 'ru', startedAt: Date.now() - 7000, getRequestId: () => rid });
  try {
    await stream.pushDraft();
    stream.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'часть' } });
    await stream.pushDraft();
  } finally {
    stream.stop();
  }
  await new Promise((r) => setTimeout(r, 50));
  const mine = calls.slice(from);
  assert.equal(mine.filter((c) => /Draft$/.test(c.method)).length, 0, 'sendMessageDraft / sendRichMessageDraft в группе не вызываются');
  const status = mine.filter((c) => c.method === 'sendMessage');
  assert.equal(status.length, 1, 'одно служебное сообщение');
  assert.match(status[0].body.text, /Работаю/);
  assert.deepEqual(status[0].body.reply_parameters, { message_id: 5, allow_sending_without_reply: true });
  assert.equal(mine.filter((c) => c.method === 'editMessageText').length, 0, 'второй проход раньше 5 с — без правки');
  const del = mine.find((c) => c.method === 'deleteMessage');
  assert.equal(del.body.chat_id, GROUP, 'статус удаляется при завершении хода');
  assert.ok(Number.isInteger(del.body.message_id));
  assert.ok(GROUP_STATUS_MS >= 5000);
});

test('в личном чате черновик по-прежнему есть', async () => {
  const session = db.startSession('s-priv-stream', APP, APP, 'default', home, 'claude');
  const rid = db.startRequest(session, 'тест');
  const st = state.getState(APP, APP, null);
  const from = calls.length;
  const stream = createTurnStream({ st, to: APP, clean: (s) => s, engine: getEngine('claude'), lang: 'ru', startedAt: Date.now(), getRequestId: () => rid });
  try {
    await stream.pushDraft();
  } finally {
    stream.stop();
  }
  assert.ok(calls.slice(from).some((c) => /Draft$/.test(c.method)));
});

test('ответ в группе: реплаем, без reply-клавиатуры; метки [[schedule:]] и [[topic:]] вырезаны, карточек подписки, кнопки «📌» и тем нет', async () => {
  const st = state.getState(APP, GROUP, null, { group: true, replyTo: 31 });
  stub(st, 'Готово: 42.\n[[schedule: 0 9 * * * | Отчёт | Сделай отчёт]]\n[[topic: Новая тема]]');
  const from = calls.length;
  await runTurn(st, 'сколько будет 40+2?');
  const mine = calls.slice(from).filter((c) => /^send/.test(c.method) && c.body.chat_id === GROUP);
  assert.ok(mine.length >= 1);
  const text = JSON.stringify(mine.map((c) => c.body));
  assert.match(text, /Готово: 42/);
  assert.ok(!/\[\[schedule|\[\[topic|Новая тема/.test(text), 'метки вырезаны из ответа');
  assert.ok(!/ReplyKeyboardMarkup|"keyboard"/.test(text), 'reply-клавиатуры в группе нет');
  assert.ok(mine.every((c) => c.body.reply_parameters?.message_id === 31), 'все сообщения — реплаем на запрос');
  assert.ok(!calls.slice(from).some((c) => /sch:ok|sch:pin|tpo:/.test(JSON.stringify(c.body))), 'нет карточки подписки, кнопки «📌 Закрепить» и предложения темы');
});

test('файлы: groups.filesInPrivate — в личный чат автора и заметка в группе; без неё — в группу', async () => {
  const work = join(cfg.appRoot(), 'work');
  mkdirSync(work, { recursive: true });
  const file = join(work, 'report.csv');
  writeFileSync(file, 'a,b\n1,2\n');
  const reply = `Готово.\n[[send:${file}]]`;
  const run = async () => {
    const st = state.getState(APP, GROUP, null, { group: true, replyTo: 40 });
    stub(st, reply);
    const from = calls.length;
    await runTurn(st, 'дай файл');
    return calls.slice(from);
  };
  let got = await run();
  assert.ok(!got.some((c) => c.method === 'sendDocument' && String(c.body.chat_id) === String(APP)), 'по умолчанию в личку файл не уходит');

  writeApp({ enabled: true, filesInPrivate: true });
  cfg.reloadApp({ engineIds: ['claude'] });
  got = await run();
  const doc = got.find((c) => c.method === 'sendDocument');
  assert.ok(doc, 'файл отправлен');
  assert.equal(String(doc.body.chat_id), String(APP), 'файл ушёл в личный чат автора, а не в группу');
  assert.ok(got.some((c) => /^send(Message|Rich)/.test(c.method) && c.body.chat_id === GROUP && /личный чат/.test(JSON.stringify(c.body))), 'в группе — заметка о файле');
  assert.ok(!got.some((c) => c.method === 'sendDocument' && String(c.body.chat_id) === String(GROUP)));
});
