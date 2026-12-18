// @ts-check
// Группа терминальных текстов: acpgram app link / app unlink (привязка проекта приложения к экземпляру)
export const cliMessages_appLink = {
  'appLink.usage.link': {
    en: `Usage: acpgram app link [folder] [options]

Checks the Application Mode project and sets APP_PROJECT in .env of the selected instance.
The previous .env is saved to data/.env.app-link.bak; the running bot picks up the change after a restart.
Global --home / --instance select the instance.

Options:
  --yes       do not ask for confirmation
  --dry-run   show what would change without writing
  --help      show this help`,
    ru: `Использование: acpgram app link [папка] [параметры]

Проверяет проект режима приложения и записывает APP_PROJECT в .env выбранного экземпляра.
Прежний .env сохраняется в data/.env.app-link.bak; работающий бот применит изменение после перезапуска.
Глобальные --home / --instance выбирают экземпляр.

Параметры:
  --yes       не задавать вопросов подтверждения
  --dry-run   показать, что изменится, ничего не записывая
  --help      показать эту справку`,
    uk: `Використання: acpgram app link [тека] [параметри]

Перевіряє проєкт режиму застосунку й записує APP_PROJECT у .env вибраного екземпляра.
Попередній .env зберігається в data/.env.app-link.bak; працюючий бот застосує зміну після перезапуску.
Глобальні --home / --instance вибирають екземпляр.

Параметри:
  --yes       не ставити питань підтвердження
  --dry-run   показати, що зміниться, нічого не записуючи
  --help      показати цю довідку`,
  },
  'appLink.usage.unlink': {
    en: `Usage: acpgram app unlink [options]

Removes APP_PROJECT from .env of the selected instance (the line stays as a comment).
The previous .env is saved to data/.env.app-link.bak; the running bot picks up the change after a restart.
Global --home / --instance select the instance.

Options:
  --yes       do not ask for confirmation
  --dry-run   show what would change without writing
  --help      show this help`,
    ru: `Использование: acpgram app unlink [параметры]

Убирает APP_PROJECT из .env выбранного экземпляра (строка остаётся комментарием).
Прежний .env сохраняется в data/.env.app-link.bak; работающий бот применит изменение после перезапуска.
Глобальные --home / --instance выбирают экземпляр.

Параметры:
  --yes       не задавать вопросов подтверждения
  --dry-run   показать, что изменится, ничего не записывая
  --help      показать эту справку`,
    uk: `Використання: acpgram app unlink [параметри]

Прибирає APP_PROJECT з .env вибраного екземпляра (рядок залишається коментарем).
Попередній .env зберігається в data/.env.app-link.bak; працюючий бот застосує зміну після перезапуску.
Глобальні --home / --instance вибирають екземпляр.

Параметри:
  --yes       не ставити питань підтвердження
  --dry-run   показати, що зміниться, нічого не записуючи
  --help      показати цю довідку`,
  },

  // ---------- аргументы и ошибки ----------
  'appLink.err.unknownFlag': { en: 'Unknown option: {flag}', ru: 'Неизвестный параметр: {flag}', uk: 'Невідомий параметр: {flag}' },
  'appLink.err.extraArg': { en: 'Unexpected argument: {arg}', ru: 'Лишний аргумент: {arg}', uk: 'Зайвий аргумент: {arg}' },
  'appLink.err.folderRequired': {
    en: 'Project folder is required outside a terminal: acpgram app link [folder] --yes',
    ru: 'Вне терминала нужно указать папку проекта: acpgram app link [папка] --yes',
    uk: 'Поза терміналом потрібно вказати теку проєкту: acpgram app link [тека] --yes',
  },
  'appLink.err.noEnv': {
    en: 'The selected instance has no .env: {path}. Set up the instance first: acpgram setup',
    ru: 'У выбранного экземпляра нет .env: {path}. Сначала настройте экземпляр: acpgram setup',
    uk: 'У вибраного екземпляра немає .env: {path}. Спершу налаштуйте екземпляр: acpgram setup',
  },
  'appLink.err.readEnv': { en: 'Could not read {path}: {msg}', ru: 'Не удалось прочитать {path}: {msg}', uk: 'Не вдалося прочитати {path}: {msg}' },
  'appLink.err.badEnv': { en: 'Could not parse {path}: {msg}', ru: 'Не удалось разобрать {path}: {msg}', uk: 'Не вдалося розібрати {path}: {msg}' },
  'appLink.err.confirmLink': {
    en: 'Confirmation required in non-interactive mode: add --yes to link the project',
    ru: 'В неинтерактивном режиме нужно подтверждение: добавьте --yes для привязки проекта',
    uk: 'У неінтерактивному режимі потрібне підтвердження: додайте --yes для прив’язки проєкту',
  },
  'appLink.err.confirmReplace': {
    en: 'Confirmation required in non-interactive mode: add --yes to replace APP_PROJECT',
    ru: 'В неинтерактивном режиме нужно подтверждение: добавьте --yes для замены APP_PROJECT',
    uk: 'У неінтерактивному режимі потрібне підтвердження: додайте --yes для заміни APP_PROJECT',
  },
  'appLink.err.confirmUnlink': {
    en: 'Confirmation required in non-interactive mode: add --yes to unlink the project',
    ru: 'В неинтерактивном режиме нужно подтверждение: добавьте --yes, чтобы снять привязку проекта',
    uk: 'У неінтерактивному режимі потрібне підтвердження: додайте --yes, щоб зняти прив’язку проєкту',
  },
  'appLink.err.checkFailed': {
    en: 'Project check failed — APP_PROJECT was not changed: {path}',
    ru: 'Проверка проекта не пройдена — APP_PROJECT не изменён: {path}',
    uk: 'Перевірку проєкту не пройдено — APP_PROJECT не змінено: {path}',
  },
  'appLink.err.backup': { en: 'Could not save the .env backup {path}: {msg}', ru: 'Не удалось сохранить резервную копию .env {path}: {msg}', uk: 'Не вдалося зберегти резервну копію .env {path}: {msg}' },
  'appLink.err.write': { en: 'Could not write {path}: {msg}', ru: 'Не удалось записать {path}: {msg}', uk: 'Не вдалося записати {path}: {msg}' },
  'appLink.err.verify': {
    en: 'Verification failed after writing {path}: APP_PROJECT did not read back correctly',
    ru: 'Проверка после записи {path} не прошла: APP_PROJECT не читается обратно',
    uk: 'Перевірка після запису {path} не пройшла: APP_PROJECT не читається назад',
  },
  'appLink.err.failed': { en: 'app link failed: {msg}', ru: 'app link не завершён: {msg}', uk: 'app link не завершено: {msg}' },

  // ---------- вопросы ----------
  'appLink.askFolder': { en: 'Application project folder', ru: 'Папка проекта приложения', uk: 'Тека проєкту застосунку' },
  'appLink.confirm.link': {
    en: 'Link project {path} to instance {instance}?',
    ru: 'Привязать проект {path} к экземпляру {instance}?',
    uk: 'Прив’язати проєкт {path} до екземпляра {instance}?',
  },
  'appLink.confirm.replace': {
    en: 'Replace APP_PROJECT (now {current}) with {path} for instance {instance}?',
    ru: 'Заменить APP_PROJECT (сейчас {current}) на {path} для экземпляра {instance}?',
    uk: 'Замінити APP_PROJECT (зараз {current}) на {path} для екземпляра {instance}?',
  },
  'appLink.confirm.unlink': {
    en: 'Unlink APP_PROJECT ({path}) from instance {instance}?',
    ru: 'Снять привязку APP_PROJECT ({path}) с экземпляра {instance}?',
    uk: 'Зняти прив’язку APP_PROJECT ({path}) з екземпляра {instance}?',
  },

  // ---------- результат ----------
  'appLink.already': {
    en: 'Project is already linked to instance {instance}: {path}',
    ru: 'Проект уже привязан к экземпляру {instance}: {path}',
    uk: 'Проєкт уже прив’язаний до екземпляра {instance}: {path}',
  },
  'appLink.unlinkedAlready': {
    en: 'No APP_PROJECT is set for instance {instance} — nothing to unlink',
    ru: 'У экземпляра {instance} не задан APP_PROJECT — снимать нечего',
    uk: 'У екземпляра {instance} не задано APP_PROJECT — знімати нічого',
  },
  'appLink.dry.link': {
    en: 'Dry run: would set APP_PROJECT={path} for instance {instance}',
    ru: 'Пробный прогон: будет задано APP_PROJECT={path} для экземпляра {instance}',
    uk: 'Пробний прогін: буде задано APP_PROJECT={path} для екземпляра {instance}',
  },
  'appLink.dry.replace': {
    en: 'Dry run: would replace APP_PROJECT ({current}) with {path} for instance {instance}',
    ru: 'Пробный прогон: будет заменено APP_PROJECT ({current}) на {path} для экземпляра {instance}',
    uk: 'Пробний прогін: буде замінено APP_PROJECT ({current}) на {path} для екземпляра {instance}',
  },
  'appLink.dry.unlink': {
    en: 'Dry run: would unlink APP_PROJECT ({path}) from instance {instance}',
    ru: 'Пробный прогон: будет снята привязка APP_PROJECT ({path}) с экземпляра {instance}',
    uk: 'Пробний прогін: буде знято прив’язку APP_PROJECT ({path}) з екземпляра {instance}',
  },
  'appLink.linked': {
    en: '✅ Project linked to instance {instance}: {path}',
    ru: '✅ Проект привязан к экземпляру {instance}: {path}',
    uk: '✅ Проєкт прив’язано до екземпляра {instance}: {path}',
  },
  'appLink.unlinked': {
    en: '✅ APP_PROJECT removed from instance {instance} (was: {path})',
    ru: '✅ APP_PROJECT убран у экземпляра {instance} (был: {path})',
    uk: '✅ APP_PROJECT прибрано у екземпляра {instance} (був: {path})',
  },
  'appLink.backup': { en: '  Previous .env saved to: {path}', ru: '  Прежний .env сохранён: {path}', uk: '  Попередній .env збережено: {path}' },
  'appLink.next.restart': {
    en: '  The change will take effect after the bot restarts: {cmd}',
    ru: '  Изменение применится после перезапуска бота: {cmd}',
    uk: '  Зміна застосується після перезапуску бота: {cmd}',
  },
  'appLink.cancelled': { en: 'Cancelled, nothing changed.', ru: 'Отменено, изменений нет.', uk: 'Скасовано, змін немає.' },
  'appLink.checkWarnings': {
    en: 'Project check passed with warnings:',
    ru: 'Проверка проекта пройдена с предупреждениями:',
    uk: 'Перевірку проєкту пройдено з попередженнями:',
  },
  'appLink.warn.lockActive': {
    en: '  ⚠️ The running instance still owns this project until restart: {path}',
    ru: '  ⚠️ Работающий экземпляр продолжит использовать этот проект до перезапуска: {path}',
    uk: '  ⚠️ Працюючий екземпляр продовжить використовувати цей проєкт до перезапуску: {path}',
  },
};
