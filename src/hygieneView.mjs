// Мягкая гигиена контекста пользователя приложения: решение «предложить новую тему», кнопка и подсказка под ответом,
// кнопки «Открыть тему» для метки агента [[topic:]]. Без зависимости от хода агента (нажатия — hygieneUi.mjs).
import { randomBytes } from 'node:crypto';
import { appConfig } from './app/config.mjs';
import { hintDue, hygieneReason } from './app/hygiene.mjs';
import { db, isAppUser, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { topicsOn } from './state.mjs';

const hintKey = (userId, topic) => `hy:${userId}:${topic}`;
const OFFER_PREFIX = 'tpo:';
const OFFER_TTL_MS = 7 * 24 * 3600_000;

/** Когда закончился прошлый ход этой темы (мс) — по базе, переживает перезапуск. Не тема, нет истории — null. */
export function lastTurnAt(st) {
  if (!st.topic || !isAppUser(st.userId)) return null;
  const acp = st.agent?.sessionId ?? db.getTopic(st.userId, st.topic)?.acp_session_id ?? null;
  if (!acp) return null;
  const last = db.requestIdsOfSession(st.userId, acp).at(-1);
  const row = last ? db.requestRow(last) : null;
  const at = row ? Date.parse(row.finished_at ?? row.started_at) : NaN;
  return Number.isFinite(at) ? at : null;
}

/**
 * Нужна ли подсказка под этим ответом: пользователь приложения, режим «диалоги», тема (не подписка), нормальный ответ,
 * контекст заполнен или тема простаивала, и в этой теме подсказки не было за последние сутки. Запоминает показ.
 * @returns {{reason: 'context'|'idle'}|null}
 */
export function hygieneDecision({ st, contextPct, prevTurnAt, stopReason, answerText, now = Date.now() }) {
  const hygiene = appConfig()?.hygiene;
  if (!hygiene || !isAppUser(st.userId) || !st.topic || !topicsOn(st.userId)) return null;
  if (!answerText || stopReason === 'cancelled' || stopReason === 'error') return null;
  if (db.scheduleByTopic(st.userId, st.topic)) return null; // тема подписки: пользователь в ней не диалогует
  const reason = hygieneReason({ contextPct, prevTurnAt, now, hygiene });
  if (!reason) return null;
  const last = Number(db.getSetting(hintKey(st.userId, st.topic)));
  if (!hintDue(Number.isFinite(last) && last > 0 ? last : null, now)) return null;
  db.setSetting(hintKey(st.userId, st.topic), String(now));
  return { reason };
}

/** Строка подсказки в конце ответа. */
export const hygieneNote = (/** @type {string} */ lang) => `ℹ️ ${t('hy.hint', lang)}`;

/** Ряд кнопки «🆕 Новая тема с этим вопросом» (hy:<id запроса>). */
export const hygieneRow = (/** @type {number} */ requestId, /** @type {string} */ lang) => [{ text: t('hy.btn', lang), callback_data: `hy:${requestId}` }];

// ---------- метка агента [[topic:]] у пользователя приложения: кнопка вместо автоматического создания ----------

/** Показывает кнопки «Открыть тему «…»»: тему создаст пользователь нажатием (tpo:<id>). */
export async function offerTopicButtons(st, titles, lang) {
  const rows = [];
  for (const title of titles) {
    const id = randomBytes(5).toString('hex');
    db.setSetting(`${OFFER_PREFIX}${id}`, JSON.stringify({ userId: st.userId, title, createdAt: Date.now() }));
    rows.push([{ text: t('tpo.btn', lang, { title }), callback_data: `${OFFER_PREFIX}${id}` }]);
  }
  return say(st.to, t('tpo.offer', lang), { reply_markup: { inline_keyboard: rows } });
}

/** Запись предложения темы или null (нет, чужая, устарела). */
export function topicOffer(userId, id) {
  const raw = db.getSetting(`${OFFER_PREFIX}${id}`);
  if (!raw) return null;
  try {
    const rec = JSON.parse(raw);
    return rec.userId === userId && Date.now() - rec.createdAt < OFFER_TTL_MS ? rec : null;
  } catch {
    return null;
  }
}

export const dropTopicOffer = (/** @type {string} */ id) => db.deleteSetting?.(`${OFFER_PREFIX}${id}`);

/** Чистит устаревшие предложения тем и отметки показа подсказок (старше недели). */
export function cleanupHygiene(maxAgeMs = OFFER_TTL_MS, now = Date.now()) {
  let removed = 0;
  for (const row of db.allSettings?.() ?? []) {
    const key = String(row.key);
    if (key.startsWith(OFFER_PREFIX)) {
      let at = 0;
      try {
        at = JSON.parse(row.value).createdAt;
      } catch {
        /* повреждённая запись удаляется */
      }
      if (now - at < maxAgeMs) continue;
    } else if (key.startsWith('hy:')) {
      if (now - Number(row.value) < maxAgeMs) continue;
    } else continue;
    db.deleteSetting?.(key);
    removed++;
  }
  return removed;
}
