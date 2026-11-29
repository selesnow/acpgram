<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [high] Из режима плана Qwen Code больше нельзя выйти через кнопки разрешения: пользователям с доступом на чтение остаётся только «оставить планирование».
- [high] Qwen Code теперь требует версию 0.29.0: более старые версии CLI определяются при старте, подсказки установки и обновления используют ту же версию.
- [normal] Автообновление Qwen Code отключено — поведение ACP остаётся проверенным до обновления самого бота.
- [normal] При импорте настроек Qwen больше не копируются чужие адреса API, ключи и маршруты только для генерации изображений или голосового режима; безопасные параметры генерации и выбранная модель сохраняются.
- [low] В документации уточнены границы OpenAI-совместимого API для Qwen Code и настройка `QWEN_SETTINGS_FILE`.
