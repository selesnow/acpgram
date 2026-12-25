// Раздел «Приложение» в /settings: включение папкой, перечитывание конфига, отключение; применяется без перезапуска.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-app-settings-')));
const appDir = join(home, 'apps', 'analytics');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'data'), { recursive: true });
const goodConfig = { name: 'Аналитика', engines: { mode: 'fixed', allowed: { gemini: {} } }, writable: ['work/'] };
writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify(goodConfig));
process.env.ACPGRAM_HOME = home;
process.env.ALLOWED_USER_ID = '95001';
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.APP_PROJECT;
delete process.env.PROJECTS_ROOT;
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;
// настоящий Gemini CLI тесту не нужен: запуск агента не должен уходить в установленную программу
process.env.GEMINI_COMMAND = join(home, 'missing-gemini');

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  sent.push({ method: String(url).split('/').pop(), body: init.body ? JSON.parse(init.body) : {} });
  return { json: async () => ({ ok: true, result: { message_id: sent.length } }) };
};

const { ENV_PATH } = await import('../src/app.mjs');
const ctx = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const settingsUi = await import('../src/settingsUi.mjs');
const appUi = await import('../src/appUi.mjs');

const ADMIN = ctx.ADMIN_ID;
const APP = ADMIN + 1;
const st = { userId: ADMIN, to: ADMIN, chatId: ADMIN };
ctx.setLang(ADMIN, 'en');
const press = (data) => ({ id: 'cb', data, message: { chat: { id: ADMIN }, message_id: 9 } });
const take = () => sent.splice(0);
const edits = (calls) => calls.filter((c) => c.method === 'editMessageText');
const textOf = (calls) => edits(calls).at(-1)?.body.text ?? '';
const buttons = (calls) => calls.flatMap((c) => c.body.reply_markup?.inline_keyboard ?? []).flat();
const dataOf = (calls) => buttons(calls).map((b) => b.callback_data);
const envText = () => {
  try {
    return readFileSync(ENV_PATH, 'utf8');
  } catch {
    return '';
  }
};
const adminMessages = (calls) => calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === ADMIN).map((c) => c.body.text);

writeFileSync(ENV_PATH, 'TELEGRAM_BOT_TOKEN=test\nMAX_AGENTS=2\n');
ctx.db.upsertUser({ user_id: APP, username: 'req', first_name: 'Req', level: 'app', added_by: ADMIN });

after(() => {
  cfg.initApp('', { engineIds: [] });
  delete process.env.APP_PROJECT;
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('главный экран /settings: кнопка «Приложение» есть всегда', () => {
  const view = settingsUi.homeView('en');
  assert.ok(view.markup.inline_keyboard.flat().some((b) => b.callback_data === 'cfg:a'));
});

test('режим выключен: экран объясняет и предлагает задать папку, без кнопки перечитывания', async () => {
  cfg.initApp('', { engineIds: [] });
  await settingsUi.onSettingsCallback(st, press('cfg:a'));
  const calls = take();
  assert.match(textOf(calls), /Application mode: off/);
  assert.ok(dataOf(calls).includes('cfg:ap'));
  assert.ok(!dataOf(calls).includes('cfg:ar'));
  assert.ok(!dataOf(calls).includes('cfg:ad'));
});

test('проверка папки: относительный путь, нет папки, файл, данные бота', () => {
  assert.equal(appUi.checkAppFolder('relative/path').reason, 'format');
  assert.equal(appUi.checkAppFolder('').reason, 'format');
  assert.equal(appUi.checkAppFolder(join(home, 'nope')).reason, 'missing');
  assert.equal(appUi.checkAppFolder(join(appDir, '.acpgram', 'app.json')).reason, 'notDir');
  assert.equal(appUi.checkAppFolder(home, [join(home, 'data')]).reason, 'secrets', 'папка содержит данные бота');
  assert.equal(appUi.checkAppFolder(join(home, 'data'), [join(home, 'data')]).reason, 'secrets');
  assert.equal(appUi.checkAppFolder(join(home, 'data', 'sub'), [join(home, 'data')]).reason, 'missing');
  const ok = appUi.checkAppFolder(`"${appDir}"`, []);
  assert.equal(ok.ok, true);
  assert.equal(ok.path, appDir);
});

test('ввод папки: ошибка — просит снова, верная папка включает режим сразу, без перезапуска', async () => {
  await settingsUi.onSettingsCallback(st, press('cfg:ap'));
  assert.match(textOf(take()), /full path to the application folder/);

  assert.equal(await settingsUi.onSettingsInput(st, 'relative'), true);
  assert.match(adminMessages(take()).join('\n'), /absolute path/);

  assert.equal(await settingsUi.onSettingsInput(st, appDir), true);
  const calls = take();
  assert.match(adminMessages(calls).join('\n'), /Application mode is on/);
  assert.match(envText(), new RegExp(`^APP_PROJECT=${appDir.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}$`, 'm'));
  assert.equal(process.env.APP_PROJECT, appDir);
  assert.equal(cfg.appReady(), true);
  assert.deepEqual(ctx.levelKeys(), ['read', 'normal', 'full', 'app']);
  assert.match(envText(), /^MAX_AGENTS=2$/m, 'остальные настройки целы');
  assert.equal(await settingsUi.onSettingsInput(st, 'обычный текст'), false, 'ожидание снято');
});

test('экран включённого режима: конфиг, движки, число пользователей, кнопки', async () => {
  await settingsUi.onSettingsCallback(st, press('cfg:a'));
  const calls = take();
  const text = textOf(calls);
  assert.match(text, /Application mode: on/);
  assert.match(text, /valid · «Аналитика»/);
  assert.match(text, /Engines: gemini/);
  assert.match(text, /Writable folders: work\//);
  assert.match(text, /App users: 1/);
  assert.match(text, /Engines without their own write protection: gemini/, 'gemini сам запись по папкам не ограничивает');
  assert.match(text, /Git guard: ⚠️ off/, 'папка не git-репозиторий');
  for (const d of ['cfg:ar', 'cfg:ap', 'cfg:ad']) assert.ok(dataOf(calls).includes(d), d);
});

test('перечитывание: ошибка в конфиге закрывает доступ и уведомляет администратора, исправление — открывает', async () => {
  take();
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ ...goodConfig, writable: ['../escape'] }));
  await settingsUi.onSettingsCallback(st, press('cfg:ar'));
  let calls = take();
  assert.equal(cfg.appReady(), false);
  assert.match(textOf(calls), /failed validation/);
  assert.match(textOf(calls), /writable/);
  assert.ok(calls.some((c) => c.method === 'answerCallbackQuery' && c.body.text === 'Config has errors'));
  assert.match(adminMessages(calls).join('\n'), /failed validation, so 1 app user/);

  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify(goodConfig));
  await settingsUi.onSettingsCallback(st, press('cfg:ar'));
  calls = take();
  assert.equal(cfg.appReady(), true);
  assert.match(textOf(calls), /valid/);
  assert.equal(ctx.db.getSetting('appWarning'), null, 'после исправления запоминание сброшено');
});

test('отключение: сначала подтверждение, затем APP_PROJECT убран из .env и режим выключен', async () => {
  take();
  await settingsUi.onSettingsCallback(st, press('cfg:ad'));
  let calls = take();
  assert.match(textOf(calls), /Turn off application mode\?/);
  assert.match(textOf(calls), /1 app user/);
  assert.equal(cfg.appEnabled(), true, 'до подтверждения ничего не изменилось');
  assert.ok(dataOf(calls).includes('cfg:ady'));

  await settingsUi.onSettingsCallback(st, press('cfg:ady'));
  calls = take();
  assert.equal(cfg.appEnabled(), false);
  assert.ok(!/^APP_PROJECT=/m.test(envText()));
  assert.equal(process.env.APP_PROJECT, undefined);
  assert.match(envText(), /^MAX_AGENTS=2$/m);
  assert.deepEqual(ctx.levelKeys(), ['read', 'normal', 'full']);
  assert.match(adminMessages(calls).join('\n'), /APP_PROJECT is not set, so 1 app user/);
  assert.equal(ctx.db.getUser(APP).status, 'active', 'запись пользователя приложения сохранена');
});

test('команда или другая кнопка снимает ожидание папки приложения', async () => {
  take();
  await settingsUi.onSettingsCallback(st, press('cfg:ap'));
  assert.equal(appUi.isWaitingAppFolder(ADMIN), true);
  settingsUi.cancelSettingsInput(ADMIN);
  assert.equal(appUi.isWaitingAppFolder(ADMIN), false);
  assert.equal(await settingsUi.onSettingsInput(st, appDir), false);
  take();
});

test('«Отменить» несохранённые настройки не убирает применённую папку приложения (регрессия)', async () => {
  const store = await import('../src/settingsStore.mjs');
  cfg.initApp('', { engineIds: [] });
  writeFileSync(ENV_PATH, 'TELEGRAM_BOT_TOKEN=test\nMAX_AGENTS=2\n');
  assert.equal(store.applySetting('MAX_AGENTS', '5'), true, 'есть несохранённая настройка и резервная копия .env');
  assert.equal(store.hasBackup(), true);

  await appUi.applyAppFolder(appDir);
  assert.match(envText(), /^APP_PROJECT=/m);

  assert.equal(store.revertSettings(), true);
  const text = envText();
  assert.match(text, /^MAX_AGENTS=2$/m, 'несохранённая настройка отменена');
  assert.match(text, /^APP_PROJECT=/m, 'папка приложения осталась');
  assert.equal(cfg.appReady(), true);

  await appUi.disableApp();
  assert.ok(!/^APP_PROJECT=/m.test(envText()));
});
