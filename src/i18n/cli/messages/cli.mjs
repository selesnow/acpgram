// @ts-check
// Группа терминальных текстов: команды acpgram
export const cliMessages_cli = {
  // ---------- acpgram (cli.mjs) ----------
  'cli.help': {
    en: `AcpGram — Telegram gateway to AI coding agents (Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode, Qwen Code, Grok Build CLI)

  acpgram [start]          start the bot (the first run without settings opens the wizard)
  acpgram setup            setup wizard
  acpgram service install  register the service (autostart, restart on failure)
  acpgram service restart  restart the service (after an update; a hung one is force-stopped)
  acpgram service stop     stop the service (it starts again after a reboot)
  acpgram service status | uninstall
  acpgram instances        bots (instances) on this server and their services
  acpgram skill install    teach your coding agent to build AcpGram applications
  acpgram app init [dir]   create or complete an application project (Application Mode)
  acpgram app check [dir]  check an application project without changing anything
  acpgram app link [dir]   set APP_PROJECT of the selected instance
  acpgram app unlink       remove APP_PROJECT of the selected instance
  acpgram app engines      list or change application engines
  acpgram update           update to the latest version
  acpgram version          version

Several bots on one server: put --home <folder> or --instance <name> before any command, e.g. acpgram --instance sales service restart.
Service options: --name <name>, --dry-run, --system (Windows: run as LocalSystem, no terminal).
https://github.com/{repo}`,
    ru: `AcpGram — Telegram-шлюз к AI-агентам разработки (Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode, Qwen Code, Grok Build CLI)

  acpgram [start]          запустить бота (первый запуск без настроек откроет мастер)
  acpgram setup            мастер настройки
  acpgram service install  зарегистрировать службу (автозапуск, перезапуск при сбое)
  acpgram service restart  перезапустить службу (после обновления; зависшую — добивает)
  acpgram service stop     остановить службу (после перезагрузки запустится снова)
  acpgram service status | uninstall
  acpgram instances        боты (экземпляры) на этом сервере и их службы
  acpgram skill install    научить код-агента создавать приложения AcpGram
  acpgram app init [папка] создать или дополнить проект приложения (режим приложения)
  acpgram app check [папка] проверить проект приложения, ничего не меняя
  acpgram app link [папка] привязать проект к экземпляру (APP_PROJECT)
  acpgram app unlink       снять привязку проекта (APP_PROJECT)
  acpgram app engines      список или смена движков приложения
  acpgram update           обновить до последней версии
  acpgram version          версия

Несколько ботов на одном сервере: добавьте --home <папка> или --instance <имя> к любой команде, например acpgram --instance sales service restart.
Параметры службы: --name <имя>, --dry-run, --system (Windows: от LocalSystem без терминала).
https://github.com/{repo}`,
    uk: `AcpGram — Telegram-шлюз до AI-агентів розробки (Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode, Qwen Code, Grok Build CLI)

  acpgram [start]          запустити бота (перший запуск без налаштувань відкриє майстер)
  acpgram setup            майстер налаштування
  acpgram service install  зареєструвати службу (автозапуск, перезапуск при збої)
  acpgram service restart  перезапустити службу (після оновлення; завислу — добиває)
  acpgram service stop     зупинити службу (після перезавантаження запуститься знову)
  acpgram service status | uninstall
  acpgram instances        боти (екземпляри) на цьому сервері та їхні служби
  acpgram skill install    навчити код-агента створювати застосунки AcpGram
  acpgram app init [тека]  створити або доповнити проєкт застосунку (режим застосунку)
  acpgram app check [тека] перевірити проєкт застосунку, нічого не змінюючи
  acpgram app link [тека]  прив’язати проєкт до екземпляра (APP_PROJECT)
  acpgram app unlink       зняти прив’язку проєкту (APP_PROJECT)
  acpgram app engines      список або зміна рушіїв застосунку
  acpgram update           оновити до останньої версії
  acpgram version          версія

Кілька ботів на одному сервері: додайте --home <тека> або --instance <ім’я> до будь-якої команди, наприклад acpgram --instance sales service restart.
Параметри служби: --name <ім’я>, --dry-run, --system (Windows: від LocalSystem без терміналу).
https://github.com/{repo}`,
  },
  // ---------- несколько экземпляров на одном сервере ----------
  'inst.noValue': { en: '{flag} needs a value', ru: 'У {flag} должно быть значение', uk: 'У {flag} має бути значення' },
  'inst.both': { en: 'Use either --home or --instance, not both', ru: 'Укажите либо --home, либо --instance, но не оба', uk: 'Вкажіть або --home, або --instance, але не обидва' },
  'inst.twice': { en: '{flag} is given more than once', ru: '{flag} указан больше одного раза', uk: '{flag} указано більше одного разу' },
  'inst.unknown': {
    en: 'Unknown instance «{name}». Known: {list}',
    ru: 'Неизвестный экземпляр «{name}». Известные: {list}',
    uk: 'Невідомий екземпляр «{name}». Відомі: {list}',
  },
  'inst.none': {
    en: 'No instances registered yet. They are added by `acpgram setup` and `acpgram service install`.',
    ru: 'Экземпляров в реестре пока нет. Они добавляются командами `acpgram setup` и `acpgram service install`.',
    uk: 'Екземплярів у реєстрі поки немає. Вони додаються командами `acpgram setup` і `acpgram service install`.',
  },
  'inst.default': { en: '(default)', ru: '(по умолчанию)', uk: '(за замовчуванням)' },
  'inst.application': {
    en: '  application: {path}\n',
    ru: '  приложение:  {path}\n',
    uk: '  застосунок:  {path}\n',
  },
  'inst.row': {
    en: '{name}\n  data:        {home}\n{application}  service:     {service} — {state}',
    ru: '{name}\n  данные:      {home}\n{application}  служба:      {service} — {state}',
    uk: '{name}\n  дані:        {home}\n{application}  служба:      {service} — {state}',
  },
  'inst.state.running': { en: 'running', ru: 'работает', uk: 'працює' },
  'inst.state.stopped': { en: 'stopped', ru: 'остановлена', uk: 'зупинена' },
  'inst.state.absent': { en: 'not installed', ru: 'не установлена', uk: 'не встановлена' },
  'inst.state.unknown': { en: 'state unknown', ru: 'состояние неизвестно', uk: 'стан невідомий' },
  'inst.tokenShared': {
    en: '  ⚠️ the same Telegram token as {names}: only one of them can poll updates (409 Conflict) — give each bot its own token',
    ru: '  ⚠️ тот же токен Telegram, что у {names}: получать обновления может только один (409 Conflict) — выдайте каждому боту свой токен',
    uk: '  ⚠️ той самий токен Telegram, що й у {names}: отримувати оновлення може лише один (409 Conflict) — видайте кожному боту свій токен',
  },
  'inst.nameTaken': {
    en: 'The instance name «{name}» is already used by {home}. Pick another name (ACPGRAM_INSTANCE).',
    ru: 'Имя экземпляра «{name}» уже занято: {home}. Выберите другое (ACPGRAM_INSTANCE).',
    uk: 'Ім’я екземпляра «{name}» уже зайняте: {home}. Виберіть інше (ACPGRAM_INSTANCE).',
  },
  'cli.unknown': { en: 'Unknown command: {cmd}\n\n{help}', ru: 'Неизвестная команда: {cmd}\n\n{help}', uk: 'Невідома команда: {cmd}\n\n{help}' },
  'cli.npmUpdate': {
    en: 'AcpGram is installed via npm.\nTo update to the latest version run:\n  npm install -g acpgram@latest',
    ru: 'AcpGram установлен через npm.\nДля обновления до последней версии выполните:\n  npm install -g acpgram@latest',
    uk: 'AcpGram встановлено через npm.\nЩоб оновити до останньої версії, виконайте:\n  npm install -g acpgram@latest',
  },
  'cli.updating': { en: 'Updating AcpGram (currently {before}) to the latest version…', ru: 'Обновляю AcpGram (сейчас {before}) до последней версии…', uk: 'Оновлюю AcpGram (зараз {before}) до останньої версії…' },
  'cli.psBlocked': { en: 'Could not start PowerShell from Node ({code}) — trying via cmd.exe…', ru: 'Не удалось запустить PowerShell из Node ({code}) — пробую через cmd.exe…', uk: 'Не вдалося запустити PowerShell з Node ({code}) — пробую через cmd.exe…' },
  'cli.spawnFail': { en: 'Could not start {cmd}: {msg}', ru: 'Не удалось запустить {cmd}: {msg}', uk: 'Не вдалося запустити {cmd}: {msg}' },
  'cli.blocked': {
    en: 'The launch seems to be blocked by Windows protection or an antivirus.',
    ru: 'Запуск, похоже, блокирует защита Windows или антивирус.',
    uk: 'Запуск, схоже, блокує захист Windows або антивірус.',
  },
  'cli.updateManual': { en: 'Update manually:\n  {cmd}', ru: 'Обновите вручную:\n  {cmd}', uk: 'Оновіть вручну:\n  {cmd}' },
  'cli.updated': { en: '\nAcpGram: {before} → {after}{same}', ru: '\nAcpGram: {before} → {after}{same}', uk: '\nAcpGram: {before} → {after}{same}' },
  'cli.alreadyLatest': { en: ' (already the latest version)', ru: ' (уже последняя версия)', uk: ' (вже остання версія)' },
  'cli.updateFailed': { en: '\nThe update did not finish (code {code}), version {after}', ru: '\nОбновление не завершилось (код {code}), версия {after}', uk: '\nОновлення не завершилося (код {code}), версія {after}' },
};
