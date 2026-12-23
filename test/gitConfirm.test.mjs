// Подтверждение записи во внешний сервис: ключ одноразовый, случайный и привязан к цели (сервис и репозиторий).
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.ACPGRAM_HOME = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-git-confirm-')));
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';

const { armWrite, confirmRows, dropWrite, takeWrite, targetOf } = await import('../src/git/advanced/ui/confirm.mjs');

const repoA = { host: { id: 'github' }, state: { remote: 'https://github.com/acme/a.git' } };
const repoB = { host: { id: 'github' }, state: { remote: 'https://github.com/acme/b.git' } };

test('targetOf: сервис и адрес репозитория определяют цель', () => {
  assert.notEqual(targetOf(repoA), targetOf(repoB));
  assert.equal(targetOf(repoA), targetOf({ host: { id: 'github' }, state: { remote: 'https://github.com/acme/a.git' } }));
  assert.equal(targetOf(null), '|');
});

test('takeWrite: ключ одноразовый, повторное нажатие ничего не возвращает', () => {
  const st = {};
  const key = armWrite(st, targetOf(repoA), { type: 'x', title: 't' });
  assert.deepEqual(takeWrite(st, key, targetOf(repoA)), { type: 'x', title: 't' });
  assert.equal(takeWrite(st, key, targetOf(repoA)), null);
});

test('takeWrite: чужой ключ и сменившаяся цель ничего не возвращают, а действие сгорает', () => {
  const st = {};
  const key = armWrite(st, targetOf(repoA), { type: 'x' });
  assert.equal(takeWrite(st, 'other', targetOf(repoA)), null);
  assert.equal(takeWrite(st, key, targetOf(repoB)), null, 'превью для репозитория A не уходит в B');
  assert.equal(takeWrite(st, key, targetOf(repoA)), null, 'после попытки с чужой целью ключ уже недействителен');
});

test('armWrite: новое превью заменяет прежнее, ключи случайные, dropWrite отменяет', () => {
  const st = {};
  const first = armWrite(st, targetOf(repoA), { type: 'x' });
  const second = armWrite(st, targetOf(repoA), { type: 'y' });
  assert.notEqual(first, second);
  assert.equal(takeWrite(st, first, targetOf(repoA)), null, 'старое превью устарело');
  dropWrite(st);
  assert.equal(takeWrite(st, second, targetOf(repoA)), null, 'после отмены отправлять нечего');
  const fresh = armWrite({}, targetOf(repoA), { type: 'x' });
  assert.notEqual(fresh, armWrite({}, targetOf(repoA), { type: 'x' }), 'ключи не повторяются между сессиями состояния');
});

test('armWrite: поля действия «key» и «target» не затирают служебные', () => {
  const st = {};
  const key = armWrite(st, targetOf(repoA), { type: 'x', key: 'подмена', target: 'другая цель' });
  assert.deepEqual(takeWrite(st, key, targetOf(repoA)), { type: 'x', key: 'подмена', target: 'другая цель' });
});

test('confirmRows: подпись и данные кнопки задаёт вызывающий', () => {
  const rows = confirmRows('ru', 'Закрыть', 'gt:x:ok:abc', 'gt:x:no');
  assert.equal(rows[0][0].text, 'Закрыть');
  assert.equal(rows[0][0].callback_data, 'gt:x:ok:abc');
  assert.equal(rows[0][1].callback_data, 'gt:x:no');
});
