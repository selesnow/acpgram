// Вид частых запросов приложения (app.json → quickPrompts): кнопки для /start и новой темы. Без зависимости от хода агента.
import { appConfig, readWelcome } from './app/config.mjs';
import { promptRows } from './app/quickPrompts.mjs';
import { isAppUser, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { templateRows } from './app/templates.mjs';
import { templatesOf } from './templatesView.mjs';
import { escHtml, sendRich } from './telegram.mjs';
import { neutralizeTgTags } from './uiShared.mjs';

/** Частые запросы пользователя: пусто, если это не пользователь приложения или приложение не готово. */
export const quickPromptsOf = (/** @type {number} */ userId) => (isAppUser(userId) ? (appConfig()?.quickPrompts ?? []) : []);

/** Все кнопки пользователя: частые запросы из app.json, затем общие и личные шаблоны (этап 5C). */
const allRows = (userId, lang) => [...promptRows(quickPromptsOf(userId), lang), ...templateRows(templatesOf(userId))];

/** Ряды inline-кнопок для Bot API ({text, callback_data}). */
export function quickPromptMarkup(userId, lang) {
  const rows = allRows(userId, lang);
  return rows.length ? { inline_keyboard: rows.map((r) => r.map((b) => ({ text: b.text, callback_data: b.data }))) } : null;
}

/** Ряды rich-кнопок для /start: <tg-button> с теми же callback_data. */
export function quickPromptRichRows(userId, lang) {
  return allRows(userId, lang).map(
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
