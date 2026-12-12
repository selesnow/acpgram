<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->
- [high] **Особистий або спільний вхід у рушії.** Тепер кожен співробітник може увійти в Claude Code, Codex, OpenCode, Grok та Antigravity під своїм обліковим записом (`/login`): своя підписка, свої ліміти й тариф. Адміністратор, як і раніше, може дати вибраним людям спільний вхід або ключі API.
- [normal] Особистий вхід ізольований: ключі API й токени адміністратора агенту співробітника не передаються, а «🚪 Вийти» в `/login` видаляє збережений вхід (історія й налаштування залишаються).
- [normal] В кожного особистого входу свій список моделей.
- [normal] Gemini, Qwen і Copilot приймають ваш власний ключ API (`/login`): бот видаляє повідомлення й використовує ключ лише для ваших запитів.
- [low] Вхід у Claude Code з бота тепер запускає Claude CLI через міст.
- [low] Antigravity знову запускається в сесії (раніше падав з помилкою мовного сервера).
