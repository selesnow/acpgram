import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkConflicts, homeKey, readRegistry, registryPath, removeInstance, tokenHash, upsertInstance } from '../src/instances.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'acpgram-inst-'));

test('registryPath: ~/.acpgram/instances.json', () => {
  assert.equal(registryPath('/h'), join('/h', '.acpgram', 'instances.json'));
});

test('readRegistry: нет файла, пустой и повреждённый → []', () => {
  const d = tmp();
  try {
    const p = join(d, 'instances.json');
    assert.deepEqual(readRegistry(p), []);
    writeFileSync(p, '');
    const warns = [];
    assert.deepEqual(readRegistry(p, (s) => warns.push(s)), []);
    assert.equal(warns.length, 1);
    writeFileSync(p, '{"instances": 5}');
    assert.deepEqual(readRegistry(p, () => {}), []);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('upsertInstance: добавляет, обновляет по папке, сохраняет прежний хеш токена', () => {
  const d = tmp();
  try {
    const p = join(d, 'sub', 'instances.json');
    const t = new Date('2026-01-01T00:00:00Z');
    upsertInstance({ name: 'sales', home: join(d, 'a'), service: 'acpgram-sales', tokenHash: 'h1' }, p, t);
    upsertInstance({ name: 'hr', home: join(d, 'b'), service: 'acpgram-hr' }, p, t);
    // та же папка — запись заменяется (имя сменили), хеш не передан — прежний остаётся
    upsertInstance({ name: 'sales2', home: join(d, 'a'), service: 'acpgram-sales2' }, p, t);
    const list = readRegistry(p);
    assert.equal(list.length, 2);
    const a = list.find((e) => e.home === join(d, 'a'));
    assert.equal(a.name, 'sales2');
    assert.equal(a.tokenHash, 'h1');
    assert.equal(a.updatedAt, t.toISOString());
    assert.deepEqual(readdirSync(join(d, 'sub')), ['instances.json'], 'временных файлов не остаётся');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('upsertInstance: явный null сбрасывает хеш; removeInstance убирает запись', () => {
  const d = tmp();
  try {
    const p = join(d, 'instances.json');
    upsertInstance({ name: 'a', home: join(d, 'a'), service: 's', tokenHash: 'h' }, p);
    upsertInstance({ name: 'a', home: join(d, 'a'), service: 's', tokenHash: null }, p);
    assert.equal(readRegistry(p)[0].tokenHash, null);
    removeInstance(join(d, 'a'), p);
    assert.deepEqual(readRegistry(p), []);
    removeInstance(join(d, 'a'), join(d, 'none.json'));
    assert.ok(!existsSync(join(d, 'none.json')));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('homeKey: на Windows регистр не важен, на других системах важен', () => {
  assert.equal(homeKey(join(tmpdir(), 'AcpBot'), 'win32'), homeKey(join(tmpdir(), 'ACPBOT'), 'win32'));
  assert.notEqual(homeKey(join(tmpdir(), 'AcpBot'), 'linux'), homeKey(join(tmpdir(), 'ACPBOT'), 'linux'));
});

test('upsertInstance: на Windows одна папка в другом регистре — одна запись', { skip: process.platform !== 'win32' }, () => {
  const d = tmp();
  try {
    const p = join(d, 'instances.json');
    upsertInstance({ name: 'a', home: join(d, 'Bot'), service: 's' }, p);
    upsertInstance({ name: 'a', home: join(d, 'BOT'), service: 's' }, p);
    assert.equal(readRegistry(p).length, 1);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('checkConflicts: имя занято другой папкой — отказ; своя папка — можно', () => {
  const registry = [{ name: 'sales', home: '/x/a', service: 'acpgram-sales' }];
  const bad = checkConflicts({ name: 'sales', home: '/x/b', registry });
  assert.equal(bad.ok, false);
  assert.equal(bad.key, 'inst.nameTaken');
  assert.equal(checkConflicts({ name: 'sales', home: '/x/a', registry }).ok, true);
  assert.equal(checkConflicts({ name: 'hr', home: '/x/b', registry }).ok, true);
});

test('checkConflicts: второй экземпляр без имени конфликтует с первым безымянным', () => {
  const registry = [{ name: null, home: '/x/a', service: 'acpgram' }];
  assert.equal(checkConflicts({ name: null, home: '/x/b', registry }).ok, false);
});

test('checkConflicts: совпадение токена — предупреждение, не отказ', () => {
  const registry = [{ name: 'sales', home: '/x/a', service: 's', tokenHash: 'abc' }];
  const r = checkConflicts({ name: 'hr', home: '/x/b', registry, tokenHash: 'abc' });
  assert.equal(r.ok, true);
  assert.equal(r.warn.length, 1);
  assert.equal(r.warn[0].key, 'inst.tokenShared');
  assert.deepEqual(checkConflicts({ name: 'hr', home: '/x/b', registry, tokenHash: 'zzz' }).warn, []);
});

test('tokenHash: 16 символов, токена в реестре нет', () => {
  const h = tokenHash('123456:SECRET');
  assert.match(h, /^[0-9a-f]{16}$/);
  assert.equal(tokenHash(''), null);
  const d = tmp();
  try {
    const p = join(d, 'instances.json');
    upsertInstance({ name: 'a', home: join(d, 'a'), service: 's', tokenHash: h }, p);
    assert.ok(!readFileSync(p, 'utf8').includes('SECRET'));
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
