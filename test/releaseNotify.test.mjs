import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTargets } from '../.github/scripts/delete-telegram-messages.mjs';
import { buildFacebookMessage, buildMessage, buildPayload, escapeHtml, facebookEnabled, parseNotes, resolveTargets } from '../.github/scripts/notify-release.mjs';

test('release notify: escaping and inline markup', () => {
  assert.equal(escapeHtml('<b>&"'), '&lt;b&gt;&amp;&quot;');
  assert.deepEqual(parseNotes('- **Главное** — `fix`\r\n\r\nnot a bullet\r\n- второе'), [
    '• <b>Главное</b> — <code>fix</code>',
    '• второе'
  ]);
});

test('release notify: localized rich payload', () => {
  const payload = buildPayload('ua', 'v1.2.3', ['• щось нове'], '@acpgram_ua');
  assert.equal(payload.chat_id, '@acpgram_ua');
  assert.equal(payload.parse_mode, 'HTML');
  assert.equal(payload.disable_web_page_preview, true);
  assert.match(payload.text, /🚀 <b>AcpGram v1\.2\.3<\/b>/);
  assert.match(payload.text, /<b>Що нового<\/b>/);
  assert.deepEqual(payload.reply_markup, {
    inline_keyboard: [[
      { text: '🌐 Сайт', url: 'https://alexey-seleznev.pro/acpgram/' },
      { text: '📖 Документація', url: 'https://alexey-seleznev.pro/acpgram/docs' }
    ]]
  });
});

test('release notify: unknown locale', () => {
  assert.throws(() => buildMessage('de', 'v1', []), /Unknown locale/);
});

test('release notify: facebook plain-text message', () => {
  const text = buildFacebookMessage('en', 'v1.2.3', ['• <b>Main</b> — <code>fix</code>']);
  assert.match(text, /AcpGram v1\.2\.3/);
  assert.match(text, /What's new/);
  assert.match(text, /• Main — fix/);
  assert.doesNotMatch(text, /<b>|<code>/);
  assert.match(text, /https:\/\/alexey-seleznev\.pro\/acpgram\//);
});

test('release notify: facebook is configured only for en and ru', () => {
  assert.equal(facebookEnabled('en'), true);
  assert.equal(facebookEnabled('ru'), true);
  assert.equal(facebookEnabled('ua'), false);
  assert.throws(() => facebookEnabled('de'), /Unknown locale/);
});

test('release notify: none target skips Telegram', () => {
  assert.deepEqual(resolveTargets('none'), { locales: ['en', 'ru'], telegram: false });
  assert.deepEqual(resolveTargets('all').locales, ['en', 'ru', 'ua']);
  assert.equal(resolveTargets('all').telegram, true);
  assert.throws(() => resolveTargets('unknown'), /Unknown target chat/);
});

test('release notes: priority markers and skip', () => {
  assert.deepEqual(parseNotes([
    '- [low] minor polish',
    '- [skip] internal only',
    '- [high] **Main** feature',
    '- normal change'
  ].join('\n')), [
    '• <b>Main</b> feature',
    '• normal change',
    '• minor polish'
  ]);
});

test('delete stale messages: parse targets', () => {
  assert.deepEqual(parseTargets(' @acpgram:12, @acpgram_ru:8 , -1005735853140:12 '), [
    { chatId: '@acpgram', messageId: '12' },
    { chatId: '@acpgram_ru', messageId: '8' },
    { chatId: '-1005735853140', messageId: '12' }
  ]);
  assert.throws(() => parseTargets('@acpgram'), /Invalid DELETE_MESSAGES target/);
});

test('release workflow: notify job allows PR-based note cleanup', () => {
  const lines = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').split(/\r?\n/);
  const start = lines.indexOf('  notify:');
  const end = lines.indexOf('  installers:', start + 1);
  const notify = lines.slice(start, end === -1 ? undefined : end).join('\n');
  assert.match(notify, /permissions:\n\s+contents: write[^\n]*\n\s+pull-requests: write/);
});
