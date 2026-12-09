<!-- Accumulated release notes: keep the most user-important changes first, skip minor internal fixes, clear only after a public release and successful Telegram/Facebook announcements. -->

- [high] **Налаштування бота в Telegram (`/settings`)**: адміністратор може змінювати параметри `.env` (ліміти, доступ, рушій за замовчуванням, інтерфейс, Git) через кнопки та введення чисел, скасовувати незастосовані правки й перезапускати бота одразу або коли агенти звільняться — з автоматичним відкатом `.env` у разі збою запуску.
- [normal] **Повний автопілот для Gemini CLI та Antigravity CLI**: в адміністратора та на рівні «Повний» рушії більше не запитують підтвердження кожної дії (`yolo` у Gemini CLI, `--dangerously-skip-permissions` у Antigravity CLI).
- [low] **Зрозумілий статус у `/engine`**: показується причина недоступності рушія та підтримано м'яку перевірку версій CLI (`ENGINE_VERSION_POLICY=warn`).
- [skip] Посилення безпеки: закрито попередження CodeQL (гонки доступу до файлів, перевірка хостів у тестах), TypeScript 7 та закріплені дії CI.
- [skip] Виправлено останнє попередження CodeQL у наборі тестів.
