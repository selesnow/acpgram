<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [high] **Настройки бота в Telegram (`/settings`)**: администратор может менять параметры `.env` (лимиты, доступ, движок по умолчанию, интерфейс, Git) через кнопки и ввод чисел, отменять неприменённые правки и перезапускать бота сразу или когда агенты освободятся — с автоматическим откатом `.env` при сбое запуска.
- [normal] **Полный автопилот для Gemini CLI и Antigravity CLI**: у администратора и на уровне «Полный» движки больше не запрашивают подтверждение каждого действия (`yolo` у Gemini CLI, `--dangerously-skip-permissions` у Antigravity CLI).
- [low] **Понятный статус в `/engine`**: показывается причина недоступности движка и поддержана мягкая проверка версий CLI (`ENGINE_VERSION_POLICY=warn`).
- [skip] Усиление безопасности: закрыты предупреждения CodeQL (гонки доступа к файлам, проверка хостов в тестах), TypeScript 7 и закреплённые действия CI.
- [skip] Исправлено последнее предупреждение CodeQL в наборе тестов.
