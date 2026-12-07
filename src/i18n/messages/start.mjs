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
  'level.full.hint': { en: 'the agent edits files without confirmation', ru: 'агент правит файлы без подтверждений', uk: 'агент редагує файли без підтверджень' },
  'level.grok.read.label': { en: 'Read · 3 tools', ru: 'Чтение · 3 инструмента', uk: 'Читання · 3 інструменти' },
  'level.grok.read.hint': { en: 'Grok: read_file, grep, list_dir only', ru: 'Grok: только read_file, grep, list_dir', uk: 'Grok: лише read_file, grep, list_dir' },
  'level.grok.normal.label': { en: 'Standard · asks', ru: 'Обычный · с вопросами', uk: 'Звичайний · з питаннями' },
  'level.grok.normal.hint': { en: 'Grok: asks permission for edits and commands', ru: 'Grok: спрашивает разрешение на правки и команды', uk: 'Grok: питає дозвіл на правки та команди' },
  'level.grok.full.label': { en: 'Full · no asks', ru: 'Полный · без вопросов', uk: 'Повний · без питань' },
  'level.grok.full.hint': { en: 'Grok: always-approve — edits and commands without prompts', ru: 'Grok: always-approve — правки и команды без запросов', uk: 'Grok: always-approve — правки та команди без запитів' },
  'level.admin': { en: 'Administrator', ru: 'Администратор', uk: 'Адміністратор' },
};
