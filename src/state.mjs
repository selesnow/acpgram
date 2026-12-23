// @ts-check
// Состояние по пользователям: у каждого свой процесс агента, движок, проект, флаг «занят» и разрешения.
import { ADMIN_ID, IDLE_MINUTES, IDLE_MS, MAX_AGENTS, db, isAppUser, isLevel, langOf, levelName, log, pending, say } from './ctx.mjs';
import { join, relative } from 'node:path';
import { positiveEnv } from './app.mjs';
import { appConfig, appEnabled, appRoot, userWorkdir, userWritable } from './app/config.mjs';
import { prepareAppEnv } from './app/environment.mjs';
import { commandAllowOf } from './appMask.mjs';
import { identityEnv } from './app/identity.mjs';
import { effectiveTz, userEmail } from './profileAccess.mjs';
import { availableCommandList, availableCommandNames, setSyncKill, syncKillEnabled } from './acp.mjs';
import { proxySession, revokeProxyToken } from './apiKeyProxy.mjs';
import { grokError, t } from './i18n.mjs';
import { bumpAuthEpoch, canUseEngine, defaultEngineOf, ensureEngineChecked, modelAllowed, parseJson } from './access.mjs';
import { authWho, appEnvHomeOf, needLoginKey, personalNeedsLogin } from './engineAuth.mjs';
import { actualModelFromUpdate, DEFAULT_ENGINE, ENGINES, createAgent, engineCommand, engineMode, getEngine, isAvailable, isEngineChecked, modeAllowed, resolveEngine } from './engines.mjs';
import { CASE_INSENSITIVE_FS, HOME, ROOT, USER_WORKSPACES, insideRoot, isPersonalRoot, isWithin, myRootLabel, prefOfUser, pushRecent, rootModeOf, rootRel, samePath, showPath, userRoot } from './projects.mjs';
import { SANDBOX, agentSandbox } from './sandbox.mjs';
import { saveSkillList } from './skills/store.mjs';
import { GIT_AGENT_AUTH, agentGitEnv, refreshAccounts } from './gitAccess.mjs';
import { replyKeyboardKey, replyKeyboardOffKey } from './uiReply.mjs';

export const STATE_FIELDS = Object.freeze([
  'userId', 'chatId', 'topic', 'threadId', 'to', 'group', 'pendingKey',
  'agent', 'engine', 'project', 'resumeId', 'requestId', 'proxyToken',
  'busy', 'lastActive', 'queued', 'receiving', 'rawCommand',
  'pendingInput', 'stopTimer', 'turnId', 'uploadGroup', 'swallowUntil',
  'onUpdate', 'perms', 'xreqs', 'suppress', 'gitBusy',
  'asks', 'replaces', 'gitKeys',
  'gitDevice', 'gitMr', 'gitPublish', 'gitRepos', 'gitAdv', 'login',
  'envStale',
]);

export const AGENT_FIELDS = Object.freeze([
  'quietStderr', 'quietStderrBlock', 'cwd', 'name', 'command',
  'args', 'env', 'who', 'reverseRequests', 'onPermission', 'onQuestion', 'onPlan', 'onElicitation', 'onUpdate', 'onExit',
  'nextId', 'pending', 'sessionId', 'proc', 'closed',
  'caps', 'authMethods', '#finished', 'mode', 'lastUpdateAt', 'engine',
  'startedAt', 'ready', 'commands', 'commandList', 'lastCostTotal', 'lastModel',
  'applied', 'costBaseUnknown', 'dbSessionId', 'sessionRules', 'costSoFar',
  'resumeFailed', 'promptCount', 'noShell', 'keyAuth', 'personalAuth',
]);

const states = new Map(); // userId -> состояние

/**
 * Сколько ждать запуска агента (initialize, создание или загрузка сессии), AGENT_START_TIMEOUT секунд, по умолчанию 120.
 * Без ограничения зависший агент (например, ждёт входа в аккаунт) держал бы пользователя в «агент занят» до /close.
 */
const START_TIMEOUT_MS = positiveEnv('AGENT_START_TIMEOUT', 120) * 1000;

export function canApprovePlan(who) {
  return Boolean(who?.admin) || (isLevel(who?.level) && who.level !== 'read');
}

export const ADMIN_SANDBOX = process.env.ADMIN_SANDBOX === '1';

export const isAdmin = (id) => id === ADMIN_ID;

/** Настройка папки проектов сотрудника из его карточки: {mode, path} или null (администратор и неизвестный — без настройки). */
export const rootPrefOf = (userId) => (isAdmin(userId) ? null : prefOfUser(db.getUser(userId)));

/**
 * Корень пользователя: проекты он выбирает только внутри него. Администратору — общий корень; сотруднику — по его
 * настройке (весь корень, папка <корень>/<Telegram ID> или своя папка внутри корня), без неё — по общей USER_WORKSPACES.
 * null — режим без корня.
 */
export const rootOf = (userId) => (isAppUser(userId) ? appRootOf() : userRoot(userId, { admin: isAdmin(userId), pref: rootPrefOf(userId) }));

export { isAppUser };

/**
 * Корень пользователя приложения — проект приложения. Пока приложение не готово, корень — несуществующая папка:
 * ни одна проверка insideRoot с ним не пройдёт, доступ закрывается, а не расширяется.
 */
const appRootOf = () => appRoot() ?? '<app-unavailable>';

/** Сотрудник ограничен собственной папкой (личной или выбранной администратором), а не общим корнем. */
export const isRestricted = (userId) => isAppUser(userId) || (!isAdmin(userId) && Boolean(ROOT) && rootModeOf(rootPrefOf(userId), USER_WORKSPACES) !== 'shared');

/**
 * Папка — «своя» сотрудника: он один в ней хозяин и сам кладёт файлы и создаёт проекты при любом уровне доступа.
 * Это личная папка по ID и своя папка, назначенная только ему; папка, общая с другим сотрудником, своей не считается:
 * права в ней определяет уровень доступа, иначе «Чтение» писал бы в файлы «Обычного».
 */
export function ownsRoot(userId) {
  if (isAppUser(userId) || !isRestricted(userId)) return false; // проект приложения принадлежит разработчику, а не пользователю
  const mine = rootRel(userId, rootPrefOf(userId));
  if (mine === null || mine === '') return false;
  const key = (rel) => (CASE_INSENSITIVE_FS ? rel.toLowerCase() : rel);
  return !db.listUsers().some((u) => u.user_id !== userId && u.status === 'active' && rootRel(u.user_id, prefOfUser(u)) !== null && key(rootRel(u.user_id, prefOfUser(u))) === key(mine));
}

/** Корень для маскировки путей в сообщениях об ошибках: только ограниченный сотрудник. */
export const errorRootOf = (userId) => (isRestricted(userId) ? rootOf(userId) : null);

/** Папка, с которой начинает пользователь: его корень, а без корня — домашняя папка. */
const defaultDirOf = (userId) => rootOf(userId) ?? HOME;

/** Путь для показа пользователю: относительно его корня, на его языке (личное пространство — без пути на сервере). */
export const userPath = (userId, p, lang = langOf(userId)) => (isAppUser(userId) ? appPath(p) : showPath(p, lang, rootOf(userId)));

/** Путь для пользователя приложения: корень — название приложения, глубже — путь от корня; пути сервера не показываются. */
const appPath = (p) => {
  const root = appRootOf();
  const name = appConfig()?.name ?? '—';
  return samePath(p, root) ? name : isWithin(p, root) ? relative(root, p) : name;
};

/** Проект для названия темы: личное пространство целиком называется «Моё пространство», а не числом — именем папки. */
export const topicProject = (userId, project, lang = langOf(userId)) => {
  const root = rootOf(userId);
  return isPersonalRoot(root) && samePath(project, root) ? myRootLabel(root, lang) : project;
};

export class LimitError extends Error {
  code = 'LIMIT';
}

/** Папка проекта недоступна или лежит вне корня пользователя: агент не запускается, нужно выбрать проект заново. */
export class ProjectError extends Error {
  code = 'PROJECT';
}

/** Сессию закрыли (/close, администратор, отзыв доступа), пока агент запускался или запрос готовился. */
export class ClosedError extends Error {
  code = 'CLOSED';
  constructor(message = 'Session closed.') {
    super(message);
  }
}

/** Обработчик запросов разрешений подключает turn.mjs (так нет циклического импорта). */
let permissionHandler = null;
let questionHandler = null;
let planHandler = null;
export const setPermissionHandler = (fn) => {
  permissionHandler = fn;
};
export const setQuestionHandler = (fn) => {
  questionHandler = fn;
};
export const setPlanHandler = (fn) => {
  planHandler = fn;
};

/**
 * Движок, в котором сейчас работает пользователь: его выбор (/engine), если движок ему выдан и доступен на сервере,
 * иначе движок по умолчанию. Работающая сессия всегда в движке своего процесса, даже если выбор с тех пор изменился.
 */
export const engineOf = (st) =>
  st.agent && !st.agent.closed ? st.agent.engine : canUseEngine(st.userId, st.engine) ? ENGINES[st.engine] : userDefaultEngine(st.userId);

/** Переменные ACPGRAM_* для процесса агента пользователя. */
export const userIdentityEnv = (userId) => {
  const u = db.getUser(userId);
  return identityEnv({ userId, username: u?.username, firstName: u?.first_name, level: u?.level, admin: isAdmin(userId), lang: langOf(userId), workdir: isAppUser(userId) ? userWorkdir(userId) : null, email: userEmail(userId), tz: effectiveTz(userId) });
};

/**
 * Движок по умолчанию пользователя. У пользователя приложения это движок приложения; если он недоступен на сервере,
 * запасного движка нет: общий движок по умолчанию ему не выдан, и запуск закрывается проверкой в startAgent.
 */
const userDefaultEngine = (userId) => {
  const id = defaultEngineOf(userId);
  return isAvailable(id) || !isAppUser(userId) ? resolveEngine(id) : ENGINES[id];
};

/**
 * Уровень пользователя для движка. Пользователь приложения работает как на уровне «Полный» — без запросов разрешений:
 * заказчик не может оценить команду; ограничения (запись только в writable) накладывают who.app и бот (app/permit.mjs).
 */
const engineLevel = (userId) => {
  const level = db.getUser(userId)?.level;
  return isAppUser(userId) ? 'full' : level;
};

/** Кто работает в сессии — для адаптеров движков (режимы, окружение, конфиг прав). */
export const whoOf = (userId, auth = {}) => {
  const envHome = appEnvHomeOf(userId);
  return {
    userId,
    admin: isAdmin(userId),
    level: engineLevel(userId),
    // пользователь приложения: папки, куда разрешена запись (относительно проекта); адаптеры с правами по путям используют их
    app: isAppUser(userId) ? { writable: userWritable(userId) } : null,
    ...(envHome ? { envHome } : {}),
    ...auth,
  };
};

/** Режим сессии для пользователя в его движке; для неизвестного уровня — самый безопасный (чтение). */
export function modeFor(userId, engine = getEngine(DEFAULT_ENGINE)) {
  return engineMode(engine, { admin: isAdmin(userId), level: engineLevel(userId) });
}

/** Название уровня доступа пользователя на его языке (администратор — свой уровень). */
export function levelLabel(userId) {
  const lang = langOf(userId);
  if (isAdmin(userId)) return t('level.admin', lang);
  const level = db.getUser(userId)?.level;
  return isLevel(level) ? levelName(level, lang) : '—';
}

// ---- темы в личном чате (Bot API 9.3): режим «диалоги» ----

/** Настройки тем и групп бота из getMe (BotFullInfo, Bot API 10.5). Заполняется при старте и при /topics. */
export const topicsSupport = { enabled: false, usersCreate: false, sidebar: false, canJoinGroups: true };

/**
 * Режим «диалоги» у пользователя: каждая тема чата с ботом — отдельный диалог со своей сессией агента, проектом и движком.
 * Только если у бота включены темы; пользователь может выключить (/topics) — тогда один диалог, как без тем. По умолчанию включён.
 */
export const topicsOn = (userId) => topicsSupport.enabled && db.getSetting(`topics:${userId}`) !== 'off';
export const setTopicsMode = (userId, on) => db.setSetting(`topics:${userId}`, on ? 'on' : 'off');

/** Состояние reply-клавиатуры: per-topic (topic=0 — General/All) и глобальное отключение (/keyboard off). */
export const replyKeyboardOff = (userId) => db.getSetting(replyKeyboardOffKey(userId)) === '1';
export const setReplyKeyboardOff = (userId, off) => db.setSetting(replyKeyboardOffKey(userId), off ? '1' : '');
export const hasReplyKeyboard = (userId, topic = 0) => db.getSetting(replyKeyboardKey(userId, topic)) === '1';
export const markReplyKeyboard = (userId, topic = 0) => db.setSetting(replyKeyboardKey(userId, topic), '1');
export const needReplyKeyboard = (userId, topic = 0) => !replyKeyboardOff(userId) && !hasReplyKeyboard(userId, topic);
export const replyKeyboardOpts = (userId) => ({
  admin: isAdmin(userId),
  topics: topicsSupport.enabled ? (topicsOn(userId) ? 'on' : 'off') : null,
  allow: commandAllowOf(userId), // маска команд пользователя приложения (возможности вычисляются один раз)
});

/** Номер диалога для сообщения из темы threadId: в режиме «диалоги» — сама тема, иначе 0 (один диалог на пользователя). */
const topicOf = (userId, threadId) => (threadId && topicsOn(userId) ? threadId : 0);
const keyOf = (userId, topic) => `${userId}:${topic}`;
/** Ключ диалога в группе: не пересекается с личными (`<пользователь>:<тема>`). */
const groupKey = (chatId, userId, threadId) => `g${chatId}:${userId}:${threadId || 0}`;

/**
 * Состояние диалога пользователя. threadId — тема, откуда пришло сообщение (null — общий чат). В режиме «диалоги» у каждой
 * темы своё состояние (st.topic = threadId), общий чат (General) — обычный диалог, как без тем (st.topic = 0); вне режима —
 * одно состояние на пользователя, а ответы уходят в тему последнего сообщения. Куда отвечать — st.to.
 */
export function getState(userId, chatId, threadId = null, { group = false, replyTo = null } = {}) {
  // рабочая группа (этап 5D): свой диалог у каждого участника в каждой группе (и теме группы), темы бота и их база не используются
  const topic = group ? 0 : topicOf(userId, threadId);
  const key = group ? groupKey(chatId, userId, threadId) : keyOf(userId, topic);
  let st = states.get(key);
  if (!st) {
    // проект запоминается отдельно для каждого пользователя; у администратора подхватываем ранее сохранённый общий
    const saved = db.getSetting(`project:${userId}`) || (isAdmin(userId) ? db.getSetting('project') : null);
    // у темы свои проект, движок и сессия агента; новая тема начинает с последнего выбора пользователя
    const row = topic ? db.getTopic(userId, topic) : null;
    const root = rootOf(userId);
    // сохранённый проект, если он ещё существует и лежит в корне пользователя, иначе его корень или домашняя папка
    const wanted = row?.project || saved;
    const project = (wanted && insideRoot(wanted, root)) || defaultDirOf(userId);
    // проект темы стал недоступен (удалён или оказался вне корня — включили личные пространства): её сессия в другой
    // папке не продолжается
    const moved = Boolean(row?.project) && !samePath(project, row.project);
    st = {
      userId,
      chatId,
      topic,
      threadId: topic || threadId || null,
      agent: null,
      engine: row?.engine ?? db.getSetting(`engine:${userId}`), // выбор пользователя; null — движок по умолчанию (DEFAULT_ENGINE)
      busy: false,
      gitBusy: false,
      requestId: null,
      onUpdate: null, // обработчик событий текущего запроса
      perms: new Map(), // ожидающие запросы разрешений
      xreqs: new Map(),
      suppress: false, // администратор прервал запрос — итоговый ответ не отправляем
      queued: null, // сообщение, пришедшее во время запроса: уйдёт агенту следующим (turn.mjs)
      login: null, // идущий вход из бота (loginUi.mjs): процесс, ожидаемый ответ агента и решение пользователя
      lastActive: Date.now(),
      /** Диалог в рабочей группе: {chatId, replyTo}; null — личный чат. */
      group: group ? { chatId, replyTo } : null,
      get pendingInput() {
        return pending.get(this.userId, this.pendingKey);
      },
      set pendingInput(value) {
        if (value == null) pending.clear(this.userId, this.pendingKey);
        else pending.set(this.userId, this.pendingKey, value);
      },
      /** Ожидание ввода хранится отдельно для личной темы и для каждой группы. */
      get pendingKey() {
        return this.group ? `group:${this.group.chatId}:${this.threadId || 0}` : `topic:${this.topic}`;
      },
      project,
      // сессия агента темы: возобновится при первом запросе (после простоя или перезапуска бота)
      resumeId: moved ? null : row?.acp_session_id || null,
      /** Куда отвечать: id чата или {chat_id, message_thread_id} для темы. */
      get to() {
        if (this.group) {
          const reply = this.group.replyTo ? { reply_parameters: { message_id: this.group.replyTo, allow_sending_without_reply: true } } : {};
          return { chat_id: this.chatId, ...(this.threadId ? { message_thread_id: this.threadId } : {}), ...reply };
        }
        return this.threadId ? { chat_id: this.chatId, message_thread_id: this.threadId } : this.chatId;
      },
    };
    states.set(key, st);
  }
  if (chatId) st.chatId = chatId;
  if (!topic) st.threadId = threadId || null;
  if (group && st.group) st.group.replyTo = replyTo ?? st.group.replyTo;
  return st;
}

/** Состояние диалога, если оно уже есть (не создаёт новое). */
export const findState = (userId, threadId = null) => states.get(keyOf(userId, topicOf(userId, threadId)));

/** Диалог пользователя в рабочей группе, если он уже есть. */
export const findGroupState = (chatId, userId, threadId = null) => states.get(groupKey(chatId, userId, threadId));

/** Все диалоги пользователя (в режиме «диалоги» их может быть несколько). */
export const statesOf = (userId) => [...states.values()].filter((s) => s.userId === userId);

const RECENT_LIMIT = 6;

const readRecent = (userId) => {
  const list = parseJson(db.getSetting(`recent:${userId}`), []);
  return Array.isArray(list) ? list.filter((p) => typeof p === 'string') : [];
};

/** Недавние проекты пользователя (свежие первыми): только существующие и допустимые папки, без текущего проекта. */
export const recentProjects = (st) =>
  readRecent(st.userId)
    .map((p) => insideRoot(p, rootOf(st.userId)))
    .filter((p) => p && !samePath(p, st.project));

export function saveProject(st, path) {
  db.setSetting(`recent:${st.userId}`, JSON.stringify(pushRecent(readRecent(st.userId), st.project, path, RECENT_LIMIT)));
  st.project = path;
  db.setSetting(`project:${st.userId}`, path); // и проект по умолчанию для новых тем
  if (st.topic) db.saveTopic(st.userId, st.topic, { project: path });
  st.resumeId = null; // в другом проекте — новая сессия
}

/** Запоминает выбор движка пользователя. Текущую сессию закрывает вызывающий (endAgent), если движок другой. */
export function saveEngine(st, id) {
  if (id !== st.engine) st.resumeId = null; // в другом движке — новая сессия
  st.engine = id;
  db.setSetting(`engine:${st.userId}`, id); // и движок по умолчанию для новых тем
  if (st.topic && id) db.saveTopic(st.userId, st.topic, { engine: id });
}

export function dropPermissions(st, outcome = { outcome: 'cancelled' }) {
  for (const [seq, p] of st.perms) {
    db.permissionAnswered(p.dbId, null, outcome.outcome);
    p.resolve(outcome);
    st.perms.delete(seq);
    p.onDrop?.(); // сообщение с кнопками — в итог «Отменено» (turn.mjs)
  }
}

export function dropXRequests(st, outcome = { outcome: 'cancelled' }) {
  if (!st.xreqs) return;
  for (const [seq, p] of st.xreqs) {
    st.xreqs.delete(seq);
    if (p.timer) clearTimeout(p.timer);
    p.resolve?.(outcome);
    p.onDrop?.();
  }
}

// После каких закрытий сессия диалога продолжится при следующем запросе: в теме — после простоя, /close, выгрузки
// и перезапуска бота; в обычном диалоге — только после выгрузки ради места (раньше там всегда начиналась новая).
// После смены проекта, движка, уровня доступа, нарушения режима и /new — всегда новая сессия.
const KEEP_IN_TOPIC = new Set(['idle', 'close', 'evicted', 'shutdown']);
// Сессия сохраняется в любом диалоге: процесс перезапускается без смены проекта и движка (откат с ключа на вход).
const KEEP_ALWAYS = new Set(['evicted', 'auth-fallback', 'profile']);

export function endAgent(st, reason) {
  if (!st.agent) return;
  const keep = KEEP_ALWAYS.has(reason) || Boolean(st.topic && KEEP_IN_TOPIC.has(reason));
  st.resumeId = keep ? (st.agent.sessionId ?? st.resumeId) : null;
  if (st.topic && !keep) db.saveTopic(st.userId, st.topic, { acpSessionId: '' }); // '' — сессии нет (null не затирает)
  db.endSession(st.agent.dbSessionId, reason);
  revokeProxyToken(st.proxyToken);
  st.proxyToken = null;
  st.agent.close();
  st.agent = null;
}

/**
 * Профиль пользователя (email, пояс) изменился: процесс агента получает ACPGRAM_EMAIL и ACPGRAM_TZ при запуске, поэтому
 * свободные агенты перезапускаются (сессия диалога сохраняется и продолжается), а занятый диалог перезапустится перед
 * следующим ходом (st.envStale, см. refreshStaleAgent).
 */
export function applyProfileChange(userId) {
  for (const st of statesOf(userId)) {
    if (!st.agent) continue;
    if (st.busy) st.envStale = true;
    else endAgent(st, 'profile');
  }
}

/** Перед ходом: агент, запущенный с устаревшим профилем, перезапускается (сессия продолжается). */
export function refreshStaleAgent(st) {
  if (!st.envStale) return;
  st.envStale = false;
  if (st.agent && !st.agent.closed) endAgent(st, 'profile');
}

/** Прерывает запрос пользователя и закрывает его сессию (отзыв доступа, смена уровня). */
export function stopUser(st, reason) {
  if (st.busy) {
    st.suppress = true;
    st.agent?.cancel();
  }
  st.queued = null; // сообщение, ждавшее своей очереди, в закрытую сессию не отправляем
  dropPermissions(st);
  dropXRequests(st);
  endAgent(st, reason);
}

/**
 * Администратор сменил папку проектов сотрудника: его сессии закрываются (агент работал в прежней папке), а проект,
 * оказавшийся вне нового корня, заменяется корнем. Проекты тем и недавние проверяются по корню при следующем обращении.
 */
export function applyRootChange(userId) {
  const root = rootOf(userId);
  for (const st of statesOf(userId)) {
    stopUser(st, 'root');
    // проект пользователя приложения закреплён: всегда корень приложения (его папка могла смениться)
    if (isAppUser(userId) && st.project !== root) {
      st.project = root;
      st.resumeId = null;
    } else if (!(root ? insideRoot(st.project, root) : st.project)) {
      st.project = defaultDirOf(userId);
      st.resumeId = null;
    }
  }
}

/**
 * Режим или данные входа сотрудника в движок изменились (режим сменил администратор, сотрудник вошёл или вышел):
 * его сессии в этом движке закрываются, чтобы новая сессия началась с новым входом. Сессия чужого входа не продолжается.
 * sync — дождаться завершения процессов до удаления данных входа (иначе работающий CLI успел бы записать вход обратно);
 * начатый вход в этот движок отменяется: он завершился бы уже после смены режима или отзыва.
 */
export function applyAuthChange(userId, engineId, { sync = false, reason = 'auth' } = {}) {
  const wasSync = syncKillEnabled();
  if (sync) setSyncKill(true);
  try {
    // идущий запрос списка моделей под прежним входом устарел; закрывается внутри синхронного окна, как и сессии
    bumpAuthEpoch(userId, engineId);
    for (const st of statesOf(userId)) {
      if (st.login?.engineId === engineId) dropLogin(st, userId);
      if (st.agent?.engine?.id === engineId) stopUser(st, reason);
    }
  } finally {
    if (sync) setSyncKill(wasSync);
  }
}

/** Отменяет начатый вход сотрудника (ожидание кода, ключа или процесс CLI), не дожидаясь тайм-аута. */
function dropLogin(st, userId) {
  const login = st.login;
  if (!login) return;
  st.login = null;
  if (login.timer) clearTimeout(login.timer);
  try {
    login.decide?.({ action: 'cancel' });
    login.cancel?.();
    login.agent?.close();
  } catch {
    /* процесс мог завершиться сам */
  }
  log('начатый вход отменён: режим входа или доступ изменились | пользователь', userId, '| движок', login.engineId);
}

/**
 * Закрывает все диалоги сотрудника (отзыв доступа). sync — успеть завершить процессы до удаления личных данных.
 * Начатый вход (процесс CLI, ожидание кода или ключа) отменяется во всех темах: иначе CLI записал бы вход обратно
 * в удалённый каталог, а сотрудник без доступа получил бы «вход выполнен».
 */
export function stopAllUserSessions(userId, reason, { sync = false } = {}) {
  const wasSync = syncKillEnabled();
  if (sync) setSyncKill(true);
  try {
    bumpAuthEpoch(userId); // запросы списка моделей закрываются в том же синхронном окне, что и сессии
    for (const st of statesOf(userId)) {
      dropLogin(st, userId);
      stopUser(st, reason);
    }
  } finally {
    if (sync) setSyncKill(wasSync);
  }
}

/**
 * Явное закрытие сессии: прерывает запрос (если идёт), снимает ожидающие разрешения, убивает процесс агента.
 * Сессию можно возобновить позже через /sessions. Возвращает false, если закрывать было нечего.
 */
export function closeSession(st, reason) {
  if (!st.busy && !(st.agent && !st.agent.closed)) return false;
  stopUser(st, reason);
  return true;
}

/** Работающие сейчас сессии всех пользователей (включая администратора). */
export function activeSessions() {
  return [...states.values()]
    .filter((s) => s.agent && !s.agent.closed)
    .map((s) => ({
      userId: s.userId,
      engine: s.agent.engine?.short,
      project: s.agent.cwd ?? s.project,
      topic: s.topic ? db.getTopic(s.userId, s.topic)?.name ?? null : null, // название темы (режим «диалоги»)
      startedAt: s.agent.startedAt ?? s.lastActive,
      busy: s.busy,
    }));
}

/** Сколько процессов агентов сейчас у сотрудников: все движки под общим лимитом, администратор в лимит не входит. */
const activeUserAgents = () => [...states.values()].filter((s) => !isAdmin(s.userId) && s.agent).length;

/** Сколько агентов одного пользователя работает одновременно (в режиме «диалоги» — в разных темах). */
const MAX_AGENTS_PER_USER = positiveEnv('MAX_AGENTS_PER_USER', 2);
const ADMIN_MAX_AGENTS = positiveEnv('ADMIN_MAX_AGENTS', 4);
const capOf = (userId) => (isAdmin(userId) ? ADMIN_MAX_AGENTS : MAX_AGENTS_PER_USER);

/**
 * Освобождает место под агента диалога st. Если упёрлись в лимит пользователя или общий лимит сотрудников —
 * выгружается самый давний простаивающий агент этого же пользователя (из другой темы): его сессия продолжится,
 * когда пользователь туда вернётся. Чужие агенты не трогаем; если свободных нет — LimitError.
 */
export function reserveSlot(st) {
  const lang = langOf(st.userId);
  const mine = () => statesOf(st.userId).filter((s) => s !== st && s.agent);
  const globalFull = () => !isAdmin(st.userId) && activeUserAgents() >= MAX_AGENTS;
  while (mine().length >= capOf(st.userId) || globalFull()) {
    const idle = mine()
      .filter((s) => !s.busy)
      .sort((x, y) => x.lastActive - y.lastActive)[0];
    if (!idle) break;
    log('агент простаивающего диалога выгружен, чтобы освободить место | пользователь', st.userId, '| тема', idle.topic);
    endAgent(idle, 'evicted');
  }
  if (mine().length >= capOf(st.userId)) throw new LimitError(t('limit.user', lang, { max: capOf(st.userId) }));
  if (globalFull()) throw new LimitError(t('limit.slots', lang, { max: MAX_AGENTS }));
}

/**
 * Возвращает работающий процесс агента диалога или запускает новый (в его движке). Если у диалога есть сохранённая
 * сессия (st.resumeId: тема, к которой вернулись, или выгруженный агент), она возобновляется; не вышло — новая.
 * options.resume — id сессии ACP, которую нужно возобновить вместо новой (/sessions).
 */
export async function ensureAgent(st, options = /** @type {{resume?: string}} */ ({})) {
  const { resume } = options;
  if (st.agent && !st.agent.closed) return st.agent;
  const auto = resume ? null : st.resumeId;
  const reportHistoryLost = () => say(st.to, t('ses.historyLost', langOf(st.userId)));
  try {
    const agent = await startAgent(st, { resume: resume ?? auto ?? undefined });
    if (agent.resumeFailed && !resume) reportHistoryLost();
    return agent;
  } catch (e) {
    if (!auto || e instanceof ClosedError || e instanceof LimitError || e instanceof ProjectError) throw e;
    log(`сессию ${auto} не удалось возобновить (${e.message}) — начинаю новую | пользователь`, st.userId);
    st.resumeId = null;
    const agent = await startAgent(st, {});
    reportHistoryLost();
    return agent;
  }
}

/**
 * Одна сессия агента — в одном диалоге. Перед возобновлением сессии sessionId в диалоге st она закрывается во всех
 * других диалогах пользователя (General, другие темы): иначе два процесса агента писали бы в одну историю.
 * Там, где сессия работала, — короткое сообщение; там, где она только ждала возобновления, — тихо забываем.
 * Занятый запросом диалог не трогаем: LimitError — пусть сначала закончит или будет остановлен.
 */
export function releaseSessionElsewhere(st, sessionId) {
  if (!sessionId) return;
  const lang = langOf(st.userId);
  for (const other of statesOf(st.userId)) {
    if (other === st) continue;
    const live = other.agent && !other.agent.closed && other.agent.sessionId === sessionId;
    if (live) {
      if (other.busy) throw new LimitError(t('ses.busyElsewhere', lang));
      dropPermissions(other);
      endAgent(other, 'moved');
      log('сессия', sessionId, 'перенесена в другой диалог и закрыта здесь | пользователь', st.userId, '| тема', other.topic);
      say(other.to, t('ses.movedAway', lang));
    } else if (other.resumeId === sessionId) {
      other.resumeId = null;
      if (other.topic) db.saveTopic(other.userId, other.topic, { acpSessionId: '' });
    }
  }
}

export const sandboxed = (userId, cwd = null) => {
  if (!SANDBOX) return false;
  if (!isAdmin(userId)) return true;
  return Boolean(ADMIN_SANDBOX && ROOT && cwd && isWithin(cwd, ROOT));
};

/**
 * Песочница для агента диалога (sandbox.agentSandbox) или null. На запись — корень пользователя (без корня — только
 * папка проекта). У сотрудника с личным пространством общий корень проектов целиком открыть нельзя: там чужие папки.
 */
function sandboxFor(st, cwd, engine) {
  if (!sandboxed(st.userId, cwd)) return null;
  const root = rootOf(st.userId);
  try {
    // пользователь приложения пишет только в свои папки writable: проект приложения — на чтение;
    // изолированная среда приложения монтирует его собственный HOME (data/app-homes/<id>)
    const rwOnly = isAppUser(st.userId) && root ? userWritable(st.userId).map((w) => join(root, ...w.split('/').filter(Boolean))) : null;
    const home = appEnvHomeOf(st.userId) ?? undefined;
    return agentSandbox({ userId: st.userId, cwd, root, command: engineCommand(engine), protect: isPersonalRoot(root) ? [ROOT] : [], rwOnly, ...(home ? { home } : {}) });
  } catch (e) {
    log('⚠️ песочница не собрана — агент не запущен:', e.message, '| пользователь', st.userId);
    throw new ProjectError(t('state.sandboxFail', langOf(st.userId)), { cause: e });
  }
}

async function startAgent(st, options = /** @type {{resume?: string}} */ ({})) {
  const { resume } = options;
  // папка проекта проверяется перед каждым запуском: её могли удалить или подменить ссылкой после выбора,
  // а агент не должен стартовать вне корня пользователя
  // проект пользователя приложения закреплён: сохранённый в памяти или в теме (прежняя папка приложения, проект разработчика
  // до смены уровня) заменяется корнем приложения, иначе он остался бы без доступа: выбрать проект ему нечем
  if (isAppUser(st.userId) && st.project !== rootOf(st.userId)) {
    st.project = rootOf(st.userId);
    st.resumeId = null;
  }
  const cwd = insideRoot(st.project, rootOf(st.userId));
  if (!cwd) {
    log('⚠️ папка проекта недоступна или вне корня пользователя — агент не запущен | пользователь', st.userId, '| проект', st.project);
    // пользователю приложения выбирать проект нечем (/project закрыт): отвечаем общим «приложение недоступно»
    throw new ProjectError(t(isAppUser(st.userId) ? 'app.unavailable' : 'state.projectGone', langOf(st.userId)));
  }
  // в режиме «вход у агента» токен должен быть свежим на старте сессии (вход по коду у GitLab живёт 2 часа)
  if (GIT_AGENT_AUTH) await refreshAccounts(st.userId).catch((e) => log('git: обновление входа перед запуском агента:', e.message));
  releaseSessionElsewhere(st, resume);
  reserveSlot(st);
  let engine = engineOf(st);
  // в режиме приложения движок вне стартового списка (выбор администратора) проверяется лениво перед запуском
  if (isAdmin(st.userId) && appEnabled() && !isEngineChecked(engine.id)) {
    await ensureEngineChecked(engine.id).catch((e) => log(`⚠️ ${engine.label}: ленивая проверка не удалась — ${e.message}`));
    engine = engineOf(st);
  }
  // запасной движок не подставляется: пользователь работает только в выданном ему (для пользователя приложения — в рамке приложения)
  if (isAppUser(st.userId) && !canUseEngine(st.userId, engine.id)) {
    log('⚠️ движок не выдан пользователю или недоступен — агент не запущен | пользователь', st.userId, '| движок', engine.id);
    throw new ProjectError(t('state.engineDenied', langOf(st.userId)));
  }
  // Изолированная среда приложения: общие настройки из .acpgram/home синхронизируются в HOME пользователя перед запуском
  if (appEnvHomeOf(st.userId)) {
    try {
      const prepared = prepareAppEnv({ userId: st.userId, project: appRoot() });
      if (prepared.issues?.length) {
        log('⚠️ общие настройки приложения (шаблон .acpgram/home) синхронизированы не полностью:', prepared.issues.map((i) => `${i.rel || '.'} (${i.code})`).join(', '), '| пользователь', st.userId);
      }
    } catch (e) {
      log('⚠️ не удалось подготовить изолированную среду пользователя приложения:', e.message, '| пользователь', st.userId);
    }
  }
  const allowed = modeFor(st.userId, engine);
  // режим входа: на личном входе процесс получает каталог входа сотрудника, а ключей и токенов администратора не получает;
  // если сотрудник ещё не вошёл, на общий вход бот не переключается — просит войти (/login)
  const auth = authWho(st.userId, engine);
  if (personalNeedsLogin(st.userId, engine)) {
    log('вход в движок не выполнен (личный режим) — агент не запущен | пользователь', st.userId, '| движок', engine.id);
    throw new ProjectError(t(needLoginKey(engine), langOf(st.userId), { engine: engine.label }));
  }
  let proxy;
  try {
    proxy = auth.auth.mode === 'personal' ? null : proxySession(engine, { who: { userId: st.userId } });
  } catch (e) {
    log('⚠️ токен прокси ключей API не выдан — агент не запущен | пользователь', st.userId, '| причина', e.message);
    throw new ProjectError(t('state.proxyFail', langOf(st.userId), { engine: engine.label }), { cause: e });
  }
  /** @type {Agent & {startedAt?: number, ready?: boolean, applied?: unknown, costBaseUnknown?: boolean, dbSessionId?: number|null, resumeFailed?: boolean, commands?: Set<string>|null, commandList?: {name: string, description: string}[], lastCostTotal?: number, lastModel?: string|null, who?: {admin?: boolean, level?: string, userId?: number}, init: (mode: string, opts?: {resume?: string, timeoutMs?: number}) => Promise<void>}} */
  let a;
  let token = null;
  try {
    a = createAgent(engine, {
    cwd,
    wrap: sandboxFor(st, cwd, engine),
    // личность пользователя (ACPGRAM_*) и git-вход; у пользователя приложения git-входа нет
    extraEnv: { ...(isAppUser(st.userId) ? {} : agentGitEnv(st.userId)), ...userIdentityEnv(st.userId) },
    // уровень доступа — и в окружение процесса (у OpenCode права задаются конфигом, а не режимом сессии)
      who: whoOf(st.userId, auth),
    proxy,
    onUpdate: (u) => {
      // собственные команды агента («/compact» у Claude Code) — приходят и во время запуска; по ним бот отличает
      // команду агента от опечатки в команде бота
      // список с описаниями — для /skills
      const list = availableCommandList(u);
      if (list) {
        a.commandList = list;
        a.commands = availableCommandNames(u);
        saveSkillList(db, st.userId, engine.id, st.project, list);
      }
      // пока агент запускается, он может «проигрывать» историю возобновлённой сессии — в текущий ответ она не идёт
      if (!a.ready) return;
      // Агент сменил режим сам (например, выход из плана у Claude Code). Основная защита — фильтр вариантов в askPermission;
      // это последний рубеж: вернуть режим нельзя (текущий ход агент доделывает уже в новом режиме), поэтому сразу
      // прерываем запрос и гасим процесс.
      if (u.sessionUpdate === 'current_mode_update' && u.currentModeId) {
        if (a.sessionId && st.agent === a && !modeAllowed(engine, u.currentModeId, allowed)) {
          log(`⛔ ${engine.label} перешёл в режим ${u.currentModeId} выше разрешённого (${allowed}) — сессия закрыта | пользователь`, st.userId);
          stopUser(st, 'mode-violation');
          say(st.to, t('state.modeViolation', langOf(st.userId), { mode: u.currentModeId }));
          return;
        }
        a.mode = u.currentModeId;
      }
      // стоимость (Claude Code) — нарастающим итогом за процесс; запоминаем при любом событии, даже вне запроса
      if (u.sessionUpdate === 'usage_update') {
        if (Number.isFinite(u.cost?.amount)) a.lastCostTotal = u.cost.amount;
        const model = actualModelFromUpdate(u);
        if (model) a.lastModel = model;
        if (a.sessionId && st.agent === a && model && !modelAllowed(st.userId, engine.id, model)) {
          log(`⛔ ${engine.label} использовал модель ${model} вне разрешённого списка — сессия закрыта | пользователь`, st.userId);
          stopUser(st, 'model-violation');
          say(st.to, t('state.modelViolation', langOf(st.userId), { model }));
          return;
        }
      }
      st.onUpdate?.(u);
    },
    onPermission: (p) => permissionHandler(st, p),
    onQuestion: (p) => (questionHandler ? questionHandler(st, p) : { outcome: 'cancelled' }),
    onPlan: (p) => (planHandler && canApprovePlan(a.who) ? planHandler(st, p) : { outcome: 'cancelled' }),
    onExit: (code) => {
      log(`${engine.label} завершился, код`, code, 'пользователь', st.userId);
      db.endSession(a.dbSessionId, `exit ${code}`);
      revokeProxyToken(token);
      if (st.proxyToken === token) st.proxyToken = null;
      if (st.agent === a) st.agent = null;
    },
  });
  } catch (e) {
    revokeProxyToken(proxy?.token);
    throw e;
  }
  token = proxy?.token ?? null;
  st.proxyToken = token;
  st.agent = a; // занимаем слот сразу, пока идёт запуск (~10 с), иначе лимит можно обойти параллельными запросами
  try {
    await a.init(allowed, { resume, timeoutMs: START_TIMEOUT_MS });
  } catch (e) {
    // процесс убили закрытием сессии во время запуска (endAgent уже снял st.agent) — это не ошибка агента
    const closedByUser = st.agent !== a;
    revokeProxyToken(token);
    if (st.proxyToken === token) st.proxyToken = null;
    a.close();
    if (st.agent === a) st.agent = null;
    if (closedByUser) throw new ClosedError();
    if (e.code === 'START_TIMEOUT') {
      log(`⚠️ ${engine.label} не запустился за ${START_TIMEOUT_MS / 1000} с — процесс завершён | пользователь`, st.userId);
      throw new Error(t('state.startTimeout', langOf(st.userId), { engine: engine.label, sec: START_TIMEOUT_MS / 1000 }), { cause: e });
    }
    throw grokError(e, engine);
  }
  // сессию закрыли, пока шёл запуск, а init успел завершиться: не регистрируем её и гасим процесс
  if (st.agent !== a || a.closed) {
    revokeProxyToken(token);
    if (st.proxyToken === token) st.proxyToken = null;
    a.close();
    throw new ClosedError();
  }
  a.startedAt = Date.now();
  a.ready = true;
  // сессия диалога: в теме — запоминается в базе (вернётся пользователь через неделю — продолжит её же)
  st.resumeId = a.sessionId;
  if (st.topic) db.saveTopic(st.userId, st.topic, { acpSessionId: a.sessionId, engine: engine.id, project: st.project });
  // Каталог моделей здесь не обновляем: у сессии пользователя могут быть свои настройки (а у Claude Code набор уровней
  // рассуждений зависит от модели) — каталог берётся только из чистого запуска (access.probeCatalog).
  if (resume) {
    // возобновлённая сессия могла восстановить прежнюю модель — перед запросом модель и рассуждения выставляются заново
    a.applied = { model: '?', effort: '?' };
    // стоимость у Claude Code — нарастающим итогом; после загрузки истории базы нет, первый запрос не оцениваем
    a.costBaseUnknown = true;
  }
  a.dbSessionId = db.startSession(a.sessionId, st.userId, st.chatId, a.mode, a.cwd, engine.id);
  log(a.resumeFailed ? `ACP-сессия создана заново вместо ${resume}` : resume ? 'ACP-сессия возобновлена' : 'ACP-сессия', a.sessionId, '| пользователь', st.userId, '| движок', engine.id, '| режим', a.mode, '| проект', a.cwd, '| db-id', a.dbSessionId);
  return a;
}

/** Закрывает сессии, простаивающие дольше IDLE_MINUTES, чтобы не копить процессы агентов. */
export function startIdleReaper() {
  setInterval(() => {
    for (const st of states.values()) {
      if (st.agent && !st.busy && Date.now() - st.lastActive > IDLE_MS) {
        endAgent(st, 'idle');
        log('сессия закрыта по неактивности, пользователь', st.userId, '| тема', st.topic, st.group ? `| группа ${st.group.chatId}` : '');
        // в рабочей группе — без сообщения: иначе по каждому участнику в общий чат приходило бы «сессия закрыта» с кнопкой,
        // которая в группе не работает; следующее упоминание бота просто начнёт новую сессию
        if (st.group) continue;
        // в теме разговор продолжится с того же места (сессия темы возобновится), в обычном диалоге — начнётся новый
        const lang = langOf(st.userId);
        // в обычном диалоге — кнопка «Сессии»: вернуться к закрытой сессии одним нажатием, без набора /sessions
        const extra = st.topic ? {} : { reply_markup: { inline_keyboard: [[{ text: t('btn.sessions', lang), callback_data: 'ui:sessions' }]] } };
        say(st.to, t(st.topic ? 'state.idleTopic' : 'state.idle', lang, { min: IDLE_MINUTES }), extra);
      }
    }
  }, 60_000).unref();
}

export function shutdownAll(reason = 'shutdown') {
  for (const st of states.values()) {
    dropPermissions(st);
    endAgent(st, reason);
  }
}
