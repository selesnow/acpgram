import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { checkboxSelect } from '../src/prompt.mjs';

const UP = '\u001b[A';
const DOWN = '\u001b[B';

/** Терминал-заглушка: клавиши приходят событиями data, вывод копится. */
function terminal({ columns = 80 } = {}) {
  const input = Object.assign(new EventEmitter(), { isTTY: true, raw: false, setRawMode(on) { this.raw = on; }, resume() {}, pause() {} });
  let text = '';
  const output = { isTTY: true, columns, write: (chunk) => { text += chunk; return true; } };
  const press = (...keys) => keys.forEach((key) => input.emit('data', Buffer.from(key)));
  return { input, output, press, text: () => text };
}

const select = (t, checked = [0], items = ['Gemini', 'Claude', 'Codex']) => checkboxSelect({ input: t.input, output: t.output, title: 'Агенты', hint: 'подсказка', empty: 'выберите хотя бы один', items, checked });

test('Enter возвращает отмеченные заранее', async () => {
  const t = terminal();
  const result = select(t, [1]);
  t.press('\r');
  assert.deepEqual(await result, [1]);
  assert.equal(t.input.raw, false, 'raw-режим выключен');
  assert.equal(t.input.listenerCount('data'), 0);
});

test('стрелки двигают курсор по кругу, пробел ставит и снимает галочку', async () => {
  const t = terminal();
  const result = select(t, [0]);
  t.press(' ', UP, ' ', DOWN, DOWN, ' ', '\r');
  assert.deepEqual(await result, [1, 2]);
});

test('несколько клавиш одним куском и j/k', async () => {
  const t = terminal();
  const result = select(t, []);
  t.press(`j ${DOWN} k\r`);
  assert.deepEqual(await result, [1, 2]);
});

test('a отмечает всех и снимает всех; пустой выбор не принимается', async () => {
  const t = terminal();
  const result = select(t, [1]);
  t.press('a', 'a', '\r');
  assert.match(t.text(), /выберите хотя бы один/);
  t.press('a', '\r');
  assert.deepEqual(await result, [0, 1, 2]);
});

test('длинные строки обрезаются по ширине, чтобы перерисовка не ломалась', async () => {
  const t = terminal({ columns: 30 });
  const result = select(t, [0], ['x'.repeat(100)]);
  t.press('\r');
  await result;
  // eslint-disable-next-line no-control-regex
  for (const line of t.text().replace(/\u001b\[[0-9?]*[A-Za-z]/g, '').split('\n')) assert.ok(line.length < 30, line);
});

test('без терминала — null: вызывающий спросит номерами', async () => {
  const t = terminal();
  t.input.isTTY = false;
  assert.equal(await select(t), null);
  assert.equal(t.text(), '');
});
