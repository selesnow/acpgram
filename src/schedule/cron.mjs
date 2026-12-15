// @ts-check
// Cron для подписок (режим приложения): разбор 5 полей, следующий запуск в часовом поясе, минимальный интервал, описание.
// Модуль чистый и без зависимостей: время и пояс передаются аргументами.

/**
 * @typedef {{
 *   ok: true,
 *   minutes: number[], hours: number[], dom: number[], months: number[], dow: number[],
 *   domStar: boolean, dowStar: boolean, expr: string,
 * }} ParsedCron
 * @typedef {{ok: false, code: 'fields'|'badField'|'range'|'empty', field?: string}} CronError
 */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'dom', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: MONTHS, base: 1 },
  { name: 'dow', min: 0, max: 7, names: DAYS, base: 0 },
];

/** Значение поля: число или имя месяца/дня; null — не распознано. */
function value(token, f) {
  if (/^\d+$/.test(token)) return Number(token);
  const i = f.names ? f.names.indexOf(token.toLowerCase()) : -1;
  return i < 0 ? null : i + f.base;
}

/**
 * Разбор одного поля: список допустимых значений или код ошибки.
 * @returns {{values: number[], star: boolean}|{error: 'badField'|'range'}}
 */
function parseField(src, f) {
  if (!src) return { error: 'badField' };
  const out = new Set();
  let star = false;
  for (const part of src.split(',')) {
    const m = /^(\*|[^/]+)(?:\/(\d+))?$/.exec(part);
    if (!m) return { error: 'badField' };
    const step = m[2] === undefined ? 1 : Number(m[2]);
    if (!(step >= 1)) return { error: 'range' };
    let from;
    let to;
    if (m[1] === '*') {
      from = f.min;
      to = f.name === 'dow' ? 6 : f.max;
      if (m[2] === undefined) star = true;
    } else if (m[1].includes('-')) {
      const [a, b, ...rest] = m[1].split('-');
      if (rest.length) return { error: 'badField' };
      from = value(a, f);
      to = value(b, f);
      if (from === null || to === null) return { error: 'badField' };
    } else {
      from = value(m[1], f);
      if (from === null) return { error: 'badField' };
      to = m[2] === undefined ? from : f.name === 'dow' ? 6 : f.max; // «5/15» — от 5 и дальше с шагом
    }
    if (from < f.min || to > f.max || from > to) return { error: 'range' };
    for (let v = from; v <= to; v += step) out.add(f.name === 'dow' && v === 7 ? 0 : v);
  }
  return { values: [...out].sort((a, b) => a - b), star };
}

/**
 * Разбирает cron из 5 полей (минута час день месяц день_недели).
 * @param {unknown} expr @returns {ParsedCron|CronError}
 */
export function parseCron(expr) {
  const src = String(expr ?? '').trim();
  if (!src) return { ok: false, code: 'empty' };
  const parts = src.split(/\s+/);
  if (parts.length !== 5) return { ok: false, code: 'fields' };
  const res = FIELDS.map((f, i) => parseField(parts[i], f));
  for (let i = 0; i < res.length; i++) {
    const r = res[i];
    if ('error' in r) return { ok: false, code: r.error, field: FIELDS[i].name };
  }
  const [mi, h, d, mo, w] = /** @type {{values: number[], star: boolean}[]} */ (res);
  return {
    ok: true,
    minutes: mi.values,
    hours: h.values,
    dom: d.values,
    months: mo.values,
    dow: w.values,
    domStar: d.star,
    dowStar: w.star,
    expr: parts.join(' '),
  };
}

// ---------- часовые пояса ----------

/** Пояс сервера (IANA). */
export const serverTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** Пояс корректен (известен Intl). */
export function validTimezone(/** @type {unknown} */ tz) {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** @type {Map<string, Intl.DateTimeFormat>} */
const formats = new Map();
function formatter(/** @type {string} */ tz) {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formats.set(tz, f);
  }
  return f;
}

/** Местное время момента ms в поясе tz: {y, mo (1-12), d, h, mi, s}. */
export function zonedParts(/** @type {number} */ ms, /** @type {string} */ tz) {
  /** @type {Record<string, number>} */
  const p = {};
  for (const { type, value: v } of formatter(tz).formatToParts(new Date(ms))) if (type !== 'literal') p[type] = Number(v);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour === 24 ? 0 : p.hour, mi: p.minute, s: p.second };
}

/** Смещение пояса от UTC в момент ms (мс): местное «как UTC» минус момент. */
function offsetAt(ms, tz) {
  const p = zonedParts(ms - (ms % 1000), tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - (ms - (ms % 1000));
}

/**
 * Местное время (y, mo, d, h, mi) в поясе tz → момент UTC (мс).
 * Несуществующее время (перевод часов вперёд) сдвигается на ближайшее существующее; повторяющееся (перевод назад) —
 * первое из двух вхождений, поэтому подписка срабатывает один раз.
 */
export function zonedToUtc(y, mo, d, h, mi, tz) {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const before = offsetAt(wall - 86_400_000, tz);
  const after = offsetAt(wall + 86_400_000, tz);
  if (before === after) return wall - before;
  const valid = [before, after].map((o) => wall - o).filter((c) => offsetAt(c, tz) === wall - c);
  if (valid.length) return Math.min(...valid);
  return wall - before; // «дыра» перевода вперёд: сдвиг на ближайшее существующее время
}

// ---------- следующий запуск ----------

const DAY_MS = 86_400_000;
const MAX_DAYS = 366 * 8; // 29 февраля встречается раз в 4 года, 29 февраля 2100 — раз в 8

/** Подходит ли календарный день (y, mo, d) под дни месяца и недели cron (при обоих заданных — «или»). */
function dayMatches(c, y, mo, d) {
  if (!c.months.includes(mo)) return false;
  const w = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  const inMonth = c.dom.includes(d);
  const inWeek = c.dow.includes(w);
  if (c.domStar && c.dowStar) return true;
  if (c.domStar) return inWeek;
  if (c.dowStar) return inMonth;
  return inMonth || inWeek;
}

/**
 * Ближайший запуск строго позже after (мс) в часовом поясе tz. null — запусков нет (например, 31 февраля).
 * @param {string|ParsedCron} cron @param {string} tz @param {number} after @returns {number|null}
 */
export function nextRun(cron, tz, after) {
  const c = typeof cron === 'string' ? parseCron(cron) : cron;
  if (!c.ok) return null;
  const start = zonedParts(after, tz);
  let day = Date.UTC(start.y, start.mo - 1, start.d);
  for (let n = 0; n < MAX_DAYS; n++, day += DAY_MS) {
    const dt = new Date(day);
    const y = dt.getUTCFullYear();
    const mo = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    if (!dayMatches(c, y, mo, d)) continue;
    for (const h of c.hours) {
      if (n === 0 && h < start.h - 2) continue; // в первый день часы, заведомо прошедшие, не перебираем (перевод часов — до 2 ч)
      for (const mi of c.minutes) {
        const at = zonedToUtc(y, mo, d, h, mi, tz);
        if (at > after) return at;
      }
    }
  }
  return null;
}

/**
 * Наименьший промежуток между запусками (минуты) на ближайшие days дней от from. Infinity — меньше двух запусков.
 * Считается по местному времени арифметикой, без Intl на каждый запуск: перебор через nextRun для «*\/5 * * * *»
 * (8640 запусков) останавливал бота на секунды. Перевод часов сдвигает отдельный промежуток не больше чем на час —
 * для проверки «не чаще чем» это несущественно.
 * @param {string|ParsedCron} cron @param {string} tz @param {number} [from] @param {number} [days]
 */
export function minInterval(cron, tz, from = Date.now(), days = 30) {
  const c = typeof cron === 'string' ? parseCron(cron) : cron;
  if (!c.ok) return Infinity;
  const start = zonedParts(from, tz);
  const first = Date.UTC(start.y, start.mo - 1, start.d);
  const startMin = start.h * 60 + start.mi; // запуски раньше этого момента в первый день уже прошли
  const endMin = startMin + days * 1440;
  const times = c.hours.flatMap((h) => c.minutes.map((mi) => h * 60 + mi)); // по возрастанию: часы и минуты отсортированы
  let best = Infinity;
  let prev = null;
  for (let n = 0; n <= days; n++) {
    const dt = new Date(first + n * DAY_MS);
    if (!dayMatches(c, dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate())) continue;
    for (const t of times) {
      const at = n * 1440 + t;
      if (at <= startMin) continue;
      if (at > endMin) return best;
      if (prev !== null) best = Math.min(best, at - prev);
      if (best <= 1) return best; // меньше минуты cron не бывает
      prev = at;
    }
  }
  return best;
}

// ---------- описание ----------

/** @typedef {'en'|'ru'|'uk'} Lang */

const TEXT = {
  en: {
    minute: 'every minute',
    everyMin: (n) => `every ${n} minutes`,
    everyHour: (n) => (n === 1 ? 'every hour' : `every ${n} hours`),
    hourly: (m) => `every hour at :${m}`,
    daily: (t) => `every day at ${t}`,
    weekdays: (t) => `on weekdays at ${t}`,
    weekends: (t) => `on weekends at ${t}`,
    weekly: (day, t) => `every ${day} at ${t}`,
    monthly: (d, t) => `on day ${d} of every month at ${t}`,
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  },
  ru: {
    minute: 'каждую минуту',
    everyMin: (n) => `каждые ${n} мин`,
    everyHour: (n) => (n === 1 ? 'каждый час' : `каждые ${n} ч`),
    hourly: (m) => `каждый час в :${m}`,
    daily: (t) => `каждый день в ${t}`,
    weekdays: (t) => `по будням в ${t}`,
    weekends: (t) => `по выходным в ${t}`,
    weekly: (day, t) => `${day} в ${t}`,
    monthly: (d, t) => `${d}-го числа каждого месяца в ${t}`,
    days: ['каждое воскресенье', 'каждый понедельник', 'каждый вторник', 'каждую среду', 'каждый четверг', 'каждую пятницу', 'каждую субботу'],
  },
  uk: {
    minute: 'щохвилини',
    everyMin: (n) => `кожні ${n} хв`,
    everyHour: (n) => (n === 1 ? 'щогодини' : `кожні ${n} год`),
    hourly: (m) => `щогодини о :${m}`,
    daily: (t) => `щодня о ${t}`,
    weekdays: (t) => `у будні о ${t}`,
    weekends: (t) => `на вихідних о ${t}`,
    weekly: (day, t) => `${day} о ${t}`,
    monthly: (d, t) => `${d}-го числа кожного місяця о ${t}`,
    days: ['щонеділі', 'щопонеділка', 'щовівторка', 'щосереди', 'щочетверга', 'щоп’ятниці', 'щосуботи'],
  },
};

const pad = (n) => String(n).padStart(2, '0');
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/**
 * Человеческое описание частых шаблонов; остальные выражения возвращаются как есть.
 * @param {string} expr @param {string} [lang]
 */
export function describeCron(expr, lang = 'en') {
  const c = parseCron(expr);
  if (!c.ok) return String(expr ?? '').trim();
  const L = TEXT[/** @type {Lang} */ (lang)] ?? TEXT.en;
  const allMonths = c.months.length === 12;
  const oneTime = c.minutes.length === 1 && c.hours.length === 1;
  const time = oneTime ? `${pad(c.hours[0])}:${pad(c.minutes[0])}` : null;

  if (allMonths && c.domStar && c.dowStar) {
    if (c.minutes.length === 60 && c.hours.length === 24) return L.minute;
    if (c.hours.length === 24 && c.minutes.length > 1 && c.minutes[0] === 0 && isStep(c.minutes, 60)) return L.everyMin(c.minutes[1]);
    if (c.minutes.length === 1 && c.hours.length === 24) return c.minutes[0] === 0 ? L.everyHour(1) : L.hourly(pad(c.minutes[0]));
    if (c.minutes.length === 1 && c.minutes[0] === 0 && c.hours.length > 1 && c.hours[0] === 0 && isStep(c.hours, 24)) return L.everyHour(c.hours[1]);
    if (time) return L.daily(time);
  }
  if (allMonths && c.domStar && time && !c.dowStar) {
    if (same(c.dow, range(1, 5))) return L.weekdays(time);
    if (same(c.dow, [0, 6])) return L.weekends(time);
    if (c.dow.length === 1) return L.weekly(L.days[c.dow[0]], time);
  }
  if (allMonths && c.dowStar && time && !c.domStar && c.dom.length === 1) return L.monthly(c.dom[0], time);
  return c.expr;
}

/** Значения идут с постоянным шагом от 0 и покрывают весь диапазон 0..limit-1. */
function isStep(values, limit) {
  const step = values[1] - values[0];
  return step > 0 && values.every((v, i) => v === i * step) && values[values.length - 1] + step >= limit;
}

/** Момент в поясе tz в виде «ДД.ММ ЧЧ:ММ» (с годом — «ДД.ММ.ГГГГ ЧЧ:ММ», если year). */
export function formatLocal(/** @type {number} */ ms, /** @type {string} */ tz, year = false) {
  const p = zonedParts(ms, tz);
  return `${pad(p.d)}.${pad(p.mo)}${year ? `.${p.y}` : ''} ${pad(p.h)}:${pad(p.mi)}`;
}
