// @ts-check
// Домен словаря: вход в движок из бота (/login)
export const messages_login = {
  'login.menu': {
    en: '🔑 Sign-in from the bot\n\nEngines that can sign in by themselves: {list}. The bot will send a link and a code — nothing secret gets into the chat.',
    ru: '🔑 Вход из бота\n\nДвижки, которые умеют входить сами: {list}. Бот пришлёт ссылку и код — ничего секретного в чат не попадёт.',
    uk: '🔑 Вхід із бота\n\nРушії, які вміють входити самі: {list}. Бот надішле посилання й код — нічого секретного в чат не потрапить.',
  },
  'login.none': {
    en: 'No engine can sign in from the bot.',
    ru: 'Нет движков со входом из бота.',
    uk: 'Немає рушіїв із входом із бота.',
  },
  'login.busy': {
    en: 'A sign-in is already in progress — finish it or cancel it.',
    ru: 'Вход уже идёт — завершите его или отмените.',
    uk: 'Вхід уже триває — завершіть його або скасуйте.',
  },
  'login.code': {
    en: 'Open the link and enter the code.\n\n🔗 {url}\n🔑 Code: {code}\n\nWhen you are signed in, tap “I am signed in”.',
    ru: 'Откройте ссылку и введите код.\n\n🔗 {url}\n🔑 Код: {code}\n\nКогда войдёте, нажмите «Я вошёл».',
    uk: 'Відкрийте посилання й введіть код.\n\n🔗 {url}\n🔑 Код: {code}\n\nКоли увійдете, натисніть «Я увійшов».',
  },
  'login.agentMessage': {
    en: '{message}\n\n🔗 {url}',
    ru: '{message}\n\n🔗 {url}',
    uk: '{message}\n\n🔗 {url}',
  },
  'login.codeAuto': {
    en: 'Open the link and enter the code.\n\n🔗 {url}\n🔑 Code: {code}\n\nThe bot will see the sign-in finish by itself when you confirm it in the browser.',
    ru: 'Откройте ссылку и введите код.\n\n🔗 {url}\n🔑 Код: {code}\n\nБот сам увидит, когда вход завершится после подтверждения в браузере.',
    uk: 'Відкрийте посилання й введіть код.\n\n🔗 {url}\n🔑 Код: {code}\n\nБот сам побачить, коли вхід завершиться після підтвердження в браузері.',
  },
  'login.openBtn': { en: 'Open the link', ru: 'Открыть ссылку', uk: 'Відкрити посилання' },
  'login.doneBtn': { en: 'I am signed in', ru: 'Я вошёл', uk: 'Я увійшов' },
  'login.cancelBtn': { en: 'Cancel', ru: 'Отменить', uk: 'Скасувати' },
  'login.confirm': {
    en: 'Checking the sign-in…',
    ru: 'Проверяю вход…',
    uk: 'Перевіряю вхід…',
  },
  'login.ok': {
    en: '✅ Signed in to {engine}. The sign-in method in /engine is updated.',
    ru: '✅ Вход в {engine} выполнен. Способ входа в /engine обновлён.',
    uk: '✅ Вхід у {engine} виконано. Спосіб входу в /engine оновлено.',
  },
  'login.cancelled': {
    en: 'Sign-in cancelled.',
    ru: 'Вход отменён.',
    uk: 'Вхід скасовано.',
  },
  'login.timeout': {
    en: 'The sign-in timed out. Start again: /login',
    ru: 'Время входа истекло. Начните заново: /login',
    uk: 'Час входу минув. Почніть заново: /login',
  },
  'login.failed': {
    en: '⚠️ Could not sign in: {error}',
    ru: '⚠️ Войти не удалось: {error}',
    uk: '⚠️ Увійти не вдалося: {error}',
  },
  'login.paste': {
    en: 'After signing in, send the final page URL or the code here as one message — the bot will pass it to the CLI and delete your message.',
    ru: 'После входа пришлите сюда финальный URL страницы или код одним сообщением — бот передаст его CLI и удалит ваше сообщение.',
    uk: 'Після входу надішліть сюди фінальний URL сторінки або код одним повідомленням — бот передасть його CLI і видалить ваше повідомлення.',
  },
  'login.pasteBad': {
    en: 'That does not look like a code: send the final URL or the code as one message without spaces.',
    ru: 'Не похоже на код: пришлите финальный URL или код одним сообщением без пробелов.',
    uk: 'Не схоже на код: надішліть фінальний URL або код одним повідомленням без пробілів.',
  },
  'login.tokenSaved': {
    en: 'The token is saved to .env and applied right away.',
    ru: 'Токен сохранён в .env и уже применяется.',
    uk: 'Токен збережено в .env і вже застосовано.',
  },
  'login.stale': {
    en: 'This sign-in has already finished. Start again: /login',
    ru: 'Этот вход уже завершён. Начните заново: /login',
    uk: 'Цей вхід уже завершено. Почніть заново: /login',
  },
};
