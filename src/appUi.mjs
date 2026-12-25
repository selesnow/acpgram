// Раздел «Приложение» в /settings (только администратор): режим приложения, папка, состояние конфига, перечитывание
// и отключение. Изменения применяются сразу, без перезапуска бота: путь пишется в .env и в process.env, а режим
// приложения переинициализируется на месте.
// Кнопки (внутри cfg:): cfg:a — экран; cfg:ar — перечитать конфиг; cfg:ap — ввести папку; cfg:ad — отключить (подтверждение);
// cfg:ady — подтверждение отключения.
import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { appConfig, appStatus, initApp, reloadApp } from './app/config.mjs';
import { ensureEnginesChecked } from './access.mjs';
import { saveAppEngines } from './appEngines.mjs';
import { reloadSecrets } from './secretMask.mjs';
import { errorLine } from './app/errorText.mjs';
import { guardStatus } from './appGuard.mjs';
import { refreshUserMenu } from './botRouting.mjs';
import { db, langOf, log, say } from './ctx.mjs';
import { ENGINES, isAvailable, isEngineChecked } from './engines.mjs';
import { t } from './i18n.mjs';
import { isWithin } from './projects.mjs';
import { BOT_PATHS } from './userRoots.mjs';
import { setEnvKey } from './settingsStore.mjs';
import { applyRootChange } from './state.mjs';
import { maybeNotifyApp } from './warnings.mjs';
import { currentHardening } from './hardeningRun.mjs';
import { checkFeedbackTargets, problemLines, verifyFeedbackTargets } from './feedbackUi.mjs';
import { activeAppUsers } from './app/access.mjs';

const engineIds = () => Object.keys(ENGINES);
const appUsers = () => activeAppUsers(db.listUsers());
const back = (lang) => [{ text: t('cfg.btn.back', lang), callback_data: 'cfg:h' }];
const trunc = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

/** Движки приложения без собственной защиты записи по папкам (appWritable): вне writable их ограничивает бот и git-страж. */
export function enginesWithoutOwnGuard(config) {
  return Object.keys(config?.engines.allowed ?? {}).filter((id) => ENGINES[id] && !ENGINES[id].appWritable);
}

/**
 * Экран «Приложение».
 * @param {string} lang @param {{ok: boolean, reason?: string}|null} [guard] состояние git-стража (null — не проверялось)
 * @param {{field: string, target: string, reason: string}[]} [problems] недоступные чаты отзывов (feedback.chat / feedback.escalate)
 */
export function appView(lang, guard = null, problems = []) {
  const s = appStatus();
  const config = appConfig();
  const lines = [t('app.cfg.title', lang), ''];
  if (!s.enabled) {
    lines.push(t('app.cfg.off', lang), '', t('app.cfg.hintOff', lang));
  } else {
    lines.push(t('app.cfg.on', lang), t('app.cfg.folder', lang, { path: s.project }));
    if (s.ready && config) {
      const engines = Object.keys(config.engines.allowed).join(', ');
      lines.push(t('app.cfg.ok', lang, { name: config.name, engines, writable: config.writable.join(', ') || '—' }));
      const weak = enginesWithoutOwnGuard(config);
      if (weak.length) lines.push('', t('app.cfg.weak', lang, { list: weak.join(', ') }));
    } else {
      lines.push(t('app.cfg.bad', lang, { errors: s.errors.slice(0, 8).map((e) => `• ${trunc(errorLine(e, t, lang), 200)}`).join('\n') }), '', t('app.cfg.badHint', lang));
    }
    lines.push('', t('app.cfg.users', lang, { n: appUsers().length }));
    if (guard) lines.push(guard.ok ? t('app.cfg.guardOn', lang) : t('app.cfg.guardOff', lang, { reason: trunc(guard.reason ?? '', 200) }));
    if (problems.length) lines.push('', t('fb.problemTitle', lang), ...problemLines(problems, lang));
  }
  const rows = [];
  if (s.enabled) rows.push([{ text: t('app.cfg.btn.reload', lang), callback_data: 'cfg:ar' }]);
  if (s.enabled && s.ready) rows.push([{ text: t('app.cfg.btn.engines', lang), callback_data: 'cfg:ae' }]);
  rows.push([{ text: t(s.enabled ? 'app.cfg.btn.change' : 'app.cfg.btn.set', lang), callback_data: 'cfg:ap' }]);
  if (s.enabled) rows.push([{ text: t('app.cfg.btn.hard', lang), callback_data: 'cfg:ah' }]);
  if (s.enabled) rows.push([{ text: t('app.cfg.btn.disable', lang), callback_data: 'cfg:ad' }]);
  rows.push(back(lang));
  return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
}

/**
 * Экран «Движки приложения»: включение/выключение движков и выбор основного.
 * @param {string} lang @param {string|null} [notice]
 */
export function appEnginesView(lang, notice = null) {
  const s = appStatus();
  const config = appConfig();
  if (!s.enabled || !s.ready || !config) {
    return {
      text: [t('app.engines.title', lang), '', t('app.engines.notReady', lang)].join('\n'),
      markup: { inline_keyboard: [[{ text: t('cfg.btn.back', lang), callback_data: 'cfg:a' }]] },
    };
  }
  const allowed = config.engines.allowed;
  const lines = [
    t('app.engines.title', lang),
    '',
    t('app.engines.mode', lang, { default: config.engines.default, mode: config.engines.mode }),
    '',
    t('app.engines.hint', lang),
    '',
  ];
  for (const e of Object.values(ENGINES)) {
    const on = Object.hasOwn(allowed, e.id);
    const key = !on ? 'app.engines.item.disabled' : config.engines.default === e.id ? 'app.engines.item.default' : 'app.engines.item.enabled';
    let line = t(key, lang, { label: e.label, id: e.id });
    if (on && isEngineChecked(e.id) && !isAvailable(e.id)) line += t('app.engines.unavailable', lang);
    lines.push(line);
  }
  if (notice) lines.push('', notice);
  const rows = [];
  for (const e of Object.values(ENGINES)) {
    const on = Object.hasOwn(allowed, e.id);
    const row = [{ text: `${on ? '✅' : '⬜'} ${e.label}`, callback_data: `cfg:aet:${e.id}` }];
    if (on && config.engines.default !== e.id) row.push({ text: t('app.engines.btn.default', lang), callback_data: `cfg:aed:${e.id}` });
    rows.push(row);
  }
  rows.push([{ text: t('cfg.btn.back', lang), callback_data: 'cfg:a' }]);
  return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
}

/** Текст ошибки изменения движков для экрана. */
function appEngineErrorText(res, lang) {
  if (Array.isArray(res.errors) && res.errors.length) return res.errors.slice(0, 6).map((e) => errorLine(e, t, lang)).join('\n');
  if (res.code === 'writeFailed') return t('app.engines.err.writeFailed', lang, { msg: res.message ?? '' });
  if (res.code === 'failed') return t('app.engines.err.failed', lang, { msg: res.message ?? '' });
  return t(`app.engines.err.${res.code}`, lang, res.vars ?? {});
}

/** Включение/выключение движка или смена основного: запись, перечитывание конфига и проверка новых движков. */
async function changeAppEngine({ ack, edit }, action, id, lang) {
  await ack();
  const s = appStatus();
  const config = appConfig();
  if (!s.enabled || !s.ready || !config || !Object.hasOwn(ENGINES, id)) return edit(appEnginesView(lang, t('app.engines.notReady', lang)));
  const change = action === 'aet'
    ? (Object.hasOwn(config.engines.allowed, id) ? { remove: id } : { add: id })
    : { setDefault: id };
  let saved;
  try {
    saved = await saveAppEngines(s.project, change, { engineIds: engineIds(), commit: true });
  } catch (e) {
    return edit(appEnginesView(lang, appEngineErrorText({ code: 'failed', message: e.message }, lang)));
  }
  if (!saved.ok) return edit(appEnginesView(lang, appEngineErrorText(saved, lang)));
  if (saved.changed) {
    reloadApp({ engineIds: engineIds() });
    reloadSecrets();
    await afterAppChange('engines');
  }
  const notices = [];
  if (saved.changed) notices.push(t('app.engines.saved', lang));
  if (saved.commit?.error) notices.push(t('app.engines.warn.commit', lang, { error: saved.commit.error }));
  return edit(appEnginesView(lang, notices.length ? notices.join('\n\n') : null));
}

/** Экран «Защита сервера»: чек-лист проверок и подсказка, как усилить. */
export function hardeningView(lang, checks = currentHardening()) {
  const lines = [t('hard.title', lang), '', ...checks.map((c) => t(c.key, lang, c.vars ?? {})), '', t('hard.howto', lang)];
  return { text: lines.join('\n'), markup: { inline_keyboard: [[{ text: t('cfg.btn.back', lang), callback_data: 'cfg:a' }]] } };
}

/** Экран с проверкой git-стража (асинхронно: запускает git). */
export async function appViewWithGuard(lang) {
  const guard = appStatus().ready ? await guardStatus({ notify: false }).catch((e) => ({ ok: false, reason: e.message })) : null;
  const problems = appStatus().ready ? await checkFeedbackTargets().catch(() => []) : [];
  return appView(lang, guard, problems);
}

/**
 * Последствия смены приложения (путь, конфиг, отключение): сессии пользователей приложения закрываются (у них могли
 * измениться движок, права, папка), меню команд обновляются, администратору — предупреждение, если доступ закрыт.
 */
export async function afterAppChange(reason) {
  const users = appUsers();
  for (const u of users) {
    applyRootChange(u.user_id); // сессии закрываются, проект пользователя — снова корень приложения (папка могла смениться)
    await refreshUserMenu(u.user_id).catch((e) => log('меню пользователя приложения:', e.message));
  }
  maybeNotifyApp();
  await verifyFeedbackTargets();
  // в режиме приложения проверяем и прогреваем движки, разрешённые новым конфигом (например, добавленные кнопкой в настройках)
  if (appStatus().ready) {
    const ids = Object.keys(appConfig()?.engines.allowed ?? {});
    await ensureEnginesChecked(ids).catch((e) => log('проверка движков приложения:', e.message));
  }
  log('режим приложения изменён:', reason, '| пользователей приложения', users.length);
}

/**
 * Проверка папки, введённой администратором: существующая папка, не внутри и не поверх данных бота.
 * @returns {{ok: true, path: string} | {ok: false, reason: 'format'|'missing'|'notDir'|'secrets'}}
 */
export function checkAppFolder(input, secrets = BOT_PATHS) {
  const raw = String(input ?? '').trim().replace(/^["']|["']$/g, '');
  if (!raw || /[\0\r\n]/.test(raw) || !isAbsolute(raw)) return { ok: false, reason: 'format' };
  const full = resolve(raw);
  if (!existsSync(full)) return { ok: false, reason: 'missing' };
  let real;
  try {
    real = realpathSync.native(full);
    if (!statSync(real).isDirectory()) return { ok: false, reason: 'notDir' };
  } catch {
    return { ok: false, reason: 'missing' };
  }
  // агент пользователя приложения увидел бы .env и базу бота: папка не может лежать внутри них или содержать их
  if (secrets.some((s) => isWithin(real, s) || isWithin(s, real))) return { ok: false, reason: 'secrets' };
  return { ok: true, path: real };
}

/** Применяет путь: в .env и process.env, режим приложения переинициализируется. */
export async function applyAppFolder(path) {
  setEnvKey('APP_PROJECT', path);
  process.env.APP_PROJECT = path;
  const status = initApp(path, { engineIds: engineIds() });
  reloadSecrets();
  await afterAppChange('folder');
  return status;
}

/** Отключает режим приложения: строка APP_PROJECT убирается из .env. Записи пользователей приложения остаются. */
export async function disableApp() {
  setEnvKey('APP_PROJECT', null);
  delete process.env.APP_PROJECT;
  initApp('', { engineIds: engineIds() });
  await afterAppChange('disabled');
}

/** Ожидание папки приложения от администратора (на уровне администратора, как ввод числа в настройках). */
const waiting = new Map();
const PATH_WAIT_MS = 10 * 60_000;

export const cancelAppInput = (userId) => waiting.delete(String(userId));
export const isWaitingAppFolder = (userId) => waiting.has(String(userId));

/** Кнопки cfg:a*, вызывается из settingsUi (только администратор). */
export async function onAppCallback(st, _cb, { ack, edit }, action, arg = null) {
  const lang = langOf(st.userId);
  if (action === 'ae') {
    await ack();
    return edit(appEnginesView(lang));
  }
  if (action === 'aet' || action === 'aed') return changeAppEngine({ ack, edit }, action, arg, lang);
  if (action === 'a') {
    await ack();
    return edit(await appViewWithGuard(lang));
  }
  if (action === 'ar') {
    if (!appStatus().enabled) return ack(t('proj.stale', lang));
    reloadApp({ engineIds: engineIds() });
    reloadSecrets(); // .env и secrets.files приложения перечитываются сразу, без ожидания кэша
    await afterAppChange('reload');
    await ack(t(appStatus().ready ? 'app.cfg.reloaded' : 'app.cfg.reloadFailed', lang));
    return edit(await appViewWithGuard(lang));
  }
  if (action === 'ah') {
    if (!appStatus().enabled) return ack(t('proj.stale', lang));
    await ack();
    return edit(hardeningView(lang));
  }
  if (action === 'ap') {
    await ack();
    waiting.set(String(st.userId), { at: Date.now() });
    return edit({ text: t('app.cfg.askFolder', lang), markup: { inline_keyboard: [[{ text: t('btn.cancel', lang), callback_data: 'cfg:a' }]] } });
  }
  if (action === 'ad') {
    if (!appStatus().enabled) return ack(t('proj.stale', lang));
    await ack();
    return edit({
      text: t('app.cfg.confirmDisable', lang, { n: appUsers().length }),
      markup: { inline_keyboard: [[{ text: t('app.cfg.btn.disableYes', lang), callback_data: 'cfg:ady' }, { text: t('btn.cancel', lang), callback_data: 'cfg:a' }]] },
    });
  }
  if (action === 'ady') {
    await ack();
    await disableApp();
    return edit(await appViewWithGuard(lang));
  }
  return ack(t('proj.stale', lang));
}

/**
 * Текст администратора, пока бот ждёт папку приложения. true — текст обработан здесь.
 * @param {{userId: number, to: any}} st @param {string} text
 */
export async function onAppFolderInput(st, text, now = Date.now()) {
  const wait = waiting.get(String(st.userId));
  if (!wait) return false;
  const lang = langOf(st.userId);
  if (now - wait.at > PATH_WAIT_MS) {
    waiting.delete(String(st.userId));
    await say(st.to, t('cfg.askExpired', lang));
    return true;
  }
  const check = checkAppFolder(text);
  if (!check.ok) {
    await say(st.to, t(`app.cfg.bad.${check.reason}`, lang), { reply_markup: { inline_keyboard: [[{ text: t('btn.cancel', lang), callback_data: 'cfg:a' }]] } });
    return true;
  }
  waiting.delete(String(st.userId));
  try {
    await applyAppFolder(check.path);
  } catch (e) {
    log('режим приложения: запись .env:', e.message, '| администратор', st.userId);
    await say(st.to, t('cfg.failed', lang, { msg: e.message }));
    return true;
  }
  const hasConfig = existsSync(join(check.path, '.acpgram', 'app.json'));
  await say(st.to, `${t(appStatus().ready ? 'app.cfg.saved' : 'app.cfg.savedBad', lang, { path: check.path })}${hasConfig ? '' : `\n\n${t('app.cfg.noConfig', lang)}`}`, {
    reply_markup: { inline_keyboard: [[{ text: t('app.cfg.btn.open', lang), callback_data: 'cfg:a' }]] },
  });
  return true;
}
