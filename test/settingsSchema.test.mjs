import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENGINES } from '../src/engines.mjs';
import { MESSAGES } from '../src/i18n.mjs';
import { CATEGORIES, SECRET_KEYS, SETTINGS, checkValue, defaultOf, normalize, settingByKey } from '../src/settingsSchema.mjs';

const byKey = (key) => settingByKey(key);

test('схема: ключи уникальны, разделы известны, у каждой настройки есть описание на всех языках', () => {
  const keys = SETTINGS.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const s of SETTINGS) {
    assert.ok(CATEGORIES.includes(s.cat) && s.cat !== 'keys', s.key);
    assert.ok(MESSAGES[`cfg.desc.${s.key}`], `нет описания ${s.key}`);
    for (const code of ['en', 'ru', 'uk']) assert.ok(MESSAGES[`cfg.desc.${s.key}`][code], `${s.key}: ${code}`);
  }
});

test('схема: секреты не редактируются, а DEFAULT_ENGINE предлагает только движки реестра', () => {
  const editable = new Set(SETTINGS.map((s) => s.key));
  for (const key of SECRET_KEYS) assert.equal(editable.has(key), false, key);
  assert.deepEqual(byKey('DEFAULT_ENGINE').choices, Object.keys(ENGINES));
});

test('checkValue: целые числа в пределах, текст и выход за пределы отвергаются', () => {
  const agents = byKey('MAX_AGENTS');
  assert.deepEqual(checkValue(agents, ' 5 '), { ok: true, value: '5' });
  assert.deepEqual(checkValue(agents, '0'), { ok: false, reason: 'range' });
  assert.deepEqual(checkValue(agents, '51'), { ok: false, reason: 'range' });
  assert.deepEqual(checkValue(agents, '2.5'), { ok: false, reason: 'number' });
  assert.deepEqual(checkValue(agents, '-1'), { ok: false, reason: 'number' });
  assert.deepEqual(checkValue(agents, 'три'), { ok: false, reason: 'number' });
});

test('checkValue: логические — только 1 или 0, пустое перечисление — значение по умолчанию (null)', () => {
  assert.deepEqual(checkValue(byKey('ADMIN_SANDBOX'), '1'), { ok: true, value: '1' });
  assert.deepEqual(checkValue(byKey('ADMIN_SANDBOX'), 'true'), { ok: false, reason: 'choice' });
  assert.deepEqual(checkValue(byKey('AGENT_SANDBOX'), ''), { ok: true, value: null });
  assert.deepEqual(checkValue(byKey('AGENT_SANDBOX'), 'bwrap'), { ok: true, value: 'bwrap' });
  assert.deepEqual(checkValue(byKey('AGENT_SANDBOX'), 'docker'), { ok: false, reason: 'choice' });
  assert.deepEqual(checkValue(byKey('DEFAULT_LANG'), 'de'), { ok: false, reason: 'choice' });
});

test('normalize: пусто, мусор и выход за пределы дают значение по умолчанию, как в коде бота', () => {
  assert.equal(normalize(byKey('MAX_AGENTS'), undefined), '3');
  assert.equal(normalize(byKey('MAX_AGENTS'), 'abc'), '3');
  assert.equal(normalize(byKey('MAX_AGENTS'), '99'), '3');
  assert.equal(normalize(byKey('MAX_AGENTS'), '7'), '7');
  assert.equal(normalize(byKey('ANIMATED_ICONS'), undefined), '1');
  assert.equal(normalize(byKey('ANIMATED_ICONS'), 'off'), '0');
  assert.equal(normalize(byKey('ADMIN_SANDBOX'), 'Yes'), '1');
  assert.equal(normalize(byKey('DEFAULT_ENGINE'), 'nope'), 'gemini');
  assert.equal(defaultOf(byKey('WIDGETS')), '0');
});
