// Что пользователю разрешено менять самому (в обход агента и его подтверждений): матрица «роль × действие».
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-abl-')));
const root = join(home, 'scripts');
mkdirSync(join(root, 'solo'), { recursive: true });
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = root;
delete process.env.USER_WORKSPACES;
// движки матрицы «есть на сервере» независимо от того, какие CLI установлены; по умолчанию выдан только Claude
process.env.DEFAULT_ENGINE = 'claude';
process.env.CODEX_COMMAND = process.execPath;
process.env.QWEN_COMMAND = process.execPath;
delete process.env.ENGINE_SANDBOX;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';

const { ADMIN_ID, db } = await import('../src/ctx.mjs');
const { assignRoot } = await import('../src/userRoots.mjs');
const {
  canCreateProject, canEditEngineConfig, canEnterKey, canLoginToEngine, canManageAllSchedules, canManageBot, canManageGitHosts,
  canManageSharedSignIn, canManageTemplates, canManageUsers, canModifyProject, canSeeFolderOwners, canUseHygiene, limitedToGrantedEngines, usesPersonalSignIn,
} = await import('../src/abilities.mjs');
const { setEngineGrant, withinAppFrame } = await import('../src/access.mjs');
const { ENGINES } = await import('../src/engines.mjs');
const { setTopicsMode, topicsSupport } = await import('../src/state.mjs');
const { hasFullAccess } = await import('../src/engines/helpers/access.mjs');

after(() => {
  db.close();
  rmSync(home, { recursive: true, force: true });
});

let id = 5000;
const user = (level, folder = null) => {
  id += 1;
  db.upsertUser({ user_id: id, username: `u${id}`, first_name: `u${id}`, level, added_by: ADMIN_ID });
  if (folder) assert.deepEqual(assignRoot(id, 'custom', folder), { ok: true });
  return id;
};

test('матрица «роль × действие»', () => {
  const rows = [
    // роль, пользователь, менять проект, менять настройки движков, создавать проект
    ['администратор', ADMIN_ID, true, true, true],
    ['общая папка, «Чтение»', user('read'), false, false, false],
    ['общая папка, «Обычный»', user('normal'), true, true, false],
    ['общая папка, «Полный»', user('full'), true, true, false],
    ['своя папка, «Чтение»', user('read', 'solo'), true, false, true],
    ['пользователь приложения', user('app'), false, false, false],
    ['без доступа', 999_999, false, false, false],
  ];
  for (const [role, userId, project, config, create] of rows) {
    assert.equal(canCreateProject(userId), create, `${role}: создавать проект`);
    assert.equal(canModifyProject(userId), project, `${role}: менять проект`);
    assert.equal(canEditEngineConfig(userId), config, `${role}: настройки движков`);
  }
});

test('матрица «роль × действие»: вход в движок', () => {
  const account = ENGINES.codex; // вход в учётную запись
  const keys = ENGINES.qwen; // только личный ключ API
  const none = { id: 'none', personal: null };
  const employee = user('normal');
  const app = user('app');
  for (const engine of [account, keys]) {
    assert.equal(usesPersonalSignIn(ADMIN_ID, engine), false, 'администратор входит в общий вход');
    assert.equal(canLoginToEngine(ADMIN_ID, engine), true);
    assert.equal(canEnterKey(ADMIN_ID, engine), false);
    for (const userId of [employee, app]) assert.equal(usesPersonalSignIn(userId, engine), true);
  }
  assert.equal(usesPersonalSignIn(employee, none), false);
  assert.equal(canLoginToEngine(employee, none), true, 'движок без личного входа выдачей не ограничен');
  // личный вход и ключ — только в выданный сотруднику движок
  assert.equal(canLoginToEngine(employee, keys), false);
  assert.equal(canEnterKey(employee, keys), false);
  setEngineGrant(employee, keys.id, true);
  assert.equal(canLoginToEngine(employee, keys), true);
  assert.equal(canEnterKey(employee, keys), true);
  setEngineGrant(employee, account.id, true);
  assert.equal(canLoginToEngine(employee, account), true);
  assert.equal(canEnterKey(employee, account), false, 'ключ вводят только там, где входа в учётную запись нет');
});

test('матрица «роль × действие»: рамка приложения без конфигурации закрыта', () => {
  const engineId = Object.keys(ENGINES)[0];
  assert.equal(withinAppFrame(ADMIN_ID, engineId), true);
  assert.equal(withinAppFrame(user('normal'), engineId), true);
  assert.equal(withinAppFrame(user('app'), engineId), false);
});

test('матрица «роль × действие»: подсказки гигиены — пользователю приложения в режиме «диалоги»', () => {
  const app = user('app');
  const employee = user('full');
  const was = topicsSupport.enabled;
  topicsSupport.enabled = true;
  try {
    assert.equal(canUseHygiene(app), true);
    assert.equal(canUseHygiene(employee), false);
    assert.equal(canUseHygiene(ADMIN_ID), false);
    setTopicsMode(app, false);
    assert.equal(canUseHygiene(app), false);
  } finally {
    topicsSupport.enabled = was;
  }
});

test('матрица «роль × действие»: полные права движка', () => {
  assert.equal(hasFullAccess({ admin: true, level: 'read' }), true);
  assert.equal(hasFullAccess({ admin: false, level: 'full' }), true);
  for (const level of ['read', 'normal', 'app', null]) assert.equal(hasFullAccess({ admin: false, level }), false);
  assert.equal(hasFullAccess(null), false);
});

test('матрица «роль × действие»: управление ботом — только администратору', () => {
  const managing = [canManageBot, canManageGitHosts, canManageSharedSignIn, canManageAllSchedules, canSeeFolderOwners, canManageTemplates, canManageUsers];
  const others = [user('read'), user('normal'), user('full'), user('full', 'solo'), user('app'), 999_999];
  for (const can of managing) {
    assert.equal(can(ADMIN_ID), true, can.name);
    for (const userId of others) assert.equal(can(userId), false, `${can.name}: ${userId}`);
  }
  assert.equal(limitedToGrantedEngines(ADMIN_ID), false);
  for (const userId of others) assert.equal(limitedToGrantedEngines(userId), true);
});

test('роль администратора проверяют только модули прав и шлюзы доступа, фичи спрашивают право', () => {
  // abilities, access, state, ctx, app/ — права; botRouting и groupRouting — шлюзы доступа к командам и группам;
  // service и hardening спрашивают о правах администратора операционной системы
  const rights = /^(abilities|access|state|ctx|botRouting|groupRouting|service|hardening)\.mjs$|^app\//;
  const src = new URL('../src/', import.meta.url);
  const offenders = readdirSync(src, { recursive: true })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.mjs') && !rights.test(name))
    .filter((name) => /\bisAdmin\s*\(/.test(readFileSync(new URL(name, src), 'utf8')));
  assert.deepEqual(offenders, []);
});
