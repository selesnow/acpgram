// @ts-check
// Домен словаря: режим входа сотрудников в движки (личный вход или общий вход администратора)
export const messages_auth = {
  'auth.needLogin': {
    en: '🔑 {engine}: you are not signed in to your own account yet. Sign in with /login (your own account or subscription), then send the request again.',
    ru: '🔑 {engine}: вы ещё не вошли в свою учётную запись. Войдите командой /login (своя учётная запись или подписка) и отправьте запрос снова.',
    uk: '🔑 {engine}: ви ще не увійшли у свій обліковий запис. Увійдіть командою /login (власний обліковий запис або підписка) і надішліть запит знову.',
  },
  'auth.needLoginShort': {
    en: '⚠️ {engine}: sign in to your own account first: /login',
    ru: '⚠️ {engine}: сначала войдите в свою учётную запись: /login',
    uk: '⚠️ {engine}: спершу увійдіть у свій обліковий запис: /login',
  },
  'auth.mode.personal': { en: 'personal sign-in', ru: 'личный вход', uk: 'особистий вхід' },
  'auth.mode.shared': { en: 'shared sign-in', ru: 'общий вход', uk: 'спільний вхід' },
  'auth.kind.key': { en: 'API key', ru: 'ключ API', uk: 'ключ API' },
  'auth.kind.subscription': { en: 'subscription', ru: 'подписка', uk: 'підписка' },
  'auth.state.in': { en: '✅ signed in', ru: '✅ вошёл', uk: '✅ увійшов' },
  'auth.state.out': { en: '⚠️ not signed in', ru: '⚠️ не вошёл', uk: '⚠️ не увійшов' },
  'adm.authBtn': { en: '🔑 Engine sign-in', ru: '🔑 Вход в движки', uk: '🔑 Вхід у рушії' },
  'adm.authLine': { en: '🔑 Sign-in: {v}', ru: '🔑 Вход: {v}', uk: '🔑 Вхід: {v}' },
  'adm.authDefaultSfx': { en: '(default)', ru: '(по умолчанию)', uk: '(за замовчуванням)' },
  'adm.authMenu': {
    en: 'Engine sign-in for {name}\n\nPersonal sign-in — the teammate signs in with their own account (/login): their own subscription, limits and plan. Shared sign-in — your sign-in or API keys from the server are used.\n\nTap an engine to switch: default → personal → shared.',
    ru: 'Вход в движки: {name}\n\nЛичный вход — сотрудник входит под своей учётной записью (/login): своя подписка, лимиты и тариф. Общий вход — используются ваш вход или ключи API с сервера.\n\nНажмите на движок, чтобы переключить: по умолчанию → личный → общий.',
    uk: 'Вхід у рушії: {name}\n\nОсобистий вхід — співробітник входить під своїм обліковим записом (/login): своя підписка, ліміти й тариф. Спільний вхід — використовуються ваш вхід або ключі API із сервера.\n\nНатисніть на рушій, щоб перемкнути: за замовчуванням → особистий → спільний.',
  },
  'adm.authWarnSub': {
    en: '{engine}: shared sign-in uses an account subscription. The provider’s terms do not allow sharing one subscription between people — for shared use set an API key, or let teammates sign in with their own accounts.',
    ru: '{engine}: общий вход идёт по подписке учётной записи. Условия провайдера не разрешают делить одну подписку между людьми — для общего доступа задайте ключ API или пусть сотрудники входят под своими учётными записями.',
    uk: '{engine}: спільний вхід іде за підпискою облікового запису. Умови провайдера не дозволяють ділити одну підписку між людьми — для спільного доступу задайте ключ API або нехай співробітники входять під своїми обліковими записами.',
  },
  'adm.authSaved': { en: 'Saved', ru: 'Сохранено', uk: 'Збережено' },
  'adm.authDefaultsBtn': { en: '🔑 Sign-in defaults by engine', ru: '🔑 Вход в движки по умолчанию', uk: '🔑 Вхід у рушії за замовчуванням' },
  'adm.authDefaults': {
    en: '🔑 Sign-in by engine (default for teammates)\n\n{list}\n\nPersonal — each teammate signs in with their own account (/login). Shared — your sign-in or API keys are used. A teammate’s own setting (teammate card) overrides this.\n\nTap an engine to switch.',
    ru: '🔑 Вход по движкам (по умолчанию для сотрудников)\n\n{list}\n\nЛичный — каждый сотрудник входит под своей учётной записью (/login). Общий — используются ваш вход или ключи API. Своя настройка сотрудника (карточка сотрудника) важнее.\n\nНажмите на движок, чтобы переключить.',
    uk: '🔑 Вхід за рушіями (за замовчуванням для співробітників)\n\n{list}\n\nОсобистий — кожен співробітник входить під своїм обліковим записом (/login). Спільний — використовуються ваш вхід або ключі API. Власне налаштування співробітника (картка співробітника) важливіше.\n\nНатисніть на рушій, щоб перемкнути.',
  },
  'access.authChanged': {
    en: 'The administrator changed how you sign in to {engine}: {mode}. Your session in it was closed. {hint}',
    ru: 'Администратор изменил способ входа в {engine}: {mode}. Сессия в нём закрыта. {hint}',
    uk: 'Адміністратор змінив спосіб входу в {engine}: {mode}. Сесію в ньому закрито. {hint}',
  },
  'access.authChangedLogin': {
    en: 'Sign in to your own account with /login.',
    ru: 'Войдите в свою учётную запись командой /login.',
    uk: 'Увійдіть у свій обліковий запис командою /login.',
  },
  'login.keyAsk': {
    en: '🔑 {engine}: send your own key ({name}) as one message. The bot deletes your message right away and stores the key only for your own requests — the administrator’s keys are not used for you. Your key must be your own: it is billed to your account.',
    ru: '🔑 {engine}: пришлите свой ключ ({name}) одним сообщением. Бот сразу удалит ваше сообщение и будет использовать ключ только для ваших запросов — ключи администратора вам не передаются. Ключ должен быть вашим: расход идёт на вашу учётную запись.',
    uk: '🔑 {engine}: надішліть свій ключ ({name}) одним повідомленням. Бот одразу видалить ваше повідомлення й використовуватиме ключ лише для ваших запитів — ключі адміністратора вам не передаються. Ключ має бути вашим: витрати йдуть на ваш обліковий запис.',
  },
  'auth.needKey': {
    en: '🔑 {engine}: your own API key is not set yet. Send it with /login, then send the request again.',
    ru: '🔑 {engine}: ваш личный ключ API ещё не задан. Пришлите его через /login и отправьте запрос ещё раз.',
    uk: '🔑 {engine}: ваш особистий ключ API ще не задано. Надішліть його через /login і надішліть запит ще раз.',
  },
  'auth.needKeyShort': {
    en: '⚠️ {engine}: send your own API key first: /login',
    ru: '⚠️ {engine}: сначала пришлите свой ключ API: /login',
    uk: '⚠️ {engine}: спершу надішліть свій ключ API: /login',
  },
  'login.keyWaitOff': {
    en: 'This does not look like a key, so the bot stopped waiting for the {engine} key and handled the message as usual. To set the key, open /login again.',
    ru: 'Это не похоже на ключ, поэтому бот перестал ждать ключ {engine} и обработал сообщение как обычное. Чтобы задать ключ, снова откройте /login.',
    uk: 'Це не схоже на ключ, тому бот перестав чекати ключ {engine} й обробив повідомлення як звичайне. Щоб задати ключ, знову відкрийте /login.',
  },
  'login.keyPrefix': {
    en: 'The bot deleted the message, but this does not look like {name}: such a key starts with {prefix}. Check it and send it again.',
    ru: 'Бот удалил сообщение, но это не похоже на {name}: такой ключ начинается с {prefix}. Проверьте его и пришлите ещё раз.',
    uk: 'Бот видалив повідомлення, але це не схоже на {name}: такий ключ починається з {prefix}. Перевірте його й надішліть ще раз.',
  },
  'login.keyBad': {
    en: 'That does not look like a key: send it as one message without spaces (10–400 characters).',
    ru: 'Не похоже на ключ: пришлите его одним сообщением без пробелов (10–400 символов).',
    uk: 'Не схоже на ключ: надішліть його одним повідомленням без пробілів (10–400 символів).',
  },
  'login.keyPick': {
    en: '🔑 {engine}: which key will you provide?',
    ru: '🔑 {engine}: какой ключ вы зададите?',
    uk: '🔑 {engine}: який ключ ви задасте?',
  },
  'login.pinnedShared': {
    en: '{engine}: the administrator connected you to the shared sign-in — your own sign-in and personal key are not used. Ask the administrator if you want to work with your own account or key.',
    ru: '{engine}: администратор подключил вас к общему входу — ваш собственный вход и личный ключ не используются. Если хотите работать со своей учётной записью или ключом, попросите администратора.',
    uk: '{engine}: адміністратор підключив вас до спільного входу — ваш власний вхід і особистий ключ не використовуються. Якщо хочете працювати зі своїм обліковим записом або ключем, попросіть адміністратора.',
  },
  'auth.rejected': {
    en: '⚠️ {engine} did not accept your sign-in or key, so the model list could not be loaded. Sign in again or send a new key: /login',
    ru: '⚠️ {engine} не принял ваш вход или ключ — список моделей не получен. Войдите заново или пришлите новый ключ: /login',
    uk: '⚠️ {engine} не прийняв ваш вхід або ключ — список моделей не отримано. Увійдіть знову або надішліть новий ключ: /login',
  },
  'login.outBtn': { en: '🚪 Sign out of {engine}', ru: '🚪 Выйти из {engine}', uk: '🚪 Вийти з {engine}' },
  'login.loggedOut': {
    en: '🚪 Signed out of {engine}. Your sign-in data on the server is deleted. To use the engine again, sign in with /login.',
    ru: '🚪 Вы вышли из {engine}. Данные вашего входа на сервере удалены. Чтобы снова пользоваться движком, войдите командой /login.',
    uk: '🚪 Ви вийшли з {engine}. Дані вашого входу на сервері видалено. Щоб знову користуватися рушієм, увійдіть командою /login.',
  },
};
