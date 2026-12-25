// Планировщик подписок: раз в 30 секунд берёт наступившие подписки и запускает их тем же ходом (runTurn), что и обычное
// сообщение, поэтому маскирование секретов, страж, лимиты, бюджет и журнал аудита работают без отдельного кода.
// Время и все зависимости подменяемы: тесты не ждут настоящих часов и не трогают Telegram.
import { formatLocal, nextRun } from './schedule/cron.mjs';
import { occupy, release } from './dialogTurn.mjs';

const MIN = 60_000;
export const TICK_MS = 30_000;
export const BUSY_RETRY_MS = 2 * MIN; // тема занята ходом пользователя
export const SLOT_RETRY_MS = 5 * MIN; // нет места под агента
export const ERROR_RETRY_MS = 10 * MIN; // один повтор после ошибки
export const MAX_BUSY_RETRIES = 15;
export const MAX_SLOT_RETRIES = 3;
export const FAIL_PAUSE = 3; // неудачных запусков подряд до паузы

const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();

/**
 * @typedef {object} SchedulerDeps
 * @property {any} db
 * @property {() => number} now
 * @property {(userId: number) => any} access scheduleAccess
 * @property {(userId: number, chatId: number, threadId: number|null) => any} getState
 * @property {(st: any, reason: string) => void} endAgent
 * @property {(st: any) => void} reserveSlot бросает ошибку с code === 'LIMIT', если места нет
 * @property {(st: any, text: string, opts: any) => Promise<any>} runTurn
 * @property {(st: any, text: string) => Promise<any>} sendHeader бросает ошибку, если сообщение не доставлено
 * @property {(e: any) => boolean} isThreadGone тема удалена пользователем
 * @property {(to: any, text: string) => any} say
 * @property {(userId: number, now: number) => any} limitDenial
 * @property {(denial: any, lang: string, now: number) => string} denialText
 * @property {(userId: number, kind: string, detail: any, requestId?: number|null) => void} audit
 * @property {(key: string, lang: string, vars?: any) => string} t
 * @property {(userId: number) => string} langOf
 * @property {number} adminId
 * @property {() => number} concurrency
 * @property {() => number} dailyMax
 * @property {(...a: any[]) => void} log
 * Закреплённые скрипты (этап 5B), все необязательны — без них подписки работают только через агента:
 * @property {(scheduleId: number) => any} [pinOf] закреплённый скрипт подписки или null
 * @property {(pin: any) => {ok: boolean, reason?: string}} [verifyPin] копия на месте и хеш совпал
 * @property {(s: any, pin: any, o: {st: any, manual: boolean}) => Promise<{status: 'ok'|'error', requestId?: number|null, error?: string}>} [runPinned]
 * @property {(s: any, pin: any, error: string) => {unpinned: boolean}} [notePinFailure] сбой скрипта: счётчик подряд, открепление
 * @property {(s: any, pin: any) => void} [notePinSuccess]
 * @property {(s: any, pin: any) => void} [notePinTamper] копия скрипта изменена: открепить, журнал, администратору
 * @property {(s: any, st: any, header: any) => void} [offerPin] кнопка «Закрепить» на заголовке удачного запуска
 */

/** Куда писать пользователю: в тему подписки или в общий чат. */
export const targetOf = (/** @type {any} */ s) => (s.topic_id ? { chat_id: s.chat_id, message_thread_id: s.topic_id } : s.chat_id);

/** @param {SchedulerDeps} d */
export function createScheduler(d) {
  /** @type {Map<number, {runId: number|null}>} */
  const running = new Map();
  /** @type {ReturnType<typeof setInterval>|null} */
  let timer = null;
  let stopped = false;
  let dailyNoticeAt = -Infinity; // когда администратор последний раз узнал о суточном потолке

  const lang = (/** @type {any} */ s) => d.langOf(s.user_id);
  const notifyAdmin = (/** @type {any} */ s, /** @type {string} */ key, /** @type {any} */ vars) => {
    if (s.user_id === d.adminId) return;
    d.say(d.adminId, d.t(key, d.langOf(d.adminId), { user: s.user_id, ...vars }));
  };

  /** Запись в историю запуска, которого не было (пропуск, лимит, пауза). */
  function record(/** @type {any} */ s, /** @type {string} */ due, /** @type {string} */ status, /** @type {string|null} */ reason) {
    const id = d.db.addScheduleRun(s.id, due, status, reason);
    d.db.finishScheduleRun(id, { status, reason });
    d.db.updateSchedule(s.id, { last_run_at: iso(d.now()), last_status: status });
  }

  /** Подписка на паузу: причина сохраняется, пользователю — сообщение в теме подписки. */
  function pause(/** @type {any} */ s, /** @type {string} */ reason, { silent = false, adminToo = false, text = null } = {}) {
    d.db.updateSchedule(s.id, { status: 'paused', pause_reason: reason, attempt: 0, retry: 0 });
    deferKind.delete(s.id);
    d.audit(s.user_id, 'schedule_paused', { id: s.id, reason });
    d.log('подписка поставлена на паузу', s.id, '| пользователь', s.user_id, '|', reason);
    if (silent) return;
    d.say(targetOf(s), text ?? d.t('sch.pausedNote', lang(s), { title: s.title, reason }));
    if (adminToo) notifyAdmin(s, 'sch.adminPaused', { title: s.title, reason });
  }

  /** Причина последней отсрочки каждой подписки: у «занято» и «нет места» свои лимиты повторов, счётчик — на причину. */
  /** @type {Map<number, string>} */
  const deferKind = new Map();

  /** Отложить запуск и вернуться через delay (attempt растёт). false — повторов больше нет. */
  function defer(/** @type {any} */ s, /** @type {'busy'|'slot'} */ kind, /** @type {number} */ delay, /** @type {number} */ maxAttempts) {
    const attempt = deferKind.get(s.id) === kind ? s.attempt : 0; // сменилась причина — свой счётчик заново
    if (attempt >= maxAttempts) {
      deferKind.delete(s.id);
      return false;
    }
    deferKind.set(s.id, kind);
    d.db.updateSchedule(s.id, { next_run_at: iso(d.now() + delay), attempt: attempt + 1 });
    return true;
  }

  /**
   * Один запуск подписки. manual — «Запустить сейчас»: срок по cron не трогается, повторов и пауз нет.
   * Возвращает {status}: ok | error | skipped | limit | busy | claimed | running | deleted | paused | deferred.
   */
  async function runSchedule(/** @type {any} */ s, { manual = false, scriptOnly = false } = {}) {
    if (running.has(s.id)) return { status: 'running' };
    const now = d.now();
    const due = manual ? iso(now) : s.next_run_at;
    if (!manual) {
      // захват срока одной операцией: пока ход идёт, подписка уже сдвинута на следующий запуск, второй запуск того же срока невозможен
      const next = nextRun(s.cron, s.tz, now);
      if (!d.db.claimSchedule(s.id, s.next_run_at, next === null ? null : iso(next))) return { status: 'claimed' };
    }
    const entry = { runId: /** @type {number|null} */ (null) };
    running.set(s.id, entry);
    try {
      return await execute(s, due, manual, entry, scriptOnly);
    } finally {
      running.delete(s.id);
    }
  }

  async function execute(/** @type {any} */ s, /** @type {string} */ due, /** @type {boolean} */ manual, /** @type {{runId: number|null}} */ entry, scriptOnly = false) {
    const now = d.now();
    const l = lang(s);

    const acc = d.access(s.user_id);
    if (!acc.ok && acc.reason === 'appDown') {
      // app.json временно не прошёл проверку (разработчик правит конфиг): запуск пропускается, подписка остаётся активной —
      // иначе одна опечатка в конфиге молча ставила бы на паузу подписки всех пользователей навсегда
      record(s, due, 'skipped', 'appDown');
      return { status: 'skipped' };
    }
    if (!acc.ok) {
      record(s, due, 'skipped', `access:${acc.reason}`);
      pause(s, `access:${acc.reason}`, { text: d.t('sch.pausedAccess', l, { title: s.title }) });
      return { status: 'paused' };
    }

    const sinceDay = iso(now - 24 * 60 * MIN);
    if (d.db.scheduleRunsSince(sinceDay) >= d.dailyMax()) {
      record(s, due, 'limit', 'daily');
      d.log('подписки: суточный потолок запусков достигнут | подписка', s.id);
      // одно уведомление в сутки, а не на каждую пропущенную подписку
      if (now - dailyNoticeAt >= 24 * 60 * MIN) {
        dailyNoticeAt = now;
        notifyAdmin(s, 'sch.adminDaily', { max: d.dailyMax() });
      }
      return { status: 'limit' };
    }

    const denial = d.limitDenial(s.user_id, now);
    if (denial) {
      record(s, due, 'limit', denial.key);
      d.say(targetOf(s), d.t('sch.limitSkipped', l, { title: s.title, text: d.denialText(denial, l, now) }));
      return { status: 'limit' };
    }

    // закреплённый скрипт (5B): подписка выполняется без модели; сбой или несовпадение хеша — этот же запуск делает агент
    let prompt = s.prompt;
    const pin = d.pinOf?.(s.id) ?? null;
    if (scriptOnly && !pin) return { status: 'nopin' };
    if (pin && d.runPinned && d.verifyPin) {
      const pinned = await runPinnedStep(s, pin, due, manual, entry, scriptOnly);
      if (pinned.done) return pinned.result;
      prompt = `${s.prompt}

[AcpGram] The pinned script failed: ${pinned.error}. Do the task yourself.`;
    }

    const st = d.getState(s.user_id, s.chat_id, s.topic_id);
    if (st.busy) {
      if (manual) return { status: 'busy' };
      if (defer(s, 'busy', BUSY_RETRY_MS, MAX_BUSY_RETRIES)) return { status: 'deferred' };
      record(s, due, 'skipped', 'busy');
      d.db.updateSchedule(s.id, { attempt: 0 });
      return { status: 'skipped' };
    }

    if (!st.agent) {
      try {
        d.reserveSlot(st);
      } catch (e) {
        if (e?.code !== 'LIMIT') throw e;
        if (manual) return { status: 'limit' };
        if (defer(s, 'slot', SLOT_RETRY_MS, MAX_SLOT_RETRIES)) return { status: 'deferred' };
        record(s, due, 'limit', 'slots');
        d.db.updateSchedule(s.id, { attempt: 0 });
        d.say(targetOf(s), d.t('sch.limitSlots', l, { title: s.title }));
        return { status: 'limit' };
      }
    }

    deferKind.delete(s.id);
    // каждый запуск — новая сессия: контекст не разрастается, а уточнения пользователя продолжат сессию именно этого запуска.
    // Без своей темы (темы выключены или подписка в общем чате) запуск идёт в общем диалоге пользователя: его сессию
    // запоминаем и возвращаем после запуска, иначе каждая подписка обрывала бы текущий разговор
    const shared = !st.topic;
    const keepSession = shared ? (st.agent?.sessionId ?? st.resumeId ?? null) : null;
    if (st.agent) d.endAgent(st, 'schedule');
    else {
      st.resumeId = null;
      if (st.topic) d.db.saveTopic(st.userId, st.topic, { acpSessionId: '' });
    }

    // пока отправляется заголовок, тема считается занятой: сообщение пользователя в эти мгновения встанет в очередь
    // и уйдёт после запуска, а не начнёт второй ход в том же диалоге (runTurn сам выставляет busy синхронно)
    occupy(st);
    /** @type {any} */
    let header = null;
    try {
      header = await d.sendHeader(st, d.t('sch.runHeader', l, { title: s.title, at: formatLocal(Date.parse(due), s.tz) }));
    } catch (e) {
      release(st);
      if (shared) st.resumeId = keepSession;
      if (d.isThreadGone(e)) {
        // пользователь удалил тему подписки: подписка удаляется вместе с ней
        d.audit(s.user_id, 'schedule_deleted', { id: s.id, reason: 'topic' });
        d.db.deleteSchedule(s.id);
        d.log('тема подписки удалена, подписка удалена', s.id, '| пользователь', s.user_id);
        d.say(s.chat_id, d.t('sch.topicGone', l, { title: s.title }));
        return { status: 'deleted' };
      }
      d.log('подписки: заголовок запуска не доставлен:', e?.message);
    }

    entry.runId = d.db.addScheduleRun(s.id, due, 'running', null);
    d.audit(s.user_id, 'schedule_run', { id: s.id, manual });
    /** @type {any} */
    let result = null;
    // между снятием busy и runTurn нет await: runTurn выставляет busy синхронно, до первого ожидания
    release(st);
    try {
      await d.runTurn(st, prompt, { scheduled: { onDone: (/** @type {any} */ r) => (result = r) } });
    } catch (e) {
      result = { stopReason: 'error', error: e?.message ?? String(e) };
    } finally {
      // общий диалог: сессия запуска закрывается, следующее сообщение пользователя продолжит его прежний разговор
      if (shared && !st.busy) {
        if (st.agent) d.endAgent(st, 'schedule');
        st.resumeId = keepSession;
      }
    }
    if (stopped) return { status: 'error' }; // бот останавливается: запись о запуске внесёт shutdown()
    const out = finish(s, entry.runId, result, manual);
    if (out.status === 'ok' && header && !d.pinOf?.(s.id)) d.offerPin?.(s, st, header);
    return out;
  }

  /**
   * Запуск закреплённого скрипта. done — запуск завершён (успех, либо «только скрипт» с ошибкой), иначе подписку выполнит агент,
   * error — что сказать ему о сбое. Сбои считаются подряд: два — и скрипт откреплён (E5).
   * @returns {Promise<{done: true, result: any} | {done: false, error: string}>}
   */
  async function runPinnedStep(/** @type {any} */ s, /** @type {any} */ pin, /** @type {string} */ due, /** @type {boolean} */ manual, /** @type {{runId: number|null}} */ entry, /** @type {boolean} */ scriptOnly) {
    const l = lang(s);
    const st = d.getState(s.user_id, s.chat_id, s.topic_id);
    const check = /** @type {NonNullable<SchedulerDeps['verifyPin']>} */ (d.verifyPin)(pin);
    entry.runId = d.db.addScheduleRun(s.id, due, 'running', null);
    d.audit(s.user_id, 'schedule_run', { id: s.id, manual, pinned: true });
    /** @type {{status: 'ok'|'error', requestId?: number|null, error?: string}} */
    let r;
    if (!check.ok && check.reason === 'hash') {
      // копию в данных бота кто-то изменил: это не сбой скрипта, а событие безопасности — открепляем сразу, без второй попытки
      d.notePinTamper?.(s, pin);
      d.db.finishScheduleRun(entry.runId, { status: 'error', reason: 'pinned: copy changed' });
      return { done: false, error: 'the pinned copy was changed, so it was not run' };
    }
    if (!check.ok) r = { status: 'error', error: `script copy ${check.reason ?? 'invalid'}` };
    else {
      try {
        await d.sendHeader(st, d.t('sch.runHeader', l, { title: s.title, at: formatLocal(Date.parse(due), s.tz) }));
      } catch (e) {
        if (d.isThreadGone(e)) {
          d.audit(s.user_id, 'schedule_deleted', { id: s.id, reason: 'topic' });
          d.db.deleteSchedule(s.id);
          d.say(s.chat_id, d.t('sch.topicGone', l, { title: s.title }));
          return { done: true, result: { status: 'deleted' } };
        }
        d.log('подписки: заголовок запуска не доставлен:', e?.message);
      }
      try {
        r = await /** @type {NonNullable<SchedulerDeps['runPinned']>} */ (d.runPinned)(s, pin, { st, manual });
      } catch (e) {
        r = { status: 'error', error: /** @type {any} */ (e)?.message ?? String(e) };
      }
    }
    if (stopped) return { done: true, result: { status: 'error' } };
    if (r.status === 'ok') {
      d.notePinSuccess?.(s, pin);
      return { done: true, result: finish(s, entry.runId, { stopReason: 'end_turn', requestId: r.requestId ?? null }, manual) };
    }
    const error = String(r.error ?? 'error').slice(0, 500);
    d.db.finishScheduleRun(entry.runId, { status: 'error', reason: `pinned: ${error}`.slice(0, 300) });
    const note = d.notePinFailure?.(s, pin, error) ?? { unpinned: false };
    if (note.unpinned) d.say(targetOf(s), d.t('sch.pin.autoUnpinned', l, { title: s.title }), { reply_markup: { inline_keyboard: [[{ text: d.t('sch.btn.pin', l), callback_data: `sch:pin:${s.id}` }]] } });
    if (scriptOnly) {
      d.say(targetOf(s), d.t('sch.pin.testFail', l, { error }));
      return { done: true, result: { status: 'error', reason: error } };
    }
    return { done: false, error };
  }

  /** Итог запуска: история, счётчики неудач, повтор и пауза. */
  function finish(/** @type {any} */ s, /** @type {number|null} */ runId, /** @type {any} */ r, /** @type {boolean} */ manual) {
    const out = classify(r);
    d.db.finishScheduleRun(runId, { status: out.status, reason: out.reason, requestId: r?.requestId ?? null });
    const fresh = d.db.getSchedule(s.id);
    if (!fresh) return { status: out.status };
    const stamp = { last_run_at: iso(d.now()), last_status: out.status };
    if (out.status === 'ok' || out.status === 'skipped') {
      d.db.updateSchedule(s.id, { ...stamp, ...(manual ? {} : { fail_count: out.status === 'ok' ? 0 : fresh.fail_count, attempt: 0, retry: 0 }) });
      return { status: out.status };
    }
    if (out.status === 'limit') {
      d.db.updateSchedule(s.id, { ...stamp, attempt: 0, ...(manual ? {} : { retry: 0 }) });
      return { status: 'limit' };
    }
    // ошибка
    if (manual) {
      d.db.updateSchedule(s.id, stamp);
      return { status: 'error', reason: out.reason };
    }
    const fails = fresh.fail_count + 1;
    if (fails >= FAIL_PAUSE) {
      d.db.updateSchedule(s.id, { ...stamp, fail_count: fails, retry: 0 });
      pause(fresh, `failures: ${out.reason}`, { adminToo: true, text: d.t('sch.pausedFailures', lang(s), { title: s.title, n: fails, reason: out.reason }) });
      return { status: 'error', reason: out.reason };
    }
    // один повтор после ошибки (флаг retry — отдельно от отсрочек «занято»/«нет места»). Повтор не позже следующего
    // запуска по расписанию: при частом cron он сам и будет повтором, срок не перескакивается
    if (!s.retry) {
      const retryAt = d.now() + ERROR_RETRY_MS;
      const planned = fresh.next_run_at ? Date.parse(fresh.next_run_at) : Infinity;
      d.db.updateSchedule(s.id, { ...stamp, fail_count: fails, next_run_at: iso(Math.min(retryAt, planned)), attempt: 0, retry: 1 });
    } else {
      d.db.updateSchedule(s.id, { ...stamp, fail_count: fails, attempt: 0, retry: 0 });
    }
    return { status: 'error', reason: out.reason };
  }

  function classify(/** @type {any} */ r) {
    if (!r) return { status: 'error', reason: 'no result' };
    if (r.denied) return { status: 'limit', reason: 'limit' };
    // остановка посреди хода самим ботом: бюджет — это лимит, превышение turnMinutes — неудачный запуск (повтор, пауза)
    if (r.budgetStopped) return { status: 'limit', reason: 'costPerDayUsd' };
    if (r.timedOut) return { status: 'error', reason: 'timeout' };
    if (r.stopReason === 'cancelled') return { status: 'skipped', reason: 'stopped' };
    if (r.limited) return { status: 'error', reason: String(r.error ?? 'limited').slice(0, 300) };
    if (r.error || r.stopReason === 'error') return { status: 'error', reason: String(r.error ?? 'error').slice(0, 300) };
    return { status: 'ok', reason: null };
  }

  /** Один проход: запускает наступившие подписки, пока есть свободные места под одновременные запуски. */
  async function tick() {
    if (stopped) return [];
    const due = d.db.dueSchedules(iso(d.now()), 100);
    const jobs = [];
    for (const s of due) {
      if (running.size >= d.concurrency()) break;
      if (running.has(s.id)) continue;
      jobs.push(runSchedule(s).catch((e) => d.log('подписки: запуск', s.id, e?.message)));
    }
    return Promise.all(jobs);
  }

  /**
   * При старте: подписки пользователей без доступа — на паузу; пояс из app.json изменился — пересчёт; пропущенные
   * запуски: свежие догоняются одним запуском, старше catchUpHours — отметка «пропущен» в истории.
   */
  function recover() {
    const now = d.now();
    for (const s of d.db.allSchedules()) {
      if (s.status !== 'active') continue;
      const acc = d.access(s.user_id);
      if (!acc.ok && acc.reason === 'appDown') continue; // конфиг приложения временно сломан — решит запуск (пропуск, не пауза)
      if (!acc.ok) {
        pause(s, `access:${acc.reason}`, { silent: true });
        continue;
      }
      if (!acc.personal && acc.tz !== s.tz) { // личный пояс подписки решает владелец (/profile), перезапуск его не меняет
        const next = nextRun(s.cron, acc.tz, now);
        d.db.updateSchedule(s.id, { tz: acc.tz, next_run_at: next === null ? null : iso(next), attempt: 0 });
        continue;
      }
      if (!s.next_run_at) {
        const next = nextRun(s.cron, s.tz, now);
        d.db.updateSchedule(s.id, { next_run_at: next === null ? null : iso(next) });
        continue;
      }
      const late = now - Date.parse(s.next_run_at);
      if (late > 0 && late > acc.catchUpHours * 60 * MIN) {
        record(s, s.next_run_at, 'missed', 'stopped');
        const next = nextRun(s.cron, s.tz, now);
        d.db.updateSchedule(s.id, { next_run_at: next === null ? null : iso(next), attempt: 0 });
      }
    }
  }

  function start() {
    stopped = false;
    recover();
    if (timer) clearInterval(timer);
    timer = setInterval(() => void tick().catch((e) => d.log('подписки:', e?.message)), TICK_MS);
    timer.unref?.();
    void tick().catch((e) => d.log('подписки:', e?.message));
  }

  /** Остановка бота: идущие запуски помечаются «перезапуск» и повторятся после старта (если не старше catchUpHours). */
  function shutdown() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    for (const [id, entry] of running) {
      d.db.finishScheduleRun(entry.runId, { status: 'error', reason: 'restart' });
      // прерванный запуск повторится после старта как повтор после ошибки: если и он не удастся, второго повтора не будет
      d.db.updateSchedule(id, { last_run_at: iso(d.now()), last_status: 'error', next_run_at: iso(d.now()), attempt: 0, retry: 1 });
    }
    running.clear();
  }

  return {
    start,
    tick,
    recover,
    shutdown,
    runSchedule,
    isRunning: (/** @type {number} */ id) => running.has(id),
    /** «Запустить сейчас». */
    runNow: (/** @type {number} */ id, { scriptOnly = false } = {}) => {
      const s = d.db.getSchedule(id);
      return s ? runSchedule(s, { manual: true, scriptOnly }) : Promise.resolve({ status: 'deleted' });
    },
    pause: (/** @type {number} */ id, reason = 'user') => {
      const s = d.db.getSchedule(id);
      if (s) pause(s, reason, { silent: true });
    },
    /** Возобновление: следующий запуск пересчитывается от текущего момента, счётчик неудач сбрасывается. */
    resume: (/** @type {number} */ id) => {
      const s = d.db.getSchedule(id);
      if (!s) return false;
      const next = nextRun(s.cron, s.tz, d.now());
      d.db.updateSchedule(id, { status: 'active', pause_reason: null, fail_count: 0, attempt: 0, retry: 0, next_run_at: next === null ? null : iso(next) });
      return true;
    },
  };
}
