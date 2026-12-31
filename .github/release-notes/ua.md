<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->
- [normal] OpenCode: у ході роботи видно назву навички та шлях до файлу замість повтору імені інструмента
- [normal] Навичка `acpgram-app` перед створенням застосунку проводить докладне інтерв’ю (завдання, дані, інструкції агента, навички та MCP, налаштування) і нічого не створює, доки ви не підтвердите підсумок
- [low] Для застосунку з власним ботом навичка пропонує одну теку із сусідніми `app` (проєкт) і `bot` (дані екземпляра)
- [skip] внутрішнє: права на зміну проєкту в одному модулі, прибрано цикл імпортів, доповнено реєстр очікуваного вводу
- [skip] внутрішнє: кнопки та команди оголошуються фічами у спільній таблиці маршрутів
- [skip] internal: role checks, dialog turn lifecycle and per-feature dialog data moved into dedicated modules
- [low] Вхід у git за кодом більше не зберігає акаунт, якщо вхід скасували або доступ відкликали, поки сервіс видавав токен
