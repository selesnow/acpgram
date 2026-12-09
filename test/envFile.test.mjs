import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setEnvValue } from '../src/envFile.mjs';

test('setEnvValue: меняет действующую строку, комментарии и порядок сохраняются', () => {
  const text = '# заголовок\nTELEGRAM_BOT_TOKEN=abc\n# MAX_AGENTS=3 — пояснение\nMAX_AGENTS=2\nIDLE_MINUTES=30\n';
  assert.equal(
    setEnvValue(text, 'MAX_AGENTS', '5'),
    '# заголовок\nTELEGRAM_BOT_TOKEN=abc\n# MAX_AGENTS=3 — пояснение\nMAX_AGENTS=5\nIDLE_MINUTES=30\n',
  );
});

test('setEnvValue: новой переменной — в конец файла', () => {
  assert.equal(setEnvValue('A=1\n', 'WIDGETS', '1'), 'A=1\n\nWIDGETS=1\n');
  assert.equal(setEnvValue('', 'WIDGETS', '1'), 'WIDGETS=1\n');
});

test('setEnvValue: null убирает действующую строку, её текст остаётся в комментарии', () => {
  assert.equal(setEnvValue('A=1\nMAX_AGENTS=5\nB=2\n', 'MAX_AGENTS', null), 'A=1\n# MAX_AGENTS=5\nB=2\n');
});

test('setEnvValue: null для отсутствующей переменной — текст не меняется', () => {
  const text = 'A=1\n# MAX_AGENTS=3\n';
  assert.equal(setEnvValue(text, 'MAX_AGENTS', null), text);
});

test('setEnvValue: дубликаты заменяются одной строкой, Windows-переводы строк сохраняются', () => {
  assert.equal(setEnvValue('X=1\r\nMAX_AGENTS=2\r\nMAX_AGENTS=3\r\n', 'MAX_AGENTS', '4'), 'X=1\r\nMAX_AGENTS=4\r\n');
});

test('setEnvValue: строка с export и пробелами распознаётся', () => {
  assert.equal(setEnvValue('  export MAX_AGENTS = 2\n', 'MAX_AGENTS', '3'), 'MAX_AGENTS=3\n');
});

test('setEnvValue: похожее имя не задевается', () => {
  assert.equal(setEnvValue('MAX_AGENTS_PER_USER=2\n', 'MAX_AGENTS', '3'), 'MAX_AGENTS_PER_USER=2\n\nMAX_AGENTS=3\n');
});
