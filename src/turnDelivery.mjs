import { basename } from 'node:path';
import { placeAsks } from './asks.mjs';
import { inOtherUserFolder } from './app/config.mjs';
import { audit } from './appAudit.mjs';
import { prescanFiles, prescannedScanner } from './app/fileScan.mjs';
import { uiOf } from './appMask.mjs';
import { appConfig } from './app/config.mjs';
import { ADMIN_ID, db, dbg, isAppUser, langOf, log, say } from './ctx.mjs';
import { FILE_PLACEHOLDER, MAX_FILES_PER_TURN, attachFiles, outboxDir, resolveSendable } from './files.mjs';
import { offerGitActions } from './gitUi.mjs';
import { errText, t } from './i18n.mjs';
import { errorRootOf, markReplyKeyboard, needReplyKeyboard, replyKeyboardOpts, topicProject, topicsOn, userPath } from './state.mjs';
import { mediaIdsOf, sendFile, sendRich } from './telegram.mjs';
import { renameTopic, titleFromRequest, topicName } from './topics.mjs';
import { offerAgentTopics } from './topicsUi.mjs';
import { offerScheduleCards } from './scheduleUi.mjs';
import { answerExtras } from './answerMarkup.mjs';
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

/** Файл с секретом не отправлен: администратору — имена переменных и файла, без значений. */
function noteBlockedFile(st, names, file, requestId) {
  audit(st.userId, 'file_blocked', { file, reason: 'secret', names }, requestId);
  const list = names.join(', ');
  log(`файл с секретом не отправлен (${list}) | пользователь`, st.userId, '|', file);
  if (st.userId !== ADMIN_ID) say(ADMIN_ID, t('secret.fileBlocked', langOf(ADMIN_ID), { user: st.userId, names: list, file }));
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

/** Вид подвала: в группе ход работы скрыт, чтобы не шуметь. */
const uiForTurn = (st) => (st.group ? { ...uiOf(st.userId), showSteps: false } : uiOf(st.userId));

/** Reply-клавиатура под ответом: в группе её нет. */
const replyKeyboardFor = (st, hasAsks, lang) => (!hasAsks && !st.group && needReplyKeyboard(st.userId, st.topic) ? replyKeyboard(lang, replyKeyboardOpts(st.userId)) : undefined);

/** Темы бота: в группе не создаются. */
const topicsAllowed = (st) => !st.group && topicsOn(st.userId);

/**
 * В рабочей группе файлы по желанию разработчика уходят в личный чат автора запроса (app.json → groups.filesInPrivate):
 * из ответа в группе они убираются. Вне группы всё как есть.
 */
function groupFiles(st, limited, placedFull, final) {
  if (!st.group || limited || appConfig()?.groups?.filesInPrivate !== true) return { placed: placedFull, privateFiles: [] };
  return { placed: { text: final.replace(FILE_PLACEHOLDER, ''), media: {}, extra: [] }, privateFiles: [...Object.values(placedFull.media), ...placedFull.extra] };
}

async function sendPrivateFiles(st, files, lang) {
  await sendLooseFiles({ to: st.userId, userId: st.userId }, files, lang);
  await say(st.to, t('group.filesPrivate', lang, { n: files.length }));
}

export async function deliverTurn({ st, to, text, dbText, lang, engine, naming, stopReason, error, usage, agent, startedAt, steps, sent, asked, gitted, titled, topical = { topics: [] }, schedules = [], answerText, limited, truncated, requestId, masker = null, timedOut = false, budgetStopped = false, prevTurnAt = null }) {
  db.finishRequest(requestId, { stopReason, answer: answerText, error: masker && error ? masker.mask(error) : error, usage: usage ?? {} });
  if (st.suppress) {
    // ответ прерванного запроса не показываем. Очередь на момент остановки уже очистил stopUser:
    // всё, что в ней сейчас, пришло после остановки и отправляется как обычно
    st.suppress = false;
    return Boolean(st.queued);
  }
  let final = answerText ? sent.text.trim() : sent.paths.length && !limited ? `${t('turn.files', lang)}\n\n${sent.text.trim()}` : t('turn.empty', lang);
  if (budgetStopped) final += `\n\n${t('limit.turnBudget', lang)}`;
  else if (timedOut) final += `\n\n${t('limit.turnTimeout', lang)}`;
  else if (stopReason === 'cancelled') final += `\n\n${t('turn.stopped', lang)}`;
  if (truncated) final += `\n\n${t('turn.truncated', lang)}`;
  const cwd = agent?.cwd ?? st.project;
  const outbox = outboxDir(st.userId);
  const deny = isAppUser(st.userId) ? (file) => inOtherUserFolder(file, st.userId) : null;
  // проверка файлов на секреты — заранее и в отдельном потоке: распаковка xlsx/zip не должна останавливать бота.
  // При отправке attachFiles сверяет отпечаток: файл, изменённый после проверки, не уходит
  let scan = null;
  if (masker && !limited && sent.paths.length) {
    const files = sent.paths.slice(0, MAX_FILES_PER_TURN).map((p) => resolveSendable(p, { cwd, outbox, deny })).filter((r) => r.ok);
    const results = await prescanFiles(files, masker.entries);
    scan = prescannedScanner(results, (names, f) => noteBlockedFile(st, names, f.name, requestId));
  }
  const placedFull = limited
    ? { text: final.replace(FILE_PLACEHOLDER, ''), media: {}, extra: [] }
    : attachFiles(final, sent.paths, {
        cwd,
        outbox,
        failText: (name, reason) => t('file.sendFail', lang, { name, why: t(`file.why.${reason}`, lang) }),
        deny,
        scan,
        onSkip: (p, reason) => {
          log(`файл агента не отправлен (${reason}):`, p, '| пользователь', st.userId);
          if (reason !== 'secret') audit(st.userId, 'file_blocked', { file: basename(p), reason }, requestId);
        },
      });
  const { placed, privateFiles } = groupFiles(st, limited, placedFull, final);
  if (!limited) for (const f of [...Object.values(placedFull.media), ...placedFull.extra]) audit(st.userId, 'file_sent', { file: f.name ?? basename(f.path), size: f.size }, requestId);
  // подпись входа в подвале ответа — только у движков со своим текстом (authNoteKey); строка «🔑 Вход» в /engine есть у всех,
  // кто объявил authStatus
  const auth = engine?.authNoteKey ? (engine.authStatus?.({ userId: st.userId }) ?? null) : null;
  const extras = limited ? '' : finalExtras({ steps, elapsedMs: Date.now() - startedAt, project: isAppUser(st.userId) ? null : userPath(st.userId, st.project, lang), engine: engine.short, auth, authKey: engine.authNoteKey, usage, lang, ui: uiForTurn(st) });
  const loose = [];
  const hasAsks = !limited && asked.asks.length > 0;
  const kbMarkup = replyKeyboardFor(st, hasAsks, lang);
  const extra = answerExtras({ st, lang, kbMarkup, usage, prevTurnAt, stopReason, answerText, limited, hasAsks, requestId });
  const body = placeAsks(st, placed.text, limited ? [] : asked.asks) + extra.note;
  const parts = finalMessages(body, extras);
  let kbAttached = false;
  for (let i = 0; i < parts.length; i++) {
    const msg = parts[i];
    const reply_markup = i === parts.length - 1 ? (kbMarkup ?? extra.markup) : undefined;
    dbg(`final u${st.userId} stop=${stopReason}`, msg);
    const left = await sendRich(to, msg, { media: placed.media, ...(reply_markup ? { reply_markup } : {}) })
      .then((res) => {
        if (reply_markup && reply_markup === kbMarkup) kbAttached = true;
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
  if (privateFiles.length) await sendPrivateFiles(st, privateFiles, lang);
  if (!limited && gitted.actions.length) await offerGitActions(st, gitted.actions).catch((e) => log('git: предложение агента:', e.message));
  if (!limited && stopReason !== 'error' && topical.topics.length && topicsAllowed(st)) await offerAgentTopics(st, topical.topics, lang).catch((e) => log('topics: предложение агента:', e.message));
  if (!limited && stopReason !== 'error' && schedules.length) await offerScheduleCards(st, schedules).catch((e) => log('расписание: карточка подписки:', e.message));
  if (naming && !limited && stopReason !== 'error') await nameTopic(st, titled.title || titleFromRequest(text || dbText));
  return true;
}
