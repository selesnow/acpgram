import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { openDb } from '../src/db.mjs';
import { BUSY_RETRY_MS, ERROR_RETRY_MS, FAIL_PAUSE, SLOT_RETRY_MS, createScheduler } from '../src/scheduler.mjs';
import { release } from '../src/dialogTurn.mjs';

const dir = mkdtempSync(join(tmpdir(), 'acp-scheduler-'));
let n = 0;
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const T0 = Date.parse('2026-12-15T09:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const ACCESS = { ok: true, kind: 'app', tz: 'UTC', maxPerUser: 5, minIntervalMinutes: 60, catchUpHours: 12 };

/** Планировщик на настоящей базе и фальшивых зависимостях: время задаёт тест. */
function setup(over = {}) {
  const db = openDb(join(dir, `db${++n}.db`));
  const ctl = { now: T0 + 5_000, access: ACCESS, denial: null, slotError: false, headerError: null, outcome: { stopReason: 'end_turn', requestId: 5 }, concurrency: 2, dailyMax: 200 };
  const log = { turns: [], said: [], headers: [], audits: [], ended: [] };
  const states = new Map();
  const stateOf = (userId, chatId, topic) => {
    const key = `${userId}:${topic}`;
    if (!states.has(key)) states.set(key, { userId, chatId, topic, busy: false, agent: null, resumeId: 'old-session' });
    return states.get(key);
  };
  const deps = {
    db,
    now: () => ctl.now,
    access: () => ctl.access,
    getState: stateOf,
    endAgent: (st, reason) => { log.ended.push(reason); st.agent = null; st.resumeId = null; },
    reserveSlot: () => { if (ctl.slotError) throw Object.assign(new Error('no slots'), { code: 'LIMIT' }); },
    runTurn: async (st, text, opts) => {
      log.turns.push({ text, topic: st.topic, resumeId: st.resumeId });
      if (ctl.hold) await ctl.hold;
      const out = typeof ctl.outcome === 'function' ? ctl.outcome() : ctl.outcome;
      opts.scheduled.onDone(out);
    },
    sendHeader: async (_st, text) => {
      if (ctl.headerError) throw ctl.headerError;
      log.headers.push(text);
    },
    isThreadGone: (e) => /thread not found/i.test(e?.message ?? ''),
    say: (to, text) => log.said.push({ to, text }),
    limitDenial: () => ctl.denial,
    denialText: () => 'лимит исчерпан',
    audit: (userId, kind, detail) => log.audits.push({ userId, kind, detail }),
    t: (key, _lang, vars) => `${key}${vars ? ` ${JSON.stringify(vars)}` : ''}`,
    langOf: () => 'ru',
    adminId: 1,
    concurrency: () => ctl.concurrency,
    dailyMax: () => ctl.dailyMax,
    log: () => {},
    ...over,
  };
  const sch = createScheduler(deps);
  const add = (extra = {}) => db.createSchedule({ userId: 7, chatId: 7, topicId: 11, title: 'Отчёт', cron: '0 9 * * *', tz: 'UTC', prompt: 'Сделай отчёт', next: iso(T0), ...extra });
  return { db, ctl, log, sch, add, states };
}

test('срок наступил: запуск в теме подписки с новой сессией, следующий срок сдвинут, история и аудит записаны', async () => {
  const { db, log, sch, add } = setup();
  const id = add();
  await sch.tick();
  assert.deepEqual(log.turns, [{ text: 'Сделай отчёт', topic: 11, resumeId: null }]);
  assert.match(log.headers[0], /sch\.runHeader/);
  const row = db.getSchedule(id);
  assert.equal(row.next_run_at, '2026-12-16T09:00:00.000Z');
  assert.equal(row.last_status, 'ok');
  assert.equal(row.fail_count, 0);
  const [run] = db.scheduleRuns(id);
  assert.deepEqual([run.status, run.request_id, run.due_at], ['ok', 5, iso(T0)]);
  assert.deepEqual(log.audits.map((a) => a.kind), ['schedule_run']);
  // повторный проход в тот же момент ничего не запускает
  await sch.tick();
  assert.equal(log.turns.length, 1);
  db.close();
});

test('до срока и для подписки на паузе запуска нет', async () => {
  const { db, ctl, log, sch, add } = setup();
  ctl.now = T0 - 60_000;
  add();
  add({ title: 'Пауза' });
  db.updateSchedule(2, { status: 'paused' });
  await sch.tick();
  ctl.now = T0 + 1000;
  await sch.tick();
  assert.equal(log.turns.length, 1);
  assert.equal(log.turns[0].text, 'Сделай отчёт');
  db.close();
});

test('двойной запуск одного срока невозможен: второй планировщик получает «захвачено»', async () => {
  const { db, log, sch, add } = setup();
  const id = add();
  const stale = db.getSchedule(id);
  await sch.runSchedule(stale);
  const again = await sch.runSchedule(stale); // та же строка со старым next_run_at
  assert.equal(again.status, 'claimed');
  assert.equal(log.turns.length, 1);
  db.close();
});

test('SCHEDULE_CONCURRENCY: лишние подписки ждут следующего прохода', async () => {
  const { db, ctl, log, sch, add } = setup();
  let release;
  ctl.hold = new Promise((r) => (release = r));
  ctl.concurrency = 2;
  for (const title of ['A', 'B', 'C']) add({ title, topicId: 20 + title.charCodeAt(0) });
  const first = sch.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(log.turns.length, 2); // третья ждёт
  release();
  await first;
  ctl.hold = null;
  await sch.tick();
  assert.equal(log.turns.length, 3);
  db.close();
});

test('тема занята ходом пользователя: повтор через 2 минуты, потом запуск', async () => {
  const { db, ctl, log, sch, add, states } = setup();
  const id = add();
  const st = { userId: 7, chatId: 7, topic: 11, busy: true, agent: null, resumeId: null };
  states.set('7:11', st);
  await sch.tick();
  assert.equal(log.turns.length, 0);
  const row = db.getSchedule(id);
  assert.equal(row.next_run_at, iso(ctl.now + BUSY_RETRY_MS));
  assert.equal(row.attempt, 1);
  release(st);
  ctl.now += BUSY_RETRY_MS + 1000;
  await sch.tick();
  assert.equal(log.turns.length, 1);
  assert.equal(db.getSchedule(id).attempt, 0);
  db.close();
});

test('нет места под агента: три повтора через 5 минут, затем статус limit и сообщение', async () => {
  const { db, ctl, log, sch, add } = setup();
  const id = add();
  ctl.slotError = true;
  for (let i = 0; i < 3; i++) {
    await sch.tick();
    assert.equal(db.getSchedule(id).attempt, i + 1);
    ctl.now += SLOT_RETRY_MS + 1000;
  }
  await sch.tick();
  assert.equal(log.turns.length, 0);
  const [run] = db.scheduleRuns(id);
  assert.deepEqual([run.status, run.reason], ['limit', 'slots']);
  assert.ok(log.said.some((m) => /sch\.limitSlots/.test(m.text)));
  assert.equal(db.getSchedule(id).attempt, 0);
  db.close();
});

test('исчерпан лимит запросов или бюджет: статус limit без хода, срок перенесён на следующий', async () => {
  const { db, ctl, log, sch, add } = setup();
  const id = add();
  ctl.denial = { key: 'requestsPerDay', used: 10, limit: 10 };
  await sch.tick();
  assert.equal(log.turns.length, 0);
  const [run] = db.scheduleRuns(id);
  assert.deepEqual([run.status, run.reason], ['limit', 'requestsPerDay']);
  assert.equal(db.getSchedule(id).next_run_at, '2026-12-16T09:00:00.000Z');
  assert.ok(log.said.some((m) => /sch\.limitSkipped/.test(m.text) && /лимит исчерпан/.test(m.text)));
  db.close();
});

test('суточный потолок запусков: статус limit, администратору — уведомление', async () => {
  const { db, ctl, log, sch, add } = setup();
  const id = add();
  ctl.dailyMax = 0;
  await sch.tick();
  assert.equal(log.turns.length, 0);
  assert.equal(db.scheduleRuns(id)[0].reason, 'daily');
  assert.ok(log.said.some((m) => m.to === 1 && /sch\.adminDaily/.test(m.text)));
  // вторая подписка за тот же день — без повторного уведомления
  add({ topicId: 12 });
  await sch.tick();
  assert.equal(log.said.filter((m) => m.to === 1 && /sch\.adminDaily/.test(m.text)).length, 1);
  db.close();
});

test('ошибка: один повтор через 10 минут, после трёх неудач подряд — пауза с причиной и уведомлением пользователю и администратору', async () => {
  const { db, ctl, log, sch, add } = setup();
  ctl.outcome = { stopReason: 'error', error: 'агент упал', requestId: 9 };
  const id = add();
  await sch.tick();
  let row = db.getSchedule(id);
  assert.equal(row.fail_count, 1);
  assert.equal(row.retry, 1);
  assert.equal(row.next_run_at, iso(ctl.now + ERROR_RETRY_MS));
  assert.equal(row.status, 'active');

  ctl.now += ERROR_RETRY_MS + 1000; // повтор тоже неудачен: второй повтор не назначается
  await sch.tick();
  row = db.getSchedule(id);
  assert.equal(row.fail_count, 2);
  assert.equal(row.retry, 0);
  assert.equal(row.next_run_at, '2026-12-16T09:00:00.000Z');

  ctl.now = Date.parse('2026-12-16T09:00:05Z');
  await sch.tick();
  row = db.getSchedule(id);
  assert.equal(row.fail_count, FAIL_PAUSE);
  assert.equal(row.status, 'paused');
  assert.match(row.pause_reason, /агент упал/);
  assert.ok(log.said.some((m) => typeof m.to === 'object' && /sch\.pausedFailures/.test(m.text)));
  assert.ok(log.said.some((m) => m.to === 1 && /sch\.adminPaused/.test(m.text)));
  assert.ok(log.audits.some((a) => a.kind === 'schedule_paused'));
  // подписка на паузе больше не запускается
  ctl.now += 10 * 86400_000;
  await sch.tick();
  assert.equal(log.turns.length, 3);
  db.close();
});

test('успешный запуск сбрасывает счётчик неудач', async () => {
  const { db, ctl, sch, add } = setup();
  const id = add();
  ctl.outcome = { stopReason: 'error', error: 'x' };
  await sch.tick();
  assert.equal(db.getSchedule(id).fail_count, 1);
  ctl.outcome = { stopReason: 'end_turn', requestId: 1 };
  ctl.now += ERROR_RETRY_MS + 1000;
  await sch.tick();
  const row = db.getSchedule(id);
  assert.equal(row.fail_count, 0);
  assert.equal(row.last_status, 'ok');
  db.close();
});

test('остановка пользователем (cancelled): запуск помечается skipped и не считается неудачей', async () => {
  const { db, ctl, sch, add } = setup();
  const id = add();
  ctl.outcome = { stopReason: 'cancelled' };
  await sch.tick();
  const row = db.getSchedule(id);
  assert.equal(row.fail_count, 0);
  assert.deepEqual([db.scheduleRuns(id)[0].status, db.scheduleRuns(id)[0].reason], ['skipped', 'stopped']);
  db.close();
});

test('пользователь потерял доступ: запуска нет, подписка на паузе с причиной', async () => {
  const { db, ctl, log, sch, add } = setup();
  const id = add();
  ctl.access = { ok: false, reason: 'inactive' };
  await sch.tick();
  assert.equal(log.turns.length, 0);
  const row = db.getSchedule(id);
  assert.equal(row.status, 'paused');
  assert.equal(row.pause_reason, 'access:inactive');
  assert.equal(db.scheduleRuns(id)[0].status, 'skipped');
  db.close();
});

test('тема подписки удалена пользователем: подписка удаляется вместе с историей', async () => {
  const { db, ctl, log, sch, add } = setup();
  const id = add();
  ctl.headerError = new Error('Bad Request: message thread not found');
  await sch.tick();
  assert.equal(db.getSchedule(id), null);
  assert.equal(log.turns.length, 0);
  assert.ok(log.audits.some((a) => a.kind === 'schedule_deleted' && a.detail.reason === 'topic'));
  assert.ok(log.said.some((m) => m.to === 7 && /sch\.topicGone/.test(m.text)));
  db.close();
});

test('при старте: свежий пропуск догоняется одним запуском, старый — отметка «пропущен» без запуска', async () => {
  const { db, ctl, log, sch, add } = setup();
  const fresh = add({ title: 'Свежая', next: iso(T0 - 3 * 3600_000), topicId: 21 }); // пропущено 3 ч назад
  const old = add({ title: 'Старая', next: iso(T0 - 30 * 3600_000), topicId: 22 }); // пропущено 30 ч назад
  ctl.now = T0;
  sch.recover();
  assert.equal(db.getSchedule(fresh).next_run_at, iso(T0 - 3 * 3600_000)); // ждёт догоняющего запуска
  const missed = db.getSchedule(old);
  assert.equal(missed.last_status, 'missed');
  assert.equal(missed.next_run_at, '2026-12-16T09:00:00.000Z');
  assert.equal(db.scheduleRuns(old)[0].status, 'missed');
  await sch.tick();
  assert.deepEqual(log.turns.map((t) => t.topic), [21]);
  // догоняющий запуск один: дальше — по расписанию
  assert.equal(db.getSchedule(fresh).next_run_at, '2026-12-16T09:00:00.000Z');
  db.close();
});

test('при старте: catchUpHours = 0 — не догонять', async () => {
  const { db, ctl, log, sch, add } = setup();
  ctl.access = { ...ACCESS, catchUpHours: 0 };
  const id = add({ next: iso(T0 - 60_000) });
  ctl.now = T0;
  sch.recover();
  await sch.tick();
  assert.equal(log.turns.length, 0);
  assert.equal(db.getSchedule(id).last_status, 'missed');
  db.close();
});

test('при старте: пояс из app.json изменился — next_run_at пересчитывается', () => {
  const { db, ctl, sch, add } = setup();
  const id = add({ next: iso(T0 + 3600_000) });
  ctl.access = { ...ACCESS, tz: 'Europe/Kyiv' };
  ctl.now = T0;
  sch.recover();
  const row = db.getSchedule(id);
  assert.equal(row.tz, 'Europe/Kyiv');
  assert.equal(row.next_run_at, '2026-12-16T07:00:00.000Z'); // 09:00 по Киеву зимой (UTC+2)
  db.close();
});

test('при старте: у пользователя без доступа подписки встают на паузу тихо', () => {
  const { db, ctl, log, sch, add } = setup();
  const id = add();
  ctl.access = { ok: false, reason: 'inactive' };
  sch.recover();
  assert.equal(db.getSchedule(id).status, 'paused');
  assert.equal(log.said.length, 0);
  db.close();
});

test('app.json временно не прошёл проверку: запуск пропускается, подписка остаётся активной (и при старте)', async () => {
  const { db, ctl, log, sch, add } = setup();
  const id = add();
  ctl.access = { ok: false, reason: 'appDown' };
  sch.recover();
  assert.equal(db.getSchedule(id).status, 'active');
  await sch.tick();
  assert.equal(log.turns.length, 0);
  const row = db.getSchedule(id);
  assert.equal(row.status, 'active');
  assert.equal(row.next_run_at, '2026-12-16T09:00:00.000Z');
  assert.deepEqual([db.scheduleRuns(id)[0].status, db.scheduleRuns(id)[0].reason], ['skipped', 'appDown']);
  assert.equal(log.said.length, 0);
  // конфиг исправлен — следующий срок запускается
  ctl.access = ACCESS;
  ctl.now = Date.parse('2026-12-16T09:00:05Z');
  await sch.tick();
  assert.equal(log.turns.length, 1);
  db.close();
});

test('подписка без своей темы: сессия общего диалога пользователя сохраняется и возвращается после запуска', async () => {
  const { db, log, sch, add, states } = setup();
  add({ topicId: null });
  const st = { userId: 7, chatId: 7, topic: 0, busy: false, agent: { sessionId: 'user-dialog' }, resumeId: null };
  states.set('7:null', st);
  await sch.tick();
  assert.deepEqual(log.turns, [{ text: 'Сделай отчёт', topic: 0, resumeId: null }]); // запуск — в новой сессии
  assert.equal(st.resumeId, 'user-dialog'); // разговор пользователя продолжится
  assert.equal(st.busy, false);
  db.close();
});

test('во время отправки заголовка тема занята: сообщение пользователя не начнёт второй ход', async () => {
  let busyDuringHeader = null;
  const { db, log, sch, add, states } = setup({
    sendHeader: async (st) => {
      busyDuringHeader = st.busy;
    },
  });
  add();
  await sch.tick();
  assert.equal(busyDuringHeader, true);
  assert.equal(states.get('7:11').busy, false);
  assert.equal(log.turns.length, 1);
  db.close();
});

test('отсрочки «занято» и «нет места» считаются раздельно; после отсрочки ошибка всё равно получает повтор', async () => {
  const { db, ctl, log, sch, add, states } = setup();
  const id = add();
  const st = { userId: 7, chatId: 7, topic: 11, busy: true, agent: null, resumeId: null };
  states.set('7:11', st);
  for (let i = 0; i < 5; i++) {
    await sch.tick();
    ctl.now += BUSY_RETRY_MS + 1000;
  }
  assert.equal(db.getSchedule(id).attempt, 5);
  release(st);
  ctl.slotError = true;
  await sch.tick(); // «нет места» — первая отсрочка этой причины, а не сразу отказ
  assert.equal(db.getSchedule(id).attempt, 1);
  assert.equal(log.turns.length, 0);
  ctl.slotError = false;
  ctl.outcome = { stopReason: 'error', error: 'сбой' };
  ctl.now += SLOT_RETRY_MS + 1000;
  await sch.tick();
  const row = db.getSchedule(id);
  assert.equal(log.turns.length, 1);
  assert.deepEqual([row.fail_count, row.retry, row.attempt], [1, 1, 0]);
  assert.equal(row.next_run_at, iso(ctl.now + ERROR_RETRY_MS));
  db.close();
});

test('повтор после ошибки не позже следующего запуска по расписанию', async () => {
  const { db, ctl, sch, add } = setup();
  const id = add({ cron: '*/5 * * * *' });
  ctl.outcome = { stopReason: 'error', error: 'x' };
  await sch.tick();
  assert.equal(db.getSchedule(id).next_run_at, '2026-12-15T09:05:00.000Z');
  db.close();
});

test('остановка ботом посреди хода: бюджет — limit, превышение turnMinutes — ошибка с повтором', async () => {
  const { db, ctl, sch, add } = setup();
  const a = add();
  ctl.outcome = { stopReason: 'cancelled', budgetStopped: true };
  await sch.tick();
  assert.deepEqual([db.scheduleRuns(a)[0].status, db.scheduleRuns(a)[0].reason], ['limit', 'costPerDayUsd']);
  assert.equal(db.getSchedule(a).fail_count, 0);
  const b = add({ topicId: 12 });
  ctl.outcome = { stopReason: 'cancelled', timedOut: true };
  await sch.tick();
  assert.deepEqual([db.scheduleRuns(b)[0].status, db.scheduleRuns(b)[0].reason], ['error', 'timeout']);
  assert.equal(db.getSchedule(b).retry, 1);
  db.close();
});

test('«Запустить сейчас»: срок по расписанию не меняется, занятая тема — busy, ошибка не ставит паузу', async () => {
  const { db, ctl, log, sch, add, states } = setup();
  const id = add({ next: iso(T0 + 3600_000) });
  assert.deepEqual(await sch.runNow(id), { status: 'ok' });
  assert.equal(log.turns.length, 1);
  assert.equal(db.getSchedule(id).next_run_at, iso(T0 + 3600_000));
  assert.equal(db.getSchedule(id).fail_count, 0);

  ctl.outcome = { stopReason: 'error', error: 'x' };
  for (let i = 0; i < 4; i++) await sch.runNow(id);
  assert.equal(db.getSchedule(id).status, 'active');
  assert.equal(db.getSchedule(id).fail_count, 0);

  states.get('7:11').busy = true;
  assert.deepEqual(await sch.runNow(id), { status: 'busy' });
  assert.deepEqual(await sch.runNow(999), { status: 'deleted' });
  db.close();
});

test('остановка бота: идущий запуск помечается error «restart» и повторится после старта', async () => {
  const { db, ctl, sch, add } = setup();
  const id = add();
  ctl.hold = new Promise(() => {});
  const job = sch.tick();
  await new Promise((r) => setImmediate(r));
  assert.equal(sch.isRunning(id), true);
  sch.shutdown();
  const [run] = db.scheduleRuns(id);
  assert.deepEqual([run.status, run.reason], ['error', 'restart']);
  const row = db.getSchedule(id);
  assert.equal(row.next_run_at, iso(ctl.now));
  assert.equal(row.retry, 1);
  assert.equal(sch.isRunning(id), false);
  void job;
  db.close();
});

test('возобновление: срок считается от текущего момента, счётчики сброшены', () => {
  const { db, ctl, sch, add } = setup();
  const id = add();
  db.updateSchedule(id, { status: 'paused', pause_reason: 'failures: x', fail_count: 3 });
  ctl.now = Date.parse('2026-12-20T10:00:00Z');
  assert.equal(sch.resume(id), true);
  const row = db.getSchedule(id);
  assert.deepEqual([row.status, row.pause_reason, row.fail_count], ['active', null, 0]);
  assert.equal(row.next_run_at, '2026-12-21T09:00:00.000Z');
  assert.equal(sch.resume(999), false);
  db.close();
});

// ---------- закреплённые скрипты (этап 5B) ----------

/** Планировщик с закреплённым скриптом: runPinned/verifyPin/notePinFailure — фальшивые, ход агента — обычный. */
function pinSetup({ verify = { ok: true }, pinned = [] } = {}) {
  const calls = { pinned: [], failures: [], offers: [], tamper: [] };
  const state = { pin: { schedule_id: 1, runtime: 'node', entry: 'run.mjs', failures: 0 }, results: pinned };
  const s = setup({
    pinOf: () => state.pin,
    verifyPin: () => verify,
    runPinned: async (sub, _pin, o) => {
      calls.pinned.push({ id: sub.id, manual: o.manual });
      return state.results.shift() ?? { status: 'ok', requestId: 77 };
    },
    notePinFailure: (_sub, _pin, error) => {
      calls.failures.push(error);
      state.pin = { ...state.pin, failures: state.pin.failures + 1 };
      const unpinned = state.pin.failures >= 2;
      if (unpinned) state.pin = null;
      return { unpinned };
    },
    notePinSuccess: () => {},
    notePinTamper: (sub) => {
      calls.tamper.push(sub.id);
      state.pin = null;
    },
    offerPin: (sub) => calls.offers.push(sub.id),
  });
  return { ...s, calls, state };
}

test('закреплённая подписка: выполняется скриптом, агент (runTurn) не запускается, запись запуска ok с requestId', async () => {
  const { db, log, sch, add, calls } = pinSetup();
  const id = add();
  await sch.tick();
  assert.deepEqual(calls.pinned, [{ id, manual: false }]);
  assert.equal(log.turns.length, 0, 'модель не нужна');
  const [run] = db.scheduleRuns(id);
  assert.deepEqual([run.status, run.request_id], ['ok', 77]);
  assert.equal(db.getSchedule(id).last_status, 'ok');
  assert.deepEqual(log.audits.map((a) => a.kind), ['schedule_run']);
  assert.deepEqual(calls.offers, [], 'кнопку «Закрепить» не предлагаем у уже закреплённой');
  db.close();
});

test('сбой скрипта: этот же запуск делает агент, в промпт добавлена ошибка; запись сбоя скрипта и запись запуска агента', async () => {
  const { db, log, sch, add, calls } = pinSetup({ pinned: [{ status: 'error', error: 'exit 1: boom' }] });
  const id = add();
  await sch.tick();
  assert.deepEqual(calls.failures, ['exit 1: boom']);
  assert.equal(log.turns.length, 1);
  assert.match(log.turns[0].text, /^Сделай отчёт\n\n\[AcpGram\] The pinned script failed: exit 1: boom\. Do the task yourself\.$/);
  const statuses = db.scheduleRuns(id).map((r) => r.status).sort();
  assert.deepEqual(statuses, ['error', 'ok']);
  assert.equal(db.getSchedule(id).fail_count, 0, 'подписка в целом выполнена: паузы нет');
  db.close();
});

test('хеш не совпал: событие безопасности — скрипт не запускается, открепление сразу (не сбой), запуск делает агент', async () => {
  const { db, log, sch, add, calls } = pinSetup({ verify: { ok: false, reason: 'hash' } });
  const id = add();
  await sch.tick();
  assert.deepEqual(calls.pinned, []);
  assert.deepEqual(calls.failures, [], 'подмена копии не считается обычным сбоем');
  assert.deepEqual(calls.tamper, [id]);
  assert.equal(log.turns.length, 1);
  assert.match(log.turns[0].text, /pinned copy was changed/);
  db.close();
});

test('копия пропала (не подмена): обычный сбой скрипта, запуск делает агент', async () => {
  const { db, log, sch, add, calls } = pinSetup({ verify: { ok: false, reason: 'missing' } });
  add();
  await sch.tick();
  assert.deepEqual(calls.failures, ['script copy missing']);
  assert.deepEqual(calls.tamper, []);
  assert.equal(log.turns.length, 1);
  db.close();
});

test('два сбоя скрипта подряд: открепление и сообщение пользователю с кнопкой «Закрепить»', async () => {
  const { db, ctl, log, sch, add, calls } = pinSetup({ pinned: [{ status: 'error', error: 'e1' }, { status: 'error', error: 'e2' }] });
  add({ cron: '* * * * *' });
  await sch.tick();
  ctl.now += 61_000;
  db.updateSchedule(1, { next_run_at: iso(ctl.now - 1000) });
  await sch.tick();
  assert.deepEqual(calls.failures, ['e1', 'e2']);
  assert.ok(log.said.some((m) => /sch\.pin\.autoUnpinned/.test(m.text)));
  db.close();
});

test('«Проверить скрипт» (scriptOnly): без агента и без повтора; ошибка — сообщение, без закрепления — nopin', async () => {
  const { db, log, sch, add } = pinSetup({ pinned: [{ status: 'error', error: 'boom' }] });
  const id = add();
  const r = await sch.runNow(id, { scriptOnly: true });
  assert.deepEqual([r.status, r.reason], ['error', 'boom']);
  assert.equal(log.turns.length, 0);
  assert.ok(log.said.some((m) => /sch\.pin\.testFail/.test(m.text)));
  db.close();

  const plain = setup();
  const id2 = plain.add();
  assert.equal((await plain.sch.runNow(id2, { scriptOnly: true })).status, 'nopin');
  assert.equal(plain.log.turns.length, 0);
  plain.db.close();
});

test('успешный запуск агента у незакреплённой подписки: предлагается «Закрепить» на заголовке', async () => {
  const offers = [];
  const { db, sch, add } = setup({
    pinOf: () => null,
    sendHeader: async () => ({ message_id: 9, chat: { id: 7 } }),
    offerPin: (_s, _st, header) => offers.push(header.message_id),
  });
  add();
  await sch.tick();
  assert.deepEqual(offers, [9]);
  db.close();
});
