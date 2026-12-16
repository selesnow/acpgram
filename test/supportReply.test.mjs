// Ответ разработчика пользователю через бота (двусторонний /support, этап 5D): реплай на карточку обращения пересылается
// автору, чужой реплай и реплай автору самому себе игнорируются, вложение пересылается copyMessage, сбой доставки — заметка.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openDb } from '../src/db.mjs';
import { createSupportReply } from '../src/supportReply.mjs';

const dir = mkdtempSync(join(tmpdir(), 'acp-supreply-'));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
let n = 0;

const BOT = 777;
const USER = 21;
const DEV = 31;
const SUPPORT_CHAT = -1009;

function setup({ failSend = false } = {}) {
  const db = openDb(join(dir, `s${++n}.db`));
  const log = { tg: [], audits: [] };
  const rid = (() => {
    const session = db.startSession('s', USER, USER, 'default', '/p', 'claude');
    return db.startRequest(session, 'вопрос');
  })();
  const feedbackId = db.addEscalation(USER, rid, 'не работает выгрузка');
  db.setFeedbackMessage(feedbackId, SUPPORT_CHAT, 500);
  const reply = createSupportReply({
    db,
    tg: async (method, body) => {
      log.tg.push({ method, body });
      if (failSend && method === 'sendMessage' && body.chat_id === USER) throw new Error('bot was blocked');
      return {};
    },
    t: (key) => key,
    langOf: () => 'ru',
    bot: () => ({ id: BOT }),
    audit: (userId, kind, detail, requestId) => log.audits.push({ userId, kind, detail, requestId }),
    log: () => {},
  });
  return { db, log, reply, rid };
}

const devMsg = (extra = {}) => ({ message_id: 900, chat: { id: SUPPORT_CHAT, type: 'supergroup' }, from: { id: DEV }, text: 'Попробуйте обновить страницу', reply_to_message: { message_id: 500, from: { id: BOT } }, ...extra });

test('реплай разработчика на карточку: текст уходит автору с подписью, реакция в чате поддержки, событие журнала', async () => {
  const { db, log, reply, rid } = setup();
  assert.equal(await reply.onSupportReply(devMsg()), true);
  const sent = log.tg.find((c) => c.method === 'sendMessage');
  assert.equal(sent.body.chat_id, USER);
  assert.equal(sent.body.text, 'support.reply\n\nПопробуйте обновить страницу');
  const reaction = log.tg.find((c) => c.method === 'setMessageReaction');
  assert.deepEqual([reaction.body.chat_id, reaction.body.message_id, reaction.body.reaction[0].type], [SUPPORT_CHAT, 900, 'emoji']);
  assert.deepEqual(log.audits, [{ userId: USER, kind: 'support_reply', detail: { by: DEV, withFile: false }, requestId: rid }]);
  db.close();
});

test('чужие сообщения не трогаются: не реплай, реплай на другое сообщение или другого бота, чужой чат, реплай автора самому себе, сообщение бота', async () => {
  const { db, log, reply } = setup();
  const ignored = [
    devMsg({ reply_to_message: undefined }),
    devMsg({ reply_to_message: { message_id: 501, from: { id: BOT } } }),
    devMsg({ reply_to_message: { message_id: 500, from: { id: 5 } } }),
    devMsg({ chat: { id: -1234, type: 'supergroup' } }),
    devMsg({ from: { id: USER } }),
    devMsg({ from: { id: 5, is_bot: true } }),
  ];
  for (const m of ignored) assert.equal(await reply.onSupportReply(m), false);
  assert.deepEqual(log.tg, []);
  assert.deepEqual(log.audits, []);
  db.close();
});

test('вложение: заголовок и copyMessage (файл не скачивается), событие с withFile', async () => {
  const { db, log, reply } = setup();
  const photo = devMsg({ text: undefined, caption: 'скриншот', photo: [{ file_id: 'x' }] });
  assert.equal(await reply.onSupportReply(photo), true);
  assert.deepEqual(log.tg.map((c) => c.method), ['sendMessage', 'copyMessage', 'setMessageReaction']);
  assert.deepEqual(log.tg[1].body, { chat_id: USER, from_chat_id: SUPPORT_CHAT, message_id: 900 });
  assert.equal(log.audits[0].detail.withFile, true);
  db.close();
});

test('несколько ответов на одну карточку допустимы; в личном чате разработчика (карточка ушла администратору) работает так же', async () => {
  const { db, log, reply } = setup();
  await reply.onSupportReply(devMsg({ text: 'первый' }));
  await reply.onSupportReply(devMsg({ message_id: 901, text: 'второй' }));
  assert.equal(log.tg.filter((c) => c.method === 'sendMessage').length, 2);
  const id = db.addEscalation(USER, null, 'ещё');
  db.setFeedbackMessage(id, DEV, 77); // карточка в личном чате администратора
  assert.equal(await reply.onSupportReply({ message_id: 5, chat: { id: DEV, type: 'private' }, from: { id: DEV }, text: 'личный ответ', reply_to_message: { message_id: 77, from: { id: BOT } } }), true);
  assert.equal(log.tg.filter((c) => c.method === 'sendMessage').at(-1).body.text, 'support.reply\n\nличный ответ');
  db.close();
});

test('пользователь заблокировал бота: ответ не доставлен — разработчику заметка вместо реакции, журнал не пишется', async () => {
  const { db, log, reply } = setup({ failSend: true });
  assert.equal(await reply.onSupportReply(devMsg()), true);
  assert.ok(!log.tg.some((c) => c.method === 'setMessageReaction'));
  const note = log.tg.filter((c) => c.method === 'sendMessage').at(-1);
  assert.equal(note.body.chat_id, SUPPORT_CHAT);
  assert.equal(note.body.text, 'support.reply.fail');
  assert.deepEqual(log.audits, []);
  db.close();
});
