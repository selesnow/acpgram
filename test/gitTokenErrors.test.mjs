// Проверка токена при подключении аккаунта: ошибки сервиса показываются локализованным текстом (#28).
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.ACPGRAM_HOME = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-git-token-')));
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';

const { onTokenInput } = await import('../src/gitAccountsUi.mjs');

const TOKEN = 'ghp_test0123456789secretTOKEN';

async function submit(status, lang) {
  const realFetch = globalThis.fetch;
  const messages = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('api.telegram.org')) {
      const body = JSON.parse(init.body ?? '{}');
      if (body.text) messages.push(body.text);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ message: 'raw server text' }), { status, headers: { 'content-type': 'application/json' } });
  };
  try {
    await onTokenInput({ userId: 1, to: 1 }, TOKEN, {
      wait: { host: 'github' },
      expired: false,
      lang,
      messageId: null,
      send: async () => {},
      view: async () => ({ text: '', markup: { inline_keyboard: [] } }),
    });
  } finally {
    globalThis.fetch = realFetch;
  }
  return messages;
}

test('проверка токена: сбой сервиса — локализованный текст без «..», сырого ответа и токена', async () => {
  for (const lang of ['en', 'ru', 'uk']) {
    for (const status of [503, 429, 404]) {
      const messages = await submit(status, lang);
      assert.equal(messages.length, 1, `${lang}/${status}: одно сообщение`);
      const [text] = messages;
      assert.ok(!text.includes('raw server text') && !text.includes(TOKEN), `${lang}/${status}`);
      assert.ok(!text.includes('..'), `${lang}/${status}: без двойной точки`);
      assert.ok(text.startsWith('⚠️') && !text.includes('⚠️', 2), `${lang}/${status}: один значок`);
      assert.match(text, /GitHub/, `${lang}/${status}: назван сервис`);
    }
  }
});
