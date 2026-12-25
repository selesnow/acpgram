import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appProblem, levelUsable, notifyAppProblem, problemSignature } from '../src/app/access.mjs';

const memoryDb = () => {
  const m = new Map();
  return { getSetting: (k) => m.get(k) ?? null, setSetting: (k, v) => m.set(k, v), deleteSetting: (k) => m.delete(k) };
};
const t = (key, _lang, vars) => `${key} ${JSON.stringify(vars)}`;

test('levelUsable: уровни разработчика всегда допущены, «app» — только при готовом приложении', () => {
  for (const level of ['read', 'normal', 'full', undefined, null]) assert.equal(levelUsable(level, false), true);
  assert.equal(levelUsable('app', false), false);
  assert.equal(levelUsable('app', true), true);
});

test('appProblem: проблема только если есть пользователи приложения и приложение не готово', () => {
  assert.equal(appProblem({ enabled: false, ready: false, errors: [], appUsers: 0 }), null);
  assert.equal(appProblem({ enabled: true, ready: true, errors: [], appUsers: 3 }), null);
  assert.deepEqual(appProblem({ enabled: false, ready: false, errors: [], appUsers: 2 }), { kind: 'disabled', errors: [], users: 2 });
  assert.deepEqual(appProblem({ enabled: true, ready: false, errors: ['name: пусто'], appUsers: 1 }), { kind: 'invalid', errors: ['name: пусто'], users: 1 });
});

test('notifyAppProblem: одно уведомление на причину, после исправления — снова', () => {
  const db = memoryDb();
  const sent = [];
  const run = (problem) => notifyAppProblem({ problem, db, send: (x) => sent.push(x), t, lang: 'ru' });
  const bad = { kind: 'invalid', errors: ['writable: «..» запрещено'], users: 2 };

  assert.equal(run(bad), true);
  assert.equal(run(bad), false, 'повтор не шлём');
  assert.equal(run({ ...bad, errors: ['другая ошибка'] }), true, 'причина изменилась');
  assert.equal(run(null), false);
  assert.equal(db.getSetting('appWarning'), null, 'после исправления запоминание сброшено');
  assert.equal(run(bad), true, 'новая поломка — новое уведомление');
  assert.equal(sent.length, 3);
  assert.ok(sent[0].startsWith('app.warn.invalid'));
  assert.ok(sent[0].includes('«..» запрещено'));
});

test('problemSignature: зависит от вида, числа пользователей и ошибок', () => {
  const a = problemSignature({ kind: 'invalid', errors: ['x'], users: 1 });
  assert.notEqual(a, problemSignature({ kind: 'invalid', errors: ['x'], users: 2 }));
  assert.notEqual(a, problemSignature({ kind: 'disabled', errors: ['x'], users: 1 }));
  assert.equal(a, problemSignature({ kind: 'invalid', errors: ['x'], users: 1 }));
});

test('уровень пользователя приложения сравнивается только в модуле доступа', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const src = new URL('../src/', import.meta.url);
  const files = readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith('.mjs') && !f.startsWith('i18n') && f.replaceAll('\\', '/') !== 'app/access.mjs');
  const literal = /level\s*(===|!==)\s*('app'|APP_LEVEL|APP_USER_LEVEL)/;
  assert.deepEqual(files.filter((f) => literal.test(readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8'))), []);
});

test('пользователь приложения по записи: уровень, а в списке действующих — ещё и статус', async () => {
  const { activeAppUsers, isAppRecord } = await import('../src/app/access.mjs');
  assert.deepEqual([{ level: 'app' }, { level: 'full' }, null].map(isAppRecord), [true, false, false]);
  const users = [{ user_id: 1, status: 'active', level: 'app' }, { user_id: 2, status: 'revoked', level: 'app' }, { user_id: 3, status: 'active', level: 'full' }];
  assert.deepEqual(activeAppUsers(users).map((u) => u.user_id), [1]);
});
