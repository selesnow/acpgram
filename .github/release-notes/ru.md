<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->
- [normal] OpenCode: в ходе работы видно название навыка и путь к файлу вместо повтора имени инструмента
- [normal] Навык `acpgram-app` перед созданием приложения проводит подробное интервью (задачи, данные, инструкции агента, навыки и MCP, настройки) и ничего не создаёт, пока вы не подтвердите сводку
- [low] Для приложения со своим ботом навык предлагает одну папку с соседними `app` (проект) и `bot` (данные экземпляра)
- [skip] внутреннее: права на изменение проекта в одном модуле, убран цикл импортов, дополнен реестр ожидаемого ввода
- [skip] внутреннее: кнопки и команды объявляются фичами в общей таблице маршрутов
- [skip] internal: role checks, dialog turn lifecycle and per-feature dialog data moved into dedicated modules
- [low] Вход в git по коду больше не сохраняет аккаунт, если вход отменили или доступ отозвали, пока сервис выдавал токен
