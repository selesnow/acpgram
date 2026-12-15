// Вид частых запросов приложения (app.json → quickPrompts): кнопки для /start и новой темы. Без зависимости от хода агента.
import { appConfig, readWelcome } from './app/config.mjs';
import { promptRows } from './app/quickPrompts.mjs';
import { isAppUser, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { escHtml, sendRich } from './telegram.mjs';
import { neutralizeTgTags } from './uiShared.mjs';

/** Частые запросы пользователя: пусто, если это не пользователь приложения или приложение не готово. */
export const quickPromptsOf = (/** @type {number} */ userId) => (isAppUser(userId) ? (appConfig()?.quickPrompts ?? []) : []);

/** Ряды inline-кнопок для Bot API ({text, callback_data}). */
export function quickPromptMarkup(userId, lang) {
  const rows = promptRows(quickPromptsOf(userId), lang);
  return rows.length ? { inline_keyboard: rows.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data }))) } : null;
}

/** Ряды rich-кнопок для /start: <tg-button> с теми же callback_data. */
export function quickPromptRichRows(userId, lang) {
  return promptRows(quickPromptsOf(userId), lang).map(
    (r) => `<tg-button-row>${r.map((b) => `<tg-button type="callback_data" data="${b.data}">${escHtml(b.text)}</tg-button>`).join('')}</tg-button-row>`,
  );
}

/**
 * Приветствие и кнопки в новой теме пользователя приложения (вторым сообщением: первое несёт reply-клавиатуру).
 * Нет частых запросов — ничего не отправляет.
 */
export async function sendTopicQuickPrompts(to, userId, lang) {
  const rows = quickPromptRichRows(userId, lang);
  if (!rows.length) return;
  const welcome = readWelcome(appConfig()?.welcome ?? null);
  const head = welcome ? neutralizeTgTags(welcome) : t('qp.title', lang);
  try {
    await sendRich(to, [head, ...rows].join('\n\n'));
  } catch (e) {
    log('частые запросы в теме:', e.message, '| пользователь', userId);
    await say(to, t('qp.title', lang), { reply_markup: quickPromptMarkup(userId, lang) });
  }
}
