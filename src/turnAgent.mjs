import { mkdirSync } from 'node:fs';
import { ASK_NOTE } from './asks.mjs';
import { ModelAccessError, choiceName, getCatalog, syncSelection } from './access.mjs';
import { db, dbg, isAppUser, log } from './ctx.mjs';
import { canAuthFallback, isKeyAuthError, parseUsage, setPreferLoginAuth } from './engines.mjs';
import { errText, grokError, t } from './i18n.mjs';
import { SECRETS_NOTE, buildPromptBlocks, generatedFileNote, outboxDir } from './files.mjs';
import { gitNote } from './gitAccess.mjs';
import { appConfig, ensureUserFolders, userWritable } from './app/config.mjs';
import { APP_TOPIC_NOTE, appNotes } from './app/notes.mjs';
import { ClosedError, LimitError, ProjectError, endAgent, ensureAgent, errorRootOf, refreshStaleAgent, topicsOn } from './state.mjs';
import { TITLE_NOTE, TOPIC_NOTE } from './topics.mjs';
import { SCHEDULE_NOTE } from './schedule/marks.mjs';
import { scheduleAccess } from './scheduleAccess.mjs';

const OUTBOX_NOTE_EVERY = 10;

function turnUsage(a, res, lastUsage) {
  const u = parseUsage(res, lastUsage);
  let cost = null;
  if (Number.isFinite(a.lastCostTotal)) {
    if (a.costBaseUnknown) a.costBaseUnknown = false;
    else cost = Math.max(0, a.lastCostTotal - (a.costSoFar ?? 0));
    a.costSoFar = a.lastCostTotal;
  }
  const applied = a.applied ?? {};
  const known = (v) => (v && v !== '?' ? v : null);
  const userId = a.who?.userId ?? null;
  const model = a.lastModel ?? u.model ?? choiceName(a.engine, 'model', known(applied.model) ?? getCatalog(a.engine.id, userId)?.defaultModel, userId) ?? null;
  const effort = known(applied.effort) ? choiceName(a.engine, 'effort', applied.effort, userId) : null;
  return { ...u, model, effort, cost };
}

export async function callAgent({ st, text, files, quote, lang, naming, stream, beginRequest, getRequestId }) {
  let stopReason = 'error';
  let error = null;
  let limited = false;
  let usage = null;
  let agent = null;
  try {
    await stream.pushDraft();
    for (let attempt = 0; attempt < 2; attempt++) {
      if (st.suppress) throw new ClosedError();
      refreshStaleAgent(st); // профиль (email, пояс) изменился во время прошлого хода
      const a = (agent = await ensureAgent(st));
      await syncSelection(st.userId, a);
      if (!getRequestId()) beginRequest(a.dbSessionId);
      else if (attempt > 0) db.setRequestSession(getRequestId(), a.dbSessionId);
      const outbox = outboxDir(st.userId);
      mkdirSync(outbox, { recursive: true });
      if (isAppUser(st.userId)) ensureUserFolders(st.userId);
      const noteNow = (a.promptCount ?? 0) % OUTBOX_NOTE_EVERY === 0;
      a.promptCount = (a.promptCount ?? 0) + 1;
      // пользователю приложения вместо подсказок разработчика (Git, секреты через /files) — описание его роли в приложении
      const notes = isAppUser(st.userId) ? [ASK_NOTE, ...appNotes({ writable: userWritable(st.userId), personal: Boolean(appConfig()?.userFolders) })] : [ASK_NOTE, SECRETS_NOTE, gitNote(st.userId)];
      if (a.engine.generatedFiles) notes.push(generatedFileNote(outbox));
      if (topicsOn(st.userId) && !st.group) notes.push(isAppUser(st.userId) ? APP_TOPIC_NOTE : TOPIC_NOTE);
      const sch = scheduleAccess(st.userId);
      if (sch.ok && !st.group) notes.push(`${SCHEDULE_NOTE} The user's time zone is ${sch.tz}.`);
      const blocks = buildPromptBlocks({ text, files, caps: a.caps, outbox: noteNow ? outbox : null, quote, notes: noteNow ? notes.filter(Boolean) : [] });
      if (naming) blocks.push({ type: 'text', text: TITLE_NOTE });
      try {
        const res = await a.prompt(blocks);
        stopReason = res.stopReason;
        usage = turnUsage(a, res, stream.lastUsage);
        break;
      } catch (e) {
        // повтор — только если агент ещё ничего не делал: иначе правки и команды выполнились бы второй раз
        if (attempt === 0 && !stream.steps.length && isKeyAuthError(e) && canAuthFallback(a.engine, process.env, a)) {
          setPreferLoginAuth(a.engine.id, true);
          log(`⚠️ ${a.engine.label}: ошибка авторизации по API-ключу, переключение на вход по учётной записи | пользователь`, st.userId);
          stream.resetAttempt();
          endAgent(st, 'auth-fallback'); // сессия сохраняется: новый процесс без ключа возобновит её
          continue;
        }
        throw e;
      }
    }
  } catch (e) {
    const shown = grokError(e, agent?.engine);
    error = shown.message;
    if (agent && getRequestId()) usage = turnUsage(agent, null, stream.lastUsage);
    if (e instanceof ModelAccessError || e instanceof ProjectError) {
      limited = true;
      stream.answer = e.message;
    } else if (e instanceof ClosedError) {
      stopReason = 'cancelled';
      log('запрос прерван закрытием сессии, пользователь', st.userId);
    } else if (e instanceof LimitError) {
      log('лимит агентов, пользователь', st.userId);
      limited = true;
      stream.answer = e.message;
    } else {
      log('ошибка запроса:', e.message, '| пользователь', st.userId, '| stopReason', stopReason);
      dbg('ошибка запроса, стек:', e.stack);
      stream.addAnswer(`\n\n${t('turn.error', lang, { msg: errText(shown, lang, errorRootOf(st.userId)) })}`);
    }
    if (!getRequestId()) beginRequest(st.agent?.dbSessionId ?? null);
  }
  return { stopReason, error, limited, usage, agent };
}
