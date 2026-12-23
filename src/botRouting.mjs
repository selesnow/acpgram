import { rmSync } from 'node:fs';
import { replyKeyboardKey, replyKeyboardOffKey } from './uiReply.mjs';
import { neutralizeTgTags } from './uiShared.mjs';
import { levelUsable } from './app/access.mjs';

/** Есть ли у пользователя доступ: администратор или активный сотрудник. */
/**
 * Доступ пользователя: 'ok' — допущен; 'appDown' — активный пользователь приложения, а приложение не готово
 * (fail-closed, см. app/access.mjs); 'none' — доступа нет.
 */
const accessWith = (d, id) => {
  if (d.isAdmin(id)) return 'ok';
  const user = d.db.getUser(id);
  if (user?.status !== 'active') return 'none';
  return levelUsable(user.level) ? 'ok' : 'appDown';
};
const hasAccessWith = (d, id) => accessWith(d, id) === 'ok';

/** Модель пользователя для экрана /start: выбранная или «Авто» на его языке. */
const modelLabel = (d, st) => {
  const engine = d.engineOf(st);
  const model = d.effectiveSelection(st.userId, engine).model;
  return model ? d.choiceName(engine, 'model', model, st.userId) : d.t('auto', d.langOf(st.userId));
};

/** Выбор языка: три кнопки (по /language и кнопке на экране /start). По умолчанию язык берётся из настроек Telegram. */
const sendLangPicker = (d, chatId) =>
  d.say(chatId, d.LANG_PICK, { reply_markup: { inline_keyboard: [d.LANG_CODES.map((code) => ({ text: d.LANGS[code], callback_data: `lang:${code}` }))] } });

/**
 * Разрешена ли команда пользователю. Маска команд работает только у пользователей приложения (app/policy.mjs):
 * разработчику и администратору разрешено всё, как раньше. Без d.commandAllowed (тесты, старые вызовы) — всё разрешено.
 */
const allowedCmd = (d, userId, name) => d.commandAllowed?.(userId, name) ?? true;
/** Пользователь приложения: поток /files, /git, /project для него закрыт, ввод в этих потоках не перехватывается. */
const isApp = (d, userId) => Boolean(d.isAppUser?.(userId));

const replyOpts = (d, st) => ({
  admin: d.isAdmin(st.userId),
  topics: d.topicsSupport.enabled ? (d.topicsOn(st.userId) ? 'on' : 'off') : null,
  allow: (name) => allowedCmd(d, st.userId, name),
});
const replyKbOff = (d, userId) => d.db.getSetting(replyKeyboardOffKey(userId)) === '1';
const setReplyKbOff = (d, userId, off) => d.db.setSetting(replyKeyboardOffKey(userId), off ? '1' : '');
const needReplyKb = (d, userId, topic = 0) => !replyKbOff(d, userId) && d.db.getSetting(replyKeyboardKey(userId, topic)) !== '1';
const markReplyKb = (d, userId, topic = 0) => d.db.setSetting(replyKeyboardKey(userId, topic), '1');

/** /keyboard [off]: подключить или отключить reply-клавиатуру. */
const sendReplyKeyboard = async (d, st, arg) => {
  const lang = d.langOf(st.userId);
  if ((arg || '').trim().toLowerCase() === 'off') {
    setReplyKbOff(d, st.userId, true);
    await d.say(st.to, d.t('reply.keyboardOff', lang), { reply_markup: d.removeReplyKeyboard() });
    return;
  }
  setReplyKbOff(d, st.userId, false);
  await d.say(st.to, d.t('reply.keyboardOn', lang), { reply_markup: d.replyKeyboard(lang, replyOpts(d, st)) });
  markReplyKb(d, st.userId, st.topic ?? 0);
};

/** Экран /start: rich-сообщение с кнопками; при первом запуске в диалоге следом подключает reply-клавиатуру обычным сообщением. */
const sendStart = async (d, st) => {
  const lang = d.langOf(st.userId);
  const opts = replyOpts(d, st);
  const view = d.startView({ level: d.levelLabel(st.userId), project: d.userPath(st.userId, st.project, lang), engine: d.engineOf(st).label, model: modelLabel(d, st), isAdmin: opts.admin, note: opts.admin ? null : d.welcomeNote(lang), topics: opts.topics, lang, allow: opts.allow, app: d.appStartOf?.(st.userId, lang) ?? null });
  const topic = st.topic ?? 0;
  const attach = needReplyKb(d, st.userId, topic);
  try {
    await d.sendRich(st.to, view);
    if (attach) {
      await d.say(st.to, d.t('reply.keyboardOn', lang), { reply_markup: d.replyKeyboard(lang, opts) });
      markReplyKb(d, st.userId, topic);
    }
  } catch (e) {
    d.log('start:', e.message);
  }
};

const helpCommand = (d, st) => {
  const lang = d.langOf(st.userId);
  const custom = d.appHelpOf?.(st.userId) ?? null;
  if (custom) {
    if (!custom.text) return d.say(st.to, d.t('help.appMissing', lang));
    return d.sendRich(st.to, neutralizeTgTags(custom.text));
  }
  const note = d.engineOf(st).chatNoteKey ? `\n\n${d.t(d.engineOf(st).chatNoteKey, lang)}` : '';
  return d.say(st.to, d.t('help.text', lang, { url: d.DOCS_URL }) + note, { reply_markup: d.helpMarkup(lang, { group: Boolean(st.group) }) });
};

/** Кнопка «⏹ Остановить» под сообщениями «запрос ещё выполняется» — вместо набора /stop. */
const stopMarkup = (d, lang) => ({ inline_keyboard: [[{ text: d.t('btn.stop', lang), callback_data: 'ui:stop' }]] });
/** Кнопка «Сессии» — вместо набора /sessions. */
const sessionsMarkup = (d, lang) => ({ inline_keyboard: [[{ text: d.t('btn.sessions', lang), callback_data: 'ui:sessions' }]] });

/** Кнопка выбора языка (lang:<код>): запоминает выбор и заменяет меню итогом. */
async function onLangCallback(d, st, cb) {
  const code = (cb.data || '').slice('lang:'.length);
  const chatId = cb.message?.chat?.id ?? st.chatId;
  await d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
  if (!d.LANG_CODES.includes(code)) return;
  d.setLang(st.userId, code);
  const text = d.t('lang.set', code, { name: d.LANGS[code] });
  await d.tg('editMessageText', { chat_id: chatId, message_id: cb.message?.message_id, text, reply_markup: { inline_keyboard: [] } }).catch(() => d.say(st.to, text));
}

/** /language [ru|uk|en] — без аргумента показываем выбор языка. */
function languageCommand(d, st, arg) {
  const q = (arg || '').trim().toLowerCase();
  const code = d.normLang(q);
  if (!code || q !== code) return sendLangPicker(d, st.to);
  d.setLang(st.userId, code);
  return d.say(st.to, d.t('lang.set', code, { name: d.LANGS[code] }));
}

function stopCommand(d, st) {
  const queued = d.dropQueue(st);
  if (!st.busy) return queued ? undefined : d.say(st.to, d.t('stop.none', d.langOf(st.userId)));
  st.agent?.cancel();
  d.forceStopAfter(st);
  d.dropPermissions(st);
}

function closeCommand(d, st) {
  const lang = d.langOf(st.userId);
  if (!d.closeSession(st, 'close')) return d.say(st.to, d.t('close.none', lang));
  return d.say(st.to, d.t('close.done', lang, { slot: d.isAdmin(st.userId) ? '' : d.t('close.slot', lang) }), { reply_markup: sessionsMarkup(d, lang) });
}

function newCommand(d, st) {
  const lang = d.langOf(st.userId);
  // В группе тем нет (чат не форум): /new просто начинает новую сессию в диалоге участника.
  if (!st.group && d.topicsOn(st.userId)) return d.newTopic(st);
  if (st.busy) return st.group ? d.say(st.to, d.t('busy.stop', lang)) : d.say(st.to, d.t('busy.stop', lang), { reply_markup: stopMarkup(d, lang) });
  d.endAgent(st, 'new');
  return d.say(st.to, d.t('new.done', lang, { engine: d.engineOf(st).label, project: d.userPath(st.userId, st.project, lang) }));
}

/**
 * Команды бота — единственный список: по нему работают разбор текста (handleText), меню Telegram (menuFor), кнопки
 * экрана /start (onUiCallback) и перенос команды из темы, созданной Telegram, в General (BOT_COMMANDS).
 *   aliases — другие имена команды; admin — только главному администратору; menu — показывать в меню команд
 *   (функция — по условию); button — есть кнопка ui:<имя> на экране /start; run(d, st, arg) — выполнение.
 * Порядок — порядок в меню: сначала команды администратора.
 */
export const COMMANDS = [
  { name: 'active', admin: true, menu: true, button: true, run: (d, st) => d.adminCommand(st.to, '/active') },
  { name: 'users', admin: true, menu: true, button: true, run: (d, st) => d.adminCommand(st.to, '/users') },
  { name: 'groups', admin: true, menu: (_d, admin) => admin, run: (d, st) => d.handleGroups(st) },
  { name: 'invite', admin: true, menu: true, button: true, run: (d, st) => d.adminCommand(st.to, '/invite') },
  { name: 'usage', admin: true, menu: true, button: true, run: (d, st) => d.adminCommand(st.to, '/usage') },
  { name: 'settings', admin: true, menu: (_d, admin) => admin, button: true, run: (d, st) => d.handleSettings(st) },
  { name: 'login', menu: true, button: true, run: (d, st) => d.handleLogin(st) },
  { name: 'project', menu: true, button: true, run: (d, st, arg) => d.handleProject(st, arg) },
  { name: 'files', menu: true, button: true, run: (d, st) => d.handleFiles(st) },
  { name: 'git', menu: true, button: true, run: (d, st) => d.handleGit(st) },
  { name: 'engine', menu: true, button: true, run: (d, st, arg) => d.handleEngine(st, arg) },
  { name: 'model', menu: true, button: true, run: (d, st, arg) => d.handleModel(st, arg) },
  { name: 'skills', menu: true, button: true, run: (d, st, arg) => d.handleSkills(st, arg) },
  { name: 'new', menu: true, button: true, run: newCommand },
  { name: 'sessions', menu: true, button: true, run: (d, st) => d.handleSessions(st) },
  { name: 'stop', menu: true, button: true, run: stopCommand },
  { name: 'close', aliases: ['exit'], menu: true, button: true, run: closeCommand },
  { name: 'topics', menu: (d, admin) => admin || d.topicsSupport.enabled, button: true, run: (d, st) => d.handleTopics(st) },
  { name: 'schedule', menu: (d, admin, app) => admin || Boolean(app) || Boolean(d.scheduleDevOpen?.()), run: (d, st) => d.handleSchedule(st) },
  { name: 'profile', menu: true, button: true, run: (d, st) => d.handleProfile(st) },
  { name: 'templates', menu: (_d, _admin, app) => Boolean(app), button: true, run: (d, st) => d.handleTemplates(st) },
  { name: 'support', menu: (_d, _admin, app) => Boolean(app), button: true, run: (d, st) => d.handleSupport(st) },
  { name: 'language', aliases: ['lang'], menu: true, button: true, run: languageCommand },
  { name: 'keyboard', menu: true, run: (d, st, arg) => sendReplyKeyboard(d, st, arg) },
  { name: 'help', menu: true, run: helpCommand },
  { name: 'start', menu: true, run: sendStart },
];

/** Имена всех команд бота с псевдонимами: только они переносятся из темы, созданной Telegram, в General. */
export const BOT_COMMANDS = new Set(COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])]));

export const commandsFor = (d) => COMMANDS.map((c) => ({ ...c, run: (st, arg) => c.run(d, st, arg) }));

/** Запрос агенту: если диалог занят — в очередь (уйдёт следующим), иначе сразу. */
const sendToAgent = (d, st, text, opts = {}) => (st.busy ? d.enqueue(st, text, opts) : d.runTurn(st, text, opts));

/**
 * Текст пользователя: команды или запрос к агенту. Неизвестная команда («/что-то») уходит агенту как обычный запрос —
 * у агентов есть свои команды («/compact»); но если она на одну правку отличается от команды бота и агент такой
 * команды не объявил, это, скорее всего, опечатка: спрашиваем, а не тратим запрос.
 * @param {{quote?: string|null}} [opts] quote — фрагмент прошлого сообщения, на которое отвечает пользователь
 */
async function handleTextWith(d, st, text, { quote = null, messageId = null } = {}) {
  const lang = d.langOf(st.userId);
  const m = /^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text);
  const label = text.trim();
  const reply = label ? d.replyCommandOf(label) : null;
  const name = m?.[1]?.toLowerCase() || reply?.name;
  const command = name ? commandsFor(d).find((c) => c.name === name || c.aliases?.includes(name)) : null;
  if (command) {
    d.clearPendingInput(st);
    d.cancelSettingsInput(st.userId);
    d.cancelLoginWait?.(st); // команда снимает ожидание личного ключа: следующие сообщения — обычные
    if (command.admin && !d.isAdmin(st.userId)) return d.say(st.to, d.t('admin.only', lang));
    if (!allowedCmd(d, st.userId, command.name)) return d.say(st.to, d.t('cmd.unavailable', lang));
    const arg = m?.[2];
    return arg === undefined ? command.run(st) : command.run(st, arg);
  }

  if (await d.onSettingsInput(st, text)) return;
  if (d.onQuickPromptInput && (await d.onQuickPromptInput(st, text))) return;
  if (d.onTemplateInput && (await d.onTemplateInput(st, text))) return;
  if (d.onSkillSearchInput && (await d.onSkillSearchInput(st, text))) return;
  if (d.onProfileInput && (await d.onProfileInput(st, text, { messageId }))) return;
  if (d.onFeedbackInput && (await d.onFeedbackInput(st, text))) return;
  if (d.onSupportInput && (await d.onSupportInput(st, text))) return;
  if (!isApp(d, st.userId)) {
    if (await d.onProjectNameInput(st, text)) return;
    if (await d.onFileInput(st, text, { messageId })) return;
    if (await d.onGitInput(st, text, { messageId })) return;
  }
  if (d.onLoginInput && (await d.onLoginInput(st, text, { messageId }))) return;
  if (d.looksLikeSecret(text)) {
    if (messageId) d.tg('deleteMessage', { chat_id: st.chatId, message_id: messageId }).catch(() => {});
    return d.say(st.to, d.t('secret.detected', lang));
  }
  // после «✏️ Дать задачу» сообщение уходит агенту с навыком
  const skillTask = d.takeSkillTask?.(st, text);
  if (skillTask) return sendToAgent(d, st, skillTask, { quote });
  const agentCommands = d.engineOf(st).agentCommands ?? [];
  if (name && !agentCommands.includes(name) && !st.agent?.commands?.has(name)) {
    const guess = d.nearCommand(name, COMMANDS.filter((c) => (!c.admin || d.isAdmin(st.userId)) && allowedCmd(d, st.userId, c.name)).map((c) => c.name));
    if (guess) {
      st.rawCommand = text;
      return d.say(st.to, d.t('cmd.typo', lang, { cmd: name, guess }), {
        reply_markup: { inline_keyboard: [[{ text: `/${guess}`, callback_data: `ui:${guess}` }], [{ text: d.t('cmd.sendAsIs', lang), callback_data: 'cmd:raw' }]] },
      });
    }
  }
  // «✏️ Изменить» в карточке подписки: следующий текст — просьба агенту прислать исправленную метку
  const scheduleEdit = d.scheduleEditText?.(st, text);
  return sendToAgent(d, st, scheduleEdit ?? text, { quote });
}

/** Кнопка «Отправить агенту как есть» под вопросом об опечатке в команде. */
async function onRawCommandCallback(d, st, cb) {
  const text = st.rawCommand;
  st.rawCommand = null;
  if (!text) return d.tg('answerCallbackQuery', { callback_query_id: cb.id, text: d.t('cmd.stale', d.langOf(st.userId)) }).catch(() => {});
  await d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
  await d.tg('editMessageReplyMarkup', { chat_id: cb.message?.chat?.id ?? st.chatId, message_id: cb.message?.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
  return sendToAgent(d, st, text);
}

/**
 * Меню команд на языке: по умолчанию — английский; русский и украинский — для клиентов Telegram с таким языком
 * (язык меню задаёт приложение Telegram, а не /language). У администратора — дополнительно /users, /active, /invite.
 */
const menuForWith = (d, lang, admin) =>
  COMMANDS.filter((c) => (typeof c.menu === 'function' ? c.menu(d, admin) : c.menu) && (admin || !c.admin)).map((c) => ({ command: c.name, description: d.t(`menu.${c.name}`, lang) }));

/** Префикс колбэка → команда, которой он принадлежит: по нему закрываются старые кнопки закрытых команд. */
const GATED_PREFIXES = { nav: 'project', fl: 'files', gt: 'git', eng: 'engine', mdl: 'model', lg: 'login', sch: 'schedule', tm: 'templates', tp: 'templates', sk: 'skills' };

/** Меню команд пользователя приложения: только разрешённые ему команды. */
const menuForUser = (d, lang, allow) =>
  COMMANDS.filter((c) => !c.admin && (typeof c.menu === 'function' ? c.menu(d, false, true) : c.menu) && allow(c.name)).map((c) => ({ command: c.name, description: d.t(`menu.${c.name}`, lang) }));

const menuKey = (userId) => `menu:${userId}`;

/**
 * Своё меню команд в чате пользователя приложения (scope chat); у остальных личное меню снимается, если оно было,
 * и действует общее. Вызывается при выдаче доступа, смене уровня и прав, перечитывании конфига и на старте.
 */
async function refreshUserMenuWith(d, userId) {
  if (!d.commandAllowed || d.isAdmin(userId)) return;
  const scope = { type: 'chat', chat_id: userId };
  const langs = [undefined, ...d.LANG_CODES.filter((c) => c !== 'en')];
  try {
    if (d.isAppUser?.(userId) && hasAccessWith(d, userId)) {
      const allow = d.commandAllowOf ? d.commandAllowOf(userId) : (name) => allowedCmd(d, userId, name);
      for (const code of langs) await d.tg('setMyCommands', { scope, ...(code ? { language_code: code } : {}), commands: menuForUser(d, code ?? 'en', allow) });
      d.db.setSetting(menuKey(userId), '1');
    } else if (d.db.getSetting(menuKey(userId))) {
      for (const code of langs) await d.tg('deleteMyCommands', { scope, ...(code ? { language_code: code } : {}) });
      d.db.deleteSetting?.(menuKey(userId));
    }
  } catch (e) {
    d.log('меню команд пользователя:', userId, e.message);
  }
}

async function setupCommandsWith(d) {
  await d.tg('setMyCommands', { scope: { type: 'default' }, commands: menuForWith(d, 'en', false) });
  await d.tg('setMyCommands', { scope: { type: 'chat', chat_id: d.ADMIN_ID }, commands: menuForWith(d, 'en', true) });
  for (const code of d.LANG_CODES.filter((c) => c !== 'en')) {
    await d.tg('setMyCommands', { scope: { type: 'default' }, language_code: code, commands: menuForWith(d, code, false) });
    await d.tg('setMyCommands', { scope: { type: 'chat', chat_id: d.ADMIN_ID }, language_code: code, commands: menuForWith(d, code, true) });
  }
  await d.tg('setChatMenuButton', { menu_button: d.docsMenuButton() });
  // свои меню пользователей приложения (после перезапуска, смены конфига или прав)
  for (const u of d.db.listUsers?.() ?? []) if (u.status === 'active' && u.level === 'app') await refreshUserMenuWith(d, u.user_id);
}

/**
 * Удаляет тему, которую Telegram создал под команду, отправленную из общего вида чата. Не удалось (нет прав, старый
 * Telegram) — false: команда выполнится в самой теме, как раньше.
 */
async function dropAutoTopic(d, userId, chatId, threadId) {
  try {
    await d.deleteTopic(chatId, threadId);
    d.db.deleteTopic(userId, threadId);
    d.log('тема, созданная Telegram под команду, удалена', threadId, '| команда выполнена в General | пользователь', userId);
    return true;
  } catch (e) {
    d.log('удаление темы под команду:', e.message, '| пользователь', userId);
    return false;
  }
}

/**
 * Запоминает тему, которую создал или переименовал пользователь (в режиме «диалоги»). Тема без названия
 * (is_name_implicit) получит название от агента по первому ответу; названную пользователем не переименовываем.
 * @returns {boolean} true — это служебное сообщение о теме (создана, переименована), отвечать на него не нужно
 */
function noteTopic(d, userId, threadId, msg) {
  if (!d.topicsOn(userId)) return false;
  if (msg.forum_topic_edited) {
    if (msg.forum_topic_edited.name) d.db.saveTopic(userId, threadId, { name: msg.forum_topic_edited.name, named: true });
    return true;
  }
  const info = d.topicInfoOf(msg);
  if (msg.forum_topic_created) d.topicsSupport.usersCreate = true;
  if (!d.db.getTopic(userId, threadId)) {
    d.db.saveTopic(userId, threadId, { name: info?.name ?? null, named: info ? !info.implicit : true });
    d.log('тема пользователя', threadId, info?.name ?? '', info?.implicit ? '(без названия)' : '', '| пользователь', userId);
  }
  return Boolean(msg.forum_topic_created);
}

/** Приветствие с reply-клавиатурой в теме, созданной пользователем вручную (для неявных тем клавиатура уйдёт с первым ответом). */
async function greetUserTopic(d, userId, chatId, threadId, msg) {
  const info = d.topicInfoOf(msg);
  if (!msg.forum_topic_created || info?.implicit) return;
  const st = d.getState(userId, chatId, threadId);
  const lang = d.langOf(userId);
  if (needReplyKb(d, userId, threadId)) {
    await d.say(
      st.to,
      d.t('topics.hello', lang, { engine: d.engineOf(st).label, project: d.userPath(userId, st.project, lang) }),
      { reply_markup: d.replyKeyboard(lang, replyOpts(d, st)) },
    );
    markReplyKb(d, userId, threadId);
  }
  await d.sendTopicQuickPrompts?.(st.to, userId, lang);
}

/** Служебное сообщение «группа стала супергруппой» (в старом чате migrate_to_chat_id, в новом migrate_from_chat_id). */
const isGroupMigration = (msg) => Boolean(msg) && (msg.migrate_to_chat_id != null || msg.migrate_from_chat_id != null) && msg.chat?.type !== 'private';

export const createBotRouting = (d) => {
  const updateHits = new Map();
  const receiveQueue = d.createQueue(1);
  const reservedUploads = new Map();
  const commands = commandsFor(d);
  const UPDATE_LIMIT = d.UPDATE_LIMIT ?? 20;
  const UPDATE_WINDOW_MS = d.UPDATE_WINDOW_MS ?? 10_000;

  function tooManyUpdates(id) {
    const now = Date.now();
    const hits = (updateHits.get(id) ?? []).filter((at) => now - at < UPDATE_WINDOW_MS);
    if (hits.length >= UPDATE_LIMIT) {
      updateHits.set(id, hits);
      return true;
    }
    hits.push(now);
    updateHits.set(id, hits);
    return false;
  }

  function sweepUpdateLimits() {
    const until = Date.now() - UPDATE_WINDOW_MS;
    let n = 0;
    for (const [id, hits] of updateHits) {
      const fresh = hits.filter((at) => at > until);
      if (!fresh.length) {
        updateHits.delete(id);
        n++;
      } else updateHits.set(id, fresh);
    }
    return n;
  }

  function handleText(st, text, opts) {
    return handleTextWith(d, st, text, opts);
  }

  async function onUiCallback(st, cb) {
    const name = (cb.data || '').slice('ui:'.length);
    await d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
    if (commands.some((c) => c.button && c.name === name)) return handleText(st, `/${name}`);
  }

  const reservedFor = (userId) => reservedUploads.get(String(userId)) ?? 0;
  const reserveUpload = (userId, bytes) => reservedUploads.set(String(userId), reservedFor(userId) + bytes);
  const releaseUpload = (userId, bytes) => reservedUploads.set(String(userId), Math.max(0, reservedFor(userId) - bytes));

  function dropReceived(files) {
    for (const f of files) {
      try {
        if (f.unpacked?.dir) rmSync(f.unpacked.dir, { recursive: true, force: true });
        rmSync(f.path, { force: true });
      } catch (e) {
        d.log('удаление непринятого файла:', e.message);
      }
    }
  }

  async function receiveFile(st, meta, lang) {
    if (meta.size > d.MAX_FILE_BYTES) {
      await d.say(st.to, d.t('file.tooBig', lang));
      return null;
    }
    const dir = d.uploadsDir(st.userId);
    if (!d.fitsUpload({ usedBytes: d.directorySize(dir), incomingBytes: meta.size, limitMb: d.UPLOADS_QUOTA_MB, free: d.freeBytes(dir), minFreeMb: d.MIN_FREE_MB, reservedBytes: reservedFor(st.userId) })) {
      await d.say(st.to, d.t('file.quota', lang));
      return null;
    }
    reserveUpload(st.userId, meta.size);
    let data;
    try {
      data = await d.downloadFile(meta.id);
    } catch (e) {
      d.log('скачивание файла:', e.message, '| пользователь', st.userId);
      await d.say(st.to, d.t('file.downloadFail', lang, { msg: d.errText(e, lang, d.errorRootOf(st.userId)) }));
      return null;
    } finally {
      releaseUpload(st.userId, meta.size);
    }
    if (data.length > d.MAX_FILE_BYTES) {
      await d.say(st.to, d.t('file.tooBig', lang));
      return null;
    }
    const path = await d.saveUpload(dir, meta.name, data);
    d.log('файл принят', st.userId, path, `${data.length} Б`);
    const file = { path, name: meta.name, mime: meta.mime, size: data.length };
    if (d.isImageMime(meta.mime) && data.length <= d.IMAGE_BLOCK_MAX) file.data = data;
    const kind = d.archiveKind(meta.name);
    if (kind) {
      const unpacked = `${path}_unpacked`;
      try {
        file.unpacked = { dir: unpacked, ...(await d.extractArchiveAsync(data, kind, unpacked)) };
        d.log('архив распакован', st.userId, unpacked, `${file.unpacked.files.length} файлов, пропущено ${file.unpacked.skipped}`);
      } catch (e) {
        d.log('архив не распакован:', e.reason ?? e.message, '| пользователь', st.userId);
        await d.say(st.to, d.t('file.archiveSkipped', lang, { name: meta.name, why: d.t(`file.archiveWhy.${e.reason ?? 'corrupt'}`, lang) }));
      }
    }
    return file;
  }

  async function processAttachments(st, msgs) {
    const lang = d.langOf(st.userId);
    if (st.receiving) return d.say(st.to, d.t('file.receiving', lang));
    if (st.busy) return d.say(st.to, d.t('busy.running', lang), { reply_markup: stopMarkup(d, lang) });
    st.receiving = true;
    try {
      const files = await receiveQueue.add(async () => {
        const out = [];
        for (const msg of msgs) {
          const meta = d.describeAttachment(msg);
          if (!meta) continue;
          const file = await receiveFile(st, meta, lang);
          if (file) out.push(file);
        }
        return out;
      });
      if (!files.length) return;
      if (st.busy) {
        dropReceived(files);
        return d.say(st.to, d.t('busy.running', lang), { reply_markup: stopMarkup(d, lang) });
      }
      const caption = msgs.map((m) => m.caption?.trim()).find(Boolean) ?? '';
      return await d.runTurn(st, d.takeSkillTask?.(st, caption) ?? caption, { files });
    } finally {
      st.receiving = false;
    }
  }

  const albums = d.createAlbumBuffer({
    onFlush: (_key, items) => {
      const { st } = items[0];
      processAttachments(st, items.map((i) => i.msg).sort((a, b) => a.message_id - b.message_id)).catch((e) => d.log('альбом:', e.message));
    },
  });

  function handleAttachment(st, msg) {
    if (msg.media_group_id) return albums.add(`${st.chatId}:${msg.media_group_id}`, { st, msg });
    return processAttachments(st, [msg]);
  }

  function stoppedGeneration(sg) {
    const st = d.findState(sg.chat?.id, sg.message_thread_id ?? null);
    if (st?.busy) {
      st.agent?.cancel();
      d.dropPermissions(st);
    }
  }

  function widgetQuery(q) {
    if (!q.from || q.from.is_bot || (q.chat && q.chat.type !== 'private') || !hasAccessWith(d, q.from.id)) return;
    return d.onWidgetQuery(q);
  }

  function deniedUpdate(from, cb, chatId, msg, access = 'none') {
    if (access === 'appDown') {
      const text = d.t('app.unavailable', d.langOf(from.id));
      if (cb) return d.tg('answerCallbackQuery', { callback_query_id: cb.id, text }).catch(() => {});
      return msg?.text ? d.say(chatId, text) : undefined;
    }
    if (cb) return d.tg('answerCallbackQuery', { callback_query_id: cb.id, text: d.t('access.denied', d.langOf(from.id)) }).catch(() => {});
    if (msg?.write_access_allowed?.inviter) {
      d.log('приглашение через botinvite, id =', from.id, from.username);
      return d.handleBotInvite?.(from, chatId, msg.write_access_allowed.inviter);
    }
    if (msg?.text) {
      d.log('нет доступа, id =', from.id, from.username);
      return d.handleUnknownUser(from, chatId, msg.text);
    }
  }

  async function callbackUpdate(from, cb, chatId, threadId, groupState = null) {
    const data = cb.data || '';
    if (data.startsWith('adm:')) return d.isAdmin(from.id) ? d.onAdminCallback(cb) : d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
    if (data.startsWith('grp:')) return d.isAdmin(from.id) ? d.onGroupsCallback(cb) : d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
    const st = groupState ?? d.getState(from.id, chatId, threadId);
    // старые кнопки закрытых команд (пользователь приложения, права изменились): проверка по префиксу колбэка
    const gated = GATED_PREFIXES[data.split(':')[0]] ?? (data === 'wid:model' ? 'model' : null);
    if (gated && !allowedCmd(d, from.id, gated)) return d.tg('answerCallbackQuery', { callback_query_id: cb.id, text: d.t('cmd.unavailable', d.langOf(from.id)) }).catch(() => {});
    if (data.startsWith('cfg:')) return d.isAdmin(from.id) ? d.onSettingsCallback(st, cb) : d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
    if (data.startsWith('tpc:')) return d.onTopicsCallback(st, cb);
    if (data.startsWith('tpl:')) return d.onTopicListCallback(st, cb);
    if (data.startsWith('nav:')) return d.onNavCallback(st, cb);
    if (data.startsWith('fl:')) return d.onFilesCallback(st, cb);
    if (data.startsWith('gt:')) return d.onGitCallback(st, cb);
    if (data.startsWith('perm:')) return d.onPermissionCallback(st, cb);
    if (data.startsWith('xq:') || data.startsWith('xp:')) return d.onGrokRequestCallback(st, cb);
    if (data.startsWith('ask:')) return d.onAskCallback(st, cb);
    if (data.startsWith('sch:')) return d.onScheduleCallback(st, cb);
    if (data.startsWith('qp:')) return d.onQuickPromptCallback(st, cb);
    if (data.startsWith('tm:') || data.startsWith('tp:')) return d.onTemplateCallback(st, cb);
    if (data.startsWith('sk:')) return d.onSkillsCallback(st, cb);
    if (data.startsWith('pf:')) return d.onProfileCallback(st, cb);
    if (data.startsWith('fb:')) return d.onFeedbackCallback(st, cb);
    if (data.startsWith('sp:')) return d.onSupportCallback(st, cb);
    if (data.startsWith('hy:')) return d.onHygieneCallback(st, cb);
    if (data.startsWith('tpo:')) return d.onTopicOfferCallback(st, cb);
    if (data.startsWith('q:')) return d.onQueueCallback(st, cb);
    if (data === 'cmd:raw') return onRawCommandCallback(d, st, cb);
    if (data === 'wid:model' || data === 'wid:sessions') {
      await d.tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
      return data === 'wid:model' ? d.handleModel(st, '', { classic: true }) : d.handleSessions(st, { classic: true });
    }
    if (data.startsWith('ses:')) return d.onSessionCallback(st, cb);
    if (data.startsWith('eng:')) return d.onEngineCallback(st, cb);
    if (data.startsWith('lg:')) return d.onLoginCallback(st, cb);
    if (data.startsWith('mdl:')) return d.onModelCallback(st, cb);
    if (data.startsWith('ui:')) return onUiCallback(st, cb);
    if (data.startsWith('lang:')) return onLangCallback(d, st, cb);
  }

  async function messageUpdate(from, msg, chatId, threadId) {
    if (msg?.text) return handleText(d.getState(from.id, chatId, threadId), msg.text, { quote: d.quoteOf(msg), messageId: msg.message_id });
    if (msg?.photo || msg?.document) {
      const st = d.getState(from.id, chatId, threadId);
      if (!isApp(d, from.id) && (await d.onFileUpload(st, msg))) return;
      return handleAttachment(st, msg);
    }
    if (d.unsupportedKind(msg)) return d.say(d.getState(from.id, chatId, threadId).to, d.t('msg.unsupported', d.langOf(from.id)));
  }

  async function handleUpdate(u) {
    // бота добавили в группу или удалили из неё (Bot API: my_chat_member приходит отдельным апдейтом, без message)
    if (u.my_chat_member) return d.onMyChatMember?.(u.my_chat_member);
    // группа стала супергруппой (у чата новый id): служебное сообщение приходит и от анонимного администратора, поэтому до проверки автора
    if (isGroupMigration(u.message)) return d.onGroupMigrate?.(u.message);
    const actor = u.message?.from || u.callback_query?.from || u.widget_query?.from || (u.stopped_message_generation ? { id: u.stopped_message_generation.chat?.id ?? '?' } : null);
    if (actor && tooManyUpdates(actor.id)) return;

    if (u.stopped_message_generation) return stoppedGeneration(u.stopped_message_generation);

    if (u.widget_query) return widgetQuery(u.widget_query);

    const msg = u.message;
    const cb = u.callback_query;
    const from = msg?.from || cb?.from;
    if (!from || from.is_bot) return;
    // ответ разработчика на карточку обращения (двусторонний /support): чат поддержки не обязан быть чатом пользователей бота
    if (msg?.reply_to_message && d.onSupportReply && (await d.onSupportReply(msg))) return;
    // рабочие группы (этап 5D): своя маршрутизация, доступ по членству; без неё сообщения из групп по-прежнему игнорируются
    if (msg && msg.chat.type !== 'private') return d.onGroupMessage?.(msg);
    if (cb?.message?.chat && cb.message.chat.type !== 'private') return d.onGroupCallback?.(cb);
    const chatId = msg?.chat.id ?? cb.message?.chat?.id ?? from.id;

    d.noteTgLang(from.id, from.language_code);
    const access = accessWith(d, from.id);
    if (access !== 'ok') return deniedUpdate(from, cb, chatId, msg, access);
    d.noteTgLang(from.id, from.language_code, true);
    if (!d.isAdmin(from.id)) d.db.touchUser(from.id, from.username, from.first_name);

    const source = msg ?? cb?.message;
    const threadId = source?.is_topic_message && source.message_thread_id ? source.message_thread_id : null;
    const isReplyBtn = (text) => Boolean(d.replyCommandOf(text));
    if (msg && threadId && d.topicsOn(from.id) && d.isAutoTopicCommand(msg, Boolean(d.db.getTopic(from.id, threadId)), BOT_COMMANDS, isReplyBtn)) {
      if (await dropAutoTopic(d, from.id, chatId, threadId)) return handleText(d.getState(from.id, chatId, null), msg.text);
    }
    if (msg && threadId && noteTopic(d, from.id, threadId, msg)) return greetUserTopic(d, from.id, chatId, threadId, msg);

    if (cb) return callbackUpdate(from, cb, chatId, threadId);
    if (msg) return messageUpdate(from, msg, chatId, threadId);
  }

  return {
    hasAccess: (id) => hasAccessWith(d, id),
    COMMANDS: commands,
    BOT_COMMANDS,
    tooManyUpdates,
    sweepUpdateLimits,
    handleText,
    handleUpdate,
    /** Кнопка из группы: обычный разбор колбэков, но с диалогом участника в этой группе. */
    dispatchGroupCallback: (st, cb) => callbackUpdate(cb.from, cb, st.chatId, st.threadId, st),
    menuFor: (lang, admin) => menuForWith(d, lang, admin),
    setupCommands: () => setupCommandsWith(d),
    refreshUserMenu: (userId) => refreshUserMenuWith(d, userId),
  };
};

let active = null;

export function configureBotRouting(deps) {
  active = createBotRouting(deps);
  return active;
}

const current = () => {
  if (!active) throw new Error('Bot routing is not configured');
  return active;
};

export const hasAccess = (id) => current().hasAccess(id);
export const handleText = (st, text, opts) => current().handleText(st, text, opts);
export const handleUpdate = (u) => current().handleUpdate(u);
export const dispatchGroupCallback = (st, cb) => current().dispatchGroupCallback(st, cb);
export const tooManyUpdates = (id) => current().tooManyUpdates(id);
export const sweepUpdateLimits = () => current().sweepUpdateLimits();
export const menuFor = (lang, admin) => current().menuFor(lang, admin);
export const setupCommands = () => current().setupCommands();
/** Обновляет меню команд пользователя (пользователь приложения — своё меню, остальные — общее). Без настроенного бота — ничего. */
export const refreshUserMenu = (userId) => (active ? active.refreshUserMenu(userId) : Promise.resolve());

export { dropAutoTopic, handleTextWith, hasAccessWith, menuForWith, noteTopic, refreshUserMenuWith, sendToAgent, setupCommandsWith };
