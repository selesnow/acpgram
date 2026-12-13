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
