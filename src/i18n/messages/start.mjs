// @ts-check
// Домен словаря: экран /start и уровни доступа
export const messages_start = {
  // ---------- экран /start ----------
  'start.title': { en: '### 👋 AI agent in Telegram', ru: '### 👋 AI-агент в Telegram', uk: '### 👋 AI-агент у Telegram' },
  'start.intro': { en: 'Send your request as a normal message — I will pass it to {engine} and show how the work is going.', ru: 'Пишите запрос обычным сообщением — я передам его {engine} и покажу, как идёт работа.', uk: 'Надсилайте запит звичайним повідомленням — я передам його {engine} і покажу, як іде робота.' },
  'start.info': { en: '**🤖 Engine:** {engine}\n**🧠 Model:** {model}\n**👤 Access:** {level}\n**📁 Project:** `{project}`', ru: '**🤖 Движок:** {engine}\n**🧠 Модель:** {model}\n**👤 Доступ:** {level}\n**📁 Проект:** `{project}`', uk: '**🤖 Рушій:** {engine}\n**🧠 Модель:** {model}\n**👤 Доступ:** {level}\n**📁 Проєкт:** `{project}`' },
  'start.commands': { en: 'Commands', ru: 'Команды', uk: 'Команди' },
  'start.btn.close': { en: '🛑 End session', ru: '🛑 Завершить сессию', uk: '🛑 Завершити сесію' },
  // ---------- уровни доступа ----------
  'level.read.label': { en: 'Read-only', ru: 'Чтение', uk: 'Читання' },
  'level.read.hint': { en: 'the agent only reads and analyzes, changes nothing', ru: 'агент только читает и анализирует, ничего не меняет', uk: 'агент лише читає та аналізує, нічого не змінює' },
  'level.normal.label': { en: 'Standard', ru: 'Обычный', uk: 'Звичайний' },
  'level.normal.hint': { en: 'the agent asks permission for changes', ru: 'агент спрашивает разрешение на изменения', uk: 'агент питає дозвіл на зміни' },
  'level.full.label': { en: 'Full', ru: 'Полный', uk: 'Повний' },
  'level.app.label': { en: 'App user', ru: 'Пользователь приложения', uk: 'Користувач застосунку' },
  'level.app.hint': { en: 'works only in the bot application: a fixed project, no files, Git or project selection', ru: 'работает только в приложении бота: проект закреплён, без файлов, Git и выбора проекта', uk: 'працює лише в застосунку бота: проєкт закріплено, без файлів, Git і вибору проєкту' },
  'level.full.hint': { en: 'the agent edits files without confirmation', ru: 'агент правит файлы без подтверждений', uk: 'агент редагує файли без підтверджень' },
  'level.grok.read.label': { en: 'Read · 3 tools', ru: 'Чтение · 3 инструмента', uk: 'Читання · 3 інструменти' },
  'level.grok.read.hint': { en: 'Grok: read_file, grep, list_dir only', ru: 'Grok: только read_file, grep, list_dir', uk: 'Grok: лише read_file, grep, list_dir' },
  'level.grok.normal.label': { en: 'Standard · asks', ru: 'Обычный · с вопросами', uk: 'Звичайний · з питаннями' },
  'level.grok.normal.hint': { en: 'Grok: asks permission for edits and commands', ru: 'Grok: спрашивает разрешение на правки и команды', uk: 'Grok: питає дозвіл на правки та команди' },
  'level.grok.full.label': { en: 'Full · no asks', ru: 'Полный · без вопросов', uk: 'Повний · без питань' },
  'level.grok.full.hint': { en: 'Grok: always-approve — edits and commands without prompts', ru: 'Grok: always-approve — правки и команды без запросов', uk: 'Grok: always-approve — правки та команди без запитів' },
  'level.copilot.read.label': { en: 'Read · no edits', ru: 'Чтение · без правок', uk: 'Читання · без правок' },
  'level.copilot.read.hint': { en: 'Copilot: plan mode, file edits and shell commands denied', ru: 'Copilot: режим plan, правки файлов и команды оболочки запрещены', uk: 'Copilot: режим plan, правки файлів і команди оболонки заборонено' },
  'level.copilot.normal.label': { en: 'Standard · asks', ru: 'Обычный · с вопросами', uk: 'Звичайний · з питаннями' },
  'level.copilot.normal.hint': { en: 'Copilot: asks permission for edits and commands', ru: 'Copilot: спрашивает разрешение на правки и команды', uk: 'Copilot: питає дозвіл на правки та команди' },
  'level.copilot.full.label': { en: 'Full · no asks', ru: 'Полный · без вопросов', uk: 'Повний · без питань' },
  'level.copilot.full.hint': { en: 'Copilot: tools run without confirmation', ru: 'Copilot: инструменты работают без подтверждений', uk: 'Copilot: інструменти працюють без підтверджень' },
  'level.admin': { en: 'Administrator', ru: 'Администратор', uk: 'Адміністратор' },
};
