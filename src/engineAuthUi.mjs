// Экраны администратора «Вход в движки»: как сотрудники входят в движки — каждый под своей учётной записью (личный вход)
// или через вход и ключи администратора (общий). Настройка движка по умолчанию (adm:ed) и режим сотрудника (adm:ea).
// Логика режимов — engineAuth.mjs. Общий вход по подписке (Claude Pro/Max, ChatGPT, Copilot) условия провайдеров запрещают
// передавать другим людям: администратор может его выдать, но бот предупреждает.
import { dropPersonalCatalog, grantedEngines } from './access.mjs';
import { ADMIN_ID, db, langOf, log, say, who } from './ctx.mjs';
import { authDefault, authMode, personalStatus, setAuthDefault, setUserAuthMode, sharedAuthKind, supportsPersonal, userAuthOverride } from './engineAuth.mjs';
import { ENGINES } from './engines.mjs';
import { t } from './i18n.mjs';
import { applyAuthChange } from './state.mjs';

/** Порядок переключения у сотрудника: по настройке движка → личный → общий → по настройке движка. */
const USER_CYCLE = [null, 'personal', 'shared'];

/** Движки с личным входом, выданные сотруднику (ему доступны). */
const personalEngines = (userId) => grantedEngines(userId).map((id) => ENGINES[id]).filter(supportsPersonal);

/** Режим словами: «личный», «общий (ключ API)», «общий (⚠️ подписка)». */
function modeLabel(engine, mode, lang) {
  if (mode === 'personal') return t('auth.mode.personal', lang);
  const kind = sharedAuthKind(engine);
  return `${t('auth.mode.shared', lang)}${kind ? ` (${kind === 'subscription' ? '⚠️ ' : ''}${t(`auth.kind.${kind}`, lang)})` : ''}`;
}

/** Состояние личного входа сотрудника (вход выполнен или задан личный ключ): «✅ вошёл» / «⚠️ не вошёл». */
const loginState = (userId, engine, lang) => (personalStatus(userId, engine) === 'unknown' ? t('auth.state.out', lang) : t('auth.state.in', lang));

/** Предупреждения об общем входе по подписке: по условиям провайдеров её нельзя передавать другим людям. */
const subscriptionWarnings = (engines, lang) => engines.map((engine) => `\n⚠️ ${t('adm.authWarnSub', lang, { engine: engine.label })}`).join('');

/** Строка карточки сотрудника: режим входа в каждом его движке с личным входом (пусто — таких движков нет). */
export function authLines(u, lang) {
  if (u.user_id === ADMIN_ID) return '';
  const engines = personalEngines(u.user_id);
  if (!engines.length) return '';
  const items = engines.map((engine) => {
    const mode = authMode(u.user_id, engine);
    const dflt = userAuthOverride(u.user_id, engine.id) ? '' : ` ${t('adm.authDefaultSfx', lang)}`;
    return `${engine.short} — ${modeLabel(engine, mode, lang)}${mode === 'personal' ? ` ${loginState(u.user_id, engine, lang)}` : ''}${dflt}`;
  });
  const risky = engines.filter((engine) => authMode(u.user_id, engine) === 'shared' && sharedAuthKind(engine) === 'subscription');
  return `\n${t('adm.authLine', lang, { v: items.join('; ') })}${subscriptionWarnings(risky, lang)}`;
}

/** Кнопка в карточке сотрудника (есть движки с личным входом). */
export const authButtons = (u, lang) => (personalEngines(u.user_id).length && u.user_id !== ADMIN_ID ? [[{ text: t('adm.authBtn', lang), callback_data: `adm:ea:${u.user_id}` }]] : []);

const userMenuView = (u, lang) => {
  const id = u.user_id;
  const engines = personalEngines(id);
  const rows = engines.map((engine) => {
    const mode = authMode(id, engine);
    const dflt = userAuthOverride(id, engine.id) ? '' : ` ${t('adm.authDefaultSfx', lang)}`;
    return [{ text: `${engine.short}: ${modeLabel(engine, mode, lang)}${dflt}`, callback_data: `adm:ea:${id}:${engine.id}` }];
  });
  rows.push([{ text: t('btn.back', lang), callback_data: `adm:u:${id}` }]);
  const risky = engines.filter((engine) => authMode(id, engine) === 'shared' && sharedAuthKind(engine) === 'subscription');
  return { text: `${t('adm.authMenu', lang, { name: who(u) })}${subscriptionWarnings(risky, lang)}`, markup: { inline_keyboard: rows } };
};

/** Сообщение сотруднику о смене режима входа в движке; его сессии в движке уже закрыты. */
const notifyUser = (userId, engine) => {
  const ul = langOf(userId);
  const mode = authMode(userId, engine);
  return say(userId, t('access.authChanged', ul, { engine: engine.label, mode: modeLabel(engine, mode, ul), hint: mode === 'personal' ? t('access.authChangedLogin', ul) : '' }));
};

/** adm:ea:<id>[:<движок>] — режимы входа сотрудника; с движком — переключает его на следующий режим. */
export async function userAuthAction(ctx) {
  const { al, id, b, ack, edit, user } = ctx;
  if (b !== undefined && b !== '') {
    const engine = ENGINES[b];
    if (!engine || !supportsPersonal(engine) || !grantedEngines(id).includes(b)) return ack();
    const next = USER_CYCLE[(USER_CYCLE.indexOf(userAuthOverride(id, b)) + 1) % USER_CYCLE.length];
    const before = authMode(id, engine);
    setUserAuthMode(id, b, next);
    log('вход в движок: режим сотрудника', id, b, next ?? 'по настройке движка', '| итог', authMode(id, engine), '| администратор', ADMIN_ID);
    if (authMode(id, engine) !== before) {
      applyAuthChange(id, b);
      dropPersonalCatalog(b, id); // подписка сотрудника могла смениться — личный список моделей запросится заново
      await notifyUser(id, engine);
    }
    await ack(t('adm.authSaved', al));
  } else await ack();
  return edit(userMenuView(db.getUser(id) ?? user, al));
}

/** Экран «Вход в движки по умолчанию»: по движку — личный или общий; у сотрудника своя настройка важнее. */
function defaultsView(lang) {
  const engines = Object.values(ENGINES).filter(supportsPersonal);
  const lines = engines.map((engine) => `• ${engine.label}: ${modeLabel(engine, authDefault(engine.id), lang)}`);
  const risky = engines.filter((engine) => authDefault(engine.id) === 'shared' && sharedAuthKind(engine) === 'subscription');
  const rows = engines.map((engine) => [{ text: `${engine.short}: ${modeLabel(engine, authDefault(engine.id), lang)}`, callback_data: `adm:ed:${engine.id}` }]);
  rows.push([{ text: t('adm.toList', lang), callback_data: 'adm:list' }]);
  return { text: `${t('adm.authDefaults', lang, { list: lines.join('\n') })}${subscriptionWarnings(risky, lang)}`, markup: { inline_keyboard: rows } };
}

/** Кнопка экрана по умолчанию под списком сотрудников. */
export const authDefaultsButton = (lang) => [{ text: t('adm.authDefaultsBtn', lang), callback_data: 'adm:ed' }];

/** adm:ed[:<движок>] — настройка движка по умолчанию; с движком — переключает личный ↔ общий. */
export async function defaultAuthAction(ctx) {
  const { al, a: engineId, ack, edit } = ctx;
  if (engineId) {
    const engine = ENGINES[engineId];
    if (!engine || !supportsPersonal(engine)) return ack();
    const before = authDefault(engineId);
    const next = before === 'personal' ? 'shared' : 'personal';
    setAuthDefault(engineId, next);
    log('вход в движок: настройка движка по умолчанию', engineId, next, '| администратор', ADMIN_ID);
    // у сотрудников без своей настройки итоговый режим сменился: их сессии в движке закрываются, они получают уведомление
    for (const u of db.listUsers()) {
      if (u.status !== 'active' || u.user_id === ADMIN_ID || userAuthOverride(u.user_id, engineId) || !grantedEngines(u.user_id).includes(engineId)) continue;
      applyAuthChange(u.user_id, engineId);
      dropPersonalCatalog(engineId, u.user_id);
      await notifyUser(u.user_id, engine);
    }
    await ack(t('adm.authSaved', al));
  } else await ack();
  return edit(defaultsView(al));
}
