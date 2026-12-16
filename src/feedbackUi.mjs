// Оценка ответа 👍 / 👎 пользователем приложения и доставка отзывов разработчикам приложения.
// Кнопки под ответом: fb:+:<id запроса> / fb:-:<id запроса>; fb:s:<id отзыва> — «Пропустить» комментарий; fb:n — пустая отметка.
// Отзывы уходят в app.json → feedback.chat (id чата или @канал); недоступен или не задан — главному администратору.
// 👎 уходит сразу, комментарий (если будет) — следующим сообщением: так отзыв не пропадёт, если комментария не последует.
import { appConfig } from './app/config.mjs';
import { audit } from './appAudit.mjs';
import { ADMIN_ID, db, isAppUser, langOf, log, say, who } from './ctx.mjs';
import { t } from './i18n.mjs';
import { clearPendingInput, isPendingExpired, setPendingInput } from './pendingInput.mjs';
import { secretMasker } from './secretMask.mjs';
import { isSaveTemplateRow, saveTemplateRow, templatesEnabled } from './templatesView.mjs';
import { tg } from './telegram.mjs';
import { cbCtx } from './uiActions.mjs';

export const MAX_QUESTION = 600;
export const MAX_ANSWER = 1500;
export const MAX_COMMENT = 800;

const clip = (s, n) => {
  const chars = [...String(s ?? '').trim()];
  return chars.length > n ? `${chars.slice(0, n - 1).join('')}…` : chars.join('');
};
const adminLang = () => langOf(ADMIN_ID);

/** Адресат из app.json: число (id чата) или «@канал»; пусто — null. */
export function parseTarget(/** @type {string|null|undefined} */ raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  return /^-?\d+$/.test(s) ? Number(s) : s;
}

/**
 * Куда слать: поле feedback.<field> (chat | escalate), запасные — feedback.chat, администратор.
 * @param {'chat'|'escalate'} field @returns {(number|string)[]} список адресатов по убыванию предпочтения
 */
export function targetsFor(field) {
  const fb = appConfig()?.feedback;
  const list = [parseTarget(fb?.[field]), field === 'escalate' ? parseTarget(fb?.chat) : null, ADMIN_ID].filter((x) => x !== null);
  return [...new Set(list.map(String))].map((s) => (/^-?\d+$/.test(s) ? Number(s) : s));
}

/**
 * Отправляет сообщение первому доступному адресату. Не удалось в настроенный чат — идёт дальше по списку (в конце — администратор).
 * @returns {Promise<{ok: boolean, to: number|string|null, chatId?: number|null, messageId: number|null, fallback: boolean}>}
 */
export async function deliver(field, text, extra = {}) {
  const list = targetsFor(field);
  for (const [i, to] of list.entries()) {
    try {
      const msg = await tg('sendMessage', { chat_id: to, text, ...extra });
      return { ok: true, to, chatId: msg?.chat?.id ?? (typeof to === 'number' ? to : null), messageId: msg?.message_id ?? null, fallback: i > 0 };
    } catch (e) {
      log('отзывы: не отправлено в', to, ':', e.message);
    }
  }
  return { ok: false, to: null, chatId: null, messageId: null, fallback: false };
}

/** Строка о человеке: «Имя (@ник, id 5)». */
export function personLine(userId) {
  const u = db.getUser(userId);
  const name = who({ user_id: userId, username: u?.username, first_name: u?.first_name });
  return `${name} (id ${userId})`;
}

/** Время для сообщений разработчикам: UTC. */
export const stamp = (iso = new Date().toISOString()) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;

const maskFor = (userId) => {
  const m = secretMasker(userId);
  return (s) => (m ? m.mask(s) : s);
};

/** Текст отзыва для чата разработчиков. */
export function feedbackText({ userId, rating, comment, requestId }) {
  const al = adminLang();
  const mask = maskFor(userId);
  const req = requestId ? db.requestRow(requestId) : null;
  return [
    t(rating > 0 ? 'fb.msg.up' : 'fb.msg.down', al, { app: appConfig()?.name ?? '—' }),
    t('fb.msg.user', al, { user: personLine(userId) }),
    t('fb.msg.time', al, { at: stamp() }),
    ...(comment ? [t('fb.msg.comment', al, { comment: clip(mask(comment), MAX_COMMENT) })] : []),
    ...(req ? ['', t('fb.msg.question', al), clip(mask(req.user_text), MAX_QUESTION), '', t('fb.msg.answer', al), clip(mask(req.answer ?? req.error ?? ''), MAX_ANSWER)] : []),
  ].join('\n');
}

/** Кнопки оценки под ответом; chosen: 1 | -1 | 0 — какая уже выбрана (повторное нажатие другой кнопки меняет оценку). */
export function ratingMarkup(requestId, chosen = 0, extraRows = []) {
  return {
    inline_keyboard: [
      [
        { text: `${chosen === 1 ? '✅ ' : ''}👍`, callback_data: `fb:+:${requestId}` },
        { text: `${chosen === -1 ? '✅ ' : ''}👎`, callback_data: `fb:-:${requestId}` },
      ],
      ...extraRows,
    ],
  };
}

/** Показывать ли оценку под ответом: пользователь приложения, нормальный ответ, нет других кнопок. */
export const ratingEligible = ({ userId, requestId, stopReason, answerText, limited, hasAsks, replyKeyboard }) =>
  isAppUser(userId) && Boolean(requestId) && Boolean(answerText) && !limited && !hasAsks && !replyKeyboard && stopReason !== 'cancelled' && stopReason !== 'error';

/** Кнопка «Передать разработчику?» после комментария (поток /support, supportUi.mjs). */
const supportRow = (lang) => [[{ text: t('support.btn.offer', lang), callback_data: 'sp:go' }]];

/**
 * Дополнительные ряды под оценкой: «⭐ В мои кнопки» только у 👍 (если шаблоны включены), остальные ряды сохраняются.
 * @param {number} userId @param {number} requestId @param {number} rating
 * @param {{callback_data?: string}[][]} rows ряды сообщения после рядов оценки @param {string} lang
 */
export function extraRowsFor(userId, requestId, rating, rows, lang) {
  const rest = rows.filter((r) => !isSaveTemplateRow(r));
  return rating > 0 && templatesEnabled(userId) ? [...rest, saveTemplateRow(requestId, lang)] : rest;
}

/** Кнопки fb:*. */
export async function onFeedbackCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack } = cbCtx(st, cb);
  const [, action, arg] = (cb.data || '').split(':');
  if (action === 'n') return ack();
  if (!isAppUser(st.userId)) return ack(t('fb.stale', lang));
  if (action === 's') {
    const row = db.getFeedback(Number(arg));
    if (!row || row.user_id !== st.userId) return ack(t('fb.stale', lang));
    if (st.pendingInput?.kind === 'feedbackComment') clearPendingInput(st);
    await ack();
    await tg('editMessageText', { chat_id: cb.message?.chat?.id ?? st.chatId, message_id: cb.message?.message_id, text: t('fb.thanks', lang), reply_markup: { inline_keyboard: supportRow(lang) } }).catch(() => {});
    return;
  }
  if (action !== '+' && action !== '-') return ack();
  const requestId = Number(arg);
  const req = db.requestRow(requestId);
  if (!req || req.user_id !== st.userId) return ack(t('fb.stale', lang));
  const rating = action === '+' ? 1 : -1;
  const { id, changed } = db.setRating(st.userId, requestId, rating);
  await ack(t(rating > 0 ? 'fb.ackUp' : 'fb.ackDown', lang));
  tg('editMessageReplyMarkup', { chat_id: cb.message?.chat?.id ?? st.chatId, message_id: cb.message?.message_id, reply_markup: ratingMarkup(requestId, rating, extraRowsFor(st.userId, requestId, rating, (cb.message?.reply_markup?.inline_keyboard ?? []).slice(1), lang)) }).catch(() => {});
  if (!changed) {
    if (rating > 0 && st.pendingInput?.kind === 'feedbackComment') clearPendingInput(st);
    return;
  }
  audit(st.userId, 'feedback', { rating: rating > 0 ? '+' : '-' }, requestId);
  const sent = await deliver('chat', feedbackText({ userId: st.userId, rating, comment: null, requestId }));
  if (rating > 0) {
    if (st.pendingInput?.kind === 'feedbackComment') clearPendingInput(st);
    return;
  }
  setPendingInput(st, 'feedbackComment', { feedbackId: id, requestId, replyTo: sent.messageId, replyChat: sent.to });
  return say(st.to, t('fb.askComment', lang), { reply_markup: { inline_keyboard: [[{ text: t('fb.btn.skip', lang), callback_data: `fb:s:${id}` }]] } });
}

/** Комментарий к 👎. true — текст принят как комментарий. */
export async function onFeedbackInput(st, text, { now = Date.now() } = {}) {
  const wait = st.pendingInput;
  if (wait?.kind !== 'feedbackComment') return false;
  if (isPendingExpired(wait, now)) {
    clearPendingInput(st);
    return false;
  }
  clearPendingInput(st);
  const lang = langOf(st.userId);
  const comment = String(text).trim();
  if (!comment) return true;
  db.setFeedbackComment(wait.feedbackId, comment);
  const al = adminLang();
  const body = `${t('fb.msg.followUp', al, { user: personLine(st.userId) })}\n${clip(maskFor(st.userId)(comment), MAX_COMMENT)}`;
  const replyOpts = wait.replyTo && wait.replyChat != null ? { reply_parameters: { message_id: wait.replyTo, allow_sending_without_reply: true } } : {};
  const sent = replyOpts.reply_parameters ? await tg('sendMessage', { chat_id: wait.replyChat, text: body, ...replyOpts }).then(() => true).catch(() => false) : false;
  if (!sent) await deliver('chat', body);
  await say(st.to, t('fb.thanksComment', lang), { reply_markup: { inline_keyboard: supportRow(lang) } });
  return true;
}

// ---------- проверка адресатов из app.json ----------

/**
 * Проверяет, что бот может писать в feedback.chat и feedback.escalate (getChat и право на отправку).
 * Не блокирует работу: недоступный адресат заменяется администратором при отправке.
 * @returns {Promise<{field: 'chat'|'escalate', target: string, reason: string}[]>}
 */
export async function checkFeedbackTargets() {
  const fb = appConfig()?.feedback;
  /** @type {{field: 'chat'|'escalate', target: string, reason: string}[]} */
  const problems = [];
  for (const field of /** @type {const} */ (['chat', 'escalate'])) {
    const target = parseTarget(fb?.[field]);
    if (target === null) continue;
    try {
      const chat = await tg('getChat', { chat_id: target });
      if (chat?.type === 'private') continue; // личный чат: писать можно, если человек уже запускал бота
      const me = await tg('getMe');
      const member = await tg('getChatMember', { chat_id: chat?.id ?? target, user_id: me.id });
      const status = member?.status;
      if (status === 'left' || status === 'kicked') throw new Error('not a member');
      if (chat?.type === 'channel' && !(status === 'creator' || (status === 'administrator' && member.can_post_messages !== false))) throw new Error('cannot post');
      if (status === 'restricted' && member.can_send_messages === false) throw new Error('cannot send');
    } catch (e) {
      problems.push({ field, target: String(target), reason: String(e?.message ?? e).slice(0, 120) });
    }
  }
  return problems;
}

/** Строки предупреждений для экрана «Приложение» и уведомления администратору. */
export const problemLines = (problems, lang) => problems.map((p) => t('fb.problem', lang, { field: p.field, target: p.target, reason: p.reason }));

/**
 * Одно уведомление администратору о недоступном адресате (повторно — только если набор проблем изменился).
 * Состояние помнится в settings (feedbackWarn), после исправления сбрасывается.
 */
export async function notifyFeedbackProblems(problems, { database = db, send = (text) => say(ADMIN_ID, text), lang = adminLang() } = {}) {
  const sig = problems.map((p) => `${p.field}:${p.target}`).sort().join('|');
  const seen = database.getSetting('feedbackWarn') ?? '';
  if (sig === seen) return false;
  database.setSetting('feedbackWarn', sig);
  if (!sig) return false;
  await send(`${t('fb.problemTitle', lang)}\n${problemLines(problems, lang).join('\n')}\n\n${t('fb.problemHint', lang)}`);
  log('отзывы: адресат недоступен —', sig);
  return true;
}

/** Проверка + уведомление: при подключении приложения и «Перечитать конфиг». */
export async function verifyFeedbackTargets() {
  if (!appConfig()) return [];
  const problems = await checkFeedbackTargets().catch((e) => (log('отзывы: проверка адресатов:', e.message), []));
  await notifyFeedbackProblems(problems).catch((e) => log('отзывы: уведомление:', e.message));
  return problems;
}
