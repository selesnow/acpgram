<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [high] З режиму плану Qwen Code більше не можна вийти через кнопки дозволу: користувачам з доступом на читання залишається лише «залишити планування».
- [high] Qwen Code тепер вимагає версію 0.29.0: старіші версії CLI виявляються під час запуску, підказки встановлення та оновлення використовують ту саму версію.
- [normal] Автооновлення Qwen Code вимкнено — перевірена поведінка ACP зберігається до оновлення самого бота.
- [normal] Під час імпорту налаштувань Qwen більше не копіюються чужі адреси API, ключі та маршрути лише для генерації зображень або голосового режиму; безпечні параметри генерації й вибрана модель зберігаються.
- [low] У документації уточнено межі OpenAI-сумісного API для Qwen Code та параметр `QWEN_SETTINGS_FILE`.
