// @ts-check
// Домен словаря: оценка ответа 👍/👎 пользователем приложения, доставка отзывов разработчикам
export const messages_feedback = {
  'fb.msg.up': { en: '👍 Feedback — {app}', ru: '👍 Отзыв — {app}', uk: '👍 Відгук — {app}' },
  'fb.msg.down': { en: '👎 Feedback — {app}', ru: '👎 Отзыв — {app}', uk: '👎 Відгук — {app}' },
  'fb.msg.user': { en: 'User: {user}', ru: 'Пользователь: {user}', uk: 'Користувач: {user}' },
  'fb.msg.time': { en: 'Time: {at}', ru: 'Время: {at}', uk: 'Час: {at}' },
  'fb.msg.comment': { en: 'Comment: {comment}', ru: 'Комментарий: {comment}', uk: 'Коментар: {comment}' },
  'fb.msg.question': { en: '— Question —', ru: '— Вопрос —', uk: '— Запитання —' },
  'fb.msg.answer': { en: '— Answer (beginning) —', ru: '— Ответ (начало) —', uk: '— Відповідь (початок) —' },
  'fb.msg.followUp': { en: '💬 Comment to the 👎 of {user}:', ru: '💬 Комментарий к 👎 от {user}:', uk: '💬 Коментар до 👎 від {user}:' },
  'fb.stale': { en: 'This answer can no longer be rated.', ru: 'Этот ответ уже нельзя оценить.', uk: 'Цю відповідь уже не можна оцінити.' },
  'fb.ackUp': { en: '👍 Thank you!', ru: '👍 Спасибо!', uk: '👍 Дякуємо!' },
  'fb.ackDown': { en: '👎 What went wrong?', ru: '👎 Что было не так?', uk: '👎 Що було не так?' },
  'fb.askComment': {
    en: 'What went wrong? Write a short comment (optional) — it will help improve the answers. Any command cancels.',
    ru: 'Что было не так? Напишите короткий комментарий (необязательно) — это поможет улучшить ответы. Любая команда отменит ввод.',
    uk: 'Що було не так? Напишіть короткий коментар (необов’язково) — це допоможе покращити відповіді. Будь-яка команда скасує введення.',
  },
  'fb.btn.skip': { en: 'Skip', ru: 'Пропустить', uk: 'Пропустити' },
  'fb.thanks': { en: 'Thank you! Your rating has been passed on to the developers.', ru: 'Спасибо! Оценка передана разработчикам.', uk: 'Дякуємо! Оцінку передано розробникам.' },
  'fb.thanksComment': { en: 'Thank you! Your comment has been passed on to the developers.', ru: 'Спасибо! Комментарий передан разработчикам.', uk: 'Дякуємо! Коментар передано розробникам.' },
  'fb.problemTitle': { en: '⚠️ The application cannot reach a feedback chat:', ru: '⚠️ Приложение не может писать в чат отзывов:', uk: '⚠️ Застосунок не може писати в чат відгуків:' },
  'fb.problem': { en: '• feedback.{field} = {target}: {reason}', ru: '• feedback.{field} = {target}: {reason}', uk: '• feedback.{field} = {target}: {reason}' },
  'fb.problemHint': {
    en: 'Until it is fixed, feedback and requests for help come to you (the administrator). Add the bot to the chat (for a channel — as an administrator who can post) and reload the config in /settings → Application.',
    ru: 'Пока это не исправлено, отзывы и обращения за помощью приходят вам (администратору). Добавьте бота в чат (в канал — администратором с правом публикации) и перечитайте конфиг в /settings → Приложение.',
    uk: 'Поки це не виправлено, відгуки та звернення по допомогу приходять вам (адміністратору). Додайте бота до чату (до каналу — адміністратором із правом публікації) і перечитайте конфіг у /settings → Застосунок.',
  },
  'fb.cardHead': { en: 'Rating', ru: 'Оценка', uk: 'Оцінка' },
  'usage.votes': { en: '👍 {up} · 👎 {down}', ru: '👍 {up} · 👎 {down}', uk: '👍 {up} · 👎 {down}' },
  'app.err.badChat': { en: 'a chat id (a number) or a channel name like @channel is expected', ru: 'ожидается id чата (число) или имя канала вида @channel', uk: 'очікується id чату (число) або назва каналу виду @channel' },
};
