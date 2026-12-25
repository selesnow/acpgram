// Интерфейс подписок: карточка подтверждения, /schedule (список, карточка подписки, пауза, удаление, история),
// ответ «Изменить» агенту. Создаёт подписку только пользователь кнопкой «Сохранить»: агент лишь предлагает её меткой.
import { randomBytes } from 'node:crypto';
import { canManageAllSchedules } from './abilities.mjs';
import { botInfo, db, langOf, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { audit } from './appAudit.mjs';
import { secretMasker } from './secretMask.mjs';
import { scheduleAccess, scheduleUsersMode } from './scheduleAccess.mjs';
import { pinEnabled, unpinSchedule } from './pinnedWire.mjs';
import { describeCron, formatLocal, minInterval, nextRun, parseCron } from './schedule/cron.mjs';
import { clearPendingInput, isPendingExpired, setPendingInput } from './pendingInput.mjs';
import { engineOf, topicsOn } from './state.mjs';
import { cleanTitle, createTopic, topicLink } from './topics.mjs';
import { btnText, cbCtx } from './uiActions.mjs';
import { trunc } from './uiShared.mjs';

/** Планировщик (scheduler.mjs): подключается при старте бота, чтобы UI не зависел от его зависимостей. */
let scheduler = null;
export const setScheduler = (s) => {
  scheduler = s;
};

/** Закрепление скрипта (pinnedWire.pinSchedule): подключается при старте бота. */
let pinner = null;
export const setPinner = (fn) => {
  pinner = fn;
};
/** Подписки, для которых сейчас идёт закрепление: второе нажатие не запускает второй служебный ход. */
const pinning = new Set();
const RUNTIME_LABEL = { node: 'Node.js', rscript: 'R', python: 'Python' };

const PAGE = 15;
const iso = (ms) => new Date(ms).toISOString();
const when = (cron, tz, lang) => `${describeCron(cron, lang)} (${tz})`;
const at = (value, tz) => (value ? formatLocal(Date.parse(value), tz, true) : '—');
const maskFor = (userId) => {
  const m = secretMasker(userId);
  return (s) => (m ? m.mask(s) : s);
};

/**
 * Проверка новой подписки на момент показа карточки и на момент сохранения: права, cron, частота и число подписок.
 * @returns {{ok: true, acc: any, next: number}|{ok: false, key: string, vars?: any}}
 */
export function validateNew(userId, cron, now = Date.now()) {
  const acc = scheduleAccess(userId);
  if (!acc.ok) return { ok: false, key: `sch.err.${acc.reason}` };
  const parsed = parseCron(cron);
  if (!parsed.ok) return { ok: false, key: 'sch.err.cron' };
  const next = nextRun(parsed, acc.tz, now);
  if (next === null) return { ok: false, key: 'sch.err.never' };
  if (minInterval(parsed, acc.tz, now) < acc.minIntervalMinutes) return { ok: false, key: 'sch.err.tooOften', vars: { min: acc.minIntervalMinutes } };
  if (db.countSchedules(userId) >= acc.maxPerUser) return { ok: false, key: 'sch.err.limit', vars: { max: acc.maxPerUser } };
  return { ok: true, acc, next };
}

// ---------- карточка подтверждения ----------

const cardText = (d, tz, next, lang) =>
  t('sch.card', lang, { title: d.title, when: when(d.cron, tz, lang), next: formatLocal(next, tz, true), prompt: d.prompt });

const cardMarkup = (id, lang) => ({
  inline_keyboard: [
    [{ text: t('sch.btn.save', lang), callback_data: `sch:ok:${id}` }],
    [{ text: t('sch.btn.edit', lang), callback_data: `sch:ed:${id}` }, { text: t('btn.cancel', lang), callback_data: `sch:no:${id}` }],
  ],
});

/** Показывает карточки подтверждения для меток агента (ответ уже отправлен). Подписку создаёт только кнопка. */
export async function offerScheduleCards(st, marks) {
  const lang = langOf(st.userId);
  const mask = maskFor(st.userId);
  for (const m of marks) {
    const v = validateNew(st.userId, m.cron);
    if (!v.ok) {
      await say(st.to, t(v.key, lang, v.vars));
      continue;
    }
    const draft = { id: randomBytes(4).toString('hex'), userId: st.userId, chatId: st.chatId, topicId: st.topic || null, title: mask(m.title), cron: m.cron, tz: v.acc.tz, prompt: mask(m.prompt) };
    db.saveScheduleDraft(draft);
    await say(st.to, cardText(draft, v.acc.tz, v.next, lang), { reply_markup: cardMarkup(draft.id, lang) });
  }
}

/** Ждёт ли диалог описания правки подписки: тогда следующий текст пользователя уходит агенту как просьба изменить метку. */
export function scheduleEditText(st, text) {
  const wait = st.pendingInput;
  if (wait?.kind !== 'scheduleEdit' || isPendingExpired(wait)) return null;
  clearPendingInput(st);
  return (
    `Change the proposed subscription. Current: title "${wait.title}", cron "${wait.cron}", prompt "${wait.prompt}". ` +
    `Requested change: ${text}\nReply with a new [[schedule: <cron> | <title> | <prompt>]] marker.`
  );
}

async function saveDraft(st, cb, id) {
  const lang = langOf(st.userId);
  const { ack, edit } = cbCtx(st, cb, { alert: true });
  const draft = db.getScheduleDraft(id);
  if (!draft || draft.user_id !== st.userId) return ack(t('sch.stale', lang));
  const v = validateNew(st.userId, draft.cron);
  if (!v.ok) return ack(t(v.key, lang, v.vars));
  db.deleteScheduleDraft(id); // до первого await: двойное нажатие не создаст вторую подписку
  await ack();
  const engine = engineOf(st);
  let threadId = null;
  let failed = false;
  if (topicsOn(st.userId)) {
    const name = `⏰ ${cleanTitle(draft.title) || draft.title}`;
    try {
      threadId = await createTopic(st.chatId, name);
      db.saveTopic(st.userId, threadId, { name, named: true, project: st.project, engine: engine.id });
    } catch (e) {
      failed = true;
      log('подписка: тема не создана:', e.message, '| пользователь', st.userId);
    }
  }
  const scheduleId = db.createSchedule({
    userId: st.userId, chatId: st.chatId, topicId: threadId, title: draft.title, cron: draft.cron, tz: v.acc.tz, prompt: draft.prompt, engine: engine.id, next: iso(v.next),
  });
  audit(st.userId, 'schedule_created', { id: scheduleId, cron: draft.cron, tz: v.acc.tz });
  log('подписка создана', scheduleId, '| пользователь', st.userId);
  const link = threadId ? topicLink(botInfo.username, threadId) : null;
  const text = t(threadId ? 'sch.saved' : failed ? 'sch.savedNoTopic' : 'sch.savedChat', lang, { title: draft.title, when: when(draft.cron, v.acc.tz, lang), next: formatLocal(v.next, v.acc.tz, true) });
  await edit(text, { inline_keyboard: link ? [[{ text: t('topics.open', lang), url: link }]] : [] });
  if (threadId) await say({ chat_id: st.chatId, message_thread_id: threadId }, t('sch.topicHello', lang, { title: draft.title, when: when(draft.cron, v.acc.tz, lang) }));
}

// ---------- /schedule ----------

const statusIcon = (s) => (s.status === 'active' ? '▶️' : '⏸');

/** Список подписок: свои (или все — у администратора) либо одного пользователя (userId). */
function listView(st, lang, { userId = null } = {}) {
  const admin = canManageAllSchedules(st.userId);
  const rows = userId != null ? db.listSchedules(userId) : admin ? db.allSchedules() : db.listSchedules(st.userId);
  const shown = rows.slice(0, PAGE);
  const lines = shown.map((s) => {
    const next = s.status === 'active' ? t('sch.next', lang, { next: at(s.next_run_at, s.tz) }) : t('sch.pausedShort', lang);
    return `${statusIcon(s)} ${admin ? `#${s.user_id} ` : ''}${s.title} — ${describeCron(s.cron, lang)} · ${next}`;
  });
  const head = admin && userId == null ? t('sch.listAdmin', lang, { n: rows.length }) : t('sch.list', lang, { n: rows.length });
  const more = rows.length > PAGE ? `\n${t('sch.more', lang, { n: rows.length - PAGE })}` : '';
  const text = rows.length ? `${head}\n\n${lines.join('\n')}${more}` : t('sch.empty', lang);
  const markup = {
    inline_keyboard: shown.map((s) => [{ text: btnText(`${statusIcon(s)} ${admin ? `#${s.user_id} ` : ''}${s.title}`), callback_data: `sch:v:${s.id}` }]),
  };
  return { text, markup };
}

export async function handleSchedule(st) {
  const lang = langOf(st.userId);
  const acc = scheduleAccess(st.userId);
  const admin = canManageAllSchedules(st.userId);
  const rows = admin ? db.allSchedules() : db.listSchedules(st.userId);
  if (!acc.ok && !rows.length) return say(st.to, t(`sch.err.${acc.reason}`, lang));
  const v = listView(st, lang);
  return say(st.to, v.text, { reply_markup: v.markup });
}

const reasonText = (reason, lang) => {
  if (!reason) return '';
  if (reason.startsWith('access:')) return t('sch.reason.access', lang);
  if (reason.startsWith('failures:')) return t('sch.reason.failures', lang, { reason: trunc(reason.slice(9).trim(), 200) });
  if (reason === 'user' || reason === 'admin') return t(`sch.reason.${reason}`, lang);
  return trunc(reason, 200);
};

const runLine = (r, tz, lang) => {
  const detail = r.status === 'ok' || !r.reason ? '' : ` (${trunc(reasonText(r.reason, lang), 120)})`;
  return `${t(`sch.run.${r.status}`, lang)} · ${r.started_at ? formatLocal(Date.parse(r.started_at), tz) : formatLocal(Date.parse(r.due_at), tz)}${detail}`;
};

function cardView(st, s, lang) {
  const admin = canManageAllSchedules(st.userId);
  const own = s.user_id === st.userId;
  const lines = [
    `⏰ ${s.title}`,
    ...(admin && !own ? [t('sch.owner', lang, { user: s.user_id })] : []),
    s.status === 'active' ? t('sch.state.active', lang) : t('sch.state.paused', lang, { reason: reasonText(s.pause_reason, lang) }),
    t('sch.whenLine', lang, { when: when(s.cron, s.tz, lang) }),
    ...(s.status === 'active' ? [t('sch.nextLine', lang, { next: at(s.next_run_at, s.tz) })] : []),
    t('sch.lastLine', lang, { last: s.last_run_at ? `${at(s.last_run_at, s.tz)} — ${t(`sch.run.${s.last_status ?? 'ok'}`, lang)}` : '—' }),
    '',
    t('sch.promptHead', lang),
    trunc(s.prompt, 900),
  ];
  const rows = [];
  const pin = db.getPinnedScript(s.id);
  if (pin) lines.splice(lines.indexOf(''), 0, t('sch.pin.line', lang, { runtime: RUNTIME_LABEL[pin.runtime] ?? pin.runtime, n: pin.failures }));
  if (own) rows.push([{ text: t('sch.btn.run', lang), callback_data: `sch:r:${s.id}` }]);
  if (pin) rows.push([{ text: t('sch.btn.unpin', lang), callback_data: `sch:up:${s.id}` }, ...(own ? [{ text: t('sch.btn.testPin', lang), callback_data: `sch:tp:${s.id}` }] : [])]);
  else if (own && pinEnabled(s.user_id)) rows.push([{ text: t('sch.btn.pin', lang), callback_data: `sch:pin:${s.id}` }]);
  rows.push([
    s.status === 'active'
      ? { text: t('sch.btn.pause', lang), callback_data: `sch:p:${s.id}` }
      : { text: t('sch.btn.resume', lang), callback_data: `sch:s:${s.id}` },
    { text: t('sch.btn.history', lang), callback_data: `sch:h:${s.id}` },
  ]);
  rows.push([{ text: t('sch.btn.delete', lang), callback_data: `sch:d:${s.id}` }]);
  rows.push([{ text: t('sch.btn.back', lang), callback_data: admin && !own ? `sch:u:${s.user_id}` : 'sch:l' }]);
  return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
}

/** Кнопки sch:*. Чужую подписку трогает только администратор. */
export async function onScheduleCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack, edit } = cbCtx(st, cb, { alert: true, notModified: true });
  const [, action, arg] = String(cb.data ?? '').split(':');
  const admin = canManageAllSchedules(st.userId);

  if (action === 'ok') return saveDraft(st, cb, arg);
  if (action === 'no' || action === 'ed') {
    const draft = db.getScheduleDraft(arg);
    if (!draft || draft.user_id !== st.userId) return ack(t('sch.stale', lang));
    db.deleteScheduleDraft(arg);
    await ack();
    if (action === 'ed') {
      setPendingInput(st, 'scheduleEdit', { title: draft.title, cron: draft.cron, prompt: draft.prompt });
      return edit(t('sch.editAsk', lang), { inline_keyboard: [] });
    }
    return edit(t('sch.cancelled', lang), { inline_keyboard: [] });
  }
  if (action === 'l') {
    await ack();
    const v = listView(st, lang);
    return edit(v.text, v.markup);
  }
  if (action === 'u') {
    if (!admin) return ack(t('admin.only', lang));
    await ack();
    const v = listView(st, lang, { userId: Number(arg) });
    return edit(v.text, v.markup);
  }

  const row = db.getSchedule(Number(arg));
  if (!row || (row.user_id !== st.userId && !admin)) return ack(t('sch.stale', lang));
  const own = row.user_id === st.userId;
  const show = (/** @type {any} */ s) => {
    const v = cardView(st, s, lang);
    return edit(v.text, v.markup);
  };

  switch (action) {
    case 'v':
      await ack();
      return show(row);
    case 'h': {
      await ack();
      const runs = db.scheduleRuns(row.id, 10);
      const text = `${t('sch.historyHead', lang, { title: row.title })}\n\n${runs.length ? runs.map((r) => runLine(r, row.tz, lang)).join('\n') : t('sch.historyEmpty', lang)}`;
      return edit(text, { inline_keyboard: [[{ text: t('sch.btn.back', lang), callback_data: `sch:v:${row.id}` }]] });
    }
    case 'p':
      await ack();
      scheduler?.pause(row.id, own ? 'user' : 'admin');
      return show(db.getSchedule(row.id) ?? row);
    case 's': {
      const acc = scheduleAccess(row.user_id);
      if (!acc.ok) return ack(t(`sch.err.${acc.reason}`, lang));
      await ack();
      scheduler?.resume(row.id);
      return show(db.getSchedule(row.id) ?? row);
    }
    case 'r': {
      if (!own) return ack(t('sch.stale', lang));
      const acc = scheduleAccess(st.userId);
      if (!acc.ok) return ack(t(`sch.err.${acc.reason}`, lang));
      if (!scheduler) return ack(t('sch.stale', lang));
      if (scheduler.isRunning(row.id)) return ack(t('sch.runBusy', lang));
      await ack(t('sch.runStarted', lang));
      void scheduler.runNow(row.id).then((r) => {
        if (r?.status === 'busy') return say(st.to, t('sch.runBusy', lang));
        if (r?.status === 'limit') return say(st.to, t('sch.runLimit', lang));
        return undefined;
      }).catch((e) => log('подписка: запуск вручную:', e.message));
      return undefined;
    }
    case 'pin': {
      if (!own || !pinner || !pinEnabled(row.user_id)) return ack(t('sch.stale', lang));
      if (db.getPinnedScript(row.id)) return ack(t('sch.pin.already', lang));
      if (pinning.has(row.id) || scheduler?.isRunning(row.id)) return ack(t('sch.runBusy', lang));
      pinning.add(row.id);
      await ack(t('sch.pin.started', lang));
      void pinner(row, st.userId)
        .then(async (r) => {
          if (r.ok) {
            await say(st.to, t('sch.pin.done', lang, { title: row.title }));
            return;
          }
          const names = r.names?.length ? ` (${r.names.join(', ')})` : '';
          await say(st.to, `${t(`sch.pin.err.${r.error}`, lang)}${names}`);
        })
        .catch((e) => log('подписка: закрепление:', e.message))
        .finally(() => pinning.delete(row.id));
      return undefined;
    }
    case 'up': {
      if (!db.getPinnedScript(row.id)) return ack(t('sch.stale', lang));
      await ack();
      unpinSchedule(row.id, { userId: row.user_id, by: st.userId });
      return show(row);
    }
    case 'tp': {
      if (!own || !scheduler || !db.getPinnedScript(row.id)) return ack(t('sch.stale', lang));
      if (scheduler.isRunning(row.id)) return ack(t('sch.runBusy', lang));
      await ack(t('sch.runStarted', lang));
      void scheduler.runNow(row.id, { scriptOnly: true }).catch((e) => log('подписка: проверка скрипта:', e.message));
      return undefined;
    }
    case 'd':
      await ack();
      return edit(t('sch.deleteAsk', lang, { title: row.title }), {
        inline_keyboard: [[{ text: t('sch.btn.deleteYes', lang), callback_data: `sch:y:${row.id}` }, { text: t('btn.cancel', lang), callback_data: `sch:v:${row.id}` }]],
      });
    case 'y': {
      await ack();
      unpinSchedule(row.id);
      db.deleteSchedule(row.id);
      audit(row.user_id, 'schedule_deleted', { id: row.id, by: st.userId });
      log('подписка удалена', row.id, '| пользователь', row.user_id, '| кем', st.userId);
      return edit(t('sch.deleted', lang, { title: row.title }), { inline_keyboard: [[{ text: t('sch.btn.back', lang), callback_data: own ? 'sch:l' : `sch:u:${row.user_id}` }]] });
    }
    default:
      return ack();
  }
}

/**
 * Расписание открыто всем разработчикам (SCHEDULE_USERS = all): команда /schedule видна в общем меню сотрудников.
 * При «admin» общее меню её не показывает — администратор видит /schedule в своём меню всегда.
 */
export const scheduleDevOpen = () => scheduleUsersMode() === 'all';
