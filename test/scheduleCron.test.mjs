import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeCron, minInterval, nextRun, parseCron, validTimezone, zonedParts } from '../src/schedule/cron.mjs';

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const at = (s) => Date.parse(s);

test('parseCron: поля, списки, диапазоны, шаги, имена', () => {
  const c = parseCron('0,30 9-11 * jan-mar mon-fri');
  assert.equal(c.ok, true);
  assert.deepEqual(c.minutes, [0, 30]);
  assert.deepEqual(c.hours, [9, 10, 11]);
  assert.deepEqual(c.months, [1, 2, 3]);
  assert.deepEqual(c.dow, [1, 2, 3, 4, 5]);
  assert.equal(c.domStar, true);
  assert.deepEqual(parseCron('*/15 * * * *').minutes, [0, 15, 30, 45]);
  assert.deepEqual(parseCron('5/20 * * * *').minutes, [5, 25, 45]);
  assert.deepEqual(parseCron('0 0 * * 7').dow, [0]);
  assert.deepEqual(parseCron('0 0 * * 1-7').dow, [0, 1, 2, 3, 4, 5, 6]);
});

test('parseCron: ошибки', () => {
  assert.equal(parseCron('').code, 'empty');
  assert.equal(parseCron('* * * *').code, 'fields');
  assert.equal(parseCron('* * * * * *').code, 'fields');
  assert.deepEqual(parseCron('60 * * * *'), { ok: false, code: 'range', field: 'minute' });
  assert.deepEqual(parseCron('* 24 * * *'), { ok: false, code: 'range', field: 'hour' });
  assert.deepEqual(parseCron('* * 0 * *'), { ok: false, code: 'range', field: 'dom' });
  assert.deepEqual(parseCron('* * * 13 *'), { ok: false, code: 'range', field: 'month' });
  assert.deepEqual(parseCron('* * * * 8'), { ok: false, code: 'range', field: 'dow' });
  assert.equal(parseCron('*/0 * * * *').code, 'range');
  assert.equal(parseCron('abc * * * *').code, 'badField');
  assert.equal(parseCron('5-1 * * * *').code, 'range');
  assert.equal(parseCron(null).code, 'empty');
});

test('validTimezone', () => {
  assert.equal(validTimezone('Europe/Kyiv'), true);
  assert.equal(validTimezone('UTC'), true);
  assert.equal(validTimezone('Mars/Base'), false);
  assert.equal(validTimezone(''), false);
  assert.equal(validTimezone(5), false);
});

test('nextRun: ежедневно в поясе, строго после текущего момента', () => {
  assert.equal(iso(nextRun('0 9 * * *', 'UTC', at('2025-06-10T08:00:00Z'))), '2025-06-10T09:00:00.000Z');
  assert.equal(iso(nextRun('0 9 * * *', 'UTC', at('2025-06-10T09:00:00Z'))), '2025-06-11T09:00:00.000Z');
  // Киев летом UTC+3
  assert.equal(iso(nextRun('0 9 * * *', 'Europe/Kyiv', at('2025-06-10T08:00:00Z'))), '2025-06-11T06:00:00.000Z');
  // Нью-Йорк зимой UTC-5
  assert.equal(iso(nextRun('30 8 * * *', 'America/New_York', at('2025-01-10T00:00:00Z'))), '2025-01-10T13:30:00.000Z');
});

test('nextRun: будни, день недели, день месяца и «или» при обоих заданных', () => {
  // 2025-06-13 — пятница; следующая точка по будням — понедельник 16-го
  assert.equal(iso(nextRun('0 9 * * 1-5', 'UTC', at('2025-06-13T10:00:00Z'))), '2025-06-16T09:00:00.000Z');
  // 15 числа ИЛИ понедельник
  assert.equal(iso(nextRun('0 9 15 * 1', 'UTC', at('2025-06-10T10:00:00Z'))), '2025-06-15T09:00:00.000Z');
  assert.equal(iso(nextRun('0 9 15 * 1', 'UTC', at('2025-06-15T10:00:00Z'))), '2025-06-16T09:00:00.000Z');
});

test('nextRun: конец месяца, 31 число, 29 февраля, нет запусков', () => {
  assert.equal(iso(nextRun('0 0 31 * *', 'UTC', at('2025-04-01T00:00:00Z'))), '2025-05-31T00:00:00.000Z');
  assert.equal(iso(nextRun('0 0 29 2 *', 'UTC', at('2025-03-01T00:00:00Z'))), '2028-02-29T00:00:00.000Z');
  assert.equal(nextRun('0 0 31 2 *', 'UTC', at('2025-01-01T00:00:00Z')), null);
  assert.equal(iso(nextRun('0 0 1 1 *', 'UTC', at('2025-12-31T23:59:00Z'))), '2026-01-01T00:00:00.000Z');
  assert.equal(nextRun('bad', 'UTC', 0), null);
});

test('nextRun: переход на летнее время — несуществующее время сдвигается вперёд', () => {
  // Нью-Йорк, 2025-03-09 02:30 не существует (02:00 → 03:00)
  const r = nextRun('30 2 * * *', 'America/New_York', at('2025-03-09T00:00:00Z'));
  assert.equal(iso(r), '2025-03-09T07:30:00.000Z'); // 03:30 EDT
  assert.equal(zonedParts(r, 'America/New_York').h, 3);
  // следующий день — обычное 02:30 EDT = 06:30Z
  assert.equal(iso(nextRun('30 2 * * *', 'America/New_York', r)), '2025-03-10T06:30:00.000Z');
  // Киев, 2025-03-30 03:30 не существует (03:00 → 04:00)
  assert.equal(iso(nextRun('30 3 * * *', 'Europe/Kyiv', at('2025-03-30T00:00:00Z'))), '2025-03-30T01:30:00.000Z');
});

test('nextRun: переход на зимнее время — повторяющийся час срабатывает один раз', () => {
  // Нью-Йорк, 2025-11-02 01:30 бывает дважды (EDT, затем EST): берём первое
  const first = nextRun('30 1 * * *', 'America/New_York', at('2025-11-02T00:00:00Z'));
  assert.equal(iso(first), '2025-11-02T05:30:00.000Z');
  const second = nextRun('30 1 * * *', 'America/New_York', first);
  assert.equal(iso(second), '2025-11-03T06:30:00.000Z'); // уже следующий день
  // сутки с переводом назад длиннее 24 часов, но 09:00 всё равно один раз
  assert.equal(iso(nextRun('0 9 * * *', 'America/New_York', at('2025-11-02T10:00:00Z'))), '2025-11-02T14:00:00.000Z');
});

test('minInterval', () => {
  const from = at('2025-06-01T00:00:00Z');
  assert.equal(minInterval('* * * * *', 'UTC', from), 1);
  assert.equal(minInterval('*/15 * * * *', 'UTC', from), 15);
  assert.equal(minInterval('0 */2 * * *', 'UTC', from), 120);
  assert.equal(minInterval('0 9 * * *', 'UTC', from), 1440);
  assert.equal(minInterval('0 9 * * 1', 'UTC', from), 7 * 1440);
  assert.equal(minInterval('0 9,10 * * *', 'UTC', from), 60);
  // один запуск в год — в окно 30 дней не попадает
  assert.equal(minInterval('0 0 1 1 *', 'UTC', from), Infinity);
  assert.equal(minInterval('0 9 1,15 * *', 'UTC', from), 14 * 1440);
  assert.equal(minInterval('0 9 * * 1-5', 'UTC', from), 1440);
});

test('minInterval: частый cron считается быстро (не останавливает бота)', () => {
  const t0 = performance.now();
  assert.equal(minInterval('*/5 * * * *', 'Europe/Kyiv'), 5);
  assert.equal(minInterval('* * * * *', 'Europe/Kyiv'), 1);
  assert.equal(minInterval('*/7 * * * *', 'Europe/Kyiv'), 4); // :56 → :00 следующего часа
  assert.ok(performance.now() - t0 < 500, `слишком долго: ${performance.now() - t0} мс`);
});

test('describeCron: три языка', () => {
  assert.equal(describeCron('0 9 * * *', 'ru'), 'каждый день в 09:00');
  assert.equal(describeCron('0 9 * * *', 'en'), 'every day at 09:00');
  assert.equal(describeCron('0 9 * * *', 'uk'), 'щодня о 09:00');
  assert.equal(describeCron('0 9 * * 1-5', 'ru'), 'по будням в 09:00');
  assert.equal(describeCron('0 9 * * 1', 'ru'), 'каждый понедельник в 09:00');
  assert.equal(describeCron('0 9 * * 1', 'en'), 'every Monday at 09:00');
  assert.equal(describeCron('0 8 1 * *', 'ru'), '1-го числа каждого месяца в 08:00');
  assert.equal(describeCron('0 */2 * * *', 'ru'), 'каждые 2 ч');
  assert.equal(describeCron('0 * * * *', 'ru'), 'каждый час');
  assert.equal(describeCron('*/10 * * * *', 'en'), 'every 10 minutes');
  assert.equal(describeCron('* * * * *', 'uk'), 'щохвилини');
  assert.equal(describeCron('30 9 * * 0,6', 'en'), 'on weekends at 09:30');
  // сложное и неверное — как есть
  assert.equal(describeCron('0 9,15 * * 1-5', 'ru'), '0 9,15 * * 1-5');
  assert.equal(describeCron('nonsense', 'ru'), 'nonsense');
});
