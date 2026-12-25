import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dialogSlot, dropDialogData } from '../src/dialogData.mjs';

test('слот: у каждого диалога своё значение, null стирает', () => {
  const slot = dialogSlot();
  const a = { userId: 1 };
  const b = { userId: 1 };
  assert.equal(slot.get(a), null);
  slot.set(a, 'x');
  assert.equal(slot.get(a), 'x');
  assert.equal(slot.get(b), null);
  slot.set(a, null);
  assert.equal(slot.get(a), null);
});

test('слот: ensure создаёт значение один раз', () => {
  const slot = dialogSlot();
  const st = {};
  const first = slot.ensure(st, () => ({ n: 1 }));
  assert.equal(slot.ensure(st, () => ({ n: 2 })), first);
});

test('очистка диалога освобождает все слоты и зовёт onDrop только для занятых', () => {
  const dropped = [];
  const busy = dialogSlot({ onDrop: (value) => dropped.push(value) });
  const empty = dialogSlot({ onDrop: () => dropped.push('лишний') });
  const st = {};
  const other = {};
  busy.set(st, 'вход');
  busy.set(other, 'чужой');
  dropDialogData(st);
  dropDialogData(st);
  assert.deepEqual(dropped, ['вход']);
  assert.equal(busy.get(st), null);
  assert.equal(empty.get(st), null);
  assert.equal(busy.get(other), 'чужой');
});
