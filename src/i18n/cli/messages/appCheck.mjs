// @ts-check
// Группа терминальных текстов: acpgram app check (проверка проекта приложения)
export const cliMessages_appCheck = {
  'appCheck.appUsage': {
    en: `Usage:
  acpgram app init [folder] [options]   create or complete an application project
  acpgram app check [folder] [options]  check an application project without changing anything
  acpgram app link [folder]             link the project to an instance
  acpgram app unlink                    unlink the project
  acpgram app engines [action]          list or change application engines
Run "acpgram app <command> --help" for details.`,
    ru: `Использование:
  acpgram app init [папка] [параметры]   создать или дополнить проект приложения
  acpgram app check [папка] [параметры]  проверить проект приложения, ничего не меняя
  acpgram app link [папка]               привязать проект к экземпляру
  acpgram app unlink                     снять привязку проекта
  acpgram app engines [действие]         список или смена движков приложения
Подробности: "acpgram app <команда> --help".`,
    uk: `Використання:
  acpgram app init [тека] [параметри]   створити або доповнити проєкт застосунку
  acpgram app check [тека] [параметри]  перевірити проєкт застосунку, нічого не змінюючи
  acpgram app link [тека]               прив’язати проєкт до екземпляра
  acpgram app unlink                    зняти прив’язку проєкту
  acpgram app engines [дія]             список або зміна рушіїв застосунку
Подробиці: "acpgram app <команда> --help".`,
  },
  'appCheck.usage': {
    en: `Usage: acpgram app check [folder] [options]

Checks that an Application Mode project is ready to run and prints the result.
Without a folder it takes APP_PROJECT from the selected instance's .env.
The command only reads: it changes no files, git state, .env or services.

Options:
  --json    print a machine-readable JSON report
  --strict  treat warnings as errors (non-zero exit code)
  --help    show this help`,
    ru: `Использование: acpgram app check [папка] [параметры]

Проверяет готовность проекта режима приложения к запуску и печатает результат.
Без папки берёт APP_PROJECT из .env выбранного экземпляра.
Команда только читает: не меняет файлы, git, .env и службы.

Параметры:
  --json    вывести машиночитаемый отчёт в JSON
  --strict  считать предупреждения ошибками (ненулевой код выхода)
  --help    показать эту справку`,
    uk: `Використання: acpgram app check [тека] [параметри]

Перевіряє готовність проєкту режиму застосунку до запуску й друкує результат.
Без теки бере APP_PROJECT із .env вибраного екземпляра.
Команда лише читає: не змінює файли, git, .env і служби.

Параметри:
  --json    вивести машиночитний звіт у JSON
  --strict  вважати попередження помилками (ненульовий код виходу)
  --help    показати цю довідку`,
  },

  // ---------- аргументы и путь ----------
  'appCheck.err.unknownFlag': { en: 'Unknown option: {flag}', ru: 'Неизвестный параметр: {flag}', uk: 'Невідомий параметр: {flag}' },
  'appCheck.err.extraArg': { en: 'Unexpected argument: {arg}', ru: 'Лишний аргумент: {arg}', uk: 'Зайвий аргумент: {arg}' },
  'appCheck.err.noProject': {
    en: 'APP_PROJECT is not set in the selected instance .env and no folder is given — pass one: acpgram app check [folder]',
    ru: 'В .env выбранного экземпляра не задан APP_PROJECT и папка не указана — передайте её: acpgram app check [папка]',
    uk: 'У .env вибраного екземпляра не задано APP_PROJECT і теку не вказано — передайте її: acpgram app check [тека]',
  },
  'appCheck.err.notDir': { en: 'Not a folder: {path}', ru: 'Это не папка: {path}', uk: 'Це не тека: {path}' },
  'appCheck.err.link': { en: 'Folder is a symbolic link — use its real path: {path}', ru: 'Папка — символическая ссылка, укажите её реальный путь: {path}', uk: 'Тека — символічне посилання, вкажіть її реальний шлях: {path}' },
  'appCheck.err.root': { en: 'Refusing to use a drive root: {path}', ru: 'Нельзя использовать корень диска: {path}', uk: 'Не можна використовувати корінь диска: {path}' },
  'appCheck.err.system': { en: 'Refusing to use a system folder: {path}', ru: 'Нельзя использовать системную папку: {path}', uk: 'Не можна використовувати системну теку: {path}' },
  'appCheck.err.botData': { en: 'Refusing: the folder is the AcpGram data folder or contains it: {path}', ru: 'Нельзя: папка совпадает с папкой данных AcpGram или содержит её: {path}', uk: 'Не можна: тека збігається з текою даних AcpGram або містить її: {path}' },
  'appCheck.err.ancestorFile': { en: 'A parent path is a file, not a folder: {path}', ru: 'Родительский путь — файл, а не папка: {path}', uk: 'Батьківський шлях — файл, а не тека: {path}' },
  'appCheck.err.noAccess': { en: 'No access to the folder: {path}', ru: 'Нет доступа к папке: {path}', uk: 'Немає доступу до теки: {path}' },
  'appCheck.err.failed': { en: 'app check failed: {msg}', ru: 'app check не завершён: {msg}', uk: 'app check не завершено: {msg}' },

  // ---------- вывод ----------
  'appCheck.title': { en: 'Checking application project: {path}\n', ru: 'Проверка проекта приложения: {path}\n', uk: 'Перевірка проєкту застосунку: {path}\n' },
  'appCheck.summary': {
    en: 'Result: {ok} ok, {warn} warnings, {fail} errors, {skip} skipped',
    ru: 'Итог: {ok} в порядке, {warn} предупреждений, {fail} ошибок, {skip} пропущено',
    uk: 'Підсумок: {ok} гаразд, {warn} попереджень, {fail} помилок, {skip} пропущено',
  },
  'appCheck.strictNote': {
    en: 'Strict mode: warnings are treated as errors.',
    ru: 'Строгий режим: предупреждения считаются ошибками.',
    uk: 'Суворий режим: попередження вважаються помилками.',
  },

  // ---------- сообщения проверок ----------
  'appCheck.msg.path.notFound': { en: 'Project folder not found', ru: 'Папка проекта не найдена', uk: 'Теку проєкту не знайдено' },
  'appCheck.msg.agents.ok': { en: 'AGENTS.md found', ru: 'AGENTS.md найден', uk: 'AGENTS.md знайдено' },
  'appCheck.msg.agents.missing': {
    en: 'AGENTS.md missing — run acpgram app init to add it',
    ru: 'AGENTS.md отсутствует — запустите acpgram app init, чтобы добавить его',
    uk: 'AGENTS.md відсутній — запустіть acpgram app init, щоб додати його',
  },
  'appCheck.msg.config.ok': {
    en: 'app.json is valid: “{name}”, default engine {engine}',
    ru: 'app.json валиден: «{name}», движок по умолчанию {engine}',
    uk: 'app.json валідний: «{name}», рушій за замовчуванням {engine}',
  },
  'appCheck.msg.config.missing': {
    en: '.acpgram/app.json not found — application mode will not start',
    ru: '.acpgram/app.json не найден — режим приложения не запустится',
    uk: '.acpgram/app.json не знайдено — режим застосунку не запуститься',
  },
  'appCheck.msg.config.invalid': { en: 'app.json has errors ({count}):', ru: 'В app.json есть ошибки ({count}):', uk: 'У app.json є помилки ({count}):' },
  'appCheck.msg.welcome.skip': { en: 'welcome file is not configured', ru: 'приветственный файл не задан', uk: 'вітальний файл не вказано' },
  'appCheck.msg.welcome.skipConfig': { en: 'welcome file check skipped: app.json is invalid', ru: 'проверка приветственного файла пропущена: app.json невалиден', uk: 'перевірку вітального файлу пропущено: app.json невалідний' },
  'appCheck.msg.welcome.ok': { en: 'welcome file found ({kb} KB)', ru: 'приветственный файл найден ({kb} КБ)', uk: 'вітальний файл знайдено ({kb} КБ)' },
  'appCheck.msg.welcome.missing': { en: 'welcome file “{file}” not found', ru: 'приветственный файл «{file}» не найден', uk: 'вітальний файл «{file}» не знайдено' },
  'appCheck.msg.welcome.notFile': { en: 'welcome path “{file}” is not a file', ru: 'путь приветствия «{file}» — не файл', uk: 'шлях вітання «{file}» — не файл' },
  'appCheck.msg.welcome.big': {
    en: 'welcome file “{file}” is larger than 8 KB and will not be shown in /start',
    ru: 'приветственный файл «{file}» больше 8 КБ и не будет показан в /start',
    uk: 'вітальний файл «{file}» більший за 8 КБ і не буде показаний у /start',
  },
  'appCheck.msg.help.skip': { en: 'help file is not configured', ru: 'файл справки не задан', uk: 'файл довідки не вказано' },
  'appCheck.msg.help.skipConfig': { en: 'help file check skipped: app.json is invalid', ru: 'проверка файла справки пропущена: app.json невалиден', uk: 'перевірку файлу довідки пропущено: app.json невалідний' },
  'appCheck.msg.help.ok': { en: 'help file found ({kb} KB)', ru: 'файл справки найден ({kb} КБ)', uk: 'файл довідки знайдено ({kb} КБ)' },
  'appCheck.msg.help.missing': { en: 'help file “{file}” not found', ru: 'файл справки «{file}» не найден', uk: 'файл довідки «{file}» не знайдено' },
  'appCheck.msg.help.notFile': { en: 'help path “{file}” is not a file', ru: 'путь справки «{file}» — не файл', uk: 'шлях довідки «{file}» — не файл' },
  'appCheck.msg.help.big': {
    en: 'help file “{file}” is larger than 16 KB and will not be shown in /help',
    ru: 'файл справки «{file}» больше 16 КБ и не будет показан в /help',
    uk: 'файл довідки «{file}» більший за 16 КБ і не буде показаний у /help',
  },
  'appCheck.msg.writable.none': { en: 'no writable folders configured', ru: 'папки для записи не заданы', uk: 'теки для запису не вказано' },
  'appCheck.msg.writable.skipConfig': { en: 'writable folders check skipped: app.json is invalid', ru: 'проверка папок для записи пропущена: app.json невалиден', uk: 'перевірку тек для запису пропущено: app.json невалідний' },
  'appCheck.msg.writable.ok': { en: 'writable folders exist: {list}', ru: 'папки для записи существуют: {list}', uk: 'теки для запису існують: {list}' },
  'appCheck.msg.writable.missing': { en: 'writable folders do not exist yet: {list}', ru: 'папки для записи ещё не созданы: {list}', uk: 'теки для запису ще не створено: {list}' },
  'appCheck.msg.writable.bad': { en: 'writable path is not a folder: {list}', ru: 'путь для записи — не папка: {list}', uk: 'шлях для запису — не тека: {list}' },
  'appCheck.msg.isolation.skipConfig': { en: 'settings isolation check skipped: app.json is invalid', ru: 'проверка изоляции настроек пропущена: app.json невалиден', uk: 'перевірку ізоляції налаштувань пропущено: app.json невалідний' },
  'appCheck.msg.isolation.ok': {
    en: 'settings isolation is on: global prompts, skills and MCP of code agents are not read',
    ru: 'изоляция настроек включена: глобальные промпты, навыки и MCP код-агентов не читаются',
    uk: 'ізоляцію налаштувань увімкнено: глобальні промпти, навички та MCP код-агентів не читаються',
  },
  'appCheck.msg.isolation.off': {
    en: 'settings isolation is off (isolated: false): global prompts, skills and MCP of the server account may be read',
    ru: 'изоляция настроек выключена (isolated: false): глобальные промпты, навыки и MCP учётной записи сервера могут читаться',
    uk: 'ізоляцію налаштувань вимкнено (isolated: false): глобальні промпти, навички та MCP облікового запису сервера можуть читатися',
  },
  'appCheck.msg.isolation.external': {
    en: 'external instruction/system config files remain visible ({count}):',
    ru: 'внешние файлы инструкций/системных настроек остаются видимыми ({count}):',
    uk: 'зовнішні файли інструкцій/системних налаштувань залишаються видимими ({count}):',
  },
  'appCheck.msg.home.skip': {
    en: 'shared application settings template (.acpgram/home) is not used',
    ru: 'шаблон общих настроек приложения (.acpgram/home) не используется',
    uk: 'шаблон спільних налаштувань застосунку (.acpgram/home) не використовується',
  },
  'appCheck.msg.home.ok': {
    en: 'shared application settings template is valid: {count} file(s) will be synced into every user environment',
    ru: 'шаблон общих настроек приложения корректен: {count} файл(ов) синхронизируется в среду каждого пользователя',
    uk: 'шаблон спільних налаштувань застосунку коректний: {count} файл(ів) синхронізується в середовище кожного користувача',
  },
  'appCheck.msg.home.bad': {
    en: 'shared settings template “{path}” must be a regular folder inside the project (not a link)',
    ru: 'шаблон общих настроек «{path}» должен быть обычной папкой внутри проекта (не ссылкой)',
    uk: 'шаблон спільних налаштувань «{path}» має бути звичайною текою всередині проєкту (не посиланням)',
  },
  'appCheck.msg.home.issues': {
    en: 'shared settings template has skipped entries ({count}):',
    ru: 'в шаблоне общих настроек есть пропущенные элементы ({count}):',
    uk: 'у шаблоні спільних налаштувань є пропущені елементи ({count}):',
  },
  'appCheck.msg.git.none': {
    en: 'no git repository found — the project guard will be off',
    ru: 'git-репозиторий не найден — защита проекта будет отключена',
    uk: 'git-репозиторій не знайдено — захист проєкту буде вимкнено',
  },
  'appCheck.msg.git.parent': {
    en: 'folder is inside another git repository ({root}) — make the app project its own repository',
    ru: 'папка внутри другого git-репозитория ({root}) — сделайте проект приложения отдельным репозиторием',
    uk: 'тека всередині іншого git-репозиторію ({root}) — зробіть проєкт застосунку окремим репозиторієм',
  },
  'appCheck.msg.git.unavailable': {
    en: 'git command not found — could not check the repository',
    ru: 'git не найден — не удалось проверить репозиторий',
    uk: 'git не знайдено — не вдалося перевірити репозиторій',
  },
  'appCheck.msg.git.noCommits': {
    en: 'git repository has no commits yet — the project guard needs at least one commit',
    ru: 'в git-репозитории ещё нет коммитов — для защиты проекта нужен хотя бы один коммит',
    uk: 'у git-репозиторії ще немає комітів — для захисту проєкту потрібен принаймні один коміт',
  },
  'appCheck.msg.git.worktree': {
    en: 'git repository uses a .git file (worktree) — the project lock is skipped',
    ru: 'у git-репозитория файл .git (worktree) — замок проекта не используется',
    uk: 'у git-репозиторію файл .git (worktree) — замок проєкту не використовується',
  },
  'appCheck.msg.git.dirty': {
    en: 'repository {head}: uncommitted tracked changes (the guard starts from the state before a turn)',
    ru: 'репозиторий {head}: есть незакоммиченные отслеживаемые изменения (страж работает от состояния до хода)',
    uk: 'репозиторій {head}: є незакомічені відстежувані зміни (вартівник працює від стану до ходу)',
  },
  'appCheck.msg.git.ok': { en: 'git repository with commits (HEAD {head})', ru: 'git-репозиторий с коммитами (HEAD {head})', uk: 'git-репозиторій із комітами (HEAD {head})' },
  'appCheck.msg.lock.free': { en: 'project lock is free', ru: 'замок проекта свободен', uk: 'замок проєкту вільний' },
  'appCheck.msg.lock.own': { en: 'project lock belongs to this instance', ru: 'замок проекта принадлежит этому экземпляру', uk: 'замок проєкту належить цьому екземпляру' },
  'appCheck.msg.lock.other': {
    en: 'project is locked by another running instance ({instance}) — that instance owns the application',
    ru: 'проект занят другим работающим экземпляром ({instance}) — приложением владеет он',
    uk: 'проєкт зайнятий іншим працюючим екземпляром ({instance}) — застосунком володіє він',
  },
  'appCheck.msg.lock.stale': {
    en: 'project lock of instance {instance} is stale — it will be taken over',
    ru: 'замок проекта экземпляра {instance} устарел — он будет перехвачен',
    uk: 'замок проєкту екземпляра {instance} застарів — його буде перехоплено',
  },
  'appCheck.msg.lock.dead': {
    en: 'project lock of instance {instance} belongs to a dead process — it will be taken over',
    ru: 'замок проекта экземпляра {instance} принадлежит завершённому процессу — он будет перехвачен',
    uk: 'замок проєкту екземпляра {instance} належить завершеному процесу — його буде перехоплено',
  },
};
