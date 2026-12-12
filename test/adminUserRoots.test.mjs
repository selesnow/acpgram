// Экран администратора «Папка проектов» в карточке сотрудника: меню, навигатор, создание папки, ввод пути, отказы.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-admin-roots-')));
const root = join(home, 'scripts');
mkdirSync(join(root, 'ice'), { recursive: true });
mkdirSync(join(root, 'team', 'anna'), { recursive: true });
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = root;
process.env.ALLOWED_USER_ID = '92001';
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  sent.push({ method: String(url).split('/').pop(), body: init.body ? JSON.parse(init.body) : {} });
  return { json: async () => ({ ok: true, result: { message_id: sent.length } }) };
};

const ctx = await import('../src/ctx.mjs');
const state = await import('../src/state.mjs');
const admin = await import('../src/admin.mjs');
const settingsUi = await import('../src/settingsUi.mjs');

const ADMIN = ctx.ADMIN_ID;
const lang = 'en';
const USER = ADMIN + 1;
const press = (data) => ({ id: 'cb', data, message: { chat: { id: ADMIN }, message_id: 9 } });
const take = () => sent.splice(0);
const edits = (calls) => calls.filter((c) => c.method === 'editMessageText');
const buttons = (calls) => calls.flatMap((c) => c.body.reply_markup?.inline_keyboard ?? []).flat();
const find = (calls, re) => buttons(calls).find((b) => re.test(b.text))?.callback_data;
const textOf = (calls) => edits(calls).at(-1)?.body.text ?? '';

ctx.setLang(ADMIN, lang);
ctx.setLang(USER, lang);
ctx.db.upsertUser({ user_id: USER, username: 'ivan', first_name: 'Ivan', level: 'normal', added_by: ADMIN });

after(() => {
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('карточка: строка о папке и кнопка «Папка проектов» есть всегда, пока задан корень', async () => {
  await admin.onAdminCallback(press(`adm:u:${USER}`));
  const calls = take();
  assert.match(textOf(calls), /Project folder: the whole projects root \(default setting\)/);
  assert.ok(find(calls, /Project folder/), 'кнопка меню папки');
});

test('меню: режимы shared / id / по умолчанию меняют корень и уведомляют сотрудника', async () => {
  await admin.onAdminCallback(press(`adm:rt:${USER}`));
  let calls = take();
  assert.match(textOf(calls), /Choose where the teammate can work/);
  await admin.onAdminCallback(press(`adm:rm:${USER}:id`));
  calls = take();
  assert.equal(state.rootOf(USER), join(root, String(USER)));
  assert.match(calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === USER).map((c) => c.body.text).join(''), /changed your project folder: personal folder/);
  assert.match(textOf(calls), /personal folder/, 'после выбора — обновлённая карточка');
  await admin.onAdminCallback(press(`adm:rm:${USER}:shared`));
  assert.equal(state.rootOf(USER), root);
  await admin.onAdminCallback(press(`adm:rm:${USER}:default`));
  assert.equal(ctx.db.getUser(USER).root_mode, null);
  await admin.onAdminCallback(press(`adm:rm:${USER}:мусор`));
  take();
  assert.equal(ctx.db.getUser(USER).root_mode, null, 'неизвестный режим игнорируется');
});

test('навигатор: открыть папку, назначить, вложенная папка на любом уровне', async () => {
  await admin.onAdminCallback(press(`adm:rt:${USER}`));
  const open = find(take(), /Choose a folder/);
  await admin.onAdminCallback(press(open));
  let calls = take();
  assert.match(textOf(calls), /Opened: projects root/);
  assert.equal(find(calls, /Assign this folder/), undefined, 'сам корень назначить нельзя');
  await admin.onAdminCallback(press(find(calls, /team/)));
  calls = take();
  await admin.onAdminCallback(press(find(calls, /anna/)));
  calls = take();
  assert.match(textOf(calls), /Opened: team\/anna/);
  await admin.onAdminCallback(press(find(calls, /Assign this folder/)));
  take();
  assert.equal(ctx.db.getUser(USER).root_path, 'team/anna');
  assert.equal(state.rootOf(USER), join(root, 'team', 'anna'));
});

test('новая папка: текст администратора создаёт её и открывает в навигаторе', async () => {
  await admin.onAdminCallback(press(`adm:rt:${USER}`));
  await admin.onAdminCallback(press(find(take(), /Choose a folder/)));
  const nav = take();
  await admin.onAdminCallback(press(find(nav, /New folder/)));
  assert.match(textOf(take()), /Send the name of the new folder/);
  const st = state.getState(ADMIN, ADMIN);
  assert.equal(st.pendingInput.kind, 'userRootNew');
  assert.equal(await settingsUi.onSettingsInput(st, 'bad/name'), true, 'плохое имя — ждём новое');
  assert.equal(st.pendingInput.kind, 'userRootNew');
  take();
  assert.equal(await settingsUi.onSettingsInput(st, 'newteam'), true);
  const calls = take();
  assert.ok(existsSync(join(root, 'newteam')));
  assert.equal(st.pendingInput, null);
  assert.match(calls.map((c) => c.body.text ?? '').join('\n'), /Opened: newteam/);
});

test('ввод пути: относительный и полный, ошибки оставляют ожидание', async () => {
  await admin.onAdminCallback(press(`adm:rt:${USER}`));
  await admin.onAdminCallback(press(find(take(), /Choose a folder/)));
  await admin.onAdminCallback(press(find(take(), /Enter a path/)));
  take();
  const st = state.getState(ADMIN, ADMIN);
  assert.equal(st.pendingInput.kind, 'userRootPath');
  assert.equal(await settingsUi.onSettingsInput(st, '../outside'), true);
  assert.equal(st.pendingInput.kind, 'userRootPath', 'недопустимый путь — ждём ещё раз');
  assert.equal(await settingsUi.onSettingsInput(st, 'нет-такой'), true);
  assert.equal(st.pendingInput.kind, 'userRootPath');
  take();
  assert.equal(await settingsUi.onSettingsInput(st, join(root, 'ice')), true, 'полный путь внутри корня');
  const calls = take();
  assert.equal(st.pendingInput, null);
  assert.equal(ctx.db.getUser(USER).root_path, 'ice');
  assert.match(calls.map((c) => c.body.text ?? '').join('\n'), /folder ice/);
});

test('ввод пути от не-администратора и без ожидания не перехватывается', async () => {
  const st = state.getState(USER, USER);
  assert.equal(await settingsUi.onSettingsInput(st, 'ice'), false);
});

test('/project администратора: назначенная папка подписана именем сотрудника', async () => {
  const projectsUi = await import('../src/projectsUi.mjs');
  const st = state.getState(ADMIN, ADMIN);
  st.project = root;
  take();
  await projectsUi.handleProject(st);
  const labels = buttons(take()).map((b) => b.text);
  assert.ok(labels.some((x) => /ice · @ivan/.test(x)), labels.join(' | '));
  assert.ok(labels.some((x) => /📁 team$/.test(x)), 'неназначенная папка — без подписи');
});

test('любая другая кнопка администратора снимает ожидание пути', async () => {
  await admin.onAdminCallback(press(`adm:rt:${USER}`));
  await admin.onAdminCallback(press(find(take(), /Choose a folder/)));
  await admin.onAdminCallback(press(find(take(), /Enter a path/)));
  take();
  const st = state.getState(ADMIN, ADMIN);
  assert.equal(st.pendingInput.kind, 'userRootPath');
  await admin.onAdminCallback(press(`adm:u:${USER}`));
  take();
  assert.equal(st.pendingInput, null, 'ушёл в карточку — путь больше не ждём');
  assert.equal(await settingsUi.onSettingsInput(st, 'team'), false, 'текст уходит агенту, а не в назначение');
});

test('администратору папку не назначить: кнопки нет, assignRoot отказывает', async () => {
  const { rootButtons } = await import('../src/userRootsUi.mjs');
  const { assignRoot } = await import('../src/userRoots.mjs');
  assert.deepEqual(rootButtons({ user_id: ADMIN }, lang), []);
  assert.equal(rootButtons({ user_id: USER }, lang).length, 1);
  ctx.db.upsertUser({ user_id: ADMIN, username: 'boss', first_name: 'Boss', level: 'full', added_by: ADMIN });
  assert.equal(assignRoot(ADMIN, 'custom', 'ice').code, 'noUser');
  assert.equal(ctx.db.getUser(ADMIN).root_mode, null);
  take();
});
