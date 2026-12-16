// «Позвать человека»: /support и кнопка в /start. Пользователь приложения описывает, что нужно (или отправляет без описания),
// разработчикам уходит карточка и файл Markdown с последними обменами диалога (feedback.escalate → feedback.chat → администратор).
// Одностороннее: ответ разработчик пишет пользователю сам. Кнопки sp:*: go — начать; send — отправить без описания; x — отмена.
import { audit } from './appAudit.mjs';
import { appConfig } from './app/config.mjs';
import { auditMarkdown } from './auditUi.mjs';
import { ADMIN_ID, db, isAppUser, langOf, log, say } from './ctx.mjs';
import { deliver, personLine, stamp } from './feedbackUi.mjs';
import { t } from './i18n.mjs';
import { clearPendingInput, isPendingExpired, setPendingInput } from './pendingInput.mjs';
import { secretMasker } from './secretMask.mjs';
import { escHtml, sendBuffer } from './telegram.mjs';
import { cbCtx } from './uiActions.mjs';

export const SUPPORT_COOLDOWN_MS = 10 * 60_000;
export const SUPPORT_EXCHANGES = 5;
const MAX_DESCRIPTION = 1000;

const adminLang = () => langOf(ADMIN_ID);
const clip = (s, n) => {
  const chars = [...String(s ?? '').trim()];
  return chars.length > n ? `${chars.slice(0, n - 1).join('')}…` : chars.join('');
};

/** Сколько минут осталось до следующего обращения (0 — можно). */
export function cooldownLeft(userId, now = Date.now()) {
  const last = db.lastEscalationAt(userId);
  if (!last) return 0;
  const left = Date.parse(last) + SUPPORT_COOLDOWN_MS - now;
  return left > 0 ? Math.ceil(left / 60_000) : 0;
}

/** Запросы текущего диалога (сессии), последние SUPPORT_EXCHANGES. Нет сессии — последний запрос пользователя и его сессия. */
export function recentRequestIds(st) {
  const acp = st.agent?.sessionId ?? (st.topic ? db.getTopic(st.userId, st.topic)?.acp_session_id : null) ?? null;
  let ids = acp ? db.requestIdsOfSession(st.userId, acp) : [];
  if (!ids.length) {
    const last = db.userRequests(st.userId, 1)[0];
    ids = last ? db.sessionRequestIds(last.id) : [];
  }
  return ids.slice(-SUPPORT_EXCHANGES);
}

/** Файл Markdown с последними обменами: шаги в кратком виде (без вывода команд), секреты скрыты. */
export function exchangesMarkdown(st, ids) {
  const items = ids
    .map((id) => ({ req: db.requestRow(id), tools: db.requestTools(id).map((x) => ({ ...x, output: null })), perms: [], events: [], rating: db.ratingOf(st.userId, id) }))
    .filter((x) => x.req && x.req.user_id === st.userId);
  const md = auditMarkdown({ name: personLine(st.userId), userId: st.userId, items, lang: adminLang() });
  const m = secretMasker(st.userId);
  return m ? m.mask(md) : md;
}

/** Карточка обращения (HTML). */
export function escalationCard(st, description) {
  const al = adminLang();
  const u = db.getUser(st.userId);
  const name = escHtml(u?.first_name || u?.username || `id ${st.userId}`);
  const nick = u?.username ? ` (@${escHtml(u.username)})` : '';
  const topic = st.topic ? db.getTopic(st.userId, st.topic)?.name : null;
  const m = secretMasker(st.userId);
  const text = description ? clip(m ? m.mask(description) : description, MAX_DESCRIPTION) : t('support.noText', al);
  return [
    t('support.card.head', al, { app: escHtml(appConfig()?.name ?? '—') }),
    t('support.card.user', al, { user: `<a href="tg://user?id=${st.userId}">${name}</a>${nick} · id ${st.userId}` }),
    ...(topic ? [t('support.card.topic', al, { topic: escHtml(topic) })] : []),
    t('support.card.time', al, { at: stamp() }),
    '',
    escHtml(text),
  ].join('\n');
}

/** Отправка обращения. Возвращает false, если сработал лимит по времени. */
export async function sendEscalation(st, description = '') {
  const lang = langOf(st.userId);
  const left = cooldownLeft(st.userId);
  if (left) {
    await say(st.to, t('support.cooldown', lang, { min: left }));
    return false;
  }
  const ids = recentRequestIds(st);
  const sent = await deliver('escalate', escalationCard(st, description), { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  if (!sent.ok) {
    await say(st.to, t('support.fail', lang));
    return false;
  }
  const feedbackId = db.addEscalation(st.userId, ids.at(-1) ?? null, description);
  if (feedbackId && sent.chatId && sent.messageId) db.setFeedbackMessage(feedbackId, sent.chatId, sent.messageId); // ответ разработчика реплаем найдёт карточку
  audit(st.userId, 'escalated', { withText: Boolean(description), exchanges: ids.length }, ids.at(-1) ?? null);
  log('обращение к человеку | пользователь', st.userId, '| обменов', ids.length, sent.fallback ? '| адресат недоступен, ушло администратору' : '');
  if (ids.length) {
    const name = `support-${st.userId}-${new Date().toISOString().slice(0, 10)}.md`;
    await sendBuffer(sent.to, Buffer.from(exchangesMarkdown(st, ids), 'utf8'), name).catch((e) => log('обращение: файл не отправлен:', e.message));
  }
  await say(st.to, t('support.sent', lang));
  return true;
}

/** /support. */
export async function handleSupport(st) {
  const lang = langOf(st.userId);
  if (!isAppUser(st.userId)) return say(st.to, t('cmd.unavailable', lang));
  const left = cooldownLeft(st.userId);
  if (left) return say(st.to, t('support.cooldown', lang, { min: left }));
  setPendingInput(st, 'escalation');
  return say(st.to, t('support.ask', lang), {
    reply_markup: { inline_keyboard: [[{ text: t('support.btn.send', lang), callback_data: 'sp:send' }], [{ text: t('btn.cancel', lang), callback_data: 'sp:x' }]] },
  });
}

/** Кнопки sp:*. */
export async function onSupportCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack } = cbCtx(st, cb);
  const action = (cb.data || '').split(':')[1];
  if (!isAppUser(st.userId)) return ack(t('cmd.unavailable', lang));
  await ack();
  if (action === 'go') return handleSupport(st);
  if (action === 'x') {
    if (st.pendingInput?.kind === 'escalation') clearPendingInput(st);
    return;
  }
  if (action === 'send') {
    if (st.pendingInput?.kind === 'escalation') clearPendingInput(st);
    return sendEscalation(st, '');
  }
}

/** Описание обращения. true — текст принят. */
export async function onSupportInput(st, text, { now = Date.now() } = {}) {
  const wait = st.pendingInput;
  if (wait?.kind !== 'escalation') return false;
  if (isPendingExpired(wait, now)) {
    clearPendingInput(st);
    return false;
  }
  clearPendingInput(st);
  await sendEscalation(st, String(text).trim());
  return true;
}
