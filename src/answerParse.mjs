// Разбор готового ответа агента: метки управления ботом вынимаются из текста, и здесь же решается, какие из них
// в этом диалоге действуют. Чистая функция: Telegram и состояние диалога не трогает.
import { ASK_PLACEHOLDER, extractAsks } from './asks.mjs';
import { FILE_PLACEHOLDER, extractSendMarks } from './files.mjs';
import { extractGitMarks } from './gitMarks.mjs';
import { extractScheduleMarks } from './schedule/marks.mjs';
import { extractTitle, extractTopicMarks } from './topics.mjs';
import { neutralizeTgTags } from './ui.mjs';

/**
 * @param {string} answer ответ агента целиком
 * @param {object} context
 * @param {(s: string) => string} context.clean очистка ответа движком и маскирование секретов
 * @param {boolean} context.group диалог в группе
 * @param {boolean} context.appUser пользователь приложения
 * @param {boolean} context.scheduled ход запущен подпиской
 * @param {boolean} context.scheduleAllowed расписание пользователю разрешено
 * @returns text — текст с метками мест для файлов и кнопок; answerText — он же без них
 */
export function parseAnswer(answer, { clean, group, appUser, scheduled, scheduleAllowed }) {
  const titled = extractTitle(neutralizeTgTags(clean(answer)));
  const topical = extractTopicMarks(titled.text);
  // метки расписания и git вырезаются всегда, а действие предлагается только тому, кому оно разрешено
  const scheduling = extractScheduleMarks(topical.text);
  const gitMarks = extractGitMarks(scheduling.text);
  const asked = extractAsks(gitMarks.text);
  const sent = extractSendMarks(asked.text, { placeholders: true });
  return {
    text: sent.text,
    answerText: sent.text.replace(FILE_PLACEHOLDER, '').replace(ASK_PLACEHOLDER, '').trim(),
    paths: sent.paths,
    asks: asked.asks,
    title: titled.title,
    topics: topical.topics,
    schedules: !scheduled && !group && scheduleAllowed ? scheduling.marks : [],
    gitActions: appUser ? [] : gitMarks.actions, // у пользователя приложения Git закрыт
  };
}
