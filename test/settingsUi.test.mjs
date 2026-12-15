import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// каталог бота — временный: настройки читаются и пишутся в .env и data/ этой папки, настоящий .env не трогаем
const home = mkdtempSync(join(tmpdir(), 'acpgram-settings-'));
process.env.ACPGRAM_HOME = home;
mkdirSync(join(home, 'data'), { recursive: true });
const { ENV_PATH, DATA_DIR } = await import('../src/app.mjs');
const store = await import('../src/settingsStore.mjs');
const ui = await import('../src/settingsUi.mjs');
const { CATEGORIES, SETTINGS, settingByKey } = await import('../src/settingsSchema.mjs');
const { finishRestartWatch } = await import('../src/configRestart.mjs');

const ORIGINAL = '# мой комментарий\nTELEGRAM_BOT_TOKEN=secret-token-value\nMAX_AGENTS=2\n';
const buttons = (view) => view.markup.inline_keyboard.flat();

test('изменение пишет .env с бэкапом, комментарии сохраняются, отмена возвращает файл целиком', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  assert.ok(store.pendingSettings().some((s) => s.key === 'MAX_AGENTS'), 'отличие от запущенного — ждёт перезапуска');

  assert.equal(store.applySetting('MAX_AGENTS', '5'), true);
  const changed = readFileSync(ENV_PATH, 'utf8');
  assert.match(changed, /^# мой комментарий$/m);
  assert.match(changed, /^MAX_AGENTS=5$/m);
  assert.equal(store.applySetting('MAX_AGENTS', '5'), false, 'то же значение — без записи');

  store.applySetting('IDLE_MINUTES', '60');
  assert.equal(readFileSync(join(DATA_DIR, '.env.cfgbak'), 'utf8'), ORIGINAL, 'бэкап — от первого изменения');

  assert.equal(store.revertSettings(), true);
  assert.equal(readFileSync(ENV_PATH, 'utf8'), ORIGINAL);
  assert.equal(existsSync(join(DATA_DIR, '.env.cfgbak')), false);
  assert.equal(store.revertSettings(), false);
});

test('секреты: в разделе ключей только статус, значение не выводится ни в экране, ни в кнопках', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const view = ui.categoryView('keys', 'ru');
  assert.ok(view.text.includes('задан'), 'токен задан — показываем факт');
  assert.ok(!view.text.includes('secret-token-value'));
  assert.ok(!JSON.stringify(view.markup).includes('secret-token-value'));
});

test('все кнопки укладываются в лимит Telegram на callback_data (64 байта)', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const views = [ui.homeView('ru'), ui.restartView('ru'), ...CATEGORIES.map((c) => ui.categoryView(c, 'ru')), ...SETTINGS.map((s) => ui.cardView(s, 'ru'))];
  for (const view of views) {
    for (const b of buttons(view)) {
      if (b.callback_data) assert.ok(Buffer.byteLength(b.callback_data) <= 64, b.callback_data);
    }
  }
});

test('карточка целого числа: пресеты, ввод числом и «по умолчанию»; перечисление — пустой вариант «выкл»', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const agents = buttons(ui.cardView(settingByKey('MAX_AGENTS'), 'ru')).map((b) => b.callback_data);
  assert.ok(agents.includes('cfg:v:MAX_AGENTS:4'));
  assert.ok(agents.includes('cfg:i:MAX_AGENTS'));
  assert.ok(agents.includes('cfg:r:MAX_AGENTS'));
  const sandbox = buttons(ui.cardView(settingByKey('AGENT_SANDBOX'), 'ru')).map((b) => b.callback_data);
  assert.ok(sandbox.includes('cfg:v:AGENT_SANDBOX:'), 'пустой вариант — выключено');
  assert.equal(sandbox.includes('cfg:v:AGENT_SANDBOX:bwrap'), process.platform === 'linux', 'bubblewrap — только на Linux');
});

test('текст карточки: сейчас и по умолчанию, пометка «не применено» после изменения', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const s = settingByKey('MAX_AGENTS');
  const card = ui.cardView(s, 'ru');
  assert.match(card.text, /Сейчас: 2/);
  assert.match(card.text, /По умолчанию: 3/);
  assert.match(card.text, /Изменено, но не применено/);
});

test('экран перезапуска: изменённые настройки и кнопки «сейчас» и «когда агенты освободятся»', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const restart = ui.restartView('ru');
  assert.match(restart.text, /Изменено: .*MAX_AGENTS/);
  assert.ok(buttons(restart).some((b) => b.callback_data === 'cfg:rn'));
  assert.ok(buttons(restart).some((b) => b.callback_data === 'cfg:rw'));
});

test('список раздела: изменённые настройки помечены «•», легенда появляется только когда есть изменения', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const limits = ui.categoryView('limits', 'ru');
  assert.match(limits.text, /• MAX_AGENTS — 2/);
  assert.match(limits.text, /• — изменено, не применено/);
  assert.ok(buttons(limits).some((b) => b.text.startsWith('• MAX_AGENTS')));
  assert.doesNotMatch(limits.text, /• IDLE_MINUTES/);
  writeFileSync(ENV_PATH, '');
  assert.doesNotMatch(ui.categoryView('limits', 'ru').text, /• —/);
});

test('главный экран: раздел с изменённой настройкой помечен «•», остальные — нет', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const labels = buttons(ui.homeView('ru')).map((b) => b.text);
  assert.ok(labels.some((text) => text.startsWith('• ') && text.includes('Лимиты')), labels.join(' | '));
  assert.equal(labels.filter((text) => text.startsWith('• ')).length, 1);
  writeFileSync(ENV_PATH, '');
  assert.equal(buttons(ui.homeView('ru')).some((b) => b.text.startsWith('• ')), false);
});

test('карточка: кнопка «Перезапустить» есть, пока что-то ждёт перезапуска, и пропадает без изменений', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  assert.ok(buttons(ui.cardView(settingByKey('IDLE_MINUTES'), 'ru')).some((b) => b.callback_data === 'cfg:R'), 'ждёт перезапуска — кнопка есть даже у другой настройки');
  writeFileSync(ENV_PATH, '');
  assert.equal(buttons(ui.cardView(settingByKey('IDLE_MINUTES'), 'ru')).some((b) => b.callback_data === 'cfg:R'), false);
});

test('отмена ввода числа возвращает в карточку этой настройки', () => {
  const markup = ui.cancelMarkup('MAX_AGENTS', 'ru');
  assert.deepEqual(markup.inline_keyboard, [[{ text: 'Отмена', callback_data: 'cfg:x:MAX_AGENTS' }]]);
});

test('ввод числа принимается из другой темы: ожидание привязано к администратору, а не к диалогу', async () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, result: true }), { headers: { 'content-type': 'application/json' } });
  try {
    const ADMIN = 1001;
    ui.startSettingsInput(ADMIN, 'MAX_AGENTS');
    const fromOtherTopic = { userId: ADMIN, chatId: ADMIN, to: { chat_id: ADMIN, message_thread_id: 777 } };
    assert.equal(await ui.onSettingsInput(fromOtherTopic, '4'), true);
    assert.match(readFileSync(ENV_PATH, 'utf8'), /^MAX_AGENTS=4$/m);
    assert.equal(await ui.onSettingsInput(fromOtherTopic, '5'), false, 'после сохранения ожидания нет');
    ui.startSettingsInput(ADMIN, 'MAX_AGENTS');
    ui.cancelSettingsInput(ADMIN);
    assert.equal(await ui.onSettingsInput(fromOtherTopic, '6'), false, 'после отмены текст уходит агенту');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('маркер перезапуска собирает изменённые настройки и убирается после старта', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  store.requestRestartMarker();
  const marker = finishRestartWatch({ dataDir: DATA_DIR });
  assert.ok(marker.keys.includes('MAX_AGENTS'));
  assert.equal(finishRestartWatch({ dataDir: DATA_DIR }), null);
});

test('карточка MAX_AGENTS: при нескольких экземплярах — подсказка, что лимиты складываются; иначе без неё', () => {
  writeFileSync(ENV_PATH, ORIGINAL);
  const s = settingByKey('MAX_AGENTS');
  const one = ui.cardView(s, 'ru', { instances: 1 });
  assert.doesNotMatch(one.text, /экземпляров AcpGram/);
  const three = ui.cardView(s, 'ru', { instances: 3 });
  assert.match(three.text, /На этом сервере 3 экземпляров AcpGram/);
  assert.match(three.text, /до 6 агентов одновременно/);
  assert.match(three.text, /300–600 МБ/);
  // другие настройки подсказку не получают
  assert.doesNotMatch(ui.cardView(settingByKey('IDLE_MINUTES'), 'ru', { instances: 3 }).text, /экземпляров AcpGram/);
});
