// Telegram-интерфейс к AI-агентам разработки (Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode) через ACP.
// Доступ: главный администратор (ALLOWED_USER_ID) и сотрудники, которым он выдал доступ. Остальным бот не отвечает,
// кроме запроса доступа администратору.
import { cleanupUserFolders } from './appFolders.mjs';
import { closeApiKeyProxy, proxyBlockedEngineIds, proxyEnabled, startApiKeyProxy } from './apiKeyProxy.mjs';
import { DEFAULT_ENGINE, ENGINES, agentEnv, checkEngines, isRequired, setAvailability, setSandboxBroken, versionPolicy } from './engines.mjs';
import { SANDBOX, checkInSandbox, probeSandbox } from './sandbox.mjs';
import { choiceName, effectiveSelection, forgetAllPersonalAuth, killProbes, migrateEngineAuth, refreshCatalogs, setEngineCheckHook } from './access.mjs';
import { cleanupAsks } from './asks.mjs';
import { handleEngine, onEngineCallback } from './engineUi.mjs';
import { cancelLoginWait, handleLogin, onLoginCallback, onLoginInput } from './loginUi.mjs';
import { handleModel, onModelCallback } from './modelUi.mjs';
import { ADMIN_ID, DATA_DIR, HISTORY_KEEP_DAYS, IDLE_MINUTES, LOGS_KEEP_DAYS, MAX_AGENTS, botInfo, db, isAppUser, langOf, levelKeys, log, noteTgLang, say, setLang, sweepLangCache } from './ctx.mjs';
import { adminCommand, handleBotInvite, handleUnknownUser, onAdminCallback, sweepUnknownUsers, welcomeNote } from './admin.mjs';
import { tc } from './cli-i18n.mjs';
import { LANGS, LANG_CODES, LANG_PICK, errText, normLang, t } from './i18n.mjs';
import { HOME, ROOT, USER_WORKSPACES } from './projects.mjs';
import { handleProject, onNavCallback, onProjectNameInput, onTopicListCallback } from './projectsUi.mjs';
import { handleFiles, onFileInput, onFileUpload, onFilesCallback } from './filesUi.mjs';
import { checkGit, gitCommand } from './git.mjs';
import { GIT_AGENT_AUTH, tokenReminders } from './gitAccess.mjs';
import { handleGit, onGitCallback, onGitInput } from './gitUi.mjs';
import { handleSessions, onSessionCallback } from './sessionsUi.mjs';
import { onHygieneCallback, onTopicOfferCallback } from './hygieneUi.mjs';
import { cleanupHygiene } from './hygieneView.mjs';
import { handleSupport, onSupportCallback, onSupportInput } from './supportUi.mjs';
import { onFeedbackCallback, onFeedbackInput, verifyFeedbackTargets } from './feedbackUi.mjs';
import { handleProfile, onProfileCallback, onProfileInput } from './profileUi.mjs';
import { onQuickPromptCallback, onQuickPromptInput } from './quickPromptsUi.mjs';
import { handleTemplates, onTemplateCallback, onTemplateInput } from './templatesUi.mjs';
import { handleSkills, onSkillSearchInput, onSkillsCallback, takeSkillTask } from './skillsWire.mjs';
import { sendTopicQuickPrompts } from './quickPromptsView.mjs';
import { handleSchedule, onScheduleCallback, scheduleDevOpen, scheduleEditText, setPinner, setScheduler } from './scheduleUi.mjs';
import { createScheduler } from './scheduler.mjs';
import { pinSchedule, pinnedSchedulerDeps } from './pinnedWire.mjs';
import { scheduleAccess } from './scheduleAccess.mjs';
import { ADMIN_SANDBOX, stopAllUserSessions, findGroupState, closeSession, dropPermissions, endAgent, engineOf, errorRootOf, findState, getState, isAdmin, levelLabel, reserveSlot, shutdownAll, startIdleReaper, topicsOn, topicsSupport, userPath } from './state.mjs';
import { handleTopics, newTopic, onTopicsCallback } from './topicsUi.mjs';
import { cancelSettingsInput, handleSettings, onSettingsCallback, onSettingsInput, restartNotice, setRestartHandler } from './settingsUi.mjs';
import { RESTART_EXIT_CODE, finishRestartWatch } from './configRestart.mjs';
import { deleteTopic, isAutoTopicCommand, topicInfoOf } from './topics.mjs';
import { setSyncKill } from './acp.mjs';
import { dest, downloadFile, sendRich, tg } from './telegram.mjs';
import { IMAGE_BLOCK_MAX, MAX_FILE_BYTES, cleanupFiles, describeAttachment, isImageMime, saveUpload, uploadsDir } from './files.mjs';
import { archiveKind, extractArchiveAsync } from './archive.mjs';
import { createAlbumBuffer } from './albums.mjs';
import { dropQueue, enqueue, onAskCallback, onGrokRequestCallback, onPermissionCallback, onQueueCallback, runTurn } from './turn.mjs';
import { nearCommand, quoteOf, unsupportedKind } from './incoming.mjs';
import { onWidgetQuery } from './widgetsUi.mjs';
import { DOCS_URL, docsMenuButton, helpMarkup, removeReplyKeyboard, replyCommandOf, replyKeyboard, startView } from './ui.mjs';
import { fmtDate } from './uiActions.mjs';
import { HOME_DIR, INSTANCE, positiveEnv } from './app.mjs';
import { createQueue } from './queue.mjs';
import { conflictKind, createConflictTracker, isConflict } from './pollConflict.mjs';
import { directorySize, fitsUpload, freeBytes } from './quota.mjs';
import { forceStopAfter } from './forceStop.mjs';
import { looksLikeSecret } from './pending.mjs';
import { clearPendingInput } from './pendingInput.mjs';
import { cleanupLogs, logError } from './log.mjs';
import { maybeNotifyApp, maybeNotifySafety } from './warnings.mjs';
import { hardeningWarnIds } from './hardening.mjs';
import { currentHardening } from './hardeningRun.mjs';
import { guardStatus } from './appGuard.mjs';
import { audit } from './appAudit.mjs';
import { denialText, limitDenial } from './appLimits.mjs';
import { configureBotRouting, dispatchGroupCallback, handleText, handleUpdate, refreshUserMenu, setupCommands, sweepUpdateLimits } from './botRouting.mjs';
import { createGroupRouting } from './groupRouting.mjs';
import { createSupportReply } from './supportReply.mjs';
import { currentHardening as groupHardening } from './hardeningRun.mjs';
import { emailMissing } from './profileGate.mjs';
import { appConfig, appEnabled, appReady, appStatus, initApp, releaseAppOwner, setAppOwner, touchAppOwner } from './app/config.mjs';
import { errorPlain } from './app/errorText.mjs';
import { appHelpOf, appStartOf, commandAllowed, commandAllowOf } from './appMask.mjs';

/** Текст предупреждения о версии движка для журнала службы. */
const versionWarnLog = (engine, s) => {
  if (s.kind === 'old') return `${engine.label}: версия ${s.version ?? '?'} ниже требуемой ${s.min}+ — движок оставлен доступным (ENGINE_VERSION_POLICY=warn)`;
  if (s.kind === 'unknown') return `${engine.label}: версия не определена — движок оставлен доступным (ENGINE_VERSION_POLICY=warn)`;
  return `${engine.label}: версия ${s.version ?? '?'} новее проверенной ${s.tested ?? '?'} — возможны сбои`;
};

/** Планировщик подписок (scheduler.mjs): запускает наступившие подписки тем же ходом агента, что и обычное сообщение. */
const scheduler = createScheduler({
  db,
  now: Date.now,
  access: (userId) => scheduleAccess(userId),
  getState,
  endAgent,
  reserveSlot,
  runTurn,
  sendHeader: (st, text) => tg('sendMessage', { ...dest(st.to), text }),
  isThreadGone: (e) => /message thread not found|thread not found|topic.*(?:deleted|not found)/i.test(String(e?.message ?? e)),
  say,
  limitDenial,
  denialText,
  audit,
  t,
  langOf,
  adminId: ADMIN_ID,
  concurrency: () => positiveEnv('SCHEDULE_CONCURRENCY', 2),
  dailyMax: () => positiveEnv('SCHEDULE_DAILY_MAX', 200),
  log,
  ...pinnedSchedulerDeps,
});
setScheduler(scheduler);
setPinner((s, by) => pinSchedule(s, { st: getState(s.user_id, s.chat_id, s.topic_id), by, runTurn, reserveSlot }));

/** Рабочие группы (groupRouting.mjs) и ответ разработчика на обращение (supportReply.mjs). */
const groups = createGroupRouting({
  db,
  tg,
  t,
  langOf,
  say,
  audit,
  log,
  now: Date.now,
  adminId: ADMIN_ID,
  isAdmin,
  bot: () => ({ id: Number(botInfo.id), username: String(botInfo.username ?? '') }),
  groupsEnabled: () => appReady() && Boolean(appConfig()?.groups?.enabled),
  hardening: () => groupHardening(),
  revokeAccess: async (userId) => {
    forgetAllPersonalAuth(userId);
    stopAllUserSessions(userId, 'revoked', { sync: true });
    await refreshUserMenu(userId);
  },
  needsProfile: (userId) => emailMissing(userId),
  getGroupState: (userId, chatId, threadId, replyTo) => getState(userId, chatId, threadId, { group: true, replyTo }),
  findGroupState,
  handleText: (st, text, opts) => handleText(st, text, opts),
  dispatchCallback: (st, cb) => dispatchGroupCallback(st, cb),
});
const supportReply = createSupportReply({ db, tg, t, langOf, bot: () => ({ id: Number(botInfo.id) }), audit, log });
setInterval(() => groups.sweepMembers().catch((e) => log('группы: проверка членства:', e.message)), 10 * 60_000).unref();

const UPLOADS_QUOTA_MB = positiveEnv('UPLOADS_QUOTA_MB', 0);
const MIN_FREE_MB = positiveEnv('MIN_FREE_MB', 100);

configureBotRouting({
  isAppUser,
  ADMIN_ID,
  ADMIN_SANDBOX,
  DOCS_URL,
  IMAGE_BLOCK_MAX,
  LANGS,
  LANG_CODES,
  LANG_PICK,
  MAX_FILE_BYTES,
  MIN_FREE_MB,
  UPLOADS_QUOTA_MB,
  adminCommand,
  archiveKind,
  choiceName,
  clearPendingInput,
  commandAllowed,
  commandAllowOf,
  appHelpOf,
  appStartOf,
  closeSession,
  createAlbumBuffer,
  createQueue,
  db,
  deleteTopic,
  describeAttachment,
  directorySize,
  docsMenuButton,
  downloadFile,
  dropPermissions,
  dropQueue,
  effectiveSelection,
  endAgent,
  engineOf,
  enqueue,
  errorRootOf,
  errText,
  extractArchiveAsync,
  findState,
  fitsUpload,
  forceStopAfter,
  freeBytes,
  getState,
  handleBotInvite,
  handleEngine,
  handleFiles,
  handleGit,
  handleLogin,
  handleModel,
  handleProject,
  handleSchedule,
  handleSessions,
  handleSettings,
  handleTopics,
  handleUnknownUser,
  helpMarkup,
  isAdmin,
  isAutoTopicCommand,
  isImageMime,
  langOf,
  levelLabel,
  log,
  looksLikeSecret,
  nearCommand,
  newTopic,
  normLang,
  noteTgLang,
  onAdminCallback,
  onAskCallback,
  onEngineCallback,
  onFileInput,
  onFilesCallback,
  onFileUpload,
  onGitCallback,
  onGitInput,
  onLoginCallback,
  onLoginInput,
  cancelLoginWait,
  onModelCallback,
  onNavCallback,
  onGrokRequestCallback,
  onPermissionCallback,
  onProjectNameInput,
  onQueueCallback,
  onScheduleCallback,
  onQuickPromptCallback,
  onMyChatMember: groups.onMyChatMember,
  onGroupMigrate: groups.onGroupMigrate,
  onGroupMessage: groups.onGroupMessage,
  onGroupCallback: groups.onGroupCallback,
  onGroupsCallback: groups.onGroupsCallback,
  handleGroups: groups.handleGroups,
  onSupportReply: supportReply.onSupportReply,
  onQuickPromptInput,
  onTemplateInput,
  onTemplateCallback,
  handleTemplates,
  handleSkills,
  onSkillsCallback,
  onSkillSearchInput,
  takeSkillTask,
  onFeedbackCallback,
  onFeedbackInput,
  handleSupport,
  onHygieneCallback,
  onTopicOfferCallback,
  onSupportCallback,
  onSupportInput,
  handleProfile,
  onProfileCallback,
  onProfileInput,
  sendTopicQuickPrompts,
  onSessionCallback,
  scheduleDevOpen,
  scheduleEditText,
  cancelSettingsInput,
  onSettingsCallback,
  onSettingsInput,
  onTopicListCallback,
  onTopicsCallback,
  onWidgetQuery,
  quoteOf,
  removeReplyKeyboard,
  replyCommandOf,
  replyKeyboard,
  runTurn,
  saveUpload,
  say,
  sendRich,
  setLang,
  startView,
  t,
  tg,
  topicInfoOf,
  topicsOn,
  topicsSupport,
  unsupportedKind,
  uploadsDir,
  userPath,
  welcomeNote,
});

if (!process.env.TELEGRAM_BOT_TOKEN || !ADMIN_ID) {
  logError('Нужны TELEGRAM_BOT_TOKEN и ALLOWED_USER_ID (см. .env)');
  process.exit(1);
}

/**
 * Песочница агентов сотрудников (AGENT_SANDBOX): проверка при старте. Не работает сама песочница или в ней не
 * запускается движок по умолчанию — бот не запускается: без этого сотрудники работали бы без изоляции или не работали
 * вовсе. Остальные движки, не запустившиеся в песочнице, сотрудникам не предлагаются.
 */
async function setupSandbox(checks, { required = isRequired, startup = true } = {}) {
  if (startup) {
    const probe = probeSandbox();
    if (!probe.ok) {
      logError([`AGENT_SANDBOX=${SANDBOX}: песочница не работает — ${probe.error}`, probe.hint].join('\n'));
      process.exit(1);
    }
    log([
      'песочница агентов включена (bubblewrap): агент видит только папку проектов сотрудника, его файлы и его домашнюю папку',
      ADMIN_SANDBOX ? 'администратор песочнится в папках сотрудников (ADMIN_SANDBOX=1)' : 'администратор работает без песочницы',
    ].join('; '));
    sandboxBrokenIds.clear();
  }
  const usable = checks.filter((r) => r.ok || r.timeout);
  const inside = await Promise.all(usable.map((r) => checkInSandbox(r.command, r.engine.versionArgs, agentEnv(r.engine))));
  usable.forEach((r, i) => {
    const s = inside[i];
    if (s.ok || s.timeout) return;
    const text = `${r.engine.label} не запускается в песочнице (${r.command}): ${s.error}. Если движок установлен в нестандартном месте, добавьте его папку в SANDBOX_RO_PATHS`;
    if (startup && required(r.engine)) {
      logError(text);
      process.exit(1);
    }
    log(`⚠️ ${text} — сотрудникам он не предлагается`);
    sandboxBrokenIds.add(r.engine.id);
  });
  setSandboxBroken([...sandboxBrokenIds]);
}

/** Движки, не запустившиеся в песочнице (накапливается за старт и ленивые проверки). */
const sandboxBrokenIds = new Set();

/** При старте помечает оборванные перезапуском запросы и сообщает их авторам. */
function notifyInterrupted() {
  const rows = db.unfinishedRequests() ?? [];
  const n = db.interruptRequests('interrupted by bot restart') ?? 0;
  if (!rows.length) return n;
  const seen = new Set();
  for (const r of rows) {
    const key = `${r.user_id}:${r.chat_id ?? r.user_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    say(r.chat_id ?? r.user_id, t('turn.restarted', langOf(r.user_id))).catch((e) => log('уведомление о перезапуске:', e.message, '| пользователь', r.user_id));
  }
  log(`запросов, прерванных перезапуском: ${n}; уведомлено диалогов: ${seen.size}`);
  return n;
}

async function main() {
  if (SANDBOX && !ROOT) {
    logError('AGENT_SANDBOX=bwrap: задайте PROJECTS_ROOT — без корня сотрудник может выбрать проектом любую папку сервера');
    process.exit(1);
  }
  if (proxyEnabled(process.env)) {
    try {
      await startApiKeyProxy({ env: process.env, log });
      log('API_KEY_PROXY=1: реальные ключи провайдеров агентам не передаются');
    } catch (e) {
      logError(`API_KEY_PROXY=1: прокси ключей API не запущен: ${e.message}`);
      process.exit(1);
    }
  }
  // режим приложения: включается только заданным APP_PROJECT; без него бот работает как раньше
  // замок проекта: два экземпляра на одном APP_PROJECT дали бы двух git-стражей, откатывающих записи друг друга
  // Инициализируем приложение до проверки движков: в режиме приложения проверяем только разрешённые движки
  setAppOwner({ home: HOME_DIR, instance: INSTANCE });
  const app = initApp(process.env.APP_PROJECT, { engineIds: Object.keys(ENGINES) });
  const appCfg = app.ready ? appConfig() : null;
  const appDefault = appCfg?.engines.default ?? null;
  const blocked = proxyBlockedEngineIds(process.env);
  const blockedRequired = appDefault && blocked.includes(appDefault)
    ? appDefault
    : (!appCfg && blocked.includes(DEFAULT_ENGINE) ? DEFAULT_ENGINE : null);
  if (blockedRequired) {
    logError(`API_KEY_PROXY=1: движок по умолчанию ${blockedRequired} не поддерживает прокси ключей API`);
    process.exit(1);
  }
  if (appCfg && appDefault !== DEFAULT_ENGINE && blocked.includes(DEFAULT_ENGINE)) {
    log(`⚠️ API_KEY_PROXY=1: движок по умолчанию администратора ${DEFAULT_ENGINE} не поддерживает прокси ключей API`);
  }
  if (blocked.length) log(`API_KEY_PROXY=1: движки без прокси ключей API недоступны: ${blocked.join(', ')}`);
  const asked = process.env.DEFAULT_ENGINE?.trim().toLowerCase();
  if (asked && asked !== DEFAULT_ENGINE) {
    const askedEngine = ENGINES[asked];
    const allowed = Object.values(ENGINES).filter((engine) => engine.defaultAllowed !== false).map((engine) => engine.id).join(' | ');
    log(askedEngine && askedEngine.defaultAllowed === false
      ? `⚠️ DEFAULT_ENGINE=${asked} не поддерживается: ${askedEngine.label} выдаётся только через /engine, используется ${DEFAULT_ENGINE}`
      : `⚠️ DEFAULT_ENGINE=${asked} не распознан (${allowed}), используется ${DEFAULT_ENGINE}`);
  }
  // в режиме приложения на старте проверяются только движки из app.json (плюс общий движок по умолчанию для администратора)
  const startupIds = appCfg ? new Set([...Object.keys(appCfg.engines.allowed), DEFAULT_ENGINE]) : new Set(Object.keys(ENGINES));
  const startupEngines = Object.values(ENGINES).filter((e) => startupIds.has(e.id));
  const isRequiredStartup = (e) => (appCfg ? e.id === appDefault : isRequired(e));
  const checks = await checkEngines(startupEngines);
  setAvailability(checks, blocked);
  setEngineCheckHook((results) => (SANDBOX ? setupSandbox(results, { startup: false }) : undefined));
  if (versionPolicy() === 'warn') log('ENGINE_VERSION_POLICY=warn: версии движков проверяются мягко — непроверенные остаются доступными с предупреждением');
  for (const r of checks) {
    const { engine: e, command } = r;
    if (r.ok) {
      log(`${e.label} ${r.version} | ${command}`);
      if (r.versionState) log(`⚠️ ${versionWarnLog(e, r.versionState)}`);
    } else if (r.timeout) log(`⚠️ ${e.label} не ответил на ${e.versionArgs.join(' ')}: ${r.error} — продолжаем запуск`);
    else if (isRequiredStartup(e)) {
      logError([
        `Не удалось запустить ${e.label} (${command}): ${r.errorI18n ? tc(r.errorI18n.key, r.errorI18n.vars) : r.error}`,
        `Установите: ${e.installKey ? tc(e.installKey) : e.install} — или укажите полный путь в ${e.envVar} (см. .env.example)`,
      ].join('\n'));
      process.exit(1);
    } else log(`ℹ️ ${e.label} недоступен (${command}): ${r.error}. Установка: ${e.install}; путь — ${e.envVar}`);
  }
  log(appCfg ? `движок приложения по умолчанию: ${appDefault} (общий движок по умолчанию: ${DEFAULT_ENGINE})` : `движок по умолчанию: ${DEFAULT_ENGINE}`);
  if (SANDBOX) await setupSandbox(checks, { required: isRequiredStartup });
  // git — необязательная системная программа: без неё раздел /git отвечает, что недоступен
  const git = await checkGit();
  log(
    git.ok
      ? `${git.version} | ${gitCommand()} — /git доступен${GIT_AGENT_AUTH ? '; ⚠️ GIT_AGENT_AUTH=1: вход в Git передаётся агентам, токены сотрудников им видны' : '; вход в Git агентам не передаётся'}`
      : `ℹ️ git не найден (${gitCommand()}): /git недоступен. Установите git или укажите путь в GIT_COMMAND`,
  );
  log(
    ROOT
      ? `корень проектов: ${ROOT} (проект — только папка внутри корня)`
      : `⚠️ PROJECTS_ROOT не задан: проектом может быть любая папка на машине, по умолчанию домашняя (${HOME})`,
  );
  // режим приложения: включается только заданным APP_PROJECT; без него бот работает как раньше
  // замок проекта: два экземпляра на одном APP_PROJECT дали бы двух git-стражей, откатывающих записи друг друга
  setInterval(() => {
    // heartbeat может сам забрать освободившийся проект или уйти в «не готово», если замок перехватили, — сообщаем об этом
    const was = appStatus().ready;
    touchAppOwner();
    const now = appStatus();
    if (now.ready === was) return;
    log(now.ready ? `замок проекта приложения получен — режим приложения снова доступен: ${now.project}` : `⚠️ проектом приложения завладел другой экземпляр — пользователи приложения не допускаются: ${now.errors.map(errorPlain).join('; ')}`);
    if (!now.ready) maybeNotifyApp();
  }, 5 * 60_000).unref();
  if (app.enabled) log(app.ready ? `режим приложения: ${app.project}` : `⚠️ режим приложения включён (${app.project}), но .acpgram/app.json не прошёл проверку — пользователи приложения не допускаются: ${app.errors.map(errorPlain).join('; ')}`);
  if (USER_WORKSPACES) log('личные пространства включены по умолчанию: сотрудник без своей настройки работает в папке <корень>/<Telegram ID>, администратор видит весь корень');
  if (ROOT) {
    const own = db.listUsers().filter((u) => u.status === 'active' && u.root_mode);
    if (own.length) log(`папка проектов задана отдельно у сотрудников: ${own.length} (карточка сотрудника → «Папка проектов»)`);
  }
  // режимы входа в движки: один раз при первом запуске этой версии уже работающие сотрудники остаются на общем входе
  const keptShared = migrateEngineAuth();
  if (keptShared) log(`вход в движки: ${keptShared} сотрудников оставлены на общем входе, как было (карточка сотрудника → вход в движок; новым — личный по умолчанию)`);
  // списки моделей движков — в фоне, запуск бота не ждёт; свежие (моложе суток, та же версия движка) не запрашиваются;
  // раз в сутки — обновление, чтобы новые модели появлялись и без перезапуска бота
  const catalogs = () => refreshCatalogs().catch((e) => log('каталоги моделей:', e.message));
  catalogs();
  setInterval(catalogs, 24 * 3600_000).unref();
  const me = await tg('getMe');
  botInfo.username = me.username || me.active_usernames?.[0] || '';
  botInfo.id = me.id;
  // настройки тем и групп бота (BotFullInfo, Bot API 10.5); администратор может менять их в /topics или в мастере настройки
  topicsSupport.enabled = Boolean(me.has_topics_enabled);
  topicsSupport.usersCreate = Boolean(me.allows_users_to_create_topics);
  topicsSupport.sidebar = Boolean(me.has_topic_sidebar);
  topicsSupport.canJoinGroups = me.can_join_groups !== false;
  log(
    topicsSupport.enabled
      ? `темы в личном чате включены (режим «диалоги», /topics)${topicsSupport.sidebar ? ', боковая панель тем' : ''}${topicsSupport.usersCreate ? '' : ' — пользователи не могут создавать темы сами, только через /new'}`
      : 'темы в личном чате выключены — режим «диалоги» недоступен (администратор может включить в /topics)',
  );
  await tg('setMySettings', { callback_query_mode: 'default' }).catch((e) => log('setMySettings callback_query_mode:', e.message));
  await setupCommands().catch((e) => log('настройка меню:', e.message));
  notifyInterrupted();
  maybeNotifySafety({ hardening: appEnabled() ? hardeningWarnIds(currentHardening()) : [] });
  maybeNotifyApp();
  void verifyFeedbackTargets(); // чаты отзывов из app.json: недоступные — предупреждение администратору
  guardStatus().then(
    (g) => g && log(g.ok ? 'git-страж проекта приложения: активен' : `⚠️ git-страж проекта приложения выключен: ${g.reason}`),
    (e) => log('git-страж:', e.message),
  );
  // 409 Conflict: тот же токен опрашивает другой процесс (второй экземпляр, забытый тестовый запуск) — не падаем и не молчим
  const conflict = createConflictTracker();
  const onConflict = (e) => {
    const c = conflict.onConflict();
    const webhook = conflictKind(e) === 'webhook';
    if (c.log) log(`⚠️ ${webhook ? 'у токена бота включён webhook — getUpdates недоступен' : 'токен бота уже используется другим процессом'} (409 Conflict): ${e.message}. Повтор через ${c.waitMs / 1000} с`);
    if (c.notify) say(ADMIN_ID, t(webhook ? 'bot.webhookConflict' : 'bot.tokenConflict', langOf(ADMIN_ID)));
    return c.waitMs;
  };
  // пропускаем накопившиеся до запуска обновления
  let old;
  for (;;) {
    try {
      old = await tg('getUpdates', { offset: -1, timeout: 0 });
      conflict.onSuccess();
      break;
    } catch (e) {
      if (!isConflict(e)) throw e;
      await new Promise((r) => setTimeout(r, onConflict(e)));
    }
  }
  let offset = old.length ? old[old.length - 1].update_id + 1 : 0;
  startIdleReaper();
  // принятые и исходящие файлы хранятся FILES_KEEP_DAYS дней: чистим при старте и раз в сутки
  const sweep = async () => {
    try {
      const n = await cleanupFiles();
      if (n) log(`удалено старых файлов: ${n}`);
      const u = await cleanupUserFolders();
      if (u) log(`удалено старых файлов в личных папках приложения: ${u}`);
    } catch (e) {
      log('очистка файлов:', e.message);
    }
    const h = db.cleanupHistory(HISTORY_KEEP_DAYS);
    if (h) log(`удалено старых записей истории: ${h}`);
    const l = cleanupLogs(DATA_DIR, LOGS_KEEP_DAYS);
    if (l) log(`удалено старых файлов журнала: ${l}`);
    const c = sweepUpdateLimits() + sweepUnknownUsers() + sweepLangCache();
    if (c) log(`удалено старых записей кэша обновлений: ${c}`);
    const a = cleanupAsks();
    if (a) log(`удалено старых наборов кнопок: ${a}`);
    const hy = cleanupHygiene();
    if (hy) log(`удалено старых предложений тем и отметок подсказок: ${hy}`);
  };
  await sweep();
  setInterval(sweep, 24 * 3600_000).unref();
  // токены доступа к Git истекают: владельцу аккаунта — напоминание за неделю, за день и по истечении
  const remind = () => {
    try {
      for (const r of tokenReminders()) {
        const lang = langOf(r.userId);
        const date = fmtDate(r.account.expires_at, lang);
        log('git: напоминание о токене:', r.userId, r.host.id, r.stage);
        say(r.userId, t(r.stage === 'expired' ? 'git.exp.expired' : 'git.exp.soon', lang, { host: r.host.label, login: r.account.login, date, days: r.days }), {
          reply_markup: { inline_keyboard: [[{ text: t('start.btn.git', lang), callback_data: 'ui:git' }]] },
        });
      }
    } catch (e) {
      log('напоминания о токенах git:', e.message);
    }
  };
  remind();
  setInterval(remind, 12 * 3600_000).unref();
  const admin = getState(ADMIN_ID, ADMIN_ID);
  log([
    `бот @${botInfo.username} запущен`,
    `администратор ${ADMIN_ID}`,
    `проект админа: ${admin.project}`,
    `сотрудников: ${db.listUsers().filter((x) => x.status === 'active').length}`,
    `лимит агентов сотрудников: ${MAX_AGENTS}`,
    `простой: ${IDLE_MINUTES} мин`,
    `уровни: ${levelKeys().join('/')}`,
  ].join(' | '));

  scheduler.start(); // подписки: догоняющие запуски и проверка раз в 30 секунд
  const restartText = restartNotice(finishRestartWatch({ dataDir: DATA_DIR }), langOf(ADMIN_ID));
  if (restartText) say(ADMIN_ID, restartText);

  for (;;) {
    let updates;
    try {
      // длинный опрос 30 с + запас: если соединение тихо оборвалось, через 45 с переподключаемся (а не через ~5 минут)
      updates = await tg('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query', 'stopped_message_generation', 'widget_query', 'my_chat_member'] }, { timeoutMs: 45_000 });
    } catch (e) {
      if (isConflict(e)) {
        await new Promise((r) => setTimeout(r, onConflict(e)));
        continue;
      }
      log('getUpdates:', e.message);
      await new Promise((r) => setTimeout(r, 3000));
      continue;
    }
    conflict.onSuccess();
    for (const u of updates) {
      offset = u.update_id + 1;
      // запросы разных пользователей не блокируют друг друга
      handleUpdate(u).catch((e) => {
        const from = u.message?.from?.id ?? u.callback_query?.from?.id ?? u.widget_query?.from?.id ?? '?';
        log('handleUpdate:', e.message, '| обновление', u.update_id, '| пользователь', from);
        logError('handleUpdate, стек:', e.stack ?? e.message);
      });
    }
  }
}

let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  setSyncKill();
  releaseAppOwner();
  scheduler.shutdown();
  shutdownAll('shutdown');
  killProbes();
  void closeApiKeyProxy();
  db.close();
}
// перезапуск из /settings: служба поднимет бот снова (см. configRestart.mjs)
setRestartHandler(() => {
  shutdown();
  process.exit(RESTART_EXIT_CODE);
});
// SIGBREAK / SIGHUP — так Windows останавливает консольную программу (служба nssm, закрытие окна)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  process.on(sig, () => {
    shutdown();
    process.exit(0);
  });
}

// Ошибка в обработчике события или таймере, которую никто не поймал, не должна молча завершать бот для всех
// пользователей: отклонённый промис — в журнал и работаем дальше; необработанное исключение — в журнал, агенты
// завершаются, и процесс выходит (служба поднимет его заново).
process.on('unhandledRejection', (e) => log('⚠️ необработанное отклонение:', e?.stack ?? e));
process.on('uncaughtException', (e) => {
  logError('необработанное исключение:', e?.stack ?? e);
  shutdown();
  process.exit(1);
});

main().catch((e) => {
  logError(e);
  shutdown();
  process.exit(1);
});
