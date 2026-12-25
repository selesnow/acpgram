import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { LIMIT_KEYS, checkLimits, effectiveLimits, normalizeLimits, presetOverride, waitMinutes } from '../src/app/limits.mjs';
import { validateAppConfig } from '../src/app/config.mjs';
import { bindRequest, release } from '../src/dialogTurn.mjs';

const home = mkdtempSync(join(tmpdir(), 'acpgram-limits-'));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
const { db } = await import('../src/ctx.mjs');
const { limitDenial, limitsOf, usageOf, denialText, userOverride } = await import('../src/appLimits.mjs');
const { createTurnStream } = await import('../src/turnStream.mjs');
after(() => {
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const none = { hour: { requests: 0, firstAt: null }, day: { requests: 0, tokens: 0, cost: null, firstAt: null } };

test('normalizeLimits: допустимые значения, ошибки, 0 только в переопределении', () => {
  assert.deepEqual(normalizeLimits({ requestsPerHour: 20, costPerDayUsd: 2.5, turnMinutes: 15 }), { limits: { requestsPerHour: 20, costPerDayUsd: 2.5, turnMinutes: 15 }, bad: [] });
  assert.deepEqual(normalizeLimits({ requestsPerHour: 0, requestsPerDay: 1.5, tokensPerDay: 'x', turnMinutes: -1 }).bad, ['requestsPerHour', 'requestsPerDay', 'tokensPerDay', 'turnMinutes']);
  assert.deepEqual(normalizeLimits({ requestsPerHour: 0 }, { allowZero: true }).limits, { requestsPerHour: 0 });
  assert.deepEqual(normalizeLimits([]).bad, ['.']);
  assert.deepEqual(normalizeLimits(undefined), { limits: {}, bad: [] });
});

test('effectiveLimits: переопределение поверх общих, 0 снимает лимит', () => {
  const base = { requestsPerHour: 20, requestsPerDay: 100, turnMinutes: 15 };
  assert.deepEqual(effectiveLimits(base, {}), base);
  assert.deepEqual(effectiveLimits(base, { requestsPerHour: 50, requestsPerDay: 0 }), { requestsPerHour: 50, turnMinutes: 15 });
  assert.deepEqual(effectiveLimits({}, { tokensPerDay: 5 }), { tokensPerDay: 5 });
});

test('checkLimits: каждый лимит отдельно, время освобождения от самого раннего запроса окна', () => {
  const t0 = Date.parse('2026-01-01T10:00:00Z');
  const hour = { requests: 3, firstAt: t0 };
  const day = (o) => ({ requests: 0, tokens: 0, cost: null, firstAt: t0, ...o });
  assert.equal(checkLimits({ requestsPerHour: 3 }, { hour: { requests: 2, firstAt: t0 }, day: day({}) }), null);
  assert.deepEqual(checkLimits({ requestsPerHour: 3 }, { hour, day: day({}) }), { key: 'requestsPerHour', limit: 3, used: 3, retryAt: t0 + 3600_000 });
  assert.equal(checkLimits({ requestsPerDay: 5 }, { hour: none.hour, day: day({ requests: 5 }) }).key, 'requestsPerDay');
  assert.equal(checkLimits({ tokensPerDay: 1000 }, { hour: none.hour, day: day({ tokens: 1000 }) }).key, 'tokensPerDay');
  assert.equal(checkLimits({ costPerDayUsd: 1 }, { hour: none.hour, day: day({ cost: 1.2 }) }).key, 'costPerDayUsd');
  assert.equal(checkLimits({ costPerDayUsd: 1 }, { hour: none.hour, day: day({ cost: null }) }), null, 'движок без стоимости: лимит по деньгам не действует');
  assert.equal(checkLimits({}, { hour, day: day({ requests: 999 }) }), null);
  assert.equal(waitMinutes(t0 + 90_000, t0), 2);
  assert.equal(waitMinutes(t0 - 5, t0), 1);
  assert.equal(waitMinutes(null), null);
});

test('presetOverride: x2 и x5 умножают общие, none снимает все, default убирает', () => {
  const base = { requestsPerHour: 20, costPerDayUsd: 1.25 };
  assert.deepEqual(presetOverride('x2', base), { requestsPerHour: 40, costPerDayUsd: 2.5 });
  assert.equal(presetOverride('default', base), null);
  assert.equal(presetOverride('x2', {}), null);
  assert.deepEqual(Object.keys(presetOverride('none', base)).sort(), [...LIMIT_KEYS].sort());
});

test('app.json: limits проверяются, по умолчанию пустые', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acplim-'));
  try {
    const base = { name: 'A', engines: { mode: 'fixed', default: 'gemini', allowed: { gemini: {} } } };
    const o = { engineIds: ['gemini'], projectDir: dir };
    assert.deepEqual(validateAppConfig(base, o).config.limits, {});
    assert.deepEqual(validateAppConfig({ ...base, limits: { requestsPerHour: 20, turnMinutes: 15 } }, o).config.limits, { requestsPerHour: 20, turnMinutes: 15 });
    const bad = validateAppConfig({ ...base, limits: { requestsPerHour: -1 } }, o);
    assert.equal(bad.ok, false);
    assert.equal(bad.errors[0].field, 'limits.requestsPerHour');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('база: расход по скользящим окнам и переопределение лимитов пользователя', () => {
  const USER = 77;
  db.upsertUser({ user_id: USER, username: 'u', first_name: 'U', level: 'app', added_by: 1 });
  assert.deepEqual(userOverride(USER), {});
  const session = db.startSession('s-lim', USER, USER, 'default', home, 'claude');
  for (let i = 0; i < 3; i++) {
    const id = db.startRequest(session, `q${i}`);
    db.finishRequest(id, { stopReason: 'end_turn', answer: 'a', usage: { total: 100, cost: 0.5 } });
  }
  const u = usageOf(USER);
  assert.equal(u.hour.requests, 3);
  assert.equal(u.day.tokens, 300);
  assert.equal(u.day.cost, 1.5);
  assert.ok(u.hour.firstAt > Date.now() - 60_000);
  // чужой пользователь не затронут
  assert.equal(usageOf(78).day.requests, 0);
  db.setUserLimits(USER, { requestsPerHour: 3 });
  assert.deepEqual(userOverride(USER), { requestsPerHour: 3 });
  db.setUserLimits(USER, null);
  assert.deepEqual(userOverride(USER), {});
  // limitsOf у не пользователя приложения — пусто
  assert.deepEqual(limitsOf(USER + 1), {});
  assert.equal(limitDenial(USER + 1), null);
  assert.match(denialText({ key: 'requestsPerHour', limit: 3, used: 3, retryAt: Date.now() + 600_000 }, 'ru'), /3 запросов в час.*10 мин/);
});

test('turnStream: по таймеру хода агент отменяется, timedOut выставляется', async () => {
  let cancelled = 0;
  const st = { userId: 1, to: 1, busy: true, turnId: Symbol('t'), agent: { closed: false, cancel: () => cancelled++, close() {} } };
  const stream = createTurnStream({ st, to: 1, clean: (s) => s, engine: { cleanText: (s) => s }, lang: 'ru', startedAt: Date.now(), getRequestId: () => null, turnMs: 30 });
  try {
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(stream.timedOut, true);
    assert.equal(cancelled, 1);
  } finally {
    stream.stop();
    if (st.stopTimer) clearTimeout(st.stopTimer);
  }
});

test('экран лимитов и блок /usage: значения, расход, кнопки-пресеты', async () => {
  const { limitsView, appUsageBlock } = await import('../src/ui.mjs');
  const usage = { hour: { requests: 7, firstAt: null }, day: { requests: 30, tokens: 120_000, cost: 0.8, firstAt: null } };
  const v = limitsView({ userId: 9, name: 'Иван', limits: { requestsPerHour: 20, costPerDayUsd: 5 }, override: false, usage, lang: 'ru' });
  assert.match(v.text, /запросов в час: 20 · 7/);
  assert.match(v.text, /запросов в сутки: без лимита/);
  assert.match(v.text, /общие лимиты приложения/);
  const data = v.markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.deepEqual(data, ['adm:lp:9:default', 'adm:lp:9:x2', 'adm:lp:9:x5', 'adm:lp:9:none', 'adm:u:9']);
  const block = appUsageBlock({ rows: [{ name: 'Иван', limits: { requestsPerDay: 100 }, usage }], lang: 'ru' });
  assert.match(block, /Иван — 30\/100 запр\./);
  assert.equal(appUsageBlock({ rows: [], lang: 'ru' }), '');
});

test('turnStream: после stopTurnTimer (ход агента завершён) таймер turnMinutes не срабатывает', async () => {
  let cancelled = 0;
  const st = { userId: 1, to: 1, busy: true, turnId: Symbol('t'), agent: { closed: false, cancel: () => cancelled++, close() {} } };
  const stream = createTurnStream({ st, to: 1, clean: (s) => s, engine: { cleanText: (s) => s }, lang: 'ru', startedAt: Date.now(), getRequestId: () => null, turnMs: 30 });
  stream.stopTurnTimer();
  await new Promise((r) => setTimeout(r, 90));
  assert.equal(stream.timedOut, false);
  assert.equal(cancelled, 0);
  stream.stop();
});

test('denyIfOver синхронна: диалог занимается до первого await, лимит не создаёт окно для второго хода', async () => {
  const { denyIfOver } = await import('../src/appLimits.mjs');
  const r = denyIfOver({ userId: 424242, to: 424242 });
  assert.equal(r, false, 'не пользователь приложения — без отказа');
  assert.equal(typeof r, 'boolean', 'не Promise');
});

// ---------- замок лимитов и бюджет по ходу работы (регрессия код-ревью этапа 2) ----------

test('замок: начатый, но ещё не записанный ход другой темы считается — второй ход сверх лимита не проходит', async () => {
  const { getState } = await import('../src/state.mjs');
  const { inflightTurns } = await import('../src/appLimits.mjs');
  const USER = 79;
  db.upsertUser({ user_id: USER, username: 'w', first_name: 'W', level: 'app', added_by: 1 });
  db.setUserLimits(USER, { requestsPerHour: 1 });
  const a = getState(USER, USER, 501);
  const b = getState(USER, USER, 502);
  assert.equal(limitDenial(USER), null, 'ничего не идёт — лимит свободен');
  a.busy = true; // первый ход занял диалог, запрос в базу ещё не записан (агент запускается)
  assert.equal(inflightTurns(USER), 1);
  assert.equal(limitDenial(USER)?.key, 'requestsPerHour', 'второй ход в другой теме упирается в лимит сразу');
  assert.ok(limitDenial(USER).retryAt > Date.now(), 'время освобождения известно и для незаписанного хода');
  a.requestId = 1; // запрос записан — он уже в базе, повторно не считается
  assert.equal(inflightTurns(USER), 0);
  release(a);
  bindRequest(a, null);
  assert.equal(b.busy, false);
  assert.equal(usageOf(USER, Date.now(), { inflight: 2 }).hour.requests, 2);
  db.setUserLimits(USER, null);
});

test('costWatch: стоимость хода по накопленной стоимости сессии, возобновлённая сессия и движок без стоимости не проверяются', async () => {
  const { costWatch } = await import('../src/appLimits.mjs');
  const USER = 80;
  db.upsertUser({ user_id: USER, username: 'c', first_name: 'C', level: 'app', added_by: 1 });
  assert.equal(costWatch(USER), null, 'нет лимита денег — проверять нечего');
  db.setUserLimits(USER, { costPerDayUsd: 1 });
  const session = db.startSession('s-cost', USER, USER, 'default', home, 'claude');
  db.finishRequest(db.startRequest(session, 'q'), { stopReason: 'end_turn', answer: 'a', usage: { total: 10, cost: 0.6 } });
  const watch = costWatch(USER);
  assert.equal(watch({ cost: { amount: 0.3 } }, { costSoFar: 0 }), false, '0.6 + 0.3 < 1');
  assert.equal(watch({ cost: { amount: 0.5 } }, { costSoFar: 0 }), true, '0.6 + 0.5 ≥ 1');
  assert.equal(watch({ cost: { amount: 0.5 } }, { costSoFar: 0.3 }), false, 'ход стоил 0.2 — стоимость сессии до хода вычитается');
  assert.equal(watch({ cost: { amount: 9 } }, { costSoFar: 0, costBaseUnknown: true }), false, 'возобновлённая сессия: база неизвестна');
  assert.equal(watch({ used: 100 }, { costSoFar: 0 }), false, 'движок не прислал стоимость');
  assert.equal(watch({ cost: { amount: 9 } }, null), false);
  db.setUserLimits(USER, null);
});

test('turnStream: бюджет исчерпан по ходу работы — агент отменяется, budgetStopped выставляется один раз', async () => {
  let cancelled = 0;
  const st = { userId: 1, to: 1, busy: true, turnId: Symbol('t'), agent: { closed: false, cancel: () => cancelled++, close() {} } };
  const stream = createTurnStream({
    st, to: 1, clean: (s) => s, engine: { cleanText: (s) => s }, lang: 'ru', startedAt: Date.now(), getRequestId: () => null,
    budgetCheck: (u) => (u.cost?.amount ?? 0) >= 2,
  });
  try {
    stream.onUpdate({ sessionUpdate: 'usage_update', cost: { amount: 1 } });
    assert.equal(stream.budgetStopped, false);
    stream.onUpdate({ sessionUpdate: 'usage_update', cost: { amount: 2.5 } });
    stream.onUpdate({ sessionUpdate: 'usage_update', cost: { amount: 3 } });
    assert.equal(stream.budgetStopped, true);
    assert.equal(cancelled, 1, 'отмена одна, сколько бы событий ни пришло');
    assert.equal(stream.timedOut, false);
  } finally {
    stream.stop();
    if (st.stopTimer) clearTimeout(st.stopTimer);
  }
});
