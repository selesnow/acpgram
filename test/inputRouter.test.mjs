// Маршрутизация ожидаемого ввода: кто получает следующее сообщение пользователя.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'acpgram-input-'));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';

const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  calls.push(String(url).split('/').pop());
  return { ok: true, json: async () => ({ ok: true, result: { message_id: 1 } }) };
};

const { db } = await import('../src/ctx.mjs');
const { PENDING_INPUT_KINDS, pendingKindsOf, setPendingInput } = await import('../src/pendingInput.mjs');
const { INPUT_CONSUMERS, onPendingInput } = await import('../src/inputRouter.mjs');
const { ADV_INPUT_HANDLERS } = await import('../src/git/advanced/ui/dispatch.mjs');
const { PUBLISH_INPUT_HANDLERS } = await import('../src/gitPublishUi.mjs');
const { GIT_INPUT_HANDLERS } = await import('../src/gitUi.mjs');

after(() => {
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const dialog = (userId = 1) => ({ userId, chatId: userId, to: { to: userId, userId }, pendingInput: null });

test('у каждого вида ожидаемого ввода объявлен ровно один получатель', () => {
  assert.deepEqual(Object.keys(INPUT_CONSUMERS).sort(), [...PENDING_INPUT_KINDS].sort());
  for (const [kind, consumer] of Object.entries(INPUT_CONSUMERS)) {
    const roles = ['text', 'file', 'request', 'viaSettings', 'viaAgent'].filter((role) => consumer[role]);
    assert.equal(roles.length, 1, kind);
  }
});

test('у каждого git-вида есть свой обработчик', () => {
  assert.deepEqual(Object.keys(GIT_INPUT_HANDLERS).sort(), ['git', 'advanced', 'publish'].flatMap(pendingKindsOf).sort());
  assert.deepEqual(Object.keys(ADV_INPUT_HANDLERS).sort(), pendingKindsOf('advanced').sort());
  assert.deepEqual(Object.keys(PUBLISH_INPUT_HANDLERS).sort(), pendingKindsOf('publish').sort());
});

test('без ожидания текст не перехватывается', async () => {
  assert.equal(await onPendingInput(dialog(), 'привет', { messageId: 1 }), false);
});

test('пользователю приложения git, файлы и проекты ввод не перехватывают', async () => {
  for (const kind of ['gitSearch', 'fileName', 'newProject']) {
    const st = dialog(2);
    setPendingInput(st, kind);
    assert.equal(await onPendingInput(st, 'текст', { messageId: 1, appUser: true }), false, kind);
    assert.equal(st.pendingInput.kind, kind, 'ожидание не тронуто');
  }
});

test('токен доступа не уходит агенту и после истечения срока: сообщение удаляется', async () => {
  const st = dialog();
  setPendingInput(st, 'gitToken', { host: 'github' }, Date.now() - 3_600_000);
  calls.length = 0;
  assert.equal(await onPendingInput(st, 'ghp_secret', { messageId: 7 }), true);
  assert.ok(calls.includes('deleteMessage'));
  assert.equal(st.pendingInput, null);
});

test('хвост слишком длинного содержимого файла агенту не уходит', async () => {
  const st = dialog();
  st.swallowUntil = Date.now() + 5000;
  assert.equal(await onPendingInput(st, 'вторая часть секрета', { messageId: 8 }), true);
  assert.equal(await onPendingInput(st, 'вторая часть', { messageId: 9, appUser: true }), false, 'у пользователя приложения /files нет');
});

test('вторая часть разбитого секрета, пришедшая одновременно с первой, агенту не уходит', async () => {
  const st = dialog();
  setPendingInput(st, 'fileContent', { dir: '', parts: ['.env'] });
  const parts = await Promise.all([onPendingInput(st, 'x'.repeat(4000), { messageId: 10 }), onPendingInput(st, 'хвост секрета', { messageId: 11 })]);
  assert.deepEqual(parts, [true, true]);
});
