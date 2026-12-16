import { askChoice, askRecord, ASK_PLACEHOLDER, extractAsks } from './asks.mjs';
import { ADMIN_ID, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { FILE_PLACEHOLDER, extractSendMarks } from './files.mjs';
import { clearStopTimer } from './forceStop.mjs';
import { extractGitMarks } from './gitMarks.mjs';
import { onGrokRequestCallback } from './grokRequests.mjs';
import { t } from './i18n.mjs';
import { onPermissionCallback } from './permission.mjs';
import { dest, tg } from './telegram.mjs';
import { extractTitle, extractTopicMarks } from './topics.mjs';
import { extractScheduleMarks } from './schedule/marks.mjs';
import { scheduleAccess } from './scheduleAccess.mjs';
import { callAgent } from './turnAgent.mjs';
import { guardBegin, guardEnd } from './appGuard.mjs';
import { secretMasker } from './secretMask.mjs';
import { costWatch, denyIfOver, limitsOf } from './appLimits.mjs';
import { audit } from './appAudit.mjs';
import { emailGate } from './profileGate.mjs';
import { lastTurnAt } from './hygieneView.mjs';
import { deliverTurn } from './turnDelivery.mjs';
import { createTurnStream } from './turnStream.mjs';
import { neutralizeTgTags } from './ui.mjs';
import { cbCtx } from './uiActions.mjs';
import { dropPermissions, dropXRequests, engineOf, findState, getState, statesOf } from './state.mjs';

export { onGrokRequestCallback, onPermissionCallback };

/**
 * Ход агента. scheduled — запуск подписки (scheduler.mjs): {onDone(итог)} получает итог хода, а метки расписания в ответе
 * такого запуска игнорируются (подписка не создаёт подписок).
 */
export async function runTurn(st, text, { files = [], quote = null, scheduled = null } = {}) {
  if (denyIfOver(st)) { // лимит пользователя приложения исчерпан: запрос не принимается (синхронно — до st.busy)
    scheduled?.onDone?.({ denied: true });
    return;
  }
  if (!scheduled && emailGate(st, text, { files, quote })) return; // нужен email (profile.emailRequired): запрос подождёт ввода адреса
  const prevTurnAt = lastTurnAt(st); // когда закончился прошлый ход темы (для подсказки гигиены контекста)
  const to = st.to;
  const dbText = files.length ? [text, `📎 ${files.map((f) => f.name).join(', ')}`].filter(Boolean).join('\n') : text;
  const lang = langOf(st.userId);
  const engine = engineOf(st);
  const topicRow = st.topic ? db.getTopic(st.userId, st.topic) : null;
  const naming = Boolean(topicRow && !topicRow.named);
  if (topicRow) db.saveTopic(st.userId, st.topic, { hidden: false });
  const masker = secretMasker(st.userId);
  const clean = masker ? (/** @type {string} */ s) => masker.mask(engine.cleanText(s)) : engine.cleanText;
  st.busy = true;
  st.suppress = false;
  st.lastActive = Date.now();
  st.turnId = Symbol('turn');

  let requestId = null;
  const getRequestId = () => requestId;
  const beginRequest = (sessionId) => (st.requestId = requestId = db.startRequest(sessionId, dbText));
  const startedAt = Date.now();
  const stream = createTurnStream({ st, to, clean: engine.cleanText, engine, lang, startedAt, getRequestId, masker, turnMs: (limitsOf(st.userId).turnMinutes ?? 0) * 60_000, budgetCheck: costWatch(st.userId) });
  st.onUpdate = stream.onUpdate;

  let outcome;
  let shouldDrain;
  // страж проекта приложения: снимок до хода (у остальных пользователей — null, ничего не делается)
  const guard = await guardBegin(st).catch((e) => (log('git-страж:', e.message), null));
  try {
    try {
      outcome = await callAgent({ st, text, files, quote, lang, naming, stream, beginRequest, getRequestId });
    } finally {
      stream.stopTurnTimer(); // ход агента закончен: ожидание стража в очереди git — не превышение turnMinutes
      await guardEnd(st, guard, { request: dbText }).catch((e) => log('git-страж:', e.message));
      stream.stop();
      clearStopTimer(st);
      st.turnId = null;
      st.onUpdate = null;
      dropPermissions(st);
      dropXRequests(st);
      st.requestId = null;
    }

    await stream.waitDraft();

    const titled = extractTitle(neutralizeTgTags(clean(stream.answer)));
    const topical = extractTopicMarks(titled.text);
    // метки расписания вырезаются всегда; предложение подписки — только тому, кому расписание разрешено, и не из запуска подписки
    const scheduleMarks = extractScheduleMarks(topical.text);
    const schedules = !scheduled && !st.group && scheduleAccess(st.userId).ok ? scheduleMarks.marks : [];
    const gitMarks = extractGitMarks(scheduleMarks.text);
    // у пользователя приложения Git закрыт: метки вырезаются из ответа, кнопок отправки и получения нет
    const gitted = isAppUser(st.userId) ? { ...gitMarks, actions: [] } : gitMarks;
    const asked = extractAsks(gitted.text);
    const sent = extractSendMarks(asked.text, { placeholders: true });
    const answerText = sent.text.replace(FILE_PLACEHOLDER, '').replace(ASK_PLACEHOLDER, '').trim();
    shouldDrain = await deliverTurn({ st, to, text, dbText, lang, engine, naming, ...outcome, startedAt, steps: stream.steps, sent, asked, gitted, titled, topical, schedules, answerText, truncated: stream.truncated, requestId, masker, timedOut: stream.timedOut, budgetStopped: stream.budgetStopped, prevTurnAt });
    if (masker?.found.size) noteMasked(st, masker.found, requestId);
    if (stream.timedOut) audit(st.userId, 'turn_timeout', { minutes: limitsOf(st.userId).turnMinutes ?? null }, requestId);
    if (stream.budgetStopped) audit(st.userId, 'budget_denied', { key: 'costPerDayUsd', midTurn: true, limit: limitsOf(st.userId).costPerDayUsd ?? null }, requestId);
    scheduled?.onDone?.({ stopReason: outcome.stopReason, error: masker && outcome.error ? masker.mask(outcome.error) : outcome.error, limited: Boolean(outcome.limited), requestId, timedOut: stream.timedOut, budgetStopped: stream.budgetStopped });
  } finally {
    st.busy = false;
    st.lastActive = Date.now();
  }
  if (!shouldDrain) return;
  return drainQueue(st);
}

/** Секрет попал в вывод агента и скрыт: в журнал бота и администратору — только имена переменных, без значений. */
function noteMasked(st, names, requestId) {
  const list = [...names].join(', ');
  log(`секрет скрыт в ответе (${list}) | пользователь`, st.userId, '| запрос', requestId);
  audit(st.userId, 'secret_masked', { names: [...names] }, requestId);
  if (st.userId === ADMIN_ID) return;
  say(ADMIN_ID, t('secret.masked', langOf(ADMIN_ID), { user: st.userId, names: list }));
}

const settleNotice = (chatId, messageId, text) =>
  tg('editMessageText', { chat_id: chatId, message_id: messageId, text, reply_markup: { inline_keyboard: [] } }).catch(() => {});

/** Тексты итоговых состояний уведомления очереди. */
const QUEUE_SETTLED = Object.freeze({ replaced: 'queue.replaced', cancelled: 'queue.cancelled', sending: 'queue.sending' });

/**
 * Переводит уведомление очереди в итоговое состояние и убирает с него кнопки. Уведомление могло ещё отправляться,
 * когда сообщение уже заменили, отменили или отправили агенту: дожидаемся его message_id и всё равно редактируем,
 * иначе кнопки «Остановить и отправить это» / «Не отправлять» остаются в чате навсегда.
 */
function settleQueueItem(st, item, status) {
  if (!item) return Promise.resolve();
  if (item.settled === status) return item.settling ?? Promise.resolve();
  if (item.settled && item.settled !== 'queued') return item.settling ?? Promise.resolve();
  item.settled = status;
  const text = t(QUEUE_SETTLED[status], langOf(st.userId));
  if (item.messageId != null) {
    item.settling = settleNotice(st.chatId, item.messageId, text);
    return item.settling;
  }
  if (!item.notice) return Promise.resolve();
  item.settling = Promise.resolve(item.notice).then((messageId) => {
    item.messageId = messageId ?? null;
    if (messageId == null || item.settled !== status) return undefined;
    return settleNotice(st.chatId, messageId, text);
  });
  return item.settling;
}

export async function enqueue(st, text, { quote = null } = {}) {
  if (denyIfOver(st)) return;
  const lang = langOf(st.userId);
  const prev = st.queued;
  const item = { text, quote, messageId: null, settled: 'queued', notice: null, settling: null };
  // прежнее уведомление (если оно ещё отправляется) сначала получает статус «заменено», потом шлём новое
  const prevSettled = prev ? settleQueueItem(st, prev, 'replaced') : Promise.resolve();
  st.queued = item;
  item.notice = prevSettled
    .then(() =>
      tg('sendMessage', {
        ...dest(st.to),
        text: t('queue.added', lang),
        reply_markup: { inline_keyboard: [[{ text: t('queue.stopSend', lang), callback_data: 'q:s' }], [{ text: t('queue.cancel', lang), callback_data: 'q:x' }]] },
      }),
    )
    .then((msg) => {
      item.messageId = msg?.message_id ?? null;
      return item.messageId;
    })
    .catch((e) => {
      log('очередь:', e.message);
      return null;
    });
  await item.notice;
  if (!st.busy && st.queued === item) return drainQueue(st);
}

export function dropQueue(st) {
  const q = st.queued;
  if (!q) return false;
  st.queued = null;
  void settleQueueItem(st, q, 'cancelled');
  return true;
}

export async function drainQueue(st) {
  const q = st.queued;
  if (!q || st.busy) return;
  st.queued = null;
  void settleQueueItem(st, q, 'sending');
  return runTurn(st, q.text, { quote: q.quote });
}

export async function onQueueCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack } = cbCtx(st, cb);
  const item = st.queued;
  if (!item || item.messageId !== cb.message?.message_id) return ack(t('queue.stale', lang));
  await ack();
  if (st.queued !== item) return; // за время ответа Telegram сообщение уже заменили или отправили
  if (cb.data === 'q:x') return void dropQueue(st);
  if (!st.busy) return drainQueue(st);
  st.agent?.cancel();
  dropPermissions(st);
  dropXRequests(st);
}

function resolveAsk(st, data) {
  const text = askChoice(st, data);
  if (text) return { st, text, restored: false };
  const record = askRecord(data);
  if (!record || (record.userId != null && record.userId !== st.userId)) return null;
  const saved = record.options[record.index] ?? null;
  if (!saved) return null;
  const inState = statesOf(st.userId).find((state) => askChoice(state, data));
  if (inState) return { st: inState, text: saved, restored: true };
  const target = (record.topic && findState(st.userId, record.topic)) ||
    getState(st.userId, record.chatId ?? st.chatId, record.topic ?? null);
  return { st: target, text: saved, restored: true };
}

export async function onAskCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack } = cbCtx(st, cb);
  const found = resolveAsk(st, cb.data);
  if (!found) {
    log('кнопка устарела', st.userId, cb.data);
    return ack(t('ask.stale', lang));
  }
  if (found.restored) log('кнопка восстановлена по сохранённому id', st.userId, '| диалог', found.st.topic);
  await ack();
  await say(found.st.to, t('ask.chosen', lang, { text: found.text }));
  log('кнопка ответа агенту', found.st.userId, JSON.stringify(found.text));
  return found.st.busy ? enqueue(found.st, found.text) : runTurn(found.st, found.text);
}
