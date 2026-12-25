// Кто получает то, что бот ждёт от пользователя. Виды, сроки, секретность и получатели объявляют фичи (features/) —
// здесь им передаются обработчики экранов, а объявления только перебираются.
//   text — следующее текстовое сообщение; file — файл; request — превращается в запрос агенту;
//   viaSettings — принимает /settings вместе со своими ожиданиями; viaAgent — текст идёт агенту, вид читается по ответу.
// text вызывает onPendingInput, file и request — разбор сообщения (подключаются в bot.mjs); via* — только пометка,
// где вид принимают на самом деле. devOnly — экраны разработчика: у пользователя приложения их ввод не перехватывается.
import { allFeatures } from './features/index.mjs';
import { buildInputs } from './features/table.mjs';
import { onFeedbackInput } from './feedbackUi.mjs';
import { onFileInput, isFileTail, onFileUpload, swallowFileTail } from './filesUi.mjs';
import { onGitInput } from './gitUi.mjs';
import { onProfileInput } from './profileUi.mjs';
import { onProjectNameInput } from './projectsUi.mjs';
import { onQuickPromptInput } from './quickPromptsUi.mjs';
import { onSkillSearchInput, takeSkillTask } from './skillsWire.mjs';
import { onSupportInput } from './supportUi.mjs';
import { onTemplateInput } from './templatesUi.mjs';

const features = allFeatures({
  onFeedbackInput, onFileInput, isFileTail, onFileUpload, swallowFileTail, onGitInput, onProfileInput, onProjectNameInput,
  onQuickPromptInput, onSkillSearchInput, takeSkillTask, onSupportInput, onTemplateInput,
});

export const INPUT_CONSUMERS = Object.freeze(buildInputs(features));

/**
 * Отдаёт текст тому, кто его ждёт. true — обработан здесь и агенту не передаётся.
 * @param {{messageId?: number|null, appUser?: boolean}} [o]
 */
export async function onPendingInput(st, text, { messageId = null, appUser = false } = {}) {
  for (const feature of features) {
    const taken = feature.intercept?.(st, { messageId, appUser });
    if (taken) return taken;
  }
  const kind = st.pendingInput?.kind;
  const consumer = Object.hasOwn(INPUT_CONSUMERS, kind ?? '') ? INPUT_CONSUMERS[kind] : null;
  if (!consumer?.text || (appUser && consumer.devOnly)) return false;
  return consumer.text(st, text, { messageId });
}
