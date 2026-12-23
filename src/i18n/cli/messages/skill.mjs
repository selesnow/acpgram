// @ts-check
// Группа терминальных текстов: acpgram skill (установка навыка AcpGram в код-агенты)
export const cliMessages_skill = {
  'setup.skillAsk': {
    en: 'Install the AcpGram skill into your coding agents (they will create applications for you)?',
    ru: 'Установить в код-агенты навык AcpGram (агенты будут создавать приложения за вас)?',
    uk: 'Встановити в код-агенти навичку AcpGram (агенти створюватимуть застосунки за вас)?',
  },
  'appInit.next.skill': {
    en: '  • let your coding agent finish the application: acpgram skill install',
    ru: '  • пусть код-агент доделает приложение: acpgram skill install',
    uk: '  • нехай код-агент доробить застосунок: acpgram skill install',
  },
  'appCheck.msg.devskill': {
    en: 'The developer skill acpgram-app is inside the application — its users see it: acpgram skill uninstall --project "{path}"',
    ru: 'Внутри приложения лежит навык разработчика acpgram-app — его видят пользователи: acpgram skill uninstall --project "{path}"',
    uk: 'Усередині застосунку лежить навичка розробника acpgram-app — її бачать користувачі: acpgram skill uninstall --project "{path}"',
  },
  'skill.usage': {
    en: `Usage: acpgram skill <install|list|uninstall> [options]

Installs the AcpGram skill «acpgram-app» into coding agents: with it the agent creates and configures
AcpGram applications for you. Without options the command asks which agents and where.

Options:
  -a, --agent <ids>        agents, comma separated: {agents}
  -g, --global             for all projects of this user (default)
  -p, --project [folder]   only for one project (default: current folder)
  -y, --yes                do not ask questions
  --force                  overwrite or remove a copy changed by hand
  --allow-app-project      allow a project install inside an application (its users will see the skill)

Other agents: npx skills add selesnow/acpgram`,
    ru: `Использование: acpgram skill <install|list|uninstall> [параметры]

Ставит навык AcpGram «acpgram-app» в код-агенты: с ним агент сам создаёт и настраивает приложения AcpGram.
Без параметров команда спросит, в какие агенты и куда ставить.

Параметры:
  -a, --agent <id>         агенты через запятую: {agents}
  -g, --global             для всех проектов этого пользователя (по умолчанию)
  -p, --project [папка]    только для одного проекта (по умолчанию — текущая папка)
  -y, --yes                не задавать вопросов
  --force                  перезаписать или удалить копию, изменённую вручную
  --allow-app-project      разрешить установку внутрь приложения (навык увидят его пользователи)

Другие агенты: npx skills add selesnow/acpgram`,
    uk: `Використання: acpgram skill <install|list|uninstall> [параметри]

Встановлює навичку AcpGram «acpgram-app» у код-агенти: з нею агент сам створює та налаштовує застосунки AcpGram.
Без параметрів команда запитає, у які агенти й куди встановлювати.

Параметри:
  -a, --agent <id>         агенти через кому: {agents}
  -g, --global             для всіх проєктів цього користувача (за замовчуванням)
  -p, --project [тека]     лише для одного проєкту (за замовчуванням — поточна тека)
  -y, --yes                не ставити питань
  --force                  перезаписати або видалити копію, змінену вручну
  --allow-app-project      дозволити встановлення всередину застосунку (навичку побачать його користувачі)

Інші агенти: npx skills add selesnow/acpgram`,
  },
  'skill.err.action': { en: 'Unknown action: {action}', ru: 'Неизвестное действие: {action}', uk: 'Невідома дія: {action}' },
  'skill.err.flag': { en: 'Unknown option: {flag}', ru: 'Неизвестный параметр: {flag}', uk: 'Невідомий параметр: {flag}' },
  'skill.err.value': { en: '{flag} needs a value', ru: 'У {flag} должно быть значение', uk: 'У {flag} має бути значення' },
  'skill.err.scopes': { en: 'Use either --global or --project, not both', ru: 'Укажите либо --global, либо --project, но не оба', uk: 'Вкажіть або --global, або --project, але не обидва' },
  'skill.err.agent': { en: 'Unknown agent: {agent}. Known: {list}', ru: 'Неизвестный агент: {agent}. Известные: {list}', uk: 'Невідомий агент: {agent}. Відомі: {list}' },
  'skill.err.noTty': { en: 'No terminal to ask questions: add --yes (and --agent, --global or --project)', ru: 'Нет терминала, чтобы спросить: добавьте --yes (и --agent, --global или --project)', uk: 'Немає термінала, щоб запитати: додайте --yes (і --agent, --global або --project)' },
  'skill.err.noAgents': { en: 'No installed coding agent found — name it with --agent', ru: 'Установленные код-агенты не найдены — укажите нужный через --agent', uk: 'Встановлені код-агенти не знайдені — вкажіть потрібний через --agent' },
  'skill.err.failed': { en: 'skill command failed: {msg}', ru: 'Команда skill не выполнена: {msg}', uk: 'Команду skill не виконано: {msg}' },
  'skill.agents.title': { en: 'Which agents get the skill?', ru: 'В какие агенты поставить навык?', uk: 'У які агенти встановити навичку?' },
  'skill.agents.found': { en: 'installed', ru: 'установлен', uk: 'встановлено' },
  'skill.agents.keys': {
    en: '↑↓ move · space toggle · a all · Enter done',
    ru: '↑↓ выбор · пробел отметить · a все · Enter готово',
    uk: '↑↓ вибір · пробіл позначити · a усі · Enter готово',
  },
  'skill.agents.ask': { en: 'Numbers separated by commas, or all', ru: 'Номера через запятую или all — все', uk: 'Номери через кому або all — усі' },
  'skill.agents.bad': { en: 'Pick at least one agent from the list', ru: 'Выберите хотя бы одного агента из списка', uk: 'Виберіть хоча б одного агента зі списку' },
  'skill.scope.title': {
    en: 'Where to install?\n  1) globally — available in every project\n  2) this project only: {path}',
    ru: 'Куда поставить?\n  1) глобально — доступен в любом проекте\n  2) только в этот проект: {path}',
    uk: 'Куди встановити?\n  1) глобально — доступна в будь-якому проєкті\n  2) лише в цей проєкт: {path}',
  },
  'skill.scope.ask': { en: '1 or 2', ru: '1 или 2', uk: '1 або 2' },
  'skill.appProject': {
    en: '⚠️ {path} is an application: its users would see a skill installed here. This skill is for the application developer.',
    ru: '⚠️ {path} — это приложение: поставленный сюда навык увидят его пользователи. А навык предназначен разработчику приложения.',
    uk: '⚠️ {path} — це застосунок: встановлену сюди навичку побачать його користувачі. А навичка призначена розробнику застосунку.',
  },
  'skill.appProject.flag': { en: 'Use --global, or --allow-app-project if you really need it', ru: 'Используйте --global, а если это действительно нужно — --allow-app-project', uk: 'Використайте --global, а якщо це справді потрібно — --allow-app-project' },
  'skill.appProject.global': { en: 'Install globally instead?', ru: 'Поставить глобально?', uk: 'Встановити глобально?' },
  'skill.plan': { en: 'The skill {name} goes to:', ru: 'Навык {name} будет записан в:', uk: 'Навичку {name} буде записано в:' },
  'skill.confirm': { en: 'Install?', ru: 'Установить?', uk: 'Встановити?' },
  'skill.cancelled': { en: 'Cancelled, nothing changed', ru: 'Отменено, ничего не изменено', uk: 'Скасовано, нічого не змінено' },
  'skill.installed': { en: '✅ installed: {dir}', ru: '✅ установлен: {dir}', uk: '✅ встановлено: {dir}' },
  'skill.updated': { en: '✅ updated: {dir}', ru: '✅ обновлён: {dir}', uk: '✅ оновлено: {dir}' },
  'skill.same': { en: '✅ already up to date: {dir}', ru: '✅ уже актуален: {dir}', uk: '✅ вже актуальна: {dir}' },
  'skill.removed': { en: '✅ removed: {dir}', ru: '✅ удалён: {dir}', uk: '✅ видалено: {dir}' },
  'skill.done': {
    en: 'Start a new agent session and ask it, for example: «create an AcpGram application for …»',
    ru: 'Откройте новую сессию агента и попросите, например: «создай приложение AcpGram для …»',
    uk: 'Відкрийте нову сесію агента й попросіть, наприклад: «створи застосунок AcpGram для …»',
  },
  'skill.skip.modified': { en: '⚠️ skipped, changed by hand (use --force): {dir}', ru: '⚠️ пропущен, изменён вручную (перезаписать — --force): {dir}', uk: '⚠️ пропущено, змінено вручну (перезаписати — --force): {dir}' },
  'skill.skip.foreign': { en: '⚠️ skipped, installed not by AcpGram (use --force): {dir}', ru: '⚠️ пропущен, поставлен не через AcpGram (перезаписать — --force): {dir}', uk: '⚠️ пропущено, встановлено не через AcpGram (перезаписати — --force): {dir}' },
  'skill.skip.link': { en: '⚠️ skipped, this is a link — update it with the tool that created it: {dir}', ru: '⚠️ пропущен, это ссылка — обновите тем инструментом, который её создал: {dir}', uk: '⚠️ пропущено, це посилання — оновіть тим інструментом, який його створив: {dir}' },
  'skill.skip.newer': { en: '⚠️ skipped, installed by a newer AcpGram: {dir}', ru: '⚠️ пропущен, поставлен более новой версией AcpGram: {dir}', uk: '⚠️ пропущено, встановлено новішою версією AcpGram: {dir}' },
  'skill.list.empty': { en: 'The skill is not installed. Install it: acpgram skill install', ru: 'Навык не установлен. Установить: acpgram skill install', uk: 'Навичку не встановлено. Встановити: acpgram skill install' },
  'skill.list.title': { en: 'Skill {name}:', ru: 'Навык {name}:', uk: 'Навичка {name}:' },
  'skill.state.current': { en: 'up to date', ru: 'актуален', uk: 'актуальна' },
  'skill.state.outdated': { en: 'outdated', ru: 'устарел', uk: 'застаріла' },
  'skill.state.newer': { en: 'from a newer version', ru: 'от более новой версии', uk: 'від новішої версії' },
  'skill.state.modified': { en: 'changed by hand', ru: 'изменён вручную', uk: 'змінена вручну' },
  'skill.state.foreign': { en: 'installed not by AcpGram', ru: 'поставлен не через AcpGram', uk: 'встановлена не через AcpGram' },
  'skill.state.copy': { en: 'a copy installed not by AcpGram', ru: 'копия, поставленная не через AcpGram', uk: 'копія, встановлена не через AcpGram' },
  'skill.state.link': { en: 'link', ru: 'ссылка', uk: 'посилання' },
  'skill.uninstall.confirm': { en: 'Remove the skill from these folders?', ru: 'Удалить навык из этих папок?', uk: 'Видалити навичку з цих тек?' },
  'skill.refreshed': { en: 'AcpGram skill updated: {count}', ru: 'Навык AcpGram обновлён, папок: {count}', uk: 'Навичку AcpGram оновлено, тек: {count}' },
};
