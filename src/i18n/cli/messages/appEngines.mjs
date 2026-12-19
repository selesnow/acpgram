// @ts-check
// Группа терминальных текстов: acpgram app engines (движки приложения)
export const cliMessages_appEngines = {
  'appEngines.usage': {
    en: `Usage:
  acpgram app engines [--project <folder>]                 list application engines
  acpgram app engines add <id> [--project <folder>]       allow an engine
  acpgram app engines remove <id> [--project <folder>]    disallow an engine
  acpgram app engines default <id> [--project <folder>]   set the default engine

Options:
  --project <folder>   application project folder (default: APP_PROJECT from the selected instance .env)
  --no-commit          do not commit .acpgram/app.json
  --help               show this help

The file .acpgram/app.json is updated and committed (if the project is a git repository).
In a running bot apply the change with: Settings → Application → Reload config (or restart the instance).`,
    ru: `Использование:
  acpgram app engines [--project <папка>]                 показать движки приложения
  acpgram app engines add <id> [--project <папка>]       разрешить движок
  acpgram app engines remove <id> [--project <папка>]    запретить движок
  acpgram app engines default <id> [--project <папка>]   сделать движок основным

Параметры:
  --project <папка>   папка проекта приложения (по умолчанию: APP_PROJECT из .env выбранного экземпляра)
  --no-commit         не коммитить .acpgram/app.json
  --help              показать эту справку

Команда меняет .acpgram/app.json и коммитит его (если проект — git-репозиторий).
В работающем боте примените изменение: Настройки → Приложение → Перечитать конфиг (или перезапустите экземпляр).`,
    uk: `Використання:
  acpgram app engines [--project <тека>]                 показати рушії застосунку
  acpgram app engines add <id> [--project <тека>]       дозволити рушій
  acpgram app engines remove <id> [--project <тека>]    заборонити рушій
  acpgram app engines default <id> [--project <тека>]   зробити рушій основним

Параметри:
  --project <тека>    тека проєкту застосунку (за замовчуванням: APP_PROJECT із .env вибраного екземпляра)
  --no-commit         не комітити .acpgram/app.json
  --help              показати цю довідку

Команда змінює .acpgram/app.json і комітить його (якщо проєкт — git-репозиторій).
У запущеному боті застосуйте зміну: Налаштування → Застосунок → Перечитати конфіг (або перезапустіть екземпляр).`,
  },
  'appEngines.err.unknownFlag': { en: 'Unknown option: {flag}', ru: 'Неизвестный параметр: {flag}', uk: 'Невідомий параметр: {flag}' },
  'appEngines.err.argValue': { en: '{flag} needs a value', ru: 'У {flag} должно быть значение', uk: 'У {flag} має бути значення' },
  'appEngines.err.extraArg': { en: 'Unexpected argument: {arg}', ru: 'Лишний аргумент: {arg}', uk: 'Зайвий аргумент: {arg}' },
  'appEngines.err.noProject': {
    en: 'APP_PROJECT is not set in the selected instance .env and --project is not given',
    ru: 'В .env выбранного экземпляра не задан APP_PROJECT и не указан --project',
    uk: 'У .env вибраного екземпляра не задано APP_PROJECT і не вказано --project',
  },
  'appEngines.err.unknownAction': {
    en: 'Unknown action «{action}». Use: add <id>, remove <id>, default <id>',
    ru: 'Неизвестное действие «{action}». Используйте: add <id>, remove <id>, default <id>',
    uk: 'Невідома дія «{action}». Використовуйте: add <id>, remove <id>, default <id>',
  },
  'appEngines.err.missingEngine': { en: 'Specify an engine id: acpgram app engines {action} <id>', ru: 'Укажите id движка: acpgram app engines {action} <id>', uk: 'Вкажіть id рушія: acpgram app engines {action} <id>' },
  'appEngines.err.noConfig': {
    en: '.acpgram/app.json not found in {path}',
    ru: '.acpgram/app.json не найден в {path}',
    uk: '.acpgram/app.json не знайдено в {path}',
  },
  'appEngines.err.failed': { en: 'app engines failed: {msg}', ru: 'app engines не завершён: {msg}', uk: 'app engines не завершено: {msg}' },
  'appEngines.err.unknownEngine': {
    en: 'Unknown engine «{engine}». Available: {list}',
    ru: 'Неизвестный движок «{engine}». Доступны: {list}',
    uk: 'Невідомий рушій «{engine}». Доступні: {list}',
  },
  'appEngines.err.alreadyAdded': { en: 'Engine «{engine}» is already enabled', ru: 'Движок «{engine}» уже включён', uk: 'Рушій «{engine}» уже увімкнений' },
  'appEngines.err.notAllowed': { en: 'Engine «{engine}» is not enabled in the application', ru: 'Движок «{engine}» не включён в приложении', uk: 'Рушій «{engine}» не увімкнений у застосунку' },
  'appEngines.err.isDefault': {
    en: 'Engine «{engine}» is the default one: first make another enabled engine the default',
    ru: 'Движок «{engine}» основной: сначала сделайте основным другой включённый движок',
    uk: 'Рушій «{engine}» основний: спочатку зробіть основним інший увімкнений рушій',
  },
  'appEngines.err.writeFailed': { en: 'Could not write .acpgram/app.json: {msg}', ru: 'Не удалось записать .acpgram/app.json: {msg}', uk: 'Не вдалося записати .acpgram/app.json: {msg}' },
  'appEngines.list.title': {
    en: 'Application engines: {path}\nDefault: {default} · mode: {mode}',
    ru: 'Движки приложения: {path}\nПо умолчанию: {default} · режим: {mode}',
    uk: 'Рушії застосунку: {path}\nЗа замовчуванням: {default} · режим: {mode}',
  },
  'appEngines.list.default': { en: '  ✅ {label} ({id}) — default', ru: '  ✅ {label} ({id}) — по умолчанию', uk: '  ✅ {label} ({id}) — за замовчуванням' },
  'appEngines.list.enabled': { en: '  ✅ {label} ({id})', ru: '  ✅ {label} ({id})', uk: '  ✅ {label} ({id})' },
  'appEngines.list.disabled': { en: '  ⬜ {label} ({id})', ru: '  ⬜ {label} ({id})', uk: '  ⬜ {label} ({id})' },
  'appEngines.added': {
    en: '✅ Engine «{engine}» enabled. Engines: {list} (mode: {mode}).',
    ru: '✅ Движок «{engine}» включён. Движки: {list} (режим: {mode}).',
    uk: '✅ Рушій «{engine}» увімкнено. Рушії: {list} (режим: {mode}).',
  },
  'appEngines.removed': {
    en: '✅ Engine «{engine}» disabled. Engines: {list} (mode: {mode}).',
    ru: '✅ Движок «{engine}» выключен. Движки: {list} (режим: {mode}).',
    uk: '✅ Рушій «{engine}» вимкнено. Рушії: {list} (режим: {mode}).',
  },
  'appEngines.defaultSet': {
    en: '✅ Default engine: «{engine}».',
    ru: '✅ Движок по умолчанию: «{engine}».',
    uk: '✅ Рушій за замовчуванням: «{engine}».',
  },
  'appEngines.nochange': { en: 'Nothing changed: «{engine}» is already the default engine.', ru: 'Ничего не изменилось: «{engine}» уже движок по умолчанию.', uk: 'Нічого не змінилося: «{engine}» уже рушій за замовчуванням.' },
  'appEngines.committed': { en: 'Committed: {sha}', ru: 'Закоммичено: {sha}', uk: 'Закомічено: {sha}' },
  'appEngines.commitFailed': {
    en: '⚠️ Change saved, but could not commit .acpgram/app.json: {error}',
    ru: '⚠️ Изменение сохранено, но не удалось закоммитить .acpgram/app.json: {error}',
    uk: '⚠️ Зміну збережено, але не вдалося закомітити .acpgram/app.json: {error}',
  },
  'appEngines.reloadHint': {
    en: 'In a running bot apply the change: Settings → Application → Reload config (or restart the instance).',
    ru: 'В работающем боте примените изменение: Настройки → Приложение → Перечитать конфиг (или перезапустите экземпляр).',
    uk: 'У запущеному боті застосуйте зміну: Налаштування → Застосунок → Перечитати конфіг (або перезапустіть екземпляр).',
  },
};
