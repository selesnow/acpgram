// Пользователь приложения (уровень «app»): корень — проект приложения, проект закреплён, пути сервера не показываются.
import { bindRequest } from '../src/dialogTurn.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-app-root-')));
const root = join(home, 'scripts');
const appDir = join(home, 'apps', 'analytics');
mkdirSync(join(root, 'dev-project'), { recursive: true });
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(appDir, 'work'), { recursive: true });
writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'Аналитика', engines: { mode: 'fixed', allowed: { gemini: {} } }, writable: ['work/'] }));
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = root;
process.env.ALLOWED_USER_ID = '93001';
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;

const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ json: async () => ({ ok: true, result: { message_id: 1 } }) });

const ctx = await import('../src/ctx.mjs');
const state = await import('../src/state.mjs');
const cfg = await import('../src/app/config.mjs');

const ADMIN = ctx.ADMIN_ID;
const DEV = ADMIN + 1;
const APP = ADMIN + 2;
ctx.db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'normal', added_by: ADMIN });
ctx.db.upsertUser({ user_id: APP, username: 'req', first_name: 'Req', level: 'app', added_by: ADMIN });

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('без APP_PROJECT: корни разработчика и администратора прежние, «app» не предлагается', () => {
  cfg.initApp('', { engineIds: ['gemini'] });
  assert.deepEqual(ctx.levelKeys(), ['read', 'normal', 'full']);
  assert.equal(ctx.isOfferedLevel('app'), false);
  assert.equal(state.rootOf(ADMIN), root);
  assert.equal(state.rootOf(DEV), root);
  assert.equal(state.isAppUser(DEV), false);
  assert.equal(state.isRestricted(DEV), false);
});

test('с приложением: уровень «app» предлагается, корень пользователя — проект приложения', () => {
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  assert.deepEqual(ctx.levelKeys(), ['read', 'normal', 'full', 'app']);
  assert.equal(state.isAppUser(APP), true);
  assert.equal(state.rootOf(APP), appDir);
  assert.equal(state.isRestricted(APP), true);
  assert.equal(state.ownsRoot(APP), false);
  // разработчик и администратор не затронуты
  assert.equal(state.rootOf(DEV), root);
  assert.equal(state.rootOf(ADMIN), root);
  assert.equal(state.isAppUser(ADMIN), false);
});

test('проект пользователя приложения закреплён: чужие и сохранённые вне приложения проекты не принимаются', () => {
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  ctx.db.setSetting(`project:${APP}`, join(root, 'dev-project'));
  const st = state.getState(APP, APP, null);
  assert.equal(st.project, appDir);
});

test('пути для пользователя приложения: название приложения и относительные пути, без путей сервера', () => {
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  assert.equal(state.userPath(APP, appDir, 'ru'), 'Аналитика');
  assert.equal(state.userPath(APP, join(appDir, 'work'), 'ru'), 'work');
  assert.equal(state.userPath(APP, join(root, 'dev-project'), 'ru'), 'Аналитика');
  assert.ok(!state.userPath(APP, appDir, 'ru').includes(home));
  assert.equal(state.errorRootOf(APP), appDir, 'пути сервера в ошибках маскируются');
});

test('политика: движки и модели пользователя приложения — рамка ∩ карточка', async () => {
  const access = await import('../src/access.mjs');
  const auth = await import('../src/engineAuth.mjs');
  const { DEFAULT_ENGINE, ENGINES } = await import('../src/engines.mjs');
  const ids = Object.keys(ENGINES);
  const first = ids[0];
  const other = ids.find((id) => id !== first);
  const third = ids.find((id) => id !== first && id !== other);
  writeFileSync(
    join(appDir, '.acpgram', 'app.json'),
    JSON.stringify({ name: 'Аналитика', engines: { mode: 'choice', default: first, allowed: { [first]: { models: { mode: 'fixed', value: 'm1' } }, [other]: { auth: 'both' } } } }),
  );
  cfg.initApp(appDir, { engineIds: ids });
  assert.equal(cfg.appReady(), true);

  assert.deepEqual(access.grantedEngines(APP), [first], 'в карточке ничего не выдано — только движок приложения');
  assert.equal(access.defaultEngineOf(APP), first);
  assert.equal(access.defaultEngineOf(DEV), DEFAULT_ENGINE, 'у разработчика движок по умолчанию прежний');

  access.setEngineGrant(APP, other, true);
  assert.deepEqual(access.grantedEngines(APP), [first, other]);
  access.setEngineGrant(APP, third, true);
  assert.ok(!access.grantedEngines(APP).includes(third), 'движок вне рамки не выдаётся даже из карточки');

  assert.deepEqual(access.modelRestriction(APP, first), ['m1']);
  assert.equal(access.modelRestriction(APP, other), null);
  assert.equal(access.modelRestriction(DEV, first), null, 'на разработчика политика не влияет');
  assert.equal(access.modelRestriction(ADMIN, first), null);

  assert.equal(auth.authMode(APP, ENGINES[first]), 'shared');
  assert.deepEqual(access.grantedEngines(DEV), [DEFAULT_ENGINE], 'у разработчика выдача прежняя');
  access.setEngineGrant(APP, other, false);
  assert.deepEqual(access.grantedEngines(APP), [first]);
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'Аналитика', engines: { mode: 'fixed', allowed: { gemini: {} } }, writable: ['work/'] }));
});

test('приложение не готово: пользователю приложения не выдан ни один движок', async () => {
  const access = await import('../src/access.mjs');
  cfg.initApp(join(home, 'apps', 'missing'), { engineIds: ['gemini'] });
  assert.deepEqual(access.grantedEngines(APP), []);
  assert.deepEqual(access.modelRestriction(APP, 'gemini'), []);
});

test('приложение не готово: корень закрыт (несуществующая папка), а не расширен до общего', () => {
  cfg.initApp(join(home, 'apps', 'missing'), { engineIds: ['gemini'] });
  assert.notEqual(state.rootOf(APP), root);
  assert.equal(state.rootOf(APP), '<app-unavailable>');
  cfg.initApp('', { engineIds: ['gemini'] });
  assert.equal(state.rootOf(APP), '<app-unavailable>');
});

test('who и режим пользователя приложения: как «Полный», плюс writable; разработчик не затронут', async () => {
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'Аналитика', engines: { mode: 'fixed', allowed: { gemini: {} } }, writable: ['work/', 'output'] }));
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  const { ENGINES } = await import('../src/engines.mjs');
  const who = state.whoOf(APP, { auth: { mode: 'shared' } });
  assert.equal(who.level, 'full');
  assert.equal(who.admin, false);
  assert.deepEqual(who.app, { writable: ['work/', 'output/'] });
  assert.deepEqual(who.auth, { mode: 'shared' });
  const dev = state.whoOf(DEV);
  assert.equal(dev.level, 'normal');
  assert.equal(dev.app, null);
  assert.equal(state.whoOf(ADMIN).app, null);
  for (const engine of Object.values(ENGINES)) {
    assert.equal(state.modeFor(APP, engine), engine.modes.full, `${engine.id}: пользователь приложения — режим «Полный»`);
    assert.equal(state.modeFor(DEV, engine), engine.modes.normal, `${engine.id}: разработчик прежний`);
  }
  assert.equal(state.canApprovePlan(who), true);
});

test('запросы разрешений: пользователь приложения не видит вопросов, запись вне writable отклоняется', async () => {
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  const { askPermission } = await import('../src/permission.mjs');
  const st = state.getState(APP, APP, null);
  bindRequest(st, null);
  const opts = [
    { optionId: 'yes', kind: 'allow_once', name: 'Allow' },
    { optionId: 'no', kind: 'reject_once', name: 'Reject' },
  ];
  const ask = (toolCall) => askPermission(st, { toolCall: { toolCallId: 't', ...toolCall }, options: opts });

  assert.deepEqual(await ask({ kind: 'execute', title: 'Rscript report.R', rawInput: { command: 'Rscript report.R' } }), { outcome: 'selected', optionId: 'yes' });
  assert.deepEqual(await ask({ kind: 'edit', title: 'Write work/a.csv', locations: [{ path: join(appDir, 'work', 'a.csv') }] }), { outcome: 'selected', optionId: 'yes' });
  assert.deepEqual(await ask({ kind: 'edit', title: 'Edit AGENTS.md', locations: [{ path: join(appDir, 'AGENTS.md') }] }), { outcome: 'selected', optionId: 'no' });
  assert.deepEqual(await ask({ kind: 'edit', title: 'Edit skill', locations: [{ path: 'skills/x.md' }] }), { outcome: 'selected', optionId: 'no' }, 'относительный путь считается от проекта');
  assert.deepEqual(await ask({ kind: 'edit', title: 'Edit unknown' }), { outcome: 'selected', optionId: 'no' }, 'путь неизвестен — отказ');
  assert.equal(st.perms.size, 0, 'вопросов пользователю не задано');
});

test('смена папки приложения и уровня: проект пользователя снова корень приложения (регрессия: блокировка до перезапуска)', async () => {
  const admin = await import('../src/admin.mjs');
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'Аналитика', engines: { mode: 'fixed', allowed: { gemini: {} } }, writable: ['work/'] }));
  cfg.initApp(appDir, { engineIds: ['gemini'] });

  // 1. пользователь приложения помнит проект прежней папки: applyRootChange возвращает ему корень приложения
  const st = state.getState(APP, APP, null);
  st.project = join(root, 'dev-project');
  st.resumeId = 'old-session';
  state.applyRootChange(APP);
  assert.equal(st.project, appDir);
  assert.equal(st.resumeId, null, 'сессия прежнего проекта не возобновляется');

  // 2. сотрудника переводят в «Пользователь приложения»: его старый проект разработчика заменяется корнем приложения
  const press = (data) => ({ id: 'cb', data, message: { chat: { id: ADMIN }, message_id: 9 } });
  const dev = state.getState(DEV, DEV, null);
  dev.project = join(root, 'dev-project');
  await admin.onAdminCallback(press(`adm:l:${DEV}:app`));
  assert.equal(ctx.db.getUser(DEV).level, 'app');
  assert.equal(dev.project, appDir, 'проект закреплён сразу, без перезапуска бота');

  // 3. и обратно: проект приложения вне корня разработчика заменяется его корнем
  await admin.onAdminCallback(press(`adm:l:${DEV}:normal`));
  assert.equal(ctx.db.getUser(DEV).level, 'normal');
  assert.equal(dev.project, root, 'у разработчика проект снова внутри его корня');
});

test('inWritable при APP_PROJECT через ссылку: пути сравниваются с реальной папкой (регрессия: запись в writable отклонялась)', (t) => {
  const real = join(home, 'real-app');
  const alias = join(home, 'alias-app');
  mkdirSync(join(real, '.acpgram'), { recursive: true });
  mkdirSync(join(real, 'work'), { recursive: true });
  writeFileSync(join(real, '.acpgram', 'app.json'), JSON.stringify({ name: 'A', engines: { mode: 'fixed', allowed: { gemini: {} } }, writable: ['work/'] }));
  try {
    symlinkSync(real, alias, 'junction');
  } catch {
    t.skip('ссылки недоступны');
    return;
  }
  cfg.initApp(alias, { engineIds: ['gemini'] });
  assert.equal(cfg.appReady(), true);
  // агент видит реальный путь (cwd — realpath), а в .env указана ссылка
  assert.equal(cfg.inWritable(join(real, 'work', 'out.csv')), true);
  assert.equal(cfg.inWritable(join(alias, 'work', 'out.csv')), true, 'путь через ссылку раскрывается в реальный и тоже лежит внутри writable');
  assert.equal(cfg.inWritable(join(real, 'AGENTS.md')), false);
  assert.equal(state.rootOf(APP), real);
});
