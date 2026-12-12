// Без PROJECTS_ROOT (личная установка) назначенные раньше папки сотрудников не мешают: настройки в базе есть, корня нет.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-noroot-')));
process.env.ACPGRAM_HOME = home;
delete process.env.PROJECTS_ROOT;
delete process.env.USER_WORKSPACES;
process.env.ALLOWED_USER_ID = '93001';
process.env.TELEGRAM_BOT_TOKEN = 'test';

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  sent.push({ method: String(url).split('/').pop(), body: init.body ? JSON.parse(init.body) : {} });
  return { json: async () => ({ ok: true, result: { message_id: sent.length } }) };
};

const ctx = await import('../src/ctx.mjs');
const state = await import('../src/state.mjs');
const projectsUi = await import('../src/projectsUi.mjs');
const { rootButtons, rootLines } = await import('../src/userRootsUi.mjs');
const { assignRoot } = await import('../src/userRoots.mjs');

const ADMIN = ctx.ADMIN_ID;
const USER = ADMIN + 1;
ctx.db.upsertUser({ user_id: USER, username: 'ivan', first_name: 'Ivan', level: 'normal', added_by: ADMIN });
ctx.db.setUserRoot(USER, 'custom', 'ice'); // назначено, пока корень был

after(() => {
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('/project администратора не падает на назначенных папках без корня проектов', async () => {
  const st = state.getState(ADMIN, ADMIN);
  await projectsUi.handleProject(st);
  assert.ok(sent.some((c) => c.method === 'sendMessage' || c.method === 'editMessageText'), 'экран навигации отправлен');
});

test('без корня: настройка инертна, кнопки и строки в карточке нет, назначить нельзя', () => {
  assert.equal(state.rootOf(USER), null, 'режим без корня — как раньше');
  assert.equal(state.isRestricted(USER), false);
  assert.deepEqual(rootButtons(ctx.db.getUser(USER), 'en'), []);
  assert.equal(rootLines(ctx.db.getUser(USER), 'en'), '');
  assert.equal(assignRoot(USER, 'id').code, 'noRoot');
  assert.equal(assignRoot(USER, 'custom', 'ice').code, 'noRoot');
});
