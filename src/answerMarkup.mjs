// Кнопки и подсказка под итоговым ответом пользователя приложения: оценка 👍/👎 (feedbackUi.mjs) и «Новая тема с этим
// вопросом» (hygieneView.mjs). Telegram не принимает у одного сообщения две клавиатуры: если ответ несёт reply-клавиатуру
// (kbMarkup), ничего из этого не добавляется.
import { ratingEligible, ratingMarkup } from './feedbackUi.mjs';
import { hygieneDecision, hygieneNote, hygieneRow } from './hygieneView.mjs';

/**
 * @returns {{note: string, markup: object|undefined}} note — абзац подсказки в конце ответа (с переводом строки в начале или пустой)
 */
export function answerExtras({ st, lang, kbMarkup, usage, prevTurnAt, stopReason, answerText, limited, hasAsks, requestId }) {
  if (kbMarkup) return { note: '', markup: undefined };
  const hygiene = limited || hasAsks || !requestId ? null : hygieneDecision({ st, contextPct: usage?.contextPct, prevTurnAt, stopReason, answerText });
  const rows = hygiene ? [hygieneRow(requestId, lang)] : [];
  const markup = ratingEligible({ userId: st.userId, requestId, stopReason, answerText, limited, hasAsks, replyKeyboard: false })
    ? ratingMarkup(requestId, 0, rows)
    : rows.length ? { inline_keyboard: rows } : undefined;
  return { note: hygiene ? `\n\n${hygieneNote(lang)}` : '', markup };
}
