// Метка расписания в ответе агента: [[schedule: <cron> | <название> | <промпт>]].
// Агент не создаёт подписку сам: он только предлагает её меткой, бот показывает карточку, и пользователь подтверждает.
import { splitCode } from '../files.mjs';
import { parseCron } from './cron.mjs';

// метка может быть разбита моделью на несколько строк: переводы строк внутри допускаются (до 2500 символов)
export const SCHEDULE_MARK = /\[\[schedule:([^\]]{0,2500})\]\][ \t]*\r?\n?/gi;
export const SCHEDULE_DRAFT = {
  mark: /\[\[schedule:[^\]]*(?:\]\]?)?/gi,
  tail: /\[{1,2}(?:s(?:c(?:h(?:e(?:d(?:u(?:l(?:e(?::[^\]]*)?)?)?)?)?)?)?)?)?$/i,
};

/** Максимальные длины: название — в заголовок темы и кнопки, промпт — в карточку и базу. */
export const MAX_TITLE = 60;
export const MAX_PROMPT = 2000;
/** Больше одной метки за ход не принимается: остальные убираются. */
export const MAX_MARKS = 1;

/**
 * Подсказка агенту (служебный текст — на английском). Выдаётся только тем, кому расписание разрешено.
 * Промпт должен быть самодостаточным: каждый запуск начинается с новой сессии, прежней переписки агент не помнит.
 */
export const SCHEDULE_NOTE =
  '[AcpGram] If the user asks to do something regularly (every day, every week, on a schedule), put a marker on its own line in your reply: ' +
  '[[schedule: <cron> | <short title> | <self-contained prompt>]] — AcpGram shows the user a confirmation card and creates the subscription only after they confirm. ' +
  'The cron is 5 fields (minute hour day-of-month month day-of-week) in the user\'s time zone, for example "0 9 * * 1-5". ' +
  'The prompt will be run later in a brand new session that does not remember this conversation: put everything needed into it ' +
  '(what to do, which data and period, how to present the result) and never write "as above". ' +
  'Write the title and the prompt in the language of the user, keep the marker free of square brackets, ' +
  'at most one marker per reply, and do not claim that the subscription is already created.';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => {
  const chars = [...s];
  return chars.length > n ? `${chars.slice(0, n - 1).join('')}…` : s;
};

/**
 * Разбор тела метки: «cron | название | промпт». Вертикальная черта в промпте допустима (делится по первым двум).
 * @param {string} body @returns {{cron: string, title: string, prompt: string}|null} null — метка непригодна
 */
export function parseScheduleBody(body) {
  const first = body.indexOf('|');
  const second = first < 0 ? -1 : body.indexOf('|', first + 1);
  if (first < 0 || second < 0) return null;
  const cron = clean(body.slice(0, first));
  const title = cut(clean(body.slice(first + 1, second)), MAX_TITLE);
  const prompt = cut(clean(body.slice(second + 1)), MAX_PROMPT);
  if (!cron || !title || !prompt || !parseCron(cron).ok) return null;
  return { cron, title, prompt };
}

/** Диапазоны [начало, конец) кода (блоки и строчный код) в тексте. */
function codeRanges(/** @type {string} */ text) {
  /** @type {[number, number][]} */
  const ranges = [];
  let pos = 0;
  for (const { code, s } of splitCode(text)) {
    if (code) ranges.push([pos, pos + s.length]);
    pos += s.length;
  }
  return ranges;
}

/**
 * Метка ищется по всему тексту, а не по кускам вне кода: промпт в метке часто содержит `команду` в обратных кавычках,
 * и разбиение по коду разрезало бы метку. Метка внутри кода (её начало в блоке или строчном коде) не обрабатывается.
 */
const insideCode = (/** @type {[number, number][]} */ ranges, /** @type {number} */ at) => ranges.some(([a, b]) => at >= a && at < b);

/**
 * Достаёт из ответа метки расписания (вне кода) и убирает их из текста. Неверный cron, пустые части и метки сверх
 * MAX_MARKS просто убираются. Возвращает {text, marks}.
 * @param {string} text @returns {{text: string, marks: {cron: string, title: string, prompt: string}[]}}
 */
export function extractScheduleMarks(text) {
  const src = String(text ?? '');
  /** @type {{cron: string, title: string, prompt: string}[]} */
  const marks = [];
  if (!/\[\[schedule:/i.test(src)) return { text: src, marks };
  const ranges = codeRanges(src);
  const out = src.replace(SCHEDULE_MARK, (...args) => {
    const offset = args.at(-2);
    if (insideCode(ranges, offset)) return args[0];
    const mark = parseScheduleBody(args[1]);
    if (mark && marks.length < MAX_MARKS) marks.push(mark);
    return '';
  });
  return { text: out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), marks };
}

/** Для черновика: убирает метку расписания, в том числе ещё не дописанную в потоке. Код не трогает. */
export function stripScheduleMarks(/** @type {string} */ text) {
  const src = String(text ?? '');
  if (!src.includes('[')) return src;
  const ranges = codeRanges(src);
  let out = src.replace(SCHEDULE_DRAFT.mark, (...args) => (insideCode(ranges, args.at(-2)) ? args[0] : ''));
  const tail = SCHEDULE_DRAFT.tail.exec(out);
  if (tail && !insideCode(codeRanges(out), tail.index)) out = out.slice(0, tail.index);
  return out;
}
