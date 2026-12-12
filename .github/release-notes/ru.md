<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->
- [high] **Личный или общий вход в движки.** Теперь каждый сотрудник может войти в Claude Code, Codex, OpenCode, Grok и Antigravity под своей учётной записью (`/login`): своя подписка, свои лимиты и тариф. Администратор по-прежнему может дать выбранным людям общий вход или ключи API.
- [normal] Личный вход изолирован: ключи API и токены администратора агенту сотрудника не передаются, а «🚪 Выйти» в `/login` удаляет сохранённый вход (история и настройки остаются).
- [normal] У каждого личного входа свой список моделей.
- [normal] Gemini, Qwen и Copilot принимают ваш собственный ключ API (`/login`): бот удаляет сообщение и использует ключ только для ваших запросов.
- [low] Вход в Claude Code из бота теперь запускает Claude CLI через мост.
- [low] Antigravity снова запускается в сессии (раньше падал с ошибкой языкового сервера).
