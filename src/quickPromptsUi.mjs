// Частые запросы приложения (app.json → quickPrompts): нажатие кнопки и ввод значений {поле}.
// Кнопка уходит агенту как сообщение пользователя (как кнопки [[ask:]]). Только у пользователей приложения.
import { fillPrompt, parsePromptData, pickLocalized, promptFields, promptsVersion } from './app/quickPrompts.mjs';
import { langOf, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { clearPendingInput, isPendingExpired, setPendingInput } from './pendingInput.mjs';
import { quickPromptMarkup, quickPromptsOf } from './quickPromptsView.mjs';
import { enqueue, runTurn } from './turn.mjs';
import { cbCtx } from './uiActions.mjs';

const send = (st, text) => (st.busy ? enqueue(st, text) : runTurn(st, text));

export async function dispatchPrompt(st, lang, text) {
  await say(st.to, t('ask.chosen', lang, { text }));
  log('частый запрос агенту', st.userId, JSON.stringify(text.slice(0, 200)));
  return send(st, text);
}

/** Кнопка qp:<версия>:<номер>. */
export async function onQuickPromptCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack } = cbCtx(st, cb);
  const list = quickPromptsOf(st.userId);
  const p = parsePromptData(cb.data);
  if (!list.length || !p) return ack(t('qp.stale', lang));
  if (p.version !== promptsVersion(list)) {
    await ack(t('qp.updated', lang));
    const markup = quickPromptMarkup(st.userId, lang);
    return markup ? say(st.to, t('qp.title', lang), { reply_markup: markup }) : undefined;
  }
  const item = list[p.index];
  if (!item) return ack(t('qp.stale', lang));
  await ack();
  const text = pickLocalized(item.text, lang);
  const fields = promptFields(text);
  if (!fields.length) return dispatchPrompt(st, lang, text);
  setPendingInput(st, 'quickPrompt', { version: p.version, index: p.index, fields, values: {} });
  return say(st.to, t('qp.askField', lang, { field: fields[0], n: 1, total: fields.length }));
}

/**
 * Ввод значения поля шаблона. Возвращает true, если текст принят как значение (дальше его не обрабатывать).
 * Устаревший шаблон (конфиг изменился) или истёкшее ожидание — ожидание снимается, текст идёт обычным путём.
 */
export async function onQuickPromptInput(st, text) {
  const wait = st.pendingInput;
  if (wait?.kind !== 'quickPrompt') return false;
  if (isPendingExpired(wait)) {
    clearPendingInput(st);
    return false;
  }
  const lang = langOf(st.userId);
  const list = quickPromptsOf(st.userId);
  const item = list[wait.index];
  if (!item || wait.version !== promptsVersion(list)) {
    clearPendingInput(st);
    await say(st.to, t('qp.updated', lang));
    return true;
  }
  const value = String(text).trim();
  if (!value) return true;
  const values = { ...wait.values, [wait.fields[Object.keys(wait.values).length]]: value };
  const done = Object.keys(values).length;
  if (done < wait.fields.length) {
    setPendingInput(st, 'quickPrompt', { ...wait, values });
    await say(st.to, t('qp.askField', lang, { field: wait.fields[done], n: done + 1, total: wait.fields.length }));
    return true;
  }
  clearPendingInput(st);
  await dispatchPrompt(st, lang, fillPrompt(pickLocalized(item.text, lang), values));
  return true;
}
