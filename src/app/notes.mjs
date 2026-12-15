// @ts-check
// Подсказки агенту для пользователя приложения (служебный текст для агента — на английском).
// Вместо подсказок разработчика (Git, «положите секрет через /files») агент получает описание своей роли в приложении.

/**
 * Подсказка о секретах для пользователя приложения. Секреты в проекте принадлежат разработчику приложения, а не
 * пользователю: просить прислать значение в чат или положить его через /files нельзя.
 */
export const APP_SECRETS_NOTE =
  '[AcpGram] Files such as .env, .Renviron, private keys and credentials in the project hold the application\'s secrets. ' +
  'Do not open or print them and never show, quote or repeat their values in replies, commands or files you send; refer to settings by name. ' +
  'Code you write may load them at run time, that is what they are for. If a secret value is needed or missing, do not ask the user ' +
  'to send it in the chat: tell them to contact the developer of this application.';

/**
 * Подсказка о роли: пользователь — не разработчик, проект приложения (AGENTS.md, навыки, библиотеки) менять нельзя,
 * временные скрипты и результаты — только в папках writable (если они заданы).
 * @param {{writable?: string[], personal?: boolean}} [o]
 */
export function appRoleNote({ writable = [], personal = false } = {}) {
  const where = writable.length
    ? `Write scripts, temporary files and results only inside: ${writable.map((w) => `"${w}"`).join(', ')} (relative to the project folder).`
    : 'Do not create or change files inside the project folder; use the temporary folder of the system for scripts and results.';
  const own = personal && writable.length ? ' These are the personal folders of this user (the environment variable ACPGRAM_WORKDIR holds the absolute path of the first one): never read, list, change or send files from the folders of other users next to them.' : '';
  return (
    '[AcpGram] You work inside a ready-made application for a non-technical user: they ask for results (data, reports, tables), not for development. ' +
    'Do not modify the application itself: AGENTS.md, skills, libraries, configuration and existing project files must stay unchanged. ' +
    `${where}${own} The email of the user (for access to documents) is in the environment variable ACPGRAM_EMAIL and their time zone in ACPGRAM_TZ; the email may be empty if the user has not set it. ` +
    `Answer in the language of the user, in plain words, without server paths or technical details; ` +
    'if a request cannot be done with the skills and tools you have, say so and suggest contacting the application\'s developers.'
  );
}

/**
 * Метка новой темы для пользователя приложения: агент не создаёт тему сам, а предлагает её — бот покажет кнопку.
 * Служебный текст для агента — на английском.
 */
export const APP_TOPIC_NOTE =
  '[AcpGram] If the user switches to an unrelated task, you may suggest a fresh dialog: put a marker on its own line in your reply: ' +
  '[[topic: <short topic title, 2-5 words, in the language of the user\'s message, no emoji>]] — AcpGram shows the user a button to open the topic ' +
  'and nothing is created until they tap it. Do not use it for follow-up questions on the same task.';

/**
 * Набор подсказок для пользователя приложения вместо подсказок разработчика (Git и секреты через /files).
 * @param {{writable?: string[], personal?: boolean}} [o]
 */
export const appNotes = (o = {}) => [APP_SECRETS_NOTE, appRoleNote(o)];
