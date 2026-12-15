import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_PROMPT, MAX_TITLE, SCHEDULE_NOTE, extractScheduleMarks, parseScheduleBody, stripScheduleMarks } from '../src/schedule/marks.mjs';

test('метка вне кода: разбор cron, названия и промпта, метка убирается из текста', () => {
  const r = extractScheduleMarks('Хорошо, настрою.\n[[schedule: 0 9 * * 1-5 | Утренний отчёт | Собери отчёт по продажам за вчера и пришли таблицей]]\nГотово.');
  assert.deepEqual(r.marks, [{ cron: '0 9 * * 1-5', title: 'Утренний отчёт', prompt: 'Собери отчёт по продажам за вчера и пришли таблицей' }]);
  assert.equal(r.text, 'Хорошо, настрою.\nГотово.');
});

test('модель разбила метку на несколько строк: она всё равно разбирается и вырезается', () => {
  const r = extractScheduleMarks('Готово.\n[[schedule: 0 9 * * * | Диагностика |\nЗапусти команду\nи пришли вывод]]\nПодтвердите.');
  assert.deepEqual(r.marks, [{ cron: '0 9 * * *', title: 'Диагностика', prompt: 'Запусти команду и пришли вывод' }]);
  assert.equal(r.text, 'Готово.\nПодтвердите.');
  assert.equal(stripScheduleMarks('до [[schedule: 0 9 * * * | T |\nчасть'), 'до ');
});

test('промпт с командой в обратных кавычках и метка в середине строки: разбирается и вырезается', () => {
  const r = extractScheduleMarks('Оформил. [[schedule: 0 9 * * * | Диагностика | Запусти `node tools/diag.mjs` и пришли вывод]] Подтвердите.');
  assert.equal(r.marks.length, 1);
  assert.equal(r.marks[0].prompt, 'Запусти `node tools/diag.mjs` и пришли вывод');
  assert.equal(r.text, 'Оформил. Подтвердите.');
  assert.equal(stripScheduleMarks('Оформил. [[schedule: 0 9 * * * | T | Запусти `cmd` и'), 'Оформил. ');
});

test('вертикальная черта в промпте допустима', () => {
  const r = extractScheduleMarks('[[schedule: 0 8 * * * | Заголовок | Покажи A | B и C]]');
  assert.equal(r.marks[0].prompt, 'Покажи A | B и C');
});

test('метка внутри блока или строки кода не обрабатывается', () => {
  const block = 'Пример:\n```\n[[schedule: 0 9 * * * | T | P]]\n```';
  const r = extractScheduleMarks(block);
  assert.equal(r.marks.length, 0);
  assert.equal(r.text, block);
  assert.equal(extractScheduleMarks('Метка `[[schedule: 0 9 * * * | T | P]]` в тексте').marks.length, 0);
});

test('неверный cron, пустые части и метка без разделителей убираются без подписки', () => {
  for (const bad of ['[[schedule: 99 9 * * * | T | P]]', '[[schedule: 0 9 * * * | | P]]', '[[schedule: 0 9 * * * | T | ]]', '[[schedule: 0 9 * * *]]', '[[schedule: | T | P]]', '[[schedule: 0 9 * * * | T]]']) {
    const r = extractScheduleMarks(`до ${bad} после`);
    assert.equal(r.marks.length, 0, bad);
    assert.ok(!r.text.includes('[[schedule'), bad);
  }
});

test('больше одной метки за ход не принимается: остальные убираются', () => {
  const r = extractScheduleMarks('[[schedule: 0 9 * * * | Первая | A]]\n[[schedule: 0 10 * * * | Вторая | B]]');
  assert.equal(r.marks.length, 1);
  assert.equal(r.marks[0].title, 'Первая');
  assert.ok(!r.text.includes('[['));
});

test('длинные название и промпт укорачиваются', () => {
  const m = parseScheduleBody(`0 9 * * * | ${'я'.repeat(200)} | ${'п'.repeat(5000)}`);
  assert.equal([...m.title].length, MAX_TITLE);
  assert.equal([...m.prompt].length, MAX_PROMPT);
});

test('черновик: метка и её недописанное начало скрыты, код не трогается', () => {
  assert.equal(stripScheduleMarks('Текст [[schedule: 0 9 * * * | T | P]] ещё'), 'Текст  ещё');
  assert.equal(stripScheduleMarks('Текст [[schedule: 0 9 * * * | Загол'), 'Текст ');
  assert.equal(stripScheduleMarks('Текст [[sched'), 'Текст ');
  assert.equal(stripScheduleMarks('Текст [['), 'Текст ');
  assert.equal(stripScheduleMarks('```\n[[schedule: 0 9 * * * | T | P]]\n```'), '```\n[[schedule: 0 9 * * * | T | P]]\n```');
});

test('подсказка агенту на английском и описывает самодостаточный промпт', () => {
  assert.match(SCHEDULE_NOTE, /\[\[schedule: <cron>/);
  assert.match(SCHEDULE_NOTE, /new session/);
});
