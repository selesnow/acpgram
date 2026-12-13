import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appPermissionDecision, pathsOf } from '../src/app/permit.mjs';
import { opencodeAppPermissions, opencodeConfig } from '../src/engines/helpers/opencode.mjs';

const options = [
  { optionId: 'a', kind: 'allow_once' },
  { optionId: 'r', kind: 'reject_once' },
];
const inWork = (p) => p.startsWith('/proj/work/');

test('appPermissionDecision: команды и чтение разрешаются без вопросов', () => {
  for (const kind of ['execute', 'read', 'search', 'fetch', 'other', null, undefined]) {
    const d = appPermissionDecision({ options, kind, paths: [], isWritable: inWork });
    assert.deepEqual([d.outcome, d.optionId], ['allowed', 'a'], String(kind));
  }
});

test('appPermissionDecision: запись только в writable, иначе отказ', () => {
  const ok = appPermissionDecision({ options, kind: 'edit', paths: ['/proj/work/a.csv'], isWritable: inWork });
  assert.equal(ok.outcome, 'allowed');
  for (const kind of ['edit', 'delete', 'move']) {
    const bad = appPermissionDecision({ options, kind, paths: ['/proj/AGENTS.md'], isWritable: inWork });
    assert.deepEqual([bad.outcome, bad.optionId], ['rejected', 'r'], kind);
    assert.match(bad.reason, /вне writable/);
  }
  const mixed = appPermissionDecision({ options, kind: 'edit', paths: ['/proj/work/a', '/proj/skills/x'], isWritable: inWork });
  assert.equal(mixed.outcome, 'rejected', 'хотя бы один путь вне writable — отказ');
});

test('appPermissionDecision: правка без пути — отказ (fail-closed)', () => {
  const d = appPermissionDecision({ options, kind: 'edit', paths: [], isWritable: () => true });
  assert.equal(d.outcome, 'rejected');
});

test('appPermissionDecision: нет вариантов — отмена; нет «разрешить один раз» — отказ', () => {
  assert.equal(appPermissionDecision({ options: [], kind: 'execute', paths: [], isWritable: inWork }).outcome, 'cancelled');
  const onlyReject = appPermissionDecision({ options: [{ optionId: 'r', kind: 'reject_once' }], kind: 'execute', paths: [], isWritable: inWork });
  assert.deepEqual([onlyReject.outcome, onlyReject.optionId], ['rejected', 'r']);
  const onlyAlways = appPermissionDecision({ options: [{ optionId: 'x', kind: 'allow_always' }], kind: 'execute', paths: [], isWritable: inWork });
  assert.equal(onlyAlways.outcome, 'cancelled', 'постоянное правило не выбирается');
});

test('pathsOf: locations и diff-блоки без дублей', () => {
  assert.deepEqual(pathsOf({ locations: [{ path: '/a' }, { path: '/b' }], content: [{ path: '/a' }, { type: 'text' }] }), ['/a', '/b']);
  assert.deepEqual(pathsOf(null), []);
  assert.deepEqual(pathsOf({}), []);
});

test('OpenCode: права приложения без вопросов, правки только в writable', () => {
  const p = opencodeAppPermissions(['work/', 'output/']);
  assert.deepEqual(p.edit, { '*': 'deny', 'work/**': 'allow', 'output/**': 'allow' });
  assert.equal(p.bash, 'allow');
  assert.equal(p.webfetch, 'allow');
  assert.equal(p.external_directory, 'deny');
  for (const v of Object.values(p)) assert.notEqual(v, 'ask');
  assert.equal(opencodeAppPermissions([]).edit, 'deny');
});

test('OpenCode: конфиг по who — приложение, разработчик и администратор не пересеклись', () => {
  assert.deepEqual(opencodeConfig({ userId: 1, level: 'full', app: { writable: ['work/'] } }).permission.edit, { '*': 'deny', 'work/**': 'allow' });
  assert.deepEqual(opencodeConfig({ level: 'normal' }).permission, { edit: 'ask', bash: 'ask', webfetch: 'ask' });
  assert.equal(opencodeConfig({ level: 'full', app: null }).permission.edit, 'allow');
  assert.equal(opencodeConfig({ admin: true }).permission.bash, 'allow');
  assert.equal(opencodeConfig({ level: 'read' }).permission.edit, 'deny');
});

test('контракт: appWritable только у движка с правами по путям', async () => {
  const { ENGINES } = await import('../src/engines.mjs');
  const { validateEngine } = await import('../src/engines/contract.mjs');
  assert.equal(ENGINES.opencode.appWritable, true);
  for (const e of Object.values(ENGINES)) if (e.id !== 'opencode') assert.notEqual(e.appWritable, true, e.id);
  assert.throws(() => validateEngine({ ...ENGINES.opencode, appWritable: 'yes' }), /appWritable/);
});
