// @ts-check
// Домен словаря: подписки (расписание запусков агента)
export const messages_schedule = {
  // ---- ошибки создания и доступа ----
  'sch.err.off': {
    en: '⏰ Subscriptions are turned off for you.',
    ru: '⏰ Подписки для вас выключены.',
    uk: '⏰ Підписки для вас вимкнено.',
  },
  'sch.err.inactive': {
    en: '⏰ Subscriptions are unavailable: you have no access.',
    ru: '⏰ Подписки недоступны: у вас нет доступа.',
    uk: '⏰ Підписки недоступні: у вас немає доступу.',
  },
  'sch.err.appDown': {
    en: '⏰ Subscriptions are temporarily unavailable: the application is not ready. Contact its developers.',
    ru: '⏰ Подписки временно недоступны: приложение не готово. Обратитесь к его разработчикам.',
    uk: '⏰ Підписки тимчасово недоступні: застосунок не готовий. Зверніться до його розробників.',
  },
  'sch.err.cron': {
    en: '⏰ I could not set up the subscription: the schedule is invalid. Ask the agent to suggest it again.',
    ru: '⏰ Не удалось настроить подписку: расписание некорректно. Попросите агента предложить его ещё раз.',
    uk: '⏰ Не вдалося налаштувати підписку: розклад некоректний. Попросіть агента запропонувати його ще раз.',
  },
  'sch.err.never': {
    en: '⏰ I could not set up the subscription: this schedule never fires.',
    ru: '⏰ Не удалось настроить подписку: по этому расписанию запусков не будет.',
    uk: '⏰ Не вдалося налаштувати підписку: за цим розкладом запусків не буде.',
  },
  'sch.err.tooOften': {
    en: '⏰ Too often: a subscription can run at most once every {min} min. Ask for a less frequent schedule.',
    ru: '⏰ Слишком часто: подписка может запускаться не чаще раза в {min} мин. Попросите более редкое расписание.',
    uk: '⏰ Занадто часто: підписка може запускатися не частіше ніж раз на {min} хв. Попросіть рідший розклад.',
  },
  'sch.err.limit': {
    en: '⏰ You already have the maximum of {max} subscriptions. Delete one in /schedule to add another.',
    ru: '⏰ У вас уже максимум подписок: {max}. Удалите одну в /schedule, чтобы добавить новую.',
    uk: '⏰ У вас уже максимум підписок: {max}. Видаліть одну в /schedule, щоб додати нову.',
  },

  // ---- карточка подтверждения ----
  'sch.card': {
    en: '⏰ New subscription\n\n📌 {title}\n🔁 {when}\n⏭ Next run: {next}\n\nWhat will be run each time (every run starts a new conversation):\n{prompt}',
    ru: '⏰ Новая подписка\n\n📌 {title}\n🔁 {when}\n⏭ Ближайший запуск: {next}\n\nЧто будет выполняться каждый раз (каждый запуск — новый разговор):\n{prompt}',
    uk: '⏰ Нова підписка\n\n📌 {title}\n🔁 {when}\n⏭ Найближчий запуск: {next}\n\nЩо виконуватиметься щоразу (кожен запуск — нова розмова):\n{prompt}',
  },
  'sch.btn.save': { en: '✅ Save', ru: '✅ Сохранить', uk: '✅ Зберегти' },
  'sch.btn.edit': { en: '✏️ Change', ru: '✏️ Изменить', uk: '✏️ Змінити' },
  'sch.stale': {
    en: 'This button is out of date.',
    ru: 'Эта кнопка устарела.',
    uk: 'Ця кнопка застаріла.',
  },
  'sch.editAsk': {
    en: '✏️ Write what to change (time, text or title): the agent will suggest an updated subscription.',
    ru: '✏️ Напишите, что изменить (время, текст или название): агент предложит обновлённую подписку.',
    uk: '✏️ Напишіть, що змінити (час, текст або назву): агент запропонує оновлену підписку.',
  },
  'sch.cancelled': { en: '✖️ Subscription cancelled.', ru: '✖️ Подписка отменена.', uk: '✖️ Підписку скасовано.' },
  'sch.saved': {
    en: '✅ Subscription saved: {title}\n🔁 {when}\n⏭ Next run: {next}\n\nResults will arrive in its own topic.',
    ru: '✅ Подписка сохранена: {title}\n🔁 {when}\n⏭ Ближайший запуск: {next}\n\nРезультаты будут приходить в отдельную тему.',
    uk: '✅ Підписку збережено: {title}\n🔁 {when}\n⏭ Найближчий запуск: {next}\n\nРезультати надходитимуть в окрему тему.',
  },
  'sch.savedNoTopic': {
    en: '✅ Subscription saved: {title}\n🔁 {when}\n⏭ Next run: {next}\n\nI could not create a topic for it, so results will arrive in this chat.',
    ru: '✅ Подписка сохранена: {title}\n🔁 {when}\n⏭ Ближайший запуск: {next}\n\nТему создать не удалось, поэтому результаты будут приходить в этот чат.',
    uk: '✅ Підписку збережено: {title}\n🔁 {when}\n⏭ Найближчий запуск: {next}\n\nТему створити не вдалося, тому результати надходитимуть у цей чат.',
  },
  'sch.savedChat': {
    en: '✅ Subscription saved: {title}\n🔁 {when}\n⏭ Next run: {next}\n\nTopics are off, so results will arrive in this chat with a heading.',
    ru: '✅ Подписка сохранена: {title}\n🔁 {when}\n⏭ Ближайший запуск: {next}\n\nТемы выключены, поэтому результаты будут приходить в этот чат с заголовком.',
    uk: '✅ Підписку збережено: {title}\n🔁 {when}\n⏭ Найближчий запуск: {next}\n\nТеми вимкнено, тому результати надходитимуть у цей чат із заголовком.',
  },
  'sch.topicHello': {
    en: '⏰ This topic belongs to the subscription «{title}» ({when}). Results of every run will appear here; you can ask follow-up questions right in this topic.',
    ru: '⏰ Эта тема — подписка «{title}» ({when}). Здесь будут появляться результаты каждого запуска; уточняющие вопросы можно задавать прямо в этой теме.',
    uk: '⏰ Ця тема — підписка «{title}» ({when}). Тут з’являтимуться результати кожного запуску; уточнювальні запитання можна ставити прямо в цій темі.',
  },

  // ---- запуск ----
  'sch.runHeader': {
    en: '⏰ Subscription «{title}» · run {at}',
    ru: '⏰ Подписка «{title}» · запуск {at}',
    uk: '⏰ Підписка «{title}» · запуск {at}',
  },
  'sch.runStarted': { en: 'Running…', ru: 'Запускаю…', uk: 'Запускаю…' },
  'sch.runBusy': {
    en: '⏳ The agent is busy in this topic right now. Try again when it finishes.',
    ru: '⏳ Агент сейчас занят в этой теме. Попробуйте, когда он закончит.',
    uk: '⏳ Агент зараз зайнятий у цій темі. Спробуйте, коли він закінчить.',
  },
  'sch.runLimit': {
    en: '⏳ Could not run now: no free agent slot or the limit is exhausted. Try again a bit later.',
    ru: '⏳ Сейчас запустить не удалось: нет свободного места под агента или исчерпан лимит. Попробуйте чуть позже.',
    uk: '⏳ Зараз запустити не вдалося: немає вільного місця під агента або вичерпано ліміт. Спробуйте трохи пізніше.',
  },
  'sch.limitSkipped': {
    en: '⏰ Subscription «{title}» was skipped this time.\n\n{text}',
    ru: '⏰ Подписка «{title}» в этот раз пропущена.\n\n{text}',
    uk: '⏰ Підписку «{title}» цього разу пропущено.\n\n{text}',
  },
  'sch.limitSlots': {
    en: '⏰ Subscription «{title}» could not run: all agent slots are busy. It will run next time as scheduled.',
    ru: '⏰ Подписка «{title}» не запустилась: все места под агентов заняты. Она запустится в следующий раз по расписанию.',
    uk: '⏰ Підписка «{title}» не запустилася: усі місця під агентів зайняті. Вона запуститься наступного разу за розкладом.',
  },
  'sch.topicGone': {
    en: '⏰ The topic of the subscription «{title}» was deleted, so the subscription was deleted too.',
    ru: '⏰ Тема подписки «{title}» удалена, поэтому подписка тоже удалена.',
    uk: '⏰ Тему підписки «{title}» видалено, тому підписку також видалено.',
  },

  // ---- паузы ----
  'sch.pausedNote': {
    en: '⏸ Subscription «{title}» is paused: {reason}',
    ru: '⏸ Подписка «{title}» поставлена на паузу: {reason}',
    uk: '⏸ Підписку «{title}» призупинено: {reason}',
  },
  'sch.pausedAccess': {
    en: '⏸ Subscription «{title}» is paused: you no longer have access to subscriptions. It can be resumed in /schedule when access returns.',
    ru: '⏸ Подписка «{title}» поставлена на паузу: у вас больше нет доступа к подпискам. Её можно возобновить в /schedule, когда доступ вернётся.',
    uk: '⏸ Підписку «{title}» призупинено: у вас більше немає доступу до підписок. Її можна відновити в /schedule, коли доступ повернеться.',
  },
  'sch.pausedFailures': {
    en: '⏸ Subscription «{title}» is paused after {n} failed runs in a row.\nReason: {reason}\n\nYou can resume it in /schedule.',
    ru: '⏸ Подписка «{title}» поставлена на паузу после {n} неудачных запусков подряд.\nПричина: {reason}\n\nВозобновить её можно в /schedule.',
    uk: '⏸ Підписку «{title}» призупинено після {n} невдалих запусків поспіль.\nПричина: {reason}\n\nВідновити її можна в /schedule.',
  },
  'sch.adminPaused': {
    en: '⏸ Subscription «{title}» of user {user} is paused after repeated failures: {reason}',
    ru: '⏸ Подписка «{title}» пользователя {user} поставлена на паузу после повторных ошибок: {reason}',
    uk: '⏸ Підписку «{title}» користувача {user} призупинено після повторних помилок: {reason}',
  },
  'sch.adminDaily': {
    en: '⚠️ The daily cap of {max} subscription runs is reached: further runs are skipped until it frees up. Check the schedules for an error.',
    ru: '⚠️ Достигнут суточный потолок запусков подписок ({max}): дальнейшие запуски пропускаются, пока он не освободится. Проверьте расписания на ошибку.',
    uk: '⚠️ Досягнуто добового стелі запусків підписок ({max}): подальші запуски пропускаються, доки він не звільниться. Перевірте розклади на помилку.',
  },
  'sch.reason.access': { en: 'no access to subscriptions', ru: 'нет доступа к подпискам', uk: 'немає доступу до підписок' },
  'sch.reason.failures': { en: 'repeated errors: {reason}', ru: 'повторные ошибки: {reason}', uk: 'повторні помилки: {reason}' },
  'sch.reason.user': { en: 'paused by you', ru: 'вы поставили на паузу', uk: 'ви призупинили' },
  'sch.reason.admin': { en: 'paused by the administrator', ru: 'поставил на паузу администратор', uk: 'призупинив адміністратор' },

  // ---- /schedule ----
  'sch.list': { en: '⏰ Your subscriptions: {n}', ru: '⏰ Ваши подписки: {n}', uk: '⏰ Ваші підписки: {n}' },
  'sch.listAdmin': { en: '⏰ Subscriptions of all users: {n}', ru: '⏰ Подписки всех пользователей: {n}', uk: '⏰ Підписки всіх користувачів: {n}' },
  'sch.more': { en: '…and {n} more', ru: '…и ещё {n}', uk: '…і ще {n}' },
  'sch.empty': {
    en: '⏰ You have no subscriptions yet. Ask the agent, for example: «send me the sales summary every weekday at 9:00».',
    ru: '⏰ Подписок пока нет. Попросите агента, например: «присылай мне сводку по продажам по будням в 9:00».',
    uk: '⏰ Підписок поки немає. Попросіть агента, наприклад: «надсилай мені зведення з продажів у будні о 9:00».',
  },
  'sch.next': { en: 'next {next}', ru: 'след. {next}', uk: 'наст. {next}' },
  'sch.pausedShort': { en: 'paused', ru: 'на паузе', uk: 'призупинена' },
  'sch.owner': { en: '👤 User: {user}', ru: '👤 Пользователь: {user}', uk: '👤 Користувач: {user}' },
  'sch.state.active': { en: '▶️ Active', ru: '▶️ Активна', uk: '▶️ Активна' },
  'sch.state.paused': { en: '⏸ Paused: {reason}', ru: '⏸ На паузе: {reason}', uk: '⏸ Призупинена: {reason}' },
  'sch.whenLine': { en: '🔁 {when}', ru: '🔁 {when}', uk: '🔁 {when}' },
  'sch.nextLine': { en: '⏭ Next run: {next}', ru: '⏭ Следующий запуск: {next}', uk: '⏭ Наступний запуск: {next}' },
  'sch.lastLine': { en: '📈 Last run: {last}', ru: '📈 Последний запуск: {last}', uk: '📈 Останній запуск: {last}' },
  'sch.promptHead': { en: 'What is run:', ru: 'Что выполняется:', uk: 'Що виконується:' },
  'sch.btn.run': { en: '▶️ Run now', ru: '▶️ Запустить сейчас', uk: '▶️ Запустити зараз' },
  'sch.btn.pause': { en: '⏸ Pause', ru: '⏸ Пауза', uk: '⏸ Пауза' },
  'sch.btn.resume': { en: '▶️ Resume', ru: '▶️ Возобновить', uk: '▶️ Відновити' },
  'sch.btn.history': { en: '📜 History', ru: '📜 История', uk: '📜 Історія' },
  'sch.btn.delete': { en: '🗑 Delete', ru: '🗑 Удалить', uk: '🗑 Видалити' },
  'sch.btn.deleteYes': { en: '🗑 Yes, delete', ru: '🗑 Да, удалить', uk: '🗑 Так, видалити' },
  'sch.btn.back': { en: '‹ Back', ru: '‹ Назад', uk: '‹ Назад' },
  'sch.btn.userList': { en: '⏰ Subscriptions', ru: '⏰ Подписки', uk: '⏰ Підписки' },
  'sch.deleteAsk': {
    en: 'Delete the subscription «{title}»? Its run history will be deleted too; the topic stays.',
    ru: 'Удалить подписку «{title}»? История её запусков тоже будет удалена; тема останется.',
    uk: 'Видалити підписку «{title}»? Історію її запусків також буде видалено; тема залишиться.',
  },
  'sch.deleted': { en: '🗑 Subscription «{title}» deleted.', ru: '🗑 Подписка «{title}» удалена.', uk: '🗑 Підписку «{title}» видалено.' },
  'sch.historyHead': { en: '📜 Last runs of «{title}»:', ru: '📜 Последние запуски «{title}»:', uk: '📜 Останні запуски «{title}»:' },
  'sch.historyEmpty': { en: 'No runs yet.', ru: 'Запусков ещё не было.', uk: 'Запусків ще не було.' },
  'sch.run.ok': { en: '✅ done', ru: '✅ выполнен', uk: '✅ виконано' },
  'sch.run.error': { en: '❌ error', ru: '❌ ошибка', uk: '❌ помилка' },
  'sch.run.skipped': { en: '⏭ skipped', ru: '⏭ пропущен', uk: '⏭ пропущено' },
  'sch.run.limit': { en: '⏳ limit', ru: '⏳ лимит', uk: '⏳ ліміт' },
  'sch.run.missed': { en: '⌛ missed (the bot was stopped)', ru: '⌛ пропущен (бот был остановлен)', uk: '⌛ пропущено (бот був зупинений)' },
  'sch.run.running': { en: '🔄 running', ru: '🔄 выполняется', uk: '🔄 виконується' },
};
