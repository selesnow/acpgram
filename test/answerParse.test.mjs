// Разбор ответа агента: какие метки что дают и что из этого разрешено в этом диалоге.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'acpgram-answer-'));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';

const { db } = await import('../src/ctx.mjs');
const { parseAnswer } = await import('../src/answerParse.mjs');

after(() => {
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const ANSWER = [
  '[[title: Отчёт за май]]',
  'Готово, вот отчёт:',
  '[[send:/tmp/report.csv]]',
  '[[git:push]]',
  '[[topic: Новый график]]',
  '[[schedule: 0 9 * * 1 | Отчёт | Собери отчёт]]',
  '[[ask: Да | Нет]]',
].join('\n');

const parse = (answer, context = {}) => parseAnswer(answer, { clean: (s) => s, group: false, appUser: false, scheduled: false, scheduleAllowed: true, ...context });

test('все метки разобраны и убраны из текста', () => {
  const r = parse(ANSWER);
  assert.equal(r.title, 'Отчёт за май');
  assert.deepEqual(r.paths, ['/tmp/report.csv']);
  assert.deepEqual(r.gitActions, ['push']);
  assert.deepEqual(r.topics, ['Новый график']);
  assert.deepEqual(r.asks, [['Да', 'Нет']]);
  assert.deepEqual(r.schedules.map((s) => s.title), ['Отчёт']);
  assert.equal(r.answerText, 'Готово, вот отчёт:');
  assert.ok(r.text.startsWith('Готово, вот отчёт:\n\u00000\u0000'), 'место файла и кнопок отмечено для доставки');
  assert.doesNotMatch(r.text, /\[\[/);
});

test('метки внутри кода не обрабатываются', () => {
  const r = parse('```\n[[git:push]]\n[[send:/x]]\n```');
  assert.deepEqual([r.gitActions, r.paths], [[], []]);
  assert.match(r.text, /\[\[git:push\]\]/);
});

test('пользователь приложения: метки git вырезаются, действий нет', () => {
  const r = parse(ANSWER, { appUser: true });
  assert.deepEqual(r.gitActions, []);
  assert.doesNotMatch(r.text, /git:push/);
});

test('расписание предлагается только разрешённым: не в группе, не из запуска подписки', () => {
  for (const context of [{ group: true }, { scheduled: true }, { scheduleAllowed: false }]) {
    const r = parse(ANSWER, context);
    assert.deepEqual(r.schedules, [], JSON.stringify(context));
    assert.doesNotMatch(r.text, /schedule:/);
  }
});

test('ответ без текста: только метки дают пустой answerText, файлы остаются', () => {
  const r = parse('[[send:/tmp/a.txt]]');
  assert.equal(r.answerText, '');
  assert.deepEqual(r.paths, ['/tmp/a.txt']);
});

test('перед разбором применяется очистка движка', () => {
  assert.equal(parse('служебное: текст', { clean: (s) => s.replace('служебное: ', '') }).answerText, 'текст');
});

test('порядок разбора: метка git внутри промпта подписки не действует сейчас', () => {
  // расписание разбирается раньше git: метка из промпта остаётся частью промпта, а не предлагает отправку
  const r = parse('[[schedule: 0 9 * * 1 | Отчёт | затем [[git:push]]]]');
  assert.deepEqual(r.gitActions, []);
  assert.equal(r.schedules.length, 1);
});

test('теги Telegram из ответа обезврежены', () => {
  assert.doesNotMatch(parse('<tg-emoji emoji-id="1">x</tg-emoji>').answerText, /<tg-emoji/);
});
