// Команда /login: вход в движок из бота двумя способами — по ACP elicitation (Codex) и командой CLI (Grok, Copilot).
// Никаких секретов: одноразовый код приходит от самого CLI; в ACP-режиме вход подтверждает кнопка «Я вошёл»,
// в режиме команды CLI завершается сам, а бот видит успех по коду возврата 0.
import { canUseEngine, dropPersonalCatalog, probeCatalog } from './access.mjs';
import { langOf, log, say } from './ctx.mjs';
import { authMode, authWho, clearPersonalKeys, isPersonal, loginSpecFor, modeSetByKey, personalStatus, savePersonalKey, setUserAuthMode, supportsPersonal, userAuthOverride } from './engineAuth.mjs';
import { loginCode, loginEngineList, runCommandLogin, runEngineLogin } from './engineLogin.mjs';
import { ENGINES, isAvailable } from './engines.mjs';
import { errText, t } from './i18n.mjs';
import { applySetting } from './settingsStore.mjs';
import { applyAuthChange, isAdmin } from './state.mjs';
import { tg } from './telegram.mjs';
import { hCode, th } from './ui.mjs';

const HTML = { parse_mode: 'HTML' };

/** Сколько ждёт вход, прежде чем отменить его (пользователь мог просто закрыть чат). */
export const LOGIN_TIMEOUT_MS = 10 * 60_000;

/**
 * Движки, доступные для входа из бота этому пользователю: администратор входит в общий вход (loginFromBot), сотрудник —
 * в свой (personal.login) в выданных ему движках; общий вход (admin) сотруднику недоступен.
 */
const availableLoginEngines = (userId) =>
  loginEngineList(ENGINES).filter(
    (engine) => isAvailable(engine.id) && (loginSpecFor(userId, engine) || (!isAdmin(userId) && keyOnly(engine))) && (isAdmin(userId) || !supportsPersonal(engine) || canUseEngine(userId, engine.id)),
  );

/** Движок принимает от сотрудника только личный ключ API (входа в учётную запись из бота у него нет). */
const keyOnly = (engine) => Boolean(engine?.personal?.keys && !engine.personal.login);

/**
 * Личный вход не будет использован движком: администратор закрепил за сотрудником общий вход, либо движок по умолчанию
 * общий, а личный вход режим не меняет. Второе — про Claude Code, Codex, OpenCode, Grok и Antigravity: вход в учётную
 * запись только сохраняет данные, режим остаётся общим. Свой ключ у Gemini, Qwen и Copilot режим меняет, поэтому у них
 * проверяется лишь явная настройка администратора.
 */
const loginUnused = (userId, engine) => {
  if (isAdmin(userId) || !supportsPersonal(engine)) return false;
  if (userAuthOverride(userId, engine.id) === 'shared') return true;
  return !keyOnly(engine) && !isPersonal(userId, engine);
};

/** Ключ API или токен, присланный сообщением: одна «строка» печатных символов без пробелов. */
const KEY_PATTERN = /^[\x21-\x7e]{10,400}$/;

/** Движки, из которых сотрудник может выйти: личный вход или ключ заданы (админу выходить из общего входа нечем). */
const logoutEngines = (userId) =>
  isAdmin(userId) ? [] : availableLoginEngines(userId).filter((engine) => supportsPersonal(engine) && personalStatus(userId, engine) !== 'unknown');

/** Меню /login: кнопки движков, в которые можно войти из бота, и кнопки выхода из личных учётных записей. */
export async function handleLogin(st) {
  const lang = langOf(st.userId);
  const list = availableLoginEngines(st.userId);
  if (!list.length) return say(st.to, t('login.none', lang));
  if (st.login) return say(st.to, t('login.busy', lang));
  // движки, закреплённые администратором на общем входе, во входе не предлагаются: он всё равно не примется
  const open = list.filter((engine) => !loginUnused(st.userId, engine));
  const rows = open.map((engine) => [{ text: `🔑 ${engine.label}`, callback_data: `lg:${engine.id}` }]);
  for (const engine of logoutEngines(st.userId)) rows.push([{ text: t('login.outBtn', lang, { engine: engine.label }), callback_data: `lg:o:${engine.id}` }]);
  const markup = { inline_keyboard: rows };
  if (!open.length) {
    // входить некуда: объясняем причину, а кнопки выхода (если личный вход уже был) остаются
    const text = list.map((engine) => t('login.pinnedShared', lang, { engine: engine.label })).join('\n\n');
    return say(st.to, text, rows.length ? { reply_markup: markup } : {});
  }
  const text = th('login.menu', lang, { list: open.map((engine) => engine.label).join(', ') });
  return say(st.to, text, { ...HTML, reply_markup: markup });
}

/**
 * Выход из личной учётной записи в движке: данные входа сотрудника на сервере удаляются, его сессии в движке
 * закрываются, личный каталог моделей забывается.
 */
export async function startLogout(st, engineId) {
  const lang = langOf(st.userId);
  const engine = ENGINES[engineId];
  if (!engine?.personal || isAdmin(st.userId)) return say(st.to, t('login.none', lang));
  if (st.login) return say(st.to, t('login.busy', lang));
  // процессы в этом движке закрываем до удаления данных входа: работающий CLI иначе успел бы записать токен обратно
  applyAuthChange(st.userId, engineId, { sync: true });
  try {
    engine.personal.logout({ userId: st.userId });
  } catch (e) {
    log('выход из личного входа не выполнен:', st.userId, engineId, e.message);
    return say(st.to, t('login.failed', lang, { error: errText(e, lang) }));
  }
  clearPersonalKeys(st.userId, engine);
  // личный режим включил сам сотрудник своим ключом — без ключа он возвращается на настройку движка; режим, заданный
  // администратором, выход не отменяет (без ключа сотрудник просто не сможет работать, пока не задаст новый)
  if (keyOnly(engine) && modeSetByKey(st.userId, engineId)) setUserAuthMode(st.userId, engineId, null);
  dropPersonalCatalog(engineId, st.userId);
  log('выход из личного входа:', st.userId, engineId);
  return say(st.to, t('login.loggedOut', lang, { engine: engine.label }));
}

/**
 * Личный ключ API: сотрудник присылает его одним сообщением (бот сразу удаляет сообщение). Ключ хранится в базе и
 * передаётся только процессу агента этого сотрудника; в чат, журнал и ответы он не попадает.
 * У движка несколько ключей (Qwen) — сначала кнопки выбора.
 */
export async function startKeyEntry(st, engineId, name = null) {
  const lang = langOf(st.userId);
  const engine = ENGINES[engineId];
  if (!keyOnly(engine) || isAdmin(st.userId) || !isAvailable(engineId) || !canUseEngine(st.userId, engineId)) return say(st.to, t('login.none', lang));
  if (st.login) return say(st.to, t('login.busy', lang));
  // администратор закрепил за сотрудником общий вход: свой ключ его не отменяет
  if (loginUnused(st.userId, engine)) return say(st.to, t('login.pinnedShared', lang, { engine: engine.label }));
  const keys = engine.personal.keys;
  const key = name ? keys.find((k) => k.name === name) : keys.length === 1 ? keys[0] : null;
  if (name && !key) return say(st.to, t('login.none', lang));
  if (!key) {
    const rows = keys.map((k) => [{ text: `🔑 ${k.name}`, callback_data: `lg:k:${engineId}:${k.name}` }]);
    return say(st.to, t('login.keyPick', lang, { engine: engine.label }), { reply_markup: { inline_keyboard: rows } });
  }
  const login = { engineId, agent: null, cancel: () => {}, send: null, prompt: true, decide: null, timer: null, personal: true, keyEntry: true };
  login.send = (value) => saveKey(st, engine, key.name, value);
  st.login = login;
  log('личный ключ: ожидание', st.userId, engineId, key.name);
  login.timer = setTimeout(() => {
    void finishLogin(st, 'timeout');
  }, LOGIN_TIMEOUT_MS);
  login.timer.unref?.();
  return say(st.to, th('login.keyAsk', lang, { engine: engine.label, name: hCode(key.name) }), {
    ...HTML,
    reply_markup: { inline_keyboard: [[{ text: t('login.cancelBtn', lang), callback_data: 'lg:c' }]] },
  });
}

/** Завершает ожидание ключа без сообщения «вход выполнен» (вход отменили: режим или доступ изменились). */
function cancelKeyEntry(st) {
  const login = st.login;
  st.login = null;
  if (login?.timer) clearTimeout(login.timer);
}

/** Сохраняет присланный ключ; false — это не похоже на ключ (сообщение уже удалено, ожидание продолжается). */
function saveKey(st, engine, name, value) {
  // пока ждали ключ, администратор мог закрепить общий вход или отозвать движок: тогда ключ не принимаем
  if (loginUnused(st.userId, engine) || !canUseEngine(st.userId, engine.id)) {
    cancelKeyEntry(st);
    const lang = langOf(st.userId);
    void say(st.to, loginUnused(st.userId, engine) ? t('login.pinnedShared', lang, { engine: engine.label }) : t('login.none', lang));
    return true; // это было ожидание ключа: ответ уже дан
  }
  if (!KEY_PATTERN.test(value) || !savePersonalKey(st.userId, engine, name, value)) return false;
  log('личный ключ сохранён:', st.userId, engine.id, name);
  // свой ключ — выбор в пользу личного режима: без него ключ не использовался бы (отметка: включил сам сотрудник)
  if (authMode(st.userId, engine) !== 'personal') setUserAuthMode(st.userId, engine.id, 'personal', { byKey: true });
  void finishLogin(st, 'ok');
  return true;
}

/**
 * Начинает вход в движок. Ссылку и код присылает сам движок (ACP elicitation или вывод CLI).
 * run/runCommand подменяются в тестах: настоящий CLI в них не запускается.
 */
export async function startLogin(st, engineId, { run = runEngineLogin, runCommand = runCommandLogin } = {}) {
  const lang = langOf(st.userId);
  const engine = ENGINES[engineId];
  // личный вход не будет использоваться движком (администратор закрепил общий режим) — говорим об этом сразу
  if (loginUnused(st.userId, engine)) return say(st.to, t('login.pinnedShared', lang, { engine: engine.label }));
  if (keyOnly(engine) && !isAdmin(st.userId)) return startKeyEntry(st, engineId);
  // администратор входит в общий вход, сотрудник — в личный (в выданном ему движке)
  const spec = loginSpecFor(st.userId, engine);
  if (!spec) return say(st.to, t(engine?.loginFromBot?.admin && !isAdmin(st.userId) ? 'admin.only' : 'login.none', lang));
  const personal = !isAdmin(st.userId) && supportsPersonal(engine);
  if (personal && !canUseEngine(st.userId, engineId)) return say(st.to, t('login.none', lang));
  if (st.login) return say(st.to, t('login.busy', lang));
  const login = { engineId, agent: null, cancel: null, send: null, prompt: false, decide: null, timer: null };
  st.login = login;
  log('вход из бота:', st.userId, engineId);
  login.timer = setTimeout(() => {
    void finishLogin(st, 'timeout');
  }, LOGIN_TIMEOUT_MS);
  login.timer.unref?.();
  // личный вход идёт в каталоге сотрудника и без ключей администратора, какой бы режим ему ни задали
  const who = { userId: st.userId, admin: isAdmin(st.userId), ...(personal ? { auth: { mode: 'personal' } } : authWho(st.userId, engine)) };
  login.prompt = Boolean(spec.prompt);
  login.personal = personal;
  let handle;
  try {
    handle = spec.acp
      ? run(engine, { who, spec, onElicitation: (p) => askElicitation(st, p) })
      : runCommand(engine, {
        who,
        spec,
        onNotice: (p) => announceLogin(st, p),
        // токен перехватывается только у общего входа администратора; личный вход сохраняет сам CLI
        onToken: (token) => (personal ? undefined : saveToken(st, engine, token)),
        timeoutMs: LOGIN_TIMEOUT_MS,
      });
    login.agent = handle.agent ?? null;
    login.cancel = handle.cancel ?? null;
    login.send = handle.send ?? null;
  } catch (e) {
    return finishLogin(st, 'failed', e);
  }
  handle.done.then(
    () => finishLogin(st, 'ok'),
    (e) => finishLogin(st, e?.code === 'cancelled' ? 'cancelled' : e?.code === 'timeout' ? 'timeout' : 'failed', e),
  );
  return null;
}

/** Ссылка и код в сообщении: в ACP-режиме с кнопкой «Я вошёл», в режиме команды — только «Открыть» и «Отменить». */
function showLoginLink(st, p, { confirm }) {
  const lang = langOf(st.userId);
  const url = String(p?.url ?? '');
  const code = p?.code ?? loginCode(p?.message);
  const text = code
    ? th(confirm ? 'login.code' : 'login.codeAuto', lang, { url, code: hCode(code) })
    : th('login.agentMessage', lang, { url, message: String(p?.message ?? '') });
  const buttons = [];
  if (url) buttons.push([{ text: t('login.openBtn', lang), url }]);
  buttons.push([
    ...(confirm ? [{ text: t('login.doneBtn', lang), callback_data: 'lg:y' }] : []),
    { text: t('login.cancelBtn', lang), callback_data: 'lg:c' },
  ]);
  return say(st.to, text, { ...HTML, reply_markup: { inline_keyboard: buttons } });
}

/** Ссылка и код от агента в ACP-режиме: показываем и ждём кнопку пользователя. */
function askElicitation(st, p) {
  const login = st.login;
  if (!login) return Promise.resolve({ action: 'cancel' });
  showLoginLink(st, p, { confirm: true }).catch(() => {});
  return new Promise((resolve) => {
    login.decide = resolve;
  });
}

/** Ссылка и код из вывода CLI: подтверждать нечего, вход завершится сам. */
function announceLogin(st, p) {
  if (!st.login) return;
  showLoginLink(st, p, { confirm: false }).catch(() => {});
  if (st.login.prompt) {
    const lang = langOf(st.userId);
    say(st.to, t('login.paste', lang), { reply_markup: { inline_keyboard: [[{ text: t('login.cancelBtn', lang), callback_data: 'lg:c' }]] } }).catch(() => {});
  }
}

/** Токен из вывода CLI (Claude): сразу применяем и сохраняем в .env, в чат он не попадает. */
function saveToken(st, engine, token) {
  const key = engine.loginFromBot?.tokenEnv;
  if (!key || !token) return;
  process.env[key] = token;
  try {
    applySetting(key, token);
    log('вход из бота: токен сохранён в .env', st.userId, engine.id);
  } catch (e) {
    log('вход из бота: не удалось сохранить токен в .env', st.userId, e.message);
  }
}

/**
 * Код или финальный URL после входа в браузере (Antigravity, Claude): передаём процессу и удаляем сообщение.
 * Возвращает true, если сообщение относилось ко входу.
 */
export async function onLoginInput(st, text, { messageId } = {}) {
  const login = st.login;
  if (!login?.prompt || !login.send) return false;
  const lang = langOf(st.userId);
  if (messageId) tg('deleteMessage', { chat_id: st.chatId, message_id: messageId }).catch(() => {});
  const value = String(text ?? '').trim();
  // личный ключ: результат («вход выполнен») сообщит finishLogin; не ключ — просим прислать ещё раз
  if (login.keyEntry) {
    if (!login.send(value)) await say(st.to, t('login.keyBad', lang));
    return true;
  }
  if (!value || /\s/.test(value) || value.length < 10) {
    await say(st.to, t('login.pasteBad', lang));
    return true;
  }
  const sent = login.send(value);
  await say(st.to, sent ? t('login.confirm', lang) : t('login.stale', lang));
  return true;
}

/**
 * Сотрудник вошёл в свою учётную запись: его сессии в движке перезапускаются с новым входом, а список его моделей
 * запрашивается в фоне (набор моделей зависит от его подписки).
 */
function afterPersonalLogin(userId, engine) {
  if (!engine) return;
  applyAuthChange(userId, engine.id);
  dropPersonalCatalog(engine.id, userId);
  if (!isPersonal(userId, engine)) return; // режим «общий»: личный каталог не нужен
  probeCatalog(engine, 120_000, { userId }).catch((e) => log(`${engine.label}: личный список моделей не получен — ${e.message} | пользователь`, userId));
}

/** Завершает вход (успех, отмена, тайм-аут, ошибка) и сообщает об этом один раз. */
function finishLogin(st, reason, error = null) {
  const login = st.login;
  if (!login) return null;
  st.login = null;
  if (login.timer) clearTimeout(login.timer);
  // ожидающий ответа агент получает отказ, а не висит до убийства процесса
  const decision = reason === 'ok' ? { action: 'accept' } : { action: 'cancel' };
  login.decide?.(decision);
  login.decide = null;
  try {
    login.cancel?.();
    login.agent?.close();
  } catch {
    /* процесс мог завершиться сам */
  }
  const lang = langOf(st.userId);
  const engine = ENGINES[login.engineId]?.label ?? login.engineId;
  const tokenSaved = reason === 'ok' && !login.personal && ENGINES[login.engineId]?.loginFromBot?.capture === 'token' ? `\n${t('login.tokenSaved', lang)}` : '';
  if (reason === 'ok' && login.personal) afterPersonalLogin(st.userId, ENGINES[login.engineId]);
  const text = reason === 'ok'
    ? t('login.ok', lang, { engine }) + tokenSaved
    : reason === 'cancelled'
      ? t('login.cancelled', lang)
      : reason === 'timeout'
        ? t('login.timeout', lang)
        : t('login.failed', lang, { error: errText(error, lang) });
  return say(st.to, text);
}

/** Кнопки /login: lg:<движок> — начать, lg:y — «я вошёл» (ACP), lg:c — отменить. */
export async function onLoginCallback(st, cb) {
  const lang = langOf(st.userId);
  const arg = String(cb.data ?? '').slice('lg:'.length);
  await tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
  if (arg === 'y') {
    const decide = st.login?.decide;
    if (!decide) return say(st.to, t('login.stale', lang));
    st.login.decide = null;
    decide({ action: 'accept' });
    return say(st.to, t('login.confirm', lang));
  }
  if (arg === 'c') return finishLogin(st, 'cancelled');
  if (arg.startsWith('o:')) return startLogout(st, arg.slice(2));
  if (arg.startsWith('k:')) {
    const [engineId, name] = arg.slice(2).split(':');
    return startKeyEntry(st, engineId, name);
  }
  return startLogin(st, arg);
}
