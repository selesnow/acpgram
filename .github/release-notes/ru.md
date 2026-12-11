<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [normal] **Автооткат авторизации Claude Code:** если `ANTHROPIC_API_KEY` возвращает ошибку авторизации, а на сервере есть локальный вход Claude Code (при выключенном `API_KEY_PROXY`), AcpGram автоматически повторяет запрос по учётной записи.
- [skip] Клавиатура администратора: кнопка **Настройки** внизу экрана и на `/start` открывает настройки бота.
- [skip] Настройки бота: изменённые, но не применённые параметры помечены, а кнопка перезапуска есть в карточке настройки.
