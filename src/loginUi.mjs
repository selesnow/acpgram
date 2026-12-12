// Команда /login: вход в движок из бота двумя способами — по ACP elicitation (Codex) и командой CLI (Grok, Copilot).
// Никаких секретов: одноразовый код приходит от самого CLI; в ACP-режиме вход подтверждает кнопка «Я вошёл»,
// в режиме команды CLI завершается сам, а бот видит успех по коду возврата 0.
import { langOf, log, say } from './ctx.mjs';
import { loginCode, loginEngineList, runCommandLogin, runEngineLogin } from './engineLogin.mjs';
import { ENGINES, isAvailable } from './engines.mjs';
import { errText, t } from './i18n.mjs';
import { applySetting } from './settingsStore.mjs';
import { isAdmin } from './state.mjs';
import { tg } from './telegram.mjs';
import { hCode, th } from './ui.mjs';

const HTML = { parse_mode: 'HTML' };

/** Сколько ждёт вход, прежде чем отменить его (пользователь мог просто закрыть чат). */
export const LOGIN_TIMEOUT_MS = 10 * 60_000;

/** Движки, доступные для входа из бота этому пользователю: общий вход (admin) — только администратору. */
const availableLoginEngines = (userId) =>
  loginEngineList(ENGINES).filter((engine) => isAvailable(engine.id) && (isAdmin(userId) || !engine.loginFromBot.admin));

/** Меню /login: кнопки движков, в которые можно войти из бота. */
export async function handleLogin(st) {
  const lang = langOf(st.userId);
  const list = availableLoginEngines(st.userId);
  if (!list.length) return say(st.to, t('login.none', lang));
  if (st.login) return say(st.to, t('login.busy', lang));
  const text = th('login.menu', lang, { list: list.map((engine) => engine.label).join(', ') });
  return say(st.to, text, { ...HTML, reply_markup: { inline_keyboard: list.map((engine) => [{ text: `🔑 ${engine.label}`, callback_data: `lg:${engine.id}` }]) } });
}

/**
 * Начинает вход в движок. Ссылку и код присылает сам движок (ACP elicitation или вывод CLI).
 * run/runCommand подменяются в тестах: настоящий CLI в них не запускается.
 */
export async function startLogin(st, engineId, { run = runEngineLogin, runCommand = runCommandLogin } = {}) {
  const lang = langOf(st.userId);
  const engine = ENGINES[engineId];
  if (!engine?.loginFromBot) return say(st.to, t('login.none', lang));
  if (engine.loginFromBot.admin && !isAdmin(st.userId)) return say(st.to, t('admin.only', lang));
  if (st.login) return say(st.to, t('login.busy', lang));
  const login = { engineId, agent: null, cancel: null, send: null, prompt: false, decide: null, timer: null };
  st.login = login;
  log('вход из бота:', st.userId, engineId);
  login.timer = setTimeout(() => {
    void finishLogin(st, 'timeout');
  }, LOGIN_TIMEOUT_MS);
  login.timer.unref?.();
  const who = { userId: st.userId, admin: isAdmin(st.userId) };
  login.prompt = Boolean(engine.loginFromBot.prompt);
  let handle;
  try {
    handle = engine.loginFromBot.acp
      ? run(engine, { who, onElicitation: (p) => askElicitation(st, p) })
      : runCommand(engine, {
        who,
        onNotice: (p) => announceLogin(st, p),
        onToken: (token) => saveToken(st, engine, token),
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
  if (!value || /\s/.test(value) || value.length < 10) {
    await say(st.to, t('login.pasteBad', lang));
    return true;
  }
  const sent = login.send(value);
  await say(st.to, sent ? t('login.confirm', lang) : t('login.stale', lang));
  return true;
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
  const tokenSaved = reason === 'ok' && ENGINES[login.engineId]?.loginFromBot?.capture === 'token' ? `\n${t('login.tokenSaved', lang)}` : '';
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
  return startLogin(st, arg);
}
