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
  acpgram update           update to the latest version
  acpgram version          version

Service options: --name <name>, --dry-run, --system (Windows: run as LocalSystem, no terminal).
https://github.com/{repo}`,
    ru: `AcpGram — Telegram-шлюз к AI-агентам разработки (Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode, Qwen Code, Grok Build CLI)

  acpgram [start]          запустить бота (первый запуск без настроек откроет мастер)
  acpgram setup            мастер настройки
  acpgram service install  зарегистрировать службу (автозапуск, перезапуск при сбое)
  acpgram service restart  перезапустить службу (после обновления; зависшую — добивает)
  acpgram service stop     остановить службу (после перезагрузки запустится снова)
  acpgram service status | uninstall
  acpgram update           обновить до последней версии
  acpgram version          версия

Параметры службы: --name <имя>, --dry-run, --system (Windows: от LocalSystem без терминала).
https://github.com/{repo}`,
    uk: `AcpGram — Telegram-шлюз до AI-агентів розробки (Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode, Qwen Code, Grok Build CLI)

  acpgram [start]          запустити бота (перший запуск без налаштувань відкриє майстер)
  acpgram setup            майстер налаштування
  acpgram service install  зареєструвати службу (автозапуск, перезапуск при збої)
  acpgram service restart  перезапустити службу (після оновлення; завислу — добиває)
  acpgram service stop     зупинити службу (після перезавантаження запуститься знову)
  acpgram service status | uninstall
  acpgram update           оновити до останньої версії
  acpgram version          версія

Параметри служби: --name <ім’я>, --dry-run, --system (Windows: від LocalSystem без терміналу).
https://github.com/{repo}`,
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
