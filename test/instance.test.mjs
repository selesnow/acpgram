import assert from 'node:assert/strict';
import { test } from 'node:test';
import { INSTANCE_RE, InstanceNameError, instanceNames, normalizeInstance, resolveInstance, suggestInstance } from '../src/instance.mjs';

test('normalizeInstance: допустимые имена, регистр и пробелы', () => {
  assert.equal(normalizeInstance(' Sales '), 'sales');
  assert.equal(normalizeInstance('hr-2'), 'hr-2');
  assert.equal(normalizeInstance('a'), 'a');
  assert.equal(normalizeInstance('a'.repeat(32)), 'a'.repeat(32));
  assert.equal(normalizeInstance(''), null);
  assert.equal(normalizeInstance('   '), null);
  assert.equal(normalizeInstance(undefined), null);
});

test('normalizeInstance: недопустимые имена бросают InstanceNameError', () => {
  for (const bad of ['-a', 'a-', 'a b', 'a_b', 'имя', 'a/b', '..', 'a'.repeat(33), 'a.b']) {
    assert.throws(() => normalizeInstance(bad), InstanceNameError, bad);
  }
  assert.ok(!INSTANCE_RE.test('Sales'));
});

test('suggestInstance: имя папки приводится к допустимому', () => {
  assert.equal(suggestInstance('Sales Bot'), 'sales-bot');
  assert.equal(suggestInstance('--HR__2--'), 'hr-2');
  assert.equal(suggestInstance('Отдел'), null);
  assert.equal(suggestInstance('x'.repeat(40)), 'x'.repeat(32));
});

test('instanceNames: экземпляр по умолчанию даёт прежние имена', () => {
  assert.deepEqual(instanceNames(null), {
    name: null, service: 'acpgram', label: 'AcpGram', launchdLabel: 'io.github.acpgram', displayName: 'AcpGram',
  });
});

test('instanceNames: имена из имени экземпляра', () => {
  assert.deepEqual(instanceNames('sales'), {
    name: 'sales', service: 'acpgram-sales', label: 'AcpGram (sales)', launchdLabel: 'io.github.acpgram.sales', displayName: 'AcpGram (sales)',
  });
});

test('resolveInstance: окружение важнее .env', () => {
  assert.deepEqual(resolveInstance({ env: { ACPGRAM_INSTANCE: 'a' }, envText: 'ACPGRAM_INSTANCE=b' }), { name: 'a', error: null });
});

test('resolveInstance: чтение из текста .env — кавычки, комментарии, пробелы', () => {
  const text = '# комментарий\nTELEGRAM_BOT_TOKEN=1:x\n# ACPGRAM_INSTANCE=old\nACPGRAM_INSTANCE = "Sales"  \n';
  assert.deepEqual(resolveInstance({ env: {}, envText: text }), { name: 'sales', error: null });
  assert.deepEqual(resolveInstance({ env: {}, envText: "ACPGRAM_INSTANCE='hr'" }), { name: 'hr', error: null });
});

test('resolveInstance: нет имени — null, неверное имя — null и причина', () => {
  assert.deepEqual(resolveInstance({ env: {}, envText: 'A=1' }), { name: null, error: null });
  assert.deepEqual(resolveInstance({ env: {}, envText: '' }), { name: null, error: null });
  assert.deepEqual(resolveInstance({ env: {}, envText: 'ACPGRAM_INSTANCE=bad name' }), { name: null, error: 'bad name' });
});
