// Команда /login: вход в движок из бота двумя способами — по ACP elicitation (Codex) и командой CLI (Grok, Copilot).
// Никаких секретов: одноразовый код приходит от самого CLI; в ACP-режиме вход подтверждает кнопка «Я вошёл»,
// в режиме команды CLI завершается сам, а бот видит успех по коду возврата 0.
import { canUseEngine, dropPersonalCatalog, probeCatalog } from './access.mjs';
import { langOf, log, say } from './ctx.mjs';
import { appEnvHomeOf, authMode, authWho, clearPersonalKeys, isPersonal, keyOnly, loginSpecFor, modeSetByKey, personalStatus, savePersonalKey, setUserAuthMode, userAuthOverride } from './engineAuth.mjs';
import { loginCode, loginEngineList, runCommandLogin, runEngineLogin } from './engineLogin.mjs';
import { ENGINES, isAvailable } from './engines.mjs';
import { errText, t } from './i18n.mjs';
import { applySetting } from './settingsStore.mjs';
import { clearPendingInput } from './pendingInput.mjs';
import { applyAuthChange, statesOf } from './state.mjs';
import { tg } from './telegram.mjs';
import { hCode, th } from './ui.mjs';
import { loginSlot } from './loginState.mjs';
import { canEnterKey, canLoginToEngine, usesPersonalSignIn, canManageSharedSignIn } from './abilities.mjs';

const HTML = { parse_mode: 'HTML' };

/** Сколько ждёт вход, прежде чем отменить его (пользователь мог просто закрыть чат). */
export const LOGIN_TIMEOUT_MS = 10 * 60_000;

/**
 * Движки, доступные для входа из бота этому пользователю: администратор входит в общий вход (loginFromBot), сотрудник —
 * в свой (personal.login) в выданных ему движках; общий вход (admin) сотруднику недоступен.
 */
const availableLoginEngines = (userId) =>
  loginEngineList(ENGINES).filter(
    (engine) => isAvailable(engine.id) && (loginSpecFor(userId, engine) || canEnterKey(userId, engine)) && canLoginToEngine(userId, engine),
  );

/**
 * Личный вход не будет использован движком: администратор закрепил за сотрудником общий вход, либо движок по умолчанию
 * общий, а личный вход режим не меняет. Второе — про Claude Code, Codex, OpenCode, Grok и Antigravity: вход в учётную
 * запись только сохраняет данные, режим остаётся общим. Свой ключ у Gemini, Qwen и Copilot режим меняет, поэтому у них
 * проверяется лишь явная настройка администратора.
 */
const loginUnused = (userId, engine) => {
  if (!usesPersonalSignIn(userId, engine)) return false;
  if (userAuthOverride(userId, engine.id) === 'shared') return true;
  return !keyOnly(engine) && !isPersonal(userId, engine);
};

/**
 * Символы ключа API или токена: одна «строка» без пробелов. Ссылки, пути и обычный текст (`:`, `/`, пробелы) ключом
 * не считаются: такое сообщение снимает ожидание ключа и обрабатывается как обычное, а не сохраняется как ключ.
 */
const KEY_CHARS = /^[A-Za-z0-9._~+=-]{10,400}$/;

/** Начало ключа совпадает с известным (personal.keys[].prefix) или движок префиксов не объявил. */
const keyPrefixOk = (key, value) => !key?.prefix || key.prefix.some((prefix) => value.startsWith(prefix));

/**
 * Движки, из которых сотрудник может выйти: личный вход или ключ сохранены (админу выходить из общего входа нечем).
 * Доступность CLI не проверяется: даже если движок пропал с сервера, сотрудник должен суметь стереть свой ключ.
 */
const logoutEngines = (userId) =>
  loginEngineList(ENGINES).filter((engine) => usesPersonalSignIn(userId, engine) && personalStatus(userId, engine) !== 'unknown');

let loginSeq = 0;
/** Короткий id входа: кнопки и обработчики старого входа не трогают следующий. */
const newLoginId = () => (++loginSeq).toString(36);

/** Вход у сотрудника идёт в любой из его тем: один вход за раз (два CLI писали бы в один личный каталог). */
const loginBusy = (st) => statesOf(st.userId).some((s) => loginSlot.get(s));

/** «Вход уже идёт» — с кнопкой отмены того входа, где бы он ни шёл. */
function sayBusy(st) {
  const lang = langOf(st.userId);
  const current = statesOf(st.userId).find((s) => loginSlot.get(s));
  const id = current ? loginSlot.get(current).id : null;
  return say(st.to, t('login.busy', lang), id ? { reply_markup: { inline_keyboard: [[{ text: t('login.cancelBtn', lang), callback_data: `lg:c:${id}` }]] } } : {});
}

/** Кнопка «Отменить» конкретного входа. */
const cancelRow = (lang, login) => [{ text: t('login.cancelBtn', lang), callback_data: `lg:c:${login.id}` }];

/** Меню /login: кнопки движков, в которые можно войти из бота, и кнопки выхода из личных учётных записей. */
export async function handleLogin(st) {
  const lang = langOf(st.userId);
  const list = availableLoginEngines(st.userId);
  const outs = logoutEngines(st.userId);
  if (!list.length && !outs.length) return say(st.to, t('login.none', lang));
  if (loginBusy(st)) return sayBusy(st);
  // движки, закреплённые администратором на общем входе, во входе не предлагаются: он всё равно не примется
  const open = list.filter((engine) => !loginUnused(st.userId, engine));
  const rows = open.map((engine) => [{ text: `🔑 ${engine.label}`, callback_data: `lg:${engine.id}` }]);
  for (const engine of outs) rows.push([{ text: t('login.outBtn', lang, { engine: engine.label }), callback_data: `lg:o:${engine.id}` }]);
  const markup = { inline_keyboard: rows };
  if (!open.length) {
    // входить некуда: объясняем причину, а кнопки выхода (если личный вход уже был) остаются
    const text = list.length ? list.map((engine) => t('login.pinnedShared', lang, { engine: engine.label })).join('\n\n') : t('login.outOnly', lang);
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
  if (!usesPersonalSignIn(st.userId, engine)) return say(st.to, t('login.none', lang));
  if (loginBusy(st)) return sayBusy(st);
  // процессы в этом движке закрываем до удаления данных входа: работающий CLI иначе успел бы записать токен обратно
  applyAuthChange(st.userId, engineId, { sync: true });
  try {
    const envHome = appEnvHomeOf(st.userId);
    engine.personal.logout({ userId: st.userId, ...(envHome ? { envHome } : {}) });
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
  if (!isAvailable(engineId) || !canEnterKey(st.userId, engine)) return say(st.to, t('login.none', lang));
  if (loginBusy(st)) return sayBusy(st);
  // администратор закрепил за сотрудником общий вход: свой ключ его не отменяет
  if (loginUnused(st.userId, engine)) return say(st.to, t('login.pinnedShared', lang, { engine: engine.label }));
  const keys = engine.personal.keys;
  const key = name ? keys.find((k) => k.name === name) : keys.length === 1 ? keys[0] : null;
  if (name && !key) return say(st.to, t('login.none', lang));
  if (!key) {
    const rows = keys.map((k) => [{ text: `🔑 ${k.name}`, callback_data: `lg:k:${engineId}:${k.name}` }]);
    return say(st.to, t('login.keyPick', lang, { engine: engine.label }), { reply_markup: { inline_keyboard: rows } });
  }
  const login = { id: newLoginId(), engineId, agent: null, cancel: () => {}, send: null, prompt: true, decide: null, timer: null, personal: true, keyEntry: true, key };
  login.send = (value) => saveKey(st, login, engine, key, value);
  // ожидание другого ввода (git-токен, имя файла) снимается: иначе ключ ушёл бы в тот обработчик
  clearPendingInput(st);
  loginSlot.set(st, login);
  log('личный ключ: ожидание', st.userId, engineId, key.name);
  login.timer = setTimeout(() => {
    void finishLogin(st, 'timeout', null, login);
  }, LOGIN_TIMEOUT_MS);
  login.timer.unref?.();
  return say(st.to, th('login.keyAsk', lang, { engine: engine.label, name: hCode(key.name) }), {
    ...HTML,
    reply_markup: { inline_keyboard: [cancelRow(lang, login)] },
  });
}

/** Завершает ожидание ключа без сообщения «вход выполнен» (вход отменили: режим или доступ изменились). */
function cancelKeyEntry(st, login = loginSlot.get(st)) {
  if (!login || loginSlot.get(st) !== login) return;
  loginSlot.set(st, null);
  if (login.timer) clearTimeout(login.timer);
}

/**
 * Команда снимает ожидание ключа: сотрудник передумал и работает дальше, его следующие сообщения — обычные.
 * Вход в учётную запись (процесс CLI) команда не прерывает — его отменяет кнопка.
 */
export function cancelLoginWait(st) {
  if (!loginSlot.get(st)?.keyEntry) return;
  log('личный ключ: ожидание снято командой', st.userId, loginSlot.get(st).engineId);
  cancelKeyEntry(st);
}

/** Сохраняет присланный ключ; false — это не похоже на ключ (сообщение уже удалено, ожидание продолжается). */
function saveKey(st, login, engine, key, value) {
  const name = key.name;
  // пока ждали ключ, администратор мог закрепить общий вход или отозвать движок: тогда ключ не принимаем
  if (loginUnused(st.userId, engine) || !canUseEngine(st.userId, engine.id)) {
    cancelKeyEntry(st, login);
    const lang = langOf(st.userId);
    void say(st.to, loginUnused(st.userId, engine) ? t('login.pinnedShared', lang, { engine: engine.label }) : t('login.none', lang));
    return true; // это было ожидание ключа: ответ уже дан
  }
  if (!KEY_CHARS.test(value) || !keyPrefixOk(key, value) || !savePersonalKey(st.userId, engine, name, value)) return false;
  log('личный ключ сохранён:', st.userId, engine.id, name);
  // свой ключ — выбор в пользу личного режима: без него ключ не использовался бы (отметка: включил сам сотрудник)
  if (authMode(st.userId, engine) !== 'personal') setUserAuthMode(st.userId, engine.id, 'personal', { byKey: true });
  void finishLogin(st, 'ok', null, login);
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
  if (keyOnly(engine) && usesPersonalSignIn(st.userId, engine)) return startKeyEntry(st, engineId);
  // администратор входит в общий вход, сотрудник — в личный (в выданном ему движке)
  const spec = loginSpecFor(st.userId, engine);
  if (!spec) return say(st.to, t(engine?.loginFromBot?.admin && !canManageSharedSignIn(st.userId) ? 'admin.only' : 'login.none', lang));
  if (!canLoginToEngine(st.userId, engine)) return say(st.to, t('login.none', lang));
  const personal = usesPersonalSignIn(st.userId, engine);
  if (loginBusy(st)) return sayBusy(st);
  const login = { id: newLoginId(), engineId, agent: null, cancel: null, send: null, prompt: false, decide: null, timer: null };
  // ожидание другого ввода снимается: код входа не должен уйти в обработчик git-токена или имени файла
  clearPendingInput(st);
  loginSlot.set(st, login);
  log('вход из бота:', st.userId, engineId);
  login.timer = setTimeout(() => {
    void finishLogin(st, 'timeout', null, login);
  }, LOGIN_TIMEOUT_MS);
  login.timer.unref?.();
  // личный вход идёт в каталоге сотрудника и без ключей администратора, какой бы режим ему ни задали
  const authPart = personal ? { mode: 'personal' } : authWho(st.userId, engine).auth;
  const envHome = appEnvHomeOf(st.userId);
  // who.admin — роль для адаптера движка; сейчас совпадает с правом на общий вход
  const who = { userId: st.userId, admin: canManageSharedSignIn(st.userId), ...(envHome ? { envHome } : {}), auth: authPart };
  login.prompt = Boolean(spec.prompt);
  login.personal = personal;
  let handle;
  try {
    handle = spec.acp
      ? run(engine, { who, spec, onElicitation: (p) => askElicitation(st, p, login) })
      : runCommand(engine, {
        who,
        spec,
        onNotice: (p) => announceLogin(st, p, login),
        // токен перехватывается только у общего входа администратора; личный вход сохраняет сам CLI
        onToken: (token) => (personal ? undefined : saveToken(st, engine, token)),
        timeoutMs: LOGIN_TIMEOUT_MS,
      });
    login.agent = handle.agent ?? null;
    login.cancel = handle.cancel ?? null;
    login.send = handle.send ?? null;
  } catch (e) {
    return finishLogin(st, 'failed', e, login);
  }
  // завершение процесса относится только к своему входу: после отмены и нового входа оно ничего не трогает
  handle.done.then(
    () => finishLogin(st, 'ok', null, login),
    (e) => finishLogin(st, e?.code === 'cancelled' ? 'cancelled' : e?.code === 'timeout' ? 'timeout' : 'failed', e, login),
  );
  return null;
}

/** Ссылка и код в сообщении: в ACP-режиме с кнопкой «Я вошёл», в режиме команды — только «Открыть» и «Отменить». */
function showLoginLink(st, p, { confirm, login }) {
  const lang = langOf(st.userId);
  const url = String(p?.url ?? '');
  const code = p?.code ?? loginCode(p?.message);
  const text = code
    ? th(confirm ? 'login.code' : 'login.codeAuto', lang, { url, code: hCode(code) })
    : th('login.agentMessage', lang, { url, message: String(p?.message ?? '') });
  const buttons = [];
  if (url) buttons.push([{ text: t('login.openBtn', lang), url }]);
  buttons.push([
    ...(confirm ? [{ text: t('login.doneBtn', lang), callback_data: `lg:y:${login.id}` }] : []),
    ...cancelRow(lang, login),
  ]);
  return say(st.to, text, { ...HTML, reply_markup: { inline_keyboard: buttons } });
}

/** Ссылка и код от агента в ACP-режиме: показываем и ждём кнопку пользователя. */
function askElicitation(st, p, login) {
  if (!login || loginSlot.get(st) !== login) return Promise.resolve({ action: 'cancel' });
  showLoginLink(st, p, { confirm: true, login }).catch(() => {});
  return new Promise((resolve) => {
    login.decide = resolve;
  });
}

/** Ссылка и код из вывода CLI: подтверждать нечего, вход завершится сам. */
function announceLogin(st, p, login) {
  if (!login || loginSlot.get(st) !== login) return;
  showLoginLink(st, p, { confirm: false, login }).catch(() => {});
  if (login.prompt) {
    const lang = langOf(st.userId);
    say(st.to, t('login.paste', lang), { reply_markup: { inline_keyboard: [cancelRow(lang, login)] } }).catch(() => {});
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
  const login = loginSlot.get(st);
  if (!login?.prompt || !login.send) return false;
  const lang = langOf(st.userId);
  const value = String(text ?? '').trim();
  const deleteIt = () => {
    if (messageId) tg('deleteMessage', { chat_id: st.chatId, message_id: messageId }).catch(() => {});
  };
  // личный ключ: результат («вход выполнен») сообщит finishLogin
  if (login.keyEntry) {
    const engine = ENGINES[login.engineId]?.label ?? login.engineId;
    // текст, ссылка или путь — не ключ: ожидание снимается, сообщение обрабатывается как обычное (секрет в нём бот
    // всё равно заметит и удалит дальше по цепочке)
    if (!KEY_CHARS.test(value)) {
      cancelKeyEntry(st, login);
      await say(st.to, t('login.keyWaitOff', lang, { engine }));
      return false;
    }
    deleteIt();
    if (!keyPrefixOk(login.key, value)) {
      await say(st.to, t('login.keyPrefix', lang, { name: login.key.name, prefix: login.key.prefix.join(', ') }));
      return true;
    }
    if (!login.send(value)) await say(st.to, t('login.keyBad', lang));
    return true;
  }
  deleteIt();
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

/**
 * Завершает вход (успех, отмена, тайм-аут, ошибка) и сообщает об этом один раз. expected — вход, к которому относится
 * событие: позднее завершение отменённого входа не трогает начатый следом.
 */
function finishLogin(st, reason, error = null, expected = null) {
  const login = loginSlot.get(st);
  if (!login || (expected && login !== expected)) return null;
  loginSlot.set(st, null);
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

/**
 * Кнопки /login: lg:<движок> — начать, lg:y:<id> — «я вошёл» (ACP), lg:c:<id> — отменить. id привязывает кнопку
 * к своему входу: кнопка из старого сообщения не подтверждает и не отменяет начатый позже.
 */
export async function onLoginCallback(st, cb) {
  const lang = langOf(st.userId);
  const arg = String(cb.data ?? '').slice('lg:'.length);
  await tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
  if (arg === 'y' || arg.startsWith('y:')) {
    const id = arg.slice(2);
    const login = loginSlot.get(st);
    const decide = login && (!id || login.id === id) ? login.decide : null;
    if (!decide) return say(st.to, t('login.stale', lang));
    login.decide = null;
    decide({ action: 'accept' });
    return say(st.to, t('login.confirm', lang));
  }
  if (arg === 'c') return finishLogin(st, 'cancelled');
  if (arg.startsWith('c:')) {
    // вход мог идти в другой теме сотрудника (кнопка из «вход уже идёт»)
    const id = arg.slice(2);
    const owner = statesOf(st.userId).find((s) => loginSlot.get(s)?.id === id);
    if (!owner) return say(st.to, t('login.stale', lang));
    return finishLogin(owner, 'cancelled', null, loginSlot.get(owner));
  }
  if (arg.startsWith('o:')) return startLogout(st, arg.slice(2));
  if (arg.startsWith('k:')) {
    const [engineId, name] = arg.slice(2).split(':');
    return startKeyEntry(st, engineId, name);
  }
  return startLogin(st, arg);
}
