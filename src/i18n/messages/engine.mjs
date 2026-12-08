// @ts-check
// Домен словаря: выбор движка
export const messages_engine = {
  'menu.engine': { en: 'Choose the engine: Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode', ru: 'Выбрать движок: Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode', uk: 'Обрати рушій: Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode' },
  'start.btn.engine': { en: '🤖 Engine', ru: '🤖 Движок', uk: '🤖 Рушій' },
  'help.engine': { en: '/engine — choose the engine: Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode', ru: '/engine — выбрать движок: Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode', uk: '/engine — обрати рушій: Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode' },
  'grok.note': {
    en: 'Grok in the bot:\n• Confirmations come as buttons.\n• Questions and plan approvals come as buttons.\n• Send a generated image with the [[send:path]] label.\n• Read-only is not the same as TUI plan mode.\n• One xAI key is shared by all employees.',
    ru: 'Grok в боте:\n• Подтверждения приходят кнопками.\n• Вопросы и согласование плана приходят кнопками.\n• Картинку агент должен прислать меткой [[send:путь]].\n• Уровень «Чтение» не равен TUI plan.\n• Один ключ xAI общий для всех сотрудников.',
    uk: 'Grok у боті:\n• Підтвердження приходять кнопками.\n• Запитання та схвалення плану приходять кнопками.\n• Зображення агент має надіслати позначкою [[send:шлях]].\n• Рівень «Читання» не дорівнює TUI plan.\n• Один ключ xAI спільний для всіх співробітників.',
  },
  'copilot.note': {
    en: 'Copilot in the bot:\n• Confirmations come as buttons; a permanent “always allow” option is not offered by Copilot ACP.\n• Copilot Free: only the Auto model and a shared AI credit quota.\n• Read-only blocks file edits and shell commands.\n• Each employee has their own Copilot settings folder.',
    ru: 'Copilot в боте:\n• Подтверждения приходят кнопками; постоянный вариант «разрешить всегда» Copilot в ACP не предлагает.\n• Copilot Free: доступна только модель Auto и общая квота AI-кредитов.\n• «Чтение» запрещает правки файлов и команды оболочки.\n• У каждого сотрудника свой каталог настроек Copilot.',
    uk: 'Copilot у боті:\n• Підтвердження приходять кнопками; постійний варіант «дозволити завжди» Copilot в ACP не пропонує.\n• Copilot Free: доступна лише модель Auto і спільна квота AI-кредитів.\n• «Читання» забороняє правки файлів і команди оболонки.\n• У кожного співробітника свій каталог налаштувань Copilot.',
  },
  // ---------- выбор движка (/engine) ----------
  'engine.current': { en: '🤖 Engine: {engine}', ru: '🤖 Движок: {engine}', uk: '🤖 Рушій: {engine}' },
  'engine.pick': { en: 'Choose an AI agent. The choice is remembered; switching the engine starts a new session.', ru: 'Выберите AI-агента. Выбор запоминается, смена движка начинает новую сессию.', uk: 'Оберіть AI-агента. Вибір запам’ятовується; зміна рушія починає нову сесію.' },
  'engine.unavailable': { en: 'Unavailable on the server: {list}', ru: 'Недоступны на сервере: {list}', uk: 'Недоступні на сервері: {list}' },
  'engine.needLogin': { en: '⚠️ Sign-in or API key needed: {list} — contact the administrator', ru: '⚠️ Нужен вход или ключ API: {list} — обратитесь к администратору', uk: '⚠️ Потрібен вхід або ключ API: {list} — зверніться до адміністратора' },
  'engine.default': { en: ' · default', ru: ' · по умолчанию', uk: ' · за замовчуванням' },
  'engine.needLoginTag': { en: ' · ⚠️ sign-in needed', ru: ' · ⚠️ нужен вход', uk: ' · ⚠️ потрібен вхід' },
  'engine.more': { en: 'Other engines are granted by the administrator.', ru: 'Другие движки выдаёт администратор.', uk: 'Інші рушії видає адміністратор.' },
  'eng.unknown': { en: '⚠️ Unknown engine.', ru: '⚠️ Неизвестный движок.', uk: '⚠️ Невідомий рушій.' },
  'eng.unavailable': { en: '⚠️ {engine} is unavailable on the server (not installed or not starting).', ru: '⚠️ {engine} недоступен на сервере (не установлен или не запускается).', uk: '⚠️ {engine} недоступний на сервері (не встановлено або не запускається).' },
  'eng.notGranted': { en: '🔒 The {engine} engine is not granted to you. The administrator grants engines.', ru: '🔒 Движок {engine} вам не выдан. Доступ к движкам выдаёт администратор.', uk: '🔒 Рушій {engine} вам не видано. Доступ до рушіїв видає адміністратор.' },
  'eng.needLogin': { en: '⚠️ {engine} is not signed in on the server (sign-in or API key needed) — requests may fail. Please tell the administrator.', ru: '⚠️ {engine} не авторизован на сервере (нужен вход или ключ API) — запросы могут завершаться ошибкой. Сообщите администратору.', uk: '⚠️ {engine} не авторизовано на сервері (потрібен вхід або ключ API) — запити можуть завершуватися помилкою. Повідомте адміністратора.' },
  'eng.already': { en: '🤖 Engine already selected: {engine}{warn}', ru: '🤖 Движок уже выбран: {engine}{warn}', uk: '🤖 Рушій уже обрано: {engine}{warn}' },
  'eng.switched': { en: '🤖 Engine: {engine}\nA new session starts with the next request. Earlier sessions of this project: /sessions.{warn}', ru: '🤖 Движок: {engine}\nНовая сессия начнётся со следующего запроса. Прошлые сессии этого проекта — /sessions.{warn}', uk: '🤖 Рушій: {engine}\nНова сесія почнеться з наступного запиту. Попередні сесії цього проєкту — /sessions.{warn}' },
  'eng.badArg': { en: '⚠️ Unknown engine «{q}». Available: {list}', ru: '⚠️ Неизвестный движок «{q}». Доступны: {list}', uk: '⚠️ Невідомий рушій «{q}». Доступні: {list}' },
};
