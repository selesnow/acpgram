// Команда /engine: выбор движка (Gemini CLI, Claude Code, Antigravity CLI, Codex, OpenCode). Выбор запоминается для пользователя.
import { langOf, log, say } from './ctx.mjs';
import { canUseEngine, ensureEngineChecked, grantedEngines, userEngines } from './access.mjs';
import { appEnabled } from './app/config.mjs';
import { proxyEnabled, proxyUnsupportedEngineIds } from './apiKeyProxy.mjs';
import { authMode, isPersonal, needLoginKey, personalNeedsLogin, personalStatus } from './engineAuth.mjs';
import { DEFAULT_ENGINE, ENGINES, engineVersionState, isAvailable, isEngineChecked, needsLogin } from './engines.mjs';
import { t } from './i18n.mjs';
import { endAgent, engineOf, saveEngine } from './state.mjs';
import { tg } from './telegram.mjs';
import { engineMenu, hBold, hRaw, th } from './ui.mjs';
import { usesPersonalSignIn, limitedToGrantedEngines } from './abilities.mjs';

const HTML = { parse_mode: 'HTML' };

/** Движки, недоступные именно из-за режима API_KEY_PROXY (не умеют работать через прокси ключей). */
const proxyOffIds = () => (proxyEnabled() ? new Set(proxyUnsupportedEngineIds()) : null);

/**
 * Строка «🔑 Вход: …» для движка: как он будет входить (ключ, токен, сохранённый вход, облако) — по окружению и файлам,
 * без запуска CLI. Пусто, если адаптер способ входа не сообщает.
 */
export function authLine(engine, userId, lang) {
  // на личном входе показываем вход самого сотрудника, а не администратора
  const status = engine && isPersonal(userId, engine) ? personalStatus(userId, engine) : engine?.authStatus?.({ userId }) ?? null;
  if (!status) return '';
  // у сотрудника на движке с личным входом — ещё и режим (личный или общий)
  const mode = engine && usesPersonalSignIn(userId, engine) ? ` (${t(`auth.mode.${authMode(userId, engine)}`, lang)})` : '';
  return `\n\n${th('eng.auth', lang, { kind: t(`eng.auth.${status}`, lang) + mode })}`;
}

/** Движку нужен вход: на личном входе — у самого сотрудника, на общем — вход на сервере (определяется при запуске). */
const loginNeeded = (userId, engine) => (isPersonal(userId, engine) ? personalNeedsLogin(userId, engine) : needsLogin(engine.id));

/** Один пункт списка предупреждений о версии: старее требуемой, новее проверенной или не определена. */
function versionItemText(lang, engine, state) {
  const key = state.kind === 'old' ? 'engine.versionOldItem' : state.kind === 'newer' ? 'engine.versionNewerItem' : 'engine.versionUnknownItem';
  return t(key, lang, { engine: engine.label, version: state.version ?? '?', min: state.min ?? '?', tested: state.tested ?? '?' });
}

/** Поиск движка по id или названию: «claude», «Claude Code», «agy», «antigravity», «codex», «opencode». */
const findEngine = (q) => {
  const s = q.trim().toLowerCase();
  return Object.values(ENGINES).find((e) => [e.id, e.short.toLowerCase(), e.label.toLowerCase()].includes(s)) ?? null;
};

/**
 * Переключает движок пользователя. Текущая сессия закрывается: процесс агента работает в одном движке.
 * @returns {string} текст ответа пользователю (HTML)
 */
async function switchEngine(st, id) {
  const lang = langOf(st.userId);
  const e = ENGINES[id];
  if (!e) return th('eng.unknown', lang);
  const engine = hBold(e.label);
  // В режиме приложения на старте проверяются только разрешённые движки: выбранный админом движок вне списка проверяем лениво
  if (appEnabled() && !isEngineChecked(id)) await ensureEngineChecked(id).catch((err) => log(`⚠️ ${e.label}: ленивая проверка не удалась — ${err.message}`));
  if (!isAvailable(id)) {
    const proxyOff = proxyOffIds();
    if (proxyOff?.has(id)) return th('eng.proxyUnavailable', lang, { engine });
    const vs = engineVersionState(id);
    if (vs?.level === 'blocked') {
      const update = vs.update ?? e.update ?? '';
      return th(update ? 'eng.versionBlocked' : 'eng.versionBlockedNoUpdate', lang, {
        engine,
        version: vs.version ?? '?',
        min: vs.min ?? '?',
        update,
      });
    }
    return th('eng.unavailable', lang, { engine });
  }
  if (!canUseEngine(st.userId, id)) return th('eng.notGranted', lang, { engine });
  if (st.busy) return th('busy.stop', lang);
  const before = engineOf(st);
  saveEngine(st, id);
  // не блокируем выбор: только предупреждаем, что движок не авторизован или работает на непроверенной версии
  const versionWarn = engineVersionState(id);
  const warns = [
    loginNeeded(st.userId, e) ? `\n\n${th(isPersonal(st.userId, e) ? needLoginKey(e, true) : 'eng.needLogin', lang, { engine: e.label })}` : '',
    versionWarn?.level === 'warn' ? `\n\n${th('engine.versionWarn', lang, { list: versionItemText(lang, e, versionWarn) })}` : '',
  ];
  const warn = hRaw(warns.filter(Boolean).join(''));
  const note = authLine(e, st.userId, lang) + (e.chatNoteKey ? `\n\n${th(e.chatNoteKey, lang)}` : '');
  if (before.id === id) return th('eng.already', lang, { engine, warn }) + note;
  endAgent(st, 'engine');
  log('движок переключён:', st.userId, id);
  return th('eng.switched', lang, { engine, warn }) + note;
}

export async function handleEngine(st, arg) {
  const lang = langOf(st.userId);
  const q = (arg || '').trim();
  if (q) {
    const e = findEngine(q);
    return say(st.to, e ? await switchEngine(st, e.id) : th('eng.badArg', lang, { q, list: userEngines(st.userId).map((x) => x.id).join(', ') }), HTML);
  }
  const granted = grantedEngines(st.userId);
  const engines = userEngines(st.userId);
  const proxyOff = proxyOffIds();
  // причина видна всем: при API_KEY_PROXY движки без поддержки прокси отсутствуют независимо от выдачи
  const proxyUnavailable = proxyOff ? proxyUnsupportedEngineIds().map((id) => ENGINES[id].label) : [];
  const versionBlocked = [];
  const versionWarn = [];
  for (const id of granted) {
    if (proxyOff?.has(id)) continue; // причину покажет строка про API_KEY_PROXY
    const vs = engineVersionState(id);
    if (!vs) continue;
    if (vs.level === 'blocked') versionBlocked.push(versionItemText(lang, ENGINES[id], vs));
    else if (isAvailable(id)) versionWarn.push(versionItemText(lang, ENGINES[id], vs));
  }
  const v = engineMenu({
    engines,
    current: engineOf(st).id,
    defaultId: DEFAULT_ENGINE,
    needLogin: engines.filter((x) => loginNeeded(st.userId, x)).map((x) => x.id),
    // выданные пользователю, но не запустившиеся на сервере; причины по версии и прокси показываются отдельно
    unavailable: granted
      .filter((id) => !isAvailable(id) && !proxyOff?.has(id) && engineVersionState(id)?.level !== 'blocked')
      .map((id) => ENGINES[id].label),
    versionBlocked,
    versionWarn,
    proxyUnavailable,
    lang,
  });
  const more = limitedToGrantedEngines(st.userId) && granted.length < Object.keys(ENGINES).length ? `\n\n${th('engine.more', lang)}` : '';
  const current = engineOf(st);
  const note = authLine(current, st.userId, lang) + (current.chatNoteKey ? `\n\n${th(current.chatNoteKey, lang)}` : '');
  return say(st.to, v.text + more + note, { ...HTML, reply_markup: v.markup });
}

/** Кнопка eng:<id>. */
export async function onEngineCallback(st, cb) {
  const id = (cb.data || '').slice('eng:'.length);
  await tg('answerCallbackQuery', { callback_query_id: cb.id }).catch(() => {});
  const text = await switchEngine(st, id);
  return tg('editMessageText', { chat_id: cb.message?.chat?.id ?? st.chatId, message_id: cb.message?.message_id, text, ...HTML, reply_markup: { inline_keyboard: [] } }).catch(() => say(st.to, text, HTML));
}
