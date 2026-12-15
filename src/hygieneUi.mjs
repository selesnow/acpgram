// Нажатия мягкой гигиены контекста: hy:<id запроса> — «🆕 Новая тема с этим вопросом» (тот же вопрос уходит агенту первым
// сообщением новой темы), tpo:<id> — «Открыть тему «…»» по метке агента [[topic:]]. Старая тема не трогается.
import { isAppUser, botInfo, db, langOf, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { dropTopicOffer, topicOffer } from './hygieneView.mjs';
import { engineOf, getState, topicProject, topicsOn } from './state.mjs';
import { tg } from './telegram.mjs';
import { createTopic, titleFromRequest, topicLink, topicName } from './topics.mjs';
import { offerAgentTopics } from './topicsUi.mjs';
import { runTurn } from './turn.mjs';
import { cbCtx } from './uiActions.mjs';

/** Вопрос запроса без пометки о вложениях («📎 файл»), которую бот дописывает в базу. */
const questionOf = (text) => String(text ?? '').replace(/\n📎 [^\n]*$/u, '').trim();

/** Убирает из клавиатуры сообщения кнопки, для которых pred(button) истинно (остальные остаются). */
function dropButtons(cb, st, pred) {
  const rows = (cb.message?.reply_markup?.inline_keyboard ?? []).map((r) => r.filter((b) => !pred(b))).filter((r) => r.length);
  return tg('editMessageReplyMarkup', { chat_id: cb.message?.chat?.id ?? st.chatId, message_id: cb.message?.message_id, reply_markup: { inline_keyboard: rows } }).catch(() => {});
}

/** Запросы, для которых тема уже открыта: двойное нажатие вторую тему не создаёт (список ограничен). */
const opened = new Set();

/** Кнопка hy:<id запроса>. */
export async function onHygieneCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack } = cbCtx(st, cb);
  const req = db.requestRow(Number((cb.data || '').slice('hy:'.length)));
  if (!isAppUser(st.userId) || !topicsOn(st.userId) || !req || req.user_id !== st.userId) return ack(t('hy.stale', lang));
  if (opened.has(req.id)) return ack(t('hy.stale', lang));
  opened.add(req.id); // до первого await: гонка двух нажатий вторую тему не создаст
  if (opened.size > 500) opened.delete(opened.values().next().value);
  await ack();
  const question = questionOf(req.user_text);
  const name = topicName(topicProject(st.userId, st.project, lang), titleFromRequest(question));
  let threadId;
  try {
    threadId = await createTopic(st.chatId, name);
    if (!threadId) throw new Error('createForumTopic: нет message_thread_id');
  } catch (e) {
    opened.delete(req.id);
    log('новая тема с вопросом: тема не создана:', e.message, '| пользователь', st.userId);
    return say(st.to, t('topics.agentCreateFail', lang));
  }
  await dropButtons(cb, st, (b) => String(b.callback_data ?? '').startsWith('hy:'));
  db.saveTopic(st.userId, threadId, { name, named: true, project: st.project, engine: engineOf(st).id });
  log('тема создана из подсказки гигиены', threadId, '| пользователь', st.userId);
  const link = topicLink(botInfo.username, threadId);
  await say(st.to, t('hy.opened', lang, { name }), link ? { reply_markup: { inline_keyboard: [[{ text: t('topics.open', lang), url: link }]] } } : {});
  const next = getState(st.userId, st.chatId, threadId);
  return runTurn(next, question);
}

/** Кнопка tpo:<id>: пользователь приложения сам открывает тему, которую предложил агент. */
export async function onTopicOfferCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack } = cbCtx(st, cb);
  const data = cb.data || '';
  const id = data.slice('tpo:'.length);
  const rec = isAppUser(st.userId) && topicsOn(st.userId) ? topicOffer(st.userId, id) : null;
  if (!rec) return ack(t('hy.stale', lang));
  await ack();
  dropTopicOffer(id); // до первого await создания: двойное нажатие вторую тему не создаст
  await dropButtons(cb, st, (b) => b.callback_data === data);
  return offerAgentTopics(st, [rec.title], lang, { direct: true });
}
