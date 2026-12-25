import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import {
  abortTurn, closeTurn, consumeSuppressed, finishTurn, forceStopAfter, listen, occupy, putQueued, release, startTurn, takeQueued, turnFields,
} from '../src/dialogTurn.mjs';

function dialog() {
  const calls = [];
  return { ...turnFields(), calls, agent: { closed: false, cancel: () => calls.push('cancel'), close: () => calls.push('close') } };
}

test('ход: занятость выставляется синхронно и снимается по окончании', () => {
  const st = dialog();
  occupy(st);
  assert.equal(st.busy, true);
  release(st);
  assert.equal(st.busy, false);

  startTurn(st);
  listen(st, () => {});
  assert.equal(st.busy, true);
  assert.equal(typeof st.turnId, 'symbol');
  closeTurn(st);
  assert.deepEqual([st.turnId, st.onUpdate, st.requestId], [null, null, null]);
  assert.equal(st.busy, true, 'до конца доставки ответа диалог занят');
  finishTurn(st);
  assert.equal(st.busy, false);
});

test('остановка: ответ идущего хода подавляется, ждавшее сообщение не отправляется', () => {
  const st = dialog();
  startTurn(st);
  putQueued(st, { text: 'ждёт' });
  abortTurn(st);
  assert.deepEqual(st.calls, ['cancel']);
  assert.equal(st.queued, null);
  assert.equal(consumeSuppressed(st), true);
  assert.equal(consumeSuppressed(st), false, 'подавляется только один ответ');
});

test('остановка свободного диалога не подавляет следующий ответ', () => {
  const st = dialog();
  abortTurn(st);
  assert.deepEqual(st.calls, []);
  assert.equal(consumeSuppressed(st), false);
});

test('запрос, пришедший после остановки, остаётся в очереди', () => {
  const st = dialog();
  startTurn(st);
  abortTurn(st);
  const item = { text: 'после остановки' };
  putQueued(st, item);
  assert.equal(consumeSuppressed(st), true);
  assert.equal(takeQueued(st), item);
  assert.equal(takeQueued(st), null);
});

test('новый ход не наследует подавление прошлого', () => {
  const st = dialog();
  startTurn(st);
  abortTurn(st);
  finishTurn(st);
  startTurn(st);
  assert.equal(consumeSuppressed(st), false);
});

test('очередь: новое сообщение заменяет прежнее и возвращает его', () => {
  const st = dialog();
  const first = { text: 'первое' };
  assert.equal(putQueued(st, first), null);
  assert.equal(putQueued(st, { text: 'второе' }), first);
  assert.equal(takeQueued(st).text, 'второе');
});

test('окончание хода снимает таймер принудительной остановки', () => {
  const st = dialog();
  const cleared = [];
  startTurn(st);
  forceStopAfter(st, { setTimer: () => 'timer', clearTimer: (t) => cleared.push(t) });
  closeTurn(st, { clearTimer: (t) => cleared.push(t) });
  assert.deepEqual(cleared, ['timer']);
  assert.equal(st.stopTimer, null);
});

test('поля хода и очереди присваиваются только в модуле диалога', () => {
  const fields = /\bst\??\.(busy|suppress|turnId|queued|requestId|stopTimer|onUpdate|receiving|lastActive)\s*=(?![=>])/;
  const src = new URL('../src/', import.meta.url);
  const offenders = readdirSync(src, { recursive: true })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.mjs') && name !== 'dialogTurn.mjs')
    .filter((name) => fields.test(readFileSync(new URL(name, src), 'utf8')));
  assert.deepEqual(offenders, []);
});

test('тесты не обнуляют поля хода вручную', () => {
  // ни присваиванием поля, ни пачкой через Object.assign
  const reset = /\b\w+\??\.(busy|suppress|turnId|queued|requestId|stopTimer|onUpdate|receiving)\s*=\s*(false|null)\b|Object\.assign\([^)]*\b(busy|suppress|turnId|queued|requestId|stopTimer|onUpdate|receiving)\s*:/;
  const tests = new URL('./', import.meta.url);
  const offenders = readdirSync(tests, { recursive: true })
    .map((name) => name.replaceAll('\\', '/'))
    .filter((name) => name.endsWith('.mjs'))
    .flatMap((name) => readFileSync(new URL(name, tests), 'utf8').split('\n')
      .flatMap((line, i) => (reset.test(line) ? [`${name}:${i + 1}`] : [])));
  assert.deepEqual(offenders, []);
});
