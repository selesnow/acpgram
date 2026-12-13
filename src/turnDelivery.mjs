import { placeAsks } from './asks.mjs';
import { uiOf } from './appMask.mjs';
import { db, dbg, isAppUser, log, say } from './ctx.mjs';
import { FILE_PLACEHOLDER, attachFiles, outboxDir } from './files.mjs';
import { offerGitActions } from './gitUi.mjs';
import { errText, t } from './i18n.mjs';
import { errorRootOf, markReplyKeyboard, needReplyKeyboard, replyKeyboardOpts, topicProject, topicsOn, userPath } from './state.mjs';
import { mediaIdsOf, sendFile, sendRich } from './telegram.mjs';
import { renameTopic, titleFromRequest, topicName } from './topics.mjs';
import { offerAgentTopics } from './topicsUi.mjs';
import { finalExtras, finalMessages, replyKeyboard } from './ui.mjs';

async function nameTopic(st, title) {
  if (!title) return;
  const name = topicName(topicProject(st.userId, st.project), title);
  try {
    await renameTopic(st.chatId, st.topic, name);
    db.saveTopic(st.userId, st.topic, { name, named: true });
    log('тема названа', st.userId, st.topic, name);
  } catch (e) {
    log('название темы:', e.message);
  }
}

async function sendLooseFiles(st, files, lang) {
  for (const f of files) {
    try {
      await sendFile(st.to, f.buffer ? { buffer: f.buffer, name: f.name, size: f.size } : f.path, { photo: f.photo, size: f.size, retryTransient: true });
      log('файл отправлен пользователю отдельно', st.userId, f.path);
    } catch (e) {
      log('отправка файла:', e.message);
      await say(st.to, t('file.sendFail', lang, { name: f.name, why: t('file.why.error', lang, { msg: errText(e, lang, errorRootOf(st.userId)) }) }));
    }
  }
}

export async function deliverTurn({ st, to, text, dbText, lang, engine, naming, stopReason, error, usage, agent, startedAt, steps, sent, asked, gitted, titled, topical = { topics: [] }, answerText, limited, truncated, requestId }) {
  db.finishRequest(requestId, { stopReason, answer: answerText, error, usage: usage ?? {} });
  if (st.suppress) {
    // ответ прерванного запроса не показываем. Очередь на момент остановки уже очистил stopUser:
    // всё, что в ней сейчас, пришло после остановки и отправляется как обычно
    st.suppress = false;
    return Boolean(st.queued);
  }
  let final = answerText ? sent.text.trim() : sent.paths.length && !limited ? `${t('turn.files', lang)}\n\n${sent.text.trim()}` : t('turn.empty', lang);
  if (stopReason === 'cancelled') final += `\n\n${t('turn.stopped', lang)}`;
  if (truncated) final += `\n\n${t('turn.truncated', lang)}`;
  const placed = limited
    ? { text: final.replace(FILE_PLACEHOLDER, ''), media: {}, extra: [] }
    : attachFiles(final, sent.paths, {
        cwd: agent?.cwd ?? st.project,
        outbox: outboxDir(st.userId),
        failText: (name, reason) => t('file.sendFail', lang, { name, why: t(`file.why.${reason}`, lang) }),
        onSkip: (p, reason) => log(`файл агента не отправлен (${reason}):`, p, '| пользователь', st.userId),
      });
  // подпись входа в подвале ответа — только у движков со своим текстом (authNoteKey); строка «🔑 Вход» в /engine есть у всех,
  // кто объявил authStatus
  const auth = engine?.authNoteKey ? (engine.authStatus?.({ userId: st.userId }) ?? null) : null;
  const extras = limited ? '' : finalExtras({ steps, elapsedMs: Date.now() - startedAt, project: isAppUser(st.userId) ? null : userPath(st.userId, st.project, lang), engine: engine.short, auth, authKey: engine.authNoteKey, usage, lang, ui: uiOf(st.userId) });
  const loose = [];
  const hasAsks = !limited && asked.asks.length > 0;
  const body = placeAsks(st, placed.text, limited ? [] : asked.asks);
  const parts = finalMessages(body, extras);
  const kbMarkup = !hasAsks && needReplyKeyboard(st.userId, st.topic) ? replyKeyboard(lang, replyKeyboardOpts(st.userId)) : undefined;
  let kbAttached = false;
  for (let i = 0; i < parts.length; i++) {
    const msg = parts[i];
    const reply_markup = i === parts.length - 1 ? kbMarkup : undefined;
    dbg(`final u${st.userId} stop=${stopReason}`, msg);
    const left = await sendRich(to, msg, { media: placed.media, ...(reply_markup ? { reply_markup } : {}) })
      .then((res) => {
        if (reply_markup) kbAttached = true;
        return res;
      })
      .catch((e) => {
        log('sendRich:', e.message);
        return mediaIdsOf(msg).map((id) => placed.media[id]).filter(Boolean);
      });
    loose.push(...left);
  }
  if (kbAttached) markReplyKeyboard(st.userId, st.topic);
  const inAnswer = Object.entries(placed.media).filter(([, f]) => !loose.includes(f)).map(([, f]) => f.name ?? f.path);
  if (inAnswer.length) log('файлы в ответе:', inAnswer.join(', '), '| пользователь', st.userId);
  if (loose.length || placed.extra.length) await sendLooseFiles(st, [...loose, ...placed.extra], lang);
  if (!limited && gitted.actions.length) await offerGitActions(st, gitted.actions).catch((e) => log('git: предложение агента:', e.message));
  if (!limited && stopReason !== 'error' && topical.topics.length && topicsOn(st.userId)) await offerAgentTopics(st, topical.topics, lang).catch((e) => log('topics: предложение агента:', e.message));
  if (naming && !limited && stopReason !== 'error') await nameTopic(st, titled.title || titleFromRequest(text || dbText));
  return true;
}
