// @ts-check
// Группа терминальных текстов: acpgram app init (скаффолдер проекта приложения)
export const cliMessages_appInit = {
  'appInit.usage': {
    en: `Usage: acpgram app init [folder] [options]

Creates or completes an AcpGram application project in a folder:
  .acpgram/app.json, AGENTS.md, welcome.md, .gitignore and writable folders.

Options:
  --name <name>             application name (default: folder name)
  --engine <id>             default engine (default: opencode)
  --model <model>           fixed model for the engine (default: any)
  --writable <dir1,dir2>    folders writable for the agent (default: work,output)
  --no-git                  do not initialize a git repository
  --yes                     accept defaults, do not ask questions
  --dry-run                 show the plan without changing anything`,
    ru: `Использование: acpgram app init [папка] [параметры]

Создаёт или дополняет проект приложения AcpGram в папке:
  .acpgram/app.json, AGENTS.md, welcome.md, .gitignore и папки для записи.

Параметры:
  --name <название>             название приложения (по умолчанию — имя папки)
  --engine <id>                 движок по умолчанию (по умолчанию opencode)
  --model <модель>              фиксированная модель движка (по умолчанию любая)
  --writable <папка1,папка2>    папки, куда агенту разрешена запись (по умолчанию work,output)
  --no-git                      не создавать git-репозиторий
  --yes                         принять значения по умолчанию, не задавать вопросов
  --dry-run                     показать план, ничего не меняя`,
    uk: `Використання: acpgram app init [тека] [параметри]

Створює або доповнює проєкт застосунку AcpGram у теці:
  .acpgram/app.json, AGENTS.md, welcome.md, .gitignore і теки для запису.

Параметри:
  --name <назва>                назва застосунку (за замовчуванням — ім’я теки)
  --engine <id>                 рушій за замовчуванням (за замовчуванням opencode)
  --model <модель>              фіксована модель рушія (за замовчуванням будь-яка)
  --writable <тека1,тека2>      теки, куди агенту дозволено запис (за замовчуванням work,output)
  --no-git                      не створювати git-репозиторій
  --yes                         прийняти значення за замовчуванням, не ставити питань
  --dry-run                     показати план, нічого не змінюючи`,
  },

  // ---------- мастер ----------
  'appInit.askFolder': { en: 'Application project folder', ru: 'Папка проекта приложения', uk: 'Тека проєкту застосунку' },
  'appInit.askName': { en: 'Application name', ru: 'Название приложения', uk: 'Назва застосунку' },
  'appInit.askEngine': { en: 'Default engine ({list})', ru: 'Движок по умолчанию ({list})', uk: 'Рушій за замовчуванням ({list})' },
  'appInit.askModel': { en: 'Fixed model (empty — any)', ru: 'Фиксированная модель (пусто — любая)', uk: 'Фіксована модель (порожньо — будь-яка)' },
  'appInit.askWritable': {
    en: 'Folders writable for the agent (comma-separated)',
    ru: 'Папки, куда агенту разрешена запись (через запятую)',
    uk: 'Теки, куди агенту дозволено запис (через кому)',
  },

  // ---------- проверка папки ----------
  'appInit.scan.skeleton': {
    en: 'App project files found: {list}',
    ru: 'Найдены файлы проекта приложения: {list}',
    uk: 'Знайдено файли проєкту застосунку: {list}',
  },
  'appInit.scan.unrelated': {
    en: 'The folder is not empty and does not look like an AcpGram app project ({count} items, for example: {sample}). Existing files will not be changed.',
    ru: 'Папка не пустая и не похожа на проект приложения AcpGram (элементов: {count}, например: {sample}). Существующие файлы не изменятся.',
    uk: 'Тека не порожня й не схожа на проєкт застосунку AcpGram (елементів: {count}, наприклад: {sample}). Наявні файли не зміняться.',
  },
  'appInit.confirm.skeleton': {
    en: 'Add the missing application files to this folder?',
    ru: 'Добавить в эту папку недостающие файлы приложения?',
    uk: 'Додати до цієї теки відсутні файли застосунку?',
  },
  'appInit.confirm.unrelated': {
    en: 'Continue in this folder? Only missing files will be created; existing files stay untouched.',
    ru: 'Продолжить в этой папке? Будут созданы только недостающие файлы, существующие останутся без изменений.',
    uk: 'Продовжити в цій теці? Буде створено лише відсутні файли, наявні залишаться без змін.',
  },

  // ---------- план и результат ----------
  'appInit.plan.title': { en: 'Plan for {path}:', ru: 'План для {path}:', uk: 'План для {path}:' },
  'appInit.plan.file': { en: '  + create file    {path}', ru: '  + создать файл   {path}', uk: '  + створити файл  {path}' },
  'appInit.plan.dir': { en: '  + create folder  {path}', ru: '  + создать папку  {path}', uk: '  + створити теку  {path}' },
  'appInit.plan.keep': { en: '  = keep as is     {path}', ru: '  = оставить как есть {path}', uk: '  = залишити як є {path}' },
  'appInit.plan.dry': {
    en: 'Dry run: nothing has been changed.',
    ru: 'Пробный прогон: ничего не изменено.',
    uk: 'Пробний прогін: нічого не змінено.',
  },
  'appInit.res.created': { en: '  ✅ created {path}', ru: '  ✅ создано {path}', uk: '  ✅ створено {path}' },
  'appInit.res.kept': { en: '  • kept unchanged {path}', ru: '  • оставлено без изменений {path}', uk: '  • залишено без змін {path}' },
  'appInit.plan.git': {
    en: '  + initialize git and commit the files created now',
    ru: '  + инициализировать git и закоммитить созданные сейчас файлы',
    uk: '  + ініціалізувати git і закомітити створені зараз файли',
  },
  'appInit.cancelled': { en: 'Cancelled, nothing changed.', ru: 'Отменено, изменений нет.', uk: 'Скасовано, змін немає.' },

  // ---------- git ----------
  'appInit.git.ask': {
    en: 'Initialize a git repository and commit only the files created now?',
    ru: 'Инициализировать git-репозиторий и закоммитить только созданные сейчас файлы?',
    uk: 'Ініціалізувати git-репозиторій і закомітити лише створені зараз файли?',
  },
  'appInit.git.initOk': { en: 'git repository initialized', ru: 'git-репозиторий инициализирован', uk: 'git-репозиторій ініціалізовано' },
  'appInit.git.commitOk': { en: 'initial commit created', ru: 'первый коммит создан', uk: 'перший коміт створено' },
  'appInit.git.commitFail': {
    en: 'git repository initialized, but the first commit was not created: {msg}. Configure git (git config --global user.name and user.email) and commit the files manually.',
    ru: 'git-репозиторий инициализирован, но первый коммит не создан: {msg}. Настройте git (git config --global user.name и user.email) и закоммитьте файлы вручную.',
    uk: 'git-репозиторій ініціалізовано, але перший коміт не створено: {msg}. Налаштуйте git (git config --global user.name і user.email) і закомітьте файли вручну.',
  },
  'appInit.git.initFail': {
    en: 'could not initialize git: {msg}',
    ru: 'не удалось инициализировать git: {msg}',
    uk: 'не вдалося ініціалізувати git: {msg}',
  },
  'appInit.git.existing': {
    en: 'git repository already exists — nothing was committed',
    ru: 'git-репозиторий уже есть — коммиты не создавались',
    uk: 'git-репозиторій уже є — коміти не створювалися',
  },
  'appInit.git.noCommits': {
    en: 'warning: the git repository has no commits yet — the project guard needs at least one commit',
    ru: 'предупреждение: в git-репозитории ещё нет коммитов — для защиты проекта нужен хотя бы один коммит',
    uk: 'попередження: у git-репозиторії ще немає комітів — для захисту проєкту потрібен принаймні один коміт',
  },
  'appInit.git.insideParent': {
    en: 'warning: the folder is inside another git repository ({root}) — no new repository was created; make the app project its own git repository',
    ru: 'предупреждение: папка находится внутри другого git-репозитория ({root}) — новый репозиторий не создавался; сделайте проект приложения отдельным git-репозиторием',
    uk: 'попередження: тека розташована всередині іншого git-репозиторію ({root}) — новий репозиторій не створювався; зробіть проєкт застосунку окремим git-репозиторієм',
  },
  'appInit.git.unavailable': {
    en: 'warning: git was not found — the repository was not initialized',
    ru: 'предупреждение: git не найден — репозиторий не инициализирован',
    uk: 'попередження: git не знайдено — репозиторій не ініціалізовано',
  },
  'appInit.git.skipped': {
    en: 'git step skipped (--no-git)',
    ru: 'шаг git пропущен (--no-git)',
    uk: 'крок git пропущено (--no-git)',
  },

  // ---------- предупреждения ----------
  'appInit.warn.lock': {
    en: 'warning: the project is owned by another running AcpGram instance ({instance}); stop it or set APP_PROJECT on that instance',
    ru: 'предупреждение: проект занят другим работающим экземпляром AcpGram ({instance}); остановите его или задайте APP_PROJECT у того экземпляра',
    uk: 'попередження: проєкт зайнятий іншим працюючим екземпляром AcpGram ({instance}); зупиніть його або вкажіть APP_PROJECT у тому екземплярі',
  },
  'appInit.warn.gitignore': {
    en: 'warning: existing .gitignore kept unchanged — make sure it ignores .env and .Renviron',
    ru: 'предупреждение: существующий .gitignore оставлен без изменений — проверьте, что он игнорирует .env и .Renviron',
    uk: 'попередження: наявний .gitignore залишено без змін — перевірте, що він ігнорує .env і .Renviron',
  },
  'appInit.warn.welcomeMissing': {
    en: 'warning: welcome file “{file}” not found in the project',
    ru: 'предупреждение: приветственный файл «{file}» не найден в проекте',
    uk: 'попередження: вітальний файл «{file}» не знайдено в проєкті',
  },
  'appInit.warn.welcomeBig': {
    en: 'warning: welcome file “{file}” is larger than 8 KB and will not be shown in /start',
    ru: 'предупреждение: приветственный файл «{file}» больше 8 КБ и не будет показан в /start',
    uk: 'попередження: вітальний файл «{file}» більший за 8 КБ і не буде показаний у /start',
  },
  'appInit.warn.helpMissing': {
    en: 'warning: help file “{file}” not found in the project',
    ru: 'предупреждение: файл справки «{file}» не найден в проекте',
    uk: 'попередження: файл довідки «{file}» не знайдено в проєкті',
  },
  'appInit.warn.helpBig': {
    en: 'warning: help file “{file}” is larger than 16 KB and will not be shown in /help',
    ru: 'предупреждение: файл справки «{file}» больше 16 КБ и не будет показан в /help',
    uk: 'попередження: файл довідки «{file}» більший за 16 КБ і не буде показаний у /help',
  },

  // ---------- ошибки ----------
  'appInit.err.argValue': { en: '{flag} needs a value', ru: 'У {flag} должно быть значение', uk: 'У {flag} має бути значення' },
  'appInit.err.argTwice': { en: '{flag} is given more than once', ru: '{flag} указан больше одного раза', uk: '{flag} указано більше одного разу' },
  'appInit.err.unknownFlag': { en: 'Unknown option: {flag}', ru: 'Неизвестный параметр: {flag}', uk: 'Невідомий параметр: {flag}' },
  'appInit.err.extraArg': { en: 'Unexpected argument: {arg}', ru: 'Лишний аргумент: {arg}', uk: 'Зайвий аргумент: {arg}' },
  'appInit.err.notDir': { en: 'Not a folder: {path}', ru: 'Это не папка: {path}', uk: 'Це не тека: {path}' },
  'appInit.err.link': { en: 'Folder is a symbolic link — use its real path: {path}', ru: 'Папка — символическая ссылка, укажите её реальный путь: {path}', uk: 'Тека — символічне посилання, вкажіть її реальний шлях: {path}' },
  'appInit.err.root': { en: 'Refusing to use a drive root: {path}', ru: 'Нельзя использовать корень диска: {path}', uk: 'Не можна використовувати корінь диска: {path}' },
  'appInit.err.system': { en: 'Refusing to use a system folder: {path}', ru: 'Нельзя использовать системную папку: {path}', uk: 'Не можна використовувати системну теку: {path}' },
  'appInit.err.botData': { en: 'Refusing: the folder is the AcpGram data folder or contains it: {path}', ru: 'Нельзя: папка совпадает с папкой данных AcpGram или содержит её: {path}', uk: 'Не можна: тека збігається з текою даних AcpGram або містить її: {path}' },
  'appInit.err.ancestorFile': { en: 'A parent path is a file, not a folder: {path}', ru: 'Родительский путь — файл, а не папка: {path}', uk: 'Батьківський шлях — файл, а не тека: {path}' },
  'appInit.err.noAccess': { en: 'No write access: {path}', ru: 'Нет прав на запись: {path}', uk: 'Немає прав на запис: {path}' },
  'appInit.err.unknownEngine': { en: 'Unknown engine «{engine}». Available: {list}', ru: 'Неизвестный движок «{engine}». Доступны: {list}', uk: 'Невідомий рушій «{engine}». Доступні: {list}' },
  'appInit.err.badWritable': { en: 'Invalid writable folder: {path}', ru: 'Некорректная папка для записи: {path}', uk: 'Некоректна тека для запису: {path}' },
  'appInit.err.confirmNeeded': {
    en: 'The folder is not empty; in non-interactive mode add --yes to confirm: {path}',
    ru: 'Папка не пустая; в неинтерактивном режиме добавьте --yes для подтверждения: {path}',
    uk: 'Тека не порожня; у неінтерактивному режимі додайте --yes для підтвердження: {path}',
  },
  'appInit.err.configErrors': {
    en: 'app.json has errors:',
    ru: 'В app.json есть ошибки:',
    uk: 'У app.json є помилки:',
  },
  'appInit.err.write': { en: 'Could not write {path}: {msg}', ru: 'Не удалось записать {path}: {msg}', uk: 'Не вдалося записати {path}: {msg}' },
  'appInit.err.failed': { en: 'app init failed: {msg}', ru: 'app init не завершён: {msg}', uk: 'app init не завершено: {msg}' },

  // ---------- итог и следующие шаги ----------
  'appInit.done': { en: 'Project ready: {path}', ru: 'Проект готов: {path}', uk: 'Проєкт готовий: {path}' },
  'appInit.next.title': { en: 'Next steps:', ru: 'Следующие шаги:', uk: 'Наступні кроки:' },
  'appInit.next.current': {
    en: '  • current instance: add APP_PROJECT={path} to .env or set it in /settings → Application',
    ru: '  • текущий экземпляр: добавьте APP_PROJECT={path} в .env или задайте в /settings → «Приложение»',
    uk: '  • поточний екземпляр: додайте APP_PROJECT={path} у .env або вкажіть у /settings → «Застосунок»',
  },
  'appInit.next.newInstance': {
    en: '  • separate instance: acpgram --home <folder> setup, then acpgram --instance <name> service install',
    ru: '  • отдельный экземпляр: acpgram --home <папка> setup, затем acpgram --instance <имя> service install',
    uk: '  • окремий екземпляр: acpgram --home <тека> setup, потім acpgram --instance <ім’я> service install',
  },
  'appInit.next.guard': {
    en: '  • the project guard works only in a git repository with at least one commit',
    ru: '  • защита проекта работает только в git-репозитории с хотя бы одним коммитом',
    uk: '  • захист проєкту працює лише в git-репозиторії з принаймні одним комітом',
  },

  // ---------- шаблоны файлов ----------
  'appInit.tpl.welcome': {
    en: `# {name}

Welcome to the application!

Describe here how to use the application and what questions to ask it (TODO).`,
    ru: `# {name}

Добро пожаловать в приложение!

Опишите здесь, как пользоваться приложением и какие задачи ему ставить (TODO).`,
    uk: `# {name}

Ласкаво просимо до застосунку!

Опишіть тут, як користуватися застосунком і які завдання йому ставити (TODO).`,
  },
  'appInit.tpl.help': {
    en: `# {name} — help

How to use the application (TODO).

## How to ask

Describe how to phrase a request and what to include (TODO).

## What it can do

List the main tasks and capabilities (TODO).

## Where results are saved

Describe folders and files with results (TODO).`,
    ru: `# {name} — справка

Как пользоваться приложением (TODO).

## Как ставить задачу

Опишите, как формулировать запрос и что указать в нём (TODO).

## Что умеет

Перечислите основные задачи и возможности (TODO).

## Где лежат результаты

Опишите папки и файлы с результатами (TODO).`,
    uk: `# {name} — довідка

Як користуватися застосунком (TODO).

## Як ставити завдання

Опишіть, як формулювати запит і що вказати в ньому (TODO).

## Що вміє

Перелічіть основні завдання й можливості (TODO).

## Де лежать результати

Опишіть теки та файли з результатами (TODO).`,
  },
  'appInit.tpl.agents': {
    en: `# {name}

This is an AcpGram application project: the bot works as a shell over this project for users who do not work with code directly.

## Purpose

Describe here what this application does and for whom (TODO).

## Rules

- Answer in the language of the user.
- Never open, print or send secrets: .env, .Renviron, keys and tokens. The administrator adds secrets through /files or the project environment.
- Write results only to folders allowed in .acpgram/app.json (writable). Do not edit .acpgram/app.json and other project files outside those folders.
- If you need data for a skill, prefer MCP servers that keep credentials themselves.

## Skills and MCP

- Put application skills into \`.claude/skills/<name>/SKILL.md\` (Claude Code) or \`.agents/skills/<name>/SKILL.md\` (other engines).
- Configure MCP servers for the chosen engine; keep credentials in .env and do not commit them.
- Shared settings, prompts, skills and MCP for all application users: put them in the project or in \`.acpgram/home/\` — it mirrors the isolated \`HOME\` of every user (for example \`.acpgram/home/.claude/CLAUDE.md\`, \`.claude/skills/…\`, \`.gemini/settings.json\`, \`.config/opencode/opencode.json\`). Global settings of agents on the server are not read (application isolation is on by default).

## Before finishing

- Summarize what was done and where the results are saved.`,
    ru: `# {name}

Это проект приложения AcpGram: бот работает оболочкой над этим проектом для пользователей, которые не работают с кодом напрямую.

## Назначение

Опишите здесь, что делает приложение и для кого оно (TODO).

## Правила

- Отвечайте на языке пользователя.
- Никогда не открывайте, не выводите и не отправляйте секреты: .env, .Renviron, ключи и токены. Администратор добавляет секреты через /files или окружение проекта.
- Записывайте результаты только в папки, разрешённые в .acpgram/app.json (writable). Не редактируйте .acpgram/app.json и другие файлы проекта вне этих папок.
- Если навыку нужны данные, используйте MCP-серверы, которые сами хранят учётные данные.

## Навыки и MCP

- Навыки приложения кладите в \`.claude/skills/<имя>/SKILL.md\` (Claude Code) или \`.agents/skills/<имя>/SKILL.md\` (остальные движки).
- Настройте MCP-серверы для выбранного движка; секреты держите в .env и не коммитьте их.
- Общие настройки, промпты, навыки и MCP для всех пользователей приложения: кладите их в проект или в \`.acpgram/home/\` — он повторяет изолированный \`HOME\` каждого пользователя (например, \`.acpgram/home/.claude/CLAUDE.md\`, \`.claude/skills/…\`, \`.gemini/settings.json\`, \`.config/opencode/opencode.json\`). Глобальные настройки агентов на сервере не читаются (изоляция приложения включена по умолчанию).

## Перед завершением

- Кратко опишите, что сделано и где лежат результаты.`,
    uk: `# {name}

Це проєкт застосунку AcpGram: бот працює оболонкою над цим проєктом для користувачів, які не працюють із кодом напряму.

## Призначення

Опишіть тут, що робить застосунок і для кого він (TODO).

## Правила

- Відповідайте мовою користувача.
- Ніколи не відкривайте, не виводьте й не надсилайте секрети: .env, .Renviron, ключі та токени. Адміністратор додає секрети через /files або оточення проєкту.
- Записуйте результати лише до тек, дозволених у .acpgram/app.json (writable). Не редагуйте .acpgram/app.json та інші файли проєкту поза цими теками.
- Якщо навичці потрібні дані, використовуйте MCP-сервери, які самі зберігають облікові дані.

## Навички та MCP

- Навички застосунку кладіть у \`.claude/skills/<назва>/SKILL.md\` (Claude Code) або \`.agents/skills/<назва>/SKILL.md\` (інші рушії).
- Налаштуйте MCP-сервери для вибраного рушія; секрети тримайте в .env і не комітьте їх.
- Спільні налаштування, промпти, навички та MCP для всіх користувачів застосунку: кладіть їх у проєкт або в \`.acpgram/home/\` — він повторює ізольований \`HOME\` кожного користувача (наприклад, \`.acpgram/home/.claude/CLAUDE.md\`, \`.claude/skills/…\`, \`.gemini/settings.json\`, \`.config/opencode/opencode.json\`). Глобальні налаштування агентів на сервері не читаються (ізоляція застосунку увімкнена за замовчуванням).

## Перед завершенням

- Коротко опишіть, що зроблено і де лежать результати.`,
  },
};
