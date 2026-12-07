// @ts-check
// Домен словаря: проекты
export const messages_project = {
  // ---------- меню команд Telegram ----------
  'menu.project': { en: 'Choose the project (folder) the agent works in', ru: 'Выбрать проект (папку), в которой работает агент', uk: 'Обрати проєкт (папку), у якій працює агент' },
  'start.btn.project': { en: '📁 Project', ru: '📁 Проект', uk: '📁 Проєкт' },
  'help.project': { en: '/project — choose the project (folder) the agent works in', ru: '/project — выбрать проект (папку), в которой работает агент', uk: '/project — обрати проєкт (папку), у якій працює агент' },
  // ---------- проекты (/project) ----------
  'proj.unavailableRoot': { en: '⚠️ The folder is unavailable or outside {root}', ru: '⚠️ Папка недоступна или лежит вне {root}', uk: '⚠️ Папка недоступна або розташована поза {root}' },
  'proj.unavailableMine': { en: '⚠️ The folder is unavailable or outside your workspace', ru: '⚠️ Папка недоступна или лежит вне вашего пространства', uk: '⚠️ Папка недоступна або розташована поза вашим простором' },
  'proj.new': { en: '➕ New project', ru: '➕ Новый проект', uk: '➕ Новий проєкт' },
  'proj.newAsk': {
    en: '➕ Send the name of the new project folder. It will be created in {dir}.',
    ru: '➕ Отправьте название папки нового проекта. Она будет создана в {dir}.',
    uk: '➕ Надішліть назву папки нового проєкту. Її буде створено в {dir}.',
  },
  'proj.newBad': {
    en: '⚠️ This name will not work. Use letters, digits, spaces, “-” and “_”, up to 64 characters, not starting with a dot. Send another name.',
    ru: '⚠️ Такое название не подойдёт. Используйте буквы, цифры, пробел, «-» и «_», до 64 символов, не с точки. Отправьте другое название.',
    uk: '⚠️ Така назва не підійде. Використовуйте літери, цифри, пробіл, «-» і «_», до 64 символів, не з крапки. Надішліть іншу назву.',
  },
  'proj.newFail': { en: '⚠️ Could not create the folder: {msg}', ru: '⚠️ Не удалось создать папку: {msg}', uk: '⚠️ Не вдалося створити папку: {msg}' },
  'proj.newCancelled': { en: '✖ The project was not created.', ru: '✖ Проект не создан.', uk: '✖ Проєкт не створено.' },
  'proj.notFound': { en: '⚠️ The folder was not found or is unavailable', ru: '⚠️ Папка не найдена или недоступна', uk: '⚠️ Папку не знайдено або вона недоступна' },
  'proj.same': { en: '📁 Project already selected: {p}', ru: '📁 Проект уже выбран: {p}', uk: '📁 Проєкт уже обрано: {p}' },
  'proj.set': { en: '📁 Project: {p}\nA new session starts with the next request.', ru: '📁 Проект: {p}\nНовая сессия начнётся со следующего запроса.', uk: '📁 Проєкт: {p}\nНова сесія почнеться з наступного запиту.' },
  'proj.nav': { en: '📂 {dir}\nCurrent project: {cur}', ru: '📂 {dir}\nТекущий проект: {cur}', uk: '📂 {dir}\nПоточний проєкт: {cur}' },
  'proj.noSub': { en: '(no subfolders)', ru: '(вложенных папок нет)', uk: '(вкладених папок немає)' },
  'proj.recentLegend': { en: '🕘 — recent projects', ru: '🕘 — недавние проекты', uk: '🕘 — нещодавні проєкти' },
  'proj.up': { en: '⬆️ Up', ru: '⬆️ Вверх', uk: '⬆️ Вгору' },
  'proj.choose': { en: '✅ Select this folder', ru: '✅ Выбрать эту папку', uk: '✅ Обрати цю папку' },
  'proj.stale': { en: 'The button is outdated, run /project again', ru: 'Кнопка устарела, вызовите /project заново', uk: 'Кнопка застаріла, викличте /project знову' },
  'proj.noFolder': { en: 'The folder is unavailable', ru: 'Папка недоступна', uk: 'Папка недоступна' },
  'proj.none': { en: 'Nothing found for «{q}». /project — choose with the buttons.', ru: 'Ничего не найдено по запросу «{q}». /project — выбрать кнопками.', uk: 'Нічого не знайдено за запитом «{q}». /project — обрати кнопками.' },
  'proj.found': { en: 'Folders found: {n}. Choose a project:{note}', ru: 'Найдено папок: {n}. Выберите проект:{note}', uk: 'Знайдено папок: {n}. Оберіть проєкт:{note}' },
  'proj.moreResults': { en: '\nThe first results are shown, refine your query.', ru: '\nПоказаны первые результаты, уточните запрос.', uk: '\nПоказано перші результати, уточніть запит.' },
};
