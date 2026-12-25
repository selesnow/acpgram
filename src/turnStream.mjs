import { positiveEnv } from './app.mjs';
import { stripAskMarks } from './asks.mjs';
import { db, dbg, log } from './ctx.mjs';
import { t } from './i18n.mjs';
import { uiOf } from './appMask.mjs';
import { stripGitMarks } from './gitMarks.mjs';
import { forceStopAfter } from './dialogTurn.mjs';
import { stripSendMarks } from './files.mjs';
import { dest, sendRichDraft, sendThinkingDraft, tg } from './telegram.mjs';
import { stripTitle, stripTopicMarks } from './topics.mjs';
import { stripScheduleMarks } from './schedule/marks.mjs';
import { parseTool } from './tools.mjs';
import { composeDraft, lastThoughtTitle, neutralizeTgTags } from './ui.mjs';

const DRAFT_INTERVAL_MS = 1000;
const DRAFT_WAIT_MS = 3000;
const HEARTBEAT_MS = 8000;
/** В группе вместо черновика — служебное сообщение «⏳ …», его правят не чаще раза в это время. */
export const GROUP_STATUS_MS = 5000;
const TURN_IDLE_MS = positiveEnv('TURN_IDLE_MINUTES', 0) * 60_000;
const MAX_ANSWER_CHARS = 1024 * 1024;
const MAX_THOUGHT_BUF = 4096;
const MAX_STEPS = 5000;

export function createTurnStream({ st, to, clean, engine, lang, startedAt, getRequestId, masker = null, turnMs = 0, budgetCheck = null }) {
  let timedOut = false;
  let budgetStopped = false;
  const mask = (s) => (masker && typeof s === 'string' ? masker.mask(s) : s);
  let answer = '';
  let answerTruncated = false;
  let thoughtBuf = '';
  let thought = '';
  const steps = [];
  let stepsTruncated = false;
  let plan = [];
  let breakBeforeText = false;
  let dirty = true;
  let lastSent = 0;
  let lastText = '';
  let lastUsage = null;
  let lastEvent = Date.now();

  const maskTool = (tool) => (masker ? { ...tool, title: mask(tool.title), description: mask(tool.description), output: mask(tool.output) } : tool);
  const draftId = (Date.now() % 2_000_000_000) + 1;
  const addAnswer = (part) => {
    if (!part) return;
    const room = MAX_ANSWER_CHARS - answer.length;
    if (part.length <= room) return void (answer += part);
    answer += part.slice(0, Math.max(0, room));
    answerTruncated = true;
  };

  const idleTimer = TURN_IDLE_MS
    ? setInterval(() => {
        if (Date.now() - lastEvent <= TURN_IDLE_MS) return;
        log('ход без событий дольше', TURN_IDLE_MS / 60_000, 'мин — завершаем процесс | пользователь', st.userId);
        lastEvent = Date.now();
        forceStopAfter(st, { ms: 0, kill: (a) => a.close() });
      }, Math.min(TURN_IDLE_MS, 30_000))
    : null;

  // предельная длительность хода (лимит turnMinutes пользователя приложения): ход отменяется, пользователю — сообщение
  const turnTimer = turnMs
    ? setTimeout(() => {
        timedOut = true;
        log('ход дольше лимита', turnMs / 60_000, 'мин — отменяем | пользователь', st.userId);
        st.agent?.cancel?.();
        forceStopAfter(st, { ms: 15_000, kill: (a) => a.close() });
      }, turnMs)
    : null;
  turnTimer?.unref?.();

  // sendMessageDraft в группах не работает: вместо черновика одно служебное сообщение, которое редактируется и перед итогом удаляется
  let statusId = null;
  let statusAt = 0;
  let statusGone = false;
  let statusStopped = false;
  const sendGroupStatus = async () => {
    const now = Date.now();
    if (statusGone || statusStopped || (statusId && now - statusAt < GROUP_STATUS_MS)) return;
    statusAt = now;
    const text = t('group.working', lang, { sec: Math.round((now - startedAt) / 1000) });
    try {
      if (statusId === null) {
        const m = await tg('sendMessage', { ...dest(to), text });
        statusId = m?.message_id ?? null;
        if (statusId === null) statusGone = true;
        else if (statusStopped) dropGroupStatus(); // ход закончился, пока сообщение отправлялось
      } else await tg('editMessageText', { chat_id: st.chatId, message_id: statusId, text });
    } catch (e) {
      log('статус в группе:', e.message);
    }
  };
  const dropGroupStatus = () => {
    statusStopped = true;
    if (statusId === null) return;
    const id = statusId;
    statusId = null;
    tg('deleteMessage', { chat_id: st.chatId, message_id: id }).catch((e) => log('удаление статуса в группе:', e.message));
  };

  const sendDraft = async () => {
    if (st.group) return sendGroupStatus();
    if (!dirty && Date.now() - lastSent < HEARTBEAT_MS) return;
    dirty = false;
    lastSent = Date.now();
    const d = composeDraft({ thought, steps: uiOf(st.userId).showSteps ? steps : [], plan, answer: stripAskMarks(stripGitMarks(stripScheduleMarks(stripTitle(stripTopicMarks(stripSendMarks(neutralizeTgTags(masker ? masker.maskStream(clean(answer)) : clean(answer)))))))), elapsedMs: Date.now() - startedAt, lang });
    const draft = d.plain ? '(точки Telegram)' : d.markdown;
    if (draft !== lastText) dbg(`draft u${st.userId}`, draft);
    lastText = draft;
    const send = d.plain ? sendThinkingDraft(to, draftId, { can_stop: true }) : sendRichDraft(to, draftId, d.markdown, { can_stop: true, keep_on_stop: true });
    await send.catch((e) => {
      log('draft:', e.message);
      dbg('draft-error ' + e.message, draft);
    });
  };

  let inFlight = null;
  const pushDraft = () => {
    if (!inFlight) inFlight = sendDraft().finally(() => (inFlight = null));
    return inFlight;
  };
  const timer = setInterval(pushDraft, DRAFT_INTERVAL_MS);

  const onUpdate = (u) => {
    lastEvent = Date.now();
    const kind = u.sessionUpdate;
    if (kind === 'agent_message_chunk' && u.content?.type === 'text') {
      if (breakBeforeText && answer.trim()) addAnswer('\n\n');
      breakBeforeText = false;
      addAnswer(u.content.text);
      dirty = true;
    } else if (kind === 'agent_thought_chunk' && u.content?.type === 'text') {
      const last = lastThoughtTitle(thoughtBuf + u.content.text);
      if (last.title) thought = mask(last.title);
      thoughtBuf = last.rest.slice(-MAX_THOUGHT_BUF);
      dirty = true;
    } else if (kind === 'tool_call') {
      const tool = maskTool(parseTool(u, engine));
      breakBeforeText = true;
      if (steps.length < MAX_STEPS) steps.push(tool);
      else if (!stepsTruncated) {
        stepsTruncated = true;
        log(`ход работы урезан до ${MAX_STEPS} шагов u${st.userId}`);
      }
      db.toolStarted(getRequestId(), tool);
      dirty = true;
    } else if (kind === 'plan' && Array.isArray(u.entries)) {
      plan = masker ? u.entries.map((e) => (typeof e?.content === 'string' ? { ...e, content: mask(e.content) } : e)) : u.entries;
      dirty = true;
    } else if (kind === 'usage_update') {
      lastUsage = u;
      // дневной бюджет пользователя приложения исчерпан прямо во время хода (стоимость приходит по ходу работы):
      // ход отменяется так же, как по turnMinutes
      if (budgetCheck && !budgetStopped && budgetCheck(u, st.agent)) {
        budgetStopped = true;
        log('дневной бюджет исчерпан во время хода — отменяем | пользователь', st.userId);
        st.agent?.cancel?.();
        forceStopAfter(st, { ms: 15_000, kill: (a) => a.close() });
      }
    } else if (kind === 'tool_call_update') {
      const tool = maskTool(parseTool(u, engine));
      const step = steps.find((s) => s.toolCallId === tool.toolCallId);
      if (step) {
        if (tool.status) step.status = tool.status;
        if (tool.title) step.title = tool.title;
        if (tool.description) step.description = tool.description;
      }
      db.toolUpdated(getRequestId(), tool);
      dirty = true;
    }
  };

  return {
    onUpdate,
    pushDraft,
    addAnswer,
    get answer() {
      return answer;
    },
    set answer(value) {
      answer = value;
    },
    /** Останавливает таймер turnMinutes (ход агента завершён, дальше — проверка стража и доставка). */
    stopTurnTimer() {
      if (turnTimer) clearTimeout(turnTimer);
    },
    get timedOut() {
      return timedOut;
    },
    get budgetStopped() {
      return budgetStopped;
    },
    get truncated() {
      return answerTruncated;
    },
    get steps() {
      return steps;
    },
    get lastUsage() {
      return lastUsage;
    },
    /** Сброс перед повтором запроса (откат на вход): следы неудачной попытки не попадают в черновик и итог. */
    resetAttempt() {
      answer = '';
      answerTruncated = false;
      thoughtBuf = '';
      thought = '';
      steps.length = 0;
      stepsTruncated = false;
      plan = [];
      breakBeforeText = false;
      lastUsage = null;
      lastEvent = Date.now();
      dirty = true;
    },
    async waitDraft() {
      if (inFlight) await Promise.race([inFlight, new Promise((r) => setTimeout(r, DRAFT_WAIT_MS).unref())]);
    },
    stop() {
      if (st.group) dropGroupStatus();
      clearInterval(timer);
      if (idleTimer) clearInterval(idleTimer);
      if (turnTimer) clearTimeout(turnTimer);
    },
  };
}
