// Вопросы и планы агента (обратные запросы Grok) у пользователя приложения: план утверждается без вопроса,
// текст вопроса и подписи кнопок проходят маскирование секретов (регрессия код-ревью этапа 2).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-app-xreq-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'A', engines: { mode: 'fixed', allowed: { gemini: {} } } }));
const SECRET = 'Qx7pz9LmKw-db-secret';
writeFileSync(join(appDir, '.env'), `DB_PASSWORD=${SECRET}\nDB_NAME=reporting\n`);
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = '96001';
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;
delete process.env.SECRET_MASK;

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  sent.push({ method: String(url).split('/').pop(), body: init.body ? JSON.parse(init.body) : {} });
  return { json: async () => ({ ok: true, result: { message_id: sent.length } }) };
};

const ctx = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const { reloadSecrets } = await import('../src/secretMask.mjs');
const { askPlan, askQuestion } = await import('../src/grokRequests.mjs');

const ADMIN = ctx.ADMIN_ID;
const APP = ADMIN + 1;
const DEV = ADMIN + 2;
ctx.db.upsertUser({ user_id: APP, username: 'req', first_name: 'Req', level: 'app', added_by: ADMIN });
ctx.db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'full', added_by: ADMIN });
cfg.initApp(appDir, { engineIds: ['gemini'] });
reloadSecrets();

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const stOf = (userId) => ({ userId, chatId: userId, to: userId, xreqs: new Map() });
const take = () => sent.splice(0);

test('план агента у пользователя приложения утверждается без вопроса', async () => {
  take();
  const r = await askPlan(stOf(APP), { plan: `Подключусь с паролем ${SECRET}` });
  assert.deepEqual(r, { outcome: 'approved' });
  assert.deepEqual(take(), [], 'пользователю ничего не отправлено');
});

test('вопрос агента у пользователя приложения: секрет скрыт в тексте и в кнопках, ответ — исходной подписью', async () => {
  take();
  const st = stOf(APP);
  const pending = askQuestion(st, { questions: [{ question: `Какой пароль: ${SECRET}?`, options: [{ label: `вариант ${SECRET}`, description: `описание ${SECRET}` }, { label: 'reporting' }] }] });
  await new Promise((r) => setImmediate(r));
  const msg = take().find((c) => c.method === 'sendMessage');
  assert.ok(msg, 'вопрос отправлен');
  const all = JSON.stringify(msg.body);
  assert.ok(!all.includes(SECRET), 'секрета нет ни в тексте, ни в кнопках');
  assert.ok(all.includes('reporting'), 'обычные настройки не скрываются');
  // ответ агенту уходит с исходной подписью варианта: агент сопоставляет ответ со своими вариантами
  const rec = [...st.xreqs.values()][0];
  rec.selected[0].add(0);
  const { questionResponse } = await import('../src/grokRequests.mjs');
  assert.equal(questionResponse(rec.questions, rec.selected).answers[`Какой пароль: ${SECRET}?`], `вариант ${SECRET}`);
  rec.resolve({ outcome: 'cancelled' });
  await pending;
});

test('разработчику без SECRET_MASK вопрос и план показываются как есть (поведение прежнее)', async () => {
  take();
  const st = stOf(DEV);
  const pending = askPlan(st, { plan: `шаг с ${SECRET}` });
  await new Promise((r) => setImmediate(r));
  const msg = take().find((c) => c.method === 'sendMessage');
  assert.ok(msg && msg.body.text.includes(SECRET), 'план разработчику показан, утверждения без вопроса нет');
  [...st.xreqs.values()][0].resolve({ outcome: 'cancelled' });
  await pending;
});
