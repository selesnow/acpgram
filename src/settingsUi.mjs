// Команда /settings: настройки бота из Telegram (только администратор). Разделы, карточка настройки, ввод числа,
// перезапуск бота (сейчас или когда агенты освободятся) и отмена несохранённых изменений.
// Кнопки: cfg:h — главная; cfg:c:<раздел>; cfg:s:<KEY> — карточка; cfg:v:<KEY>:<значение>; cfg:r:<KEY> — по умолчанию;
// cfg:i:<KEY> — ввести число; cfg:x — отмена ввода; cfg:R — экран перезапуска; cfg:rn — перезапустить сейчас;
// cfg:rw — ждать свободных агентов (переключатель); cfg:rv — отменить изменения.
import { parseEnv } from 'node:util';
import { readRegistry } from './instances.mjs';
import { langOf, log, say } from './ctx.mjs';
import { t } from './i18n.mjs';
import { activeSessions } from './state.mjs';
import { isPendingExpired } from './pendingInput.mjs';
import { onUserRootInput } from './userRootsUi.mjs';
import { cancelAppInput, onAppCallback, onAppFolderInput } from './appUi.mjs';
import { CATEGORIES, SECRET_KEYS, SETTINGS, checkValue, defaultOf, settingByKey } from './settingsSchema.mjs';
import { applySetting, fileText, pendingSettings, requestRestartMarker, revertSettings, runningValue, savedValue } from './settingsStore.mjs';
import { btnText, cbCtx } from './uiActions.mjs';

/** Ожидание свободных агентов: интервал опроса и задержка, чтобы успел уйти ответ в чат до выхода процесса. */
const IDLE_CHECK_MS = 15_000;
const EXIT_DELAY_MS = 1500;

/** Функция, которая завершает бот с кодом перезапуска (её задаёт bot.mjs: остановка агентов и выход). */
let restartHandler = null;
export const setRestartHandler = (fn) => {
  restartHandler = fn;
};

/** Бот работает службой, которая поднимет его после выхода (ACPGRAM_SERVICE=1 в описании службы). */
const managedByService = () => process.env.ACPGRAM_SERVICE === '1';

let idleWaiter = null;
const stopWaiting = () => {
  if (idleWaiter) clearInterval(idleWaiter);
  idleWaiter = null;
};

/** Значение для показа: вкл/выкл, пустое перечисление — «выкл», остальное — как есть. */
function valueText(s, value, lang) {
  if (s.type === 'bool') return t(value === '1' ? 'cfg.val.on' : 'cfg.val.off', lang);
  if (s.type === 'enum' && value === '') return t('cfg.val.off', lang);
  return value;
}

const chunk = (items, size) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

/** Задан ли секрет: только факт, значение не читаем для показа. */
const secretIsSet = (key, text) => Boolean(parseEnv(text)[key] || process.env[key]);

export function homeView(lang) {
  const pending = pendingSettings();
  const lines = [t('cfg.title', lang), '', t('cfg.hint', lang), '', pending.length ? t('cfg.pending', lang, { n: pending.length }) : t('cfg.none', lang)];
  // раздел помечается «•», если в нём есть настройка, ожидающая перезапуска
  const changedCats = new Set(pending.map((s) => s.cat));
  const rows = chunk(
    CATEGORIES.map((cat) => ({ text: `${changedCats.has(cat) ? '• ' : ''}${t(`cfg.cat.${cat}`, lang)}`, callback_data: `cfg:c:${cat}` })),
    2,
  );
  // режим приложения: отдельный экран (папка, конфиг, перечитывание); применяется сразу, без перезапуска
  rows.push([{ text: t('app.cfg.title', lang), callback_data: 'cfg:a' }]);
  if (pending.length) rows.push([{ text: t('cfg.btn.restart', lang), callback_data: 'cfg:R' }, { text: t('cfg.btn.revert', lang), callback_data: 'cfg:rv' }]);
  return { text: lines.join('\n'), markup: { inline_keyboard: rows } };
}

const backRow = (target, lang) => [{ text: t('cfg.btn.back', lang), callback_data: target }];

export function categoryView(cat, lang) {
  if (cat === 'keys') {
    const text = fileText();
    const lines = SECRET_KEYS.map((key) => t('cfg.line', lang, { key, value: t(secretIsSet(key, text) ? 'cfg.keySet' : 'cfg.keyUnset', lang) }));
    return { text: [t('cfg.cat.keys', lang), '', t('cfg.keysHead', lang), '', ...lines].join('\n'), markup: { inline_keyboard: [backRow('cfg:h', lang)] } };
  }
  const items = SETTINGS.filter((s) => s.cat === cat);
  const mark = (s) => (runningValue(s) !== savedValue(s) ? '• ' : '');
  const lines = items.map((s) => {
    const value = savedValue(s);
    const isDefault = value === defaultOf(s) ? ` ${t('cfg.val.isDefault', lang)}` : '';
    return `${mark(s)}${t('cfg.line', lang, { key: s.key, value: `${valueText(s, value, lang)}${isDefault}` })}`;
  });
  const rows = items.map((s) => [{ text: btnText(`${mark(s)}${s.key} · ${valueText(s, savedValue(s), lang)}`), callback_data: `cfg:s:${s.key}` }]);
  rows.push(backRow('cfg:h', lang));
  const legend = items.some((s) => mark(s)) ? [t('cfg.changedMark', lang)] : [];
  return { text: [t(`cfg.cat.${cat}`, lang), '', t('cfg.catHint', lang), ...legend, '', ...lines].join('\n'), markup: { inline_keyboard: rows } };
}

/** Кнопка «Отмена» при вводе числа: возвращает в карточку этой настройки. */
export const cancelMarkup = (key, lang) => ({ inline_keyboard: [[{ text: t('btn.cancel', lang), callback_data: `cfg:x:${key}` }]] });

/** Вариант недоступен на этой системе (например, bubblewrap вне Linux): бот на нём не запустится. */
const unavailable = (s, choice) => Boolean(s.linuxOnly && choice && process.platform !== 'linux');

/** Сколько экземпляров AcpGram записано в реестре этой учётной записи (чужие .env не читаем); ошибка чтения — 0. */
export function instanceCount() {
  try {
    return readRegistry(undefined, () => {}).length;
  } catch {
    return 0;
  }
}

/**
 * Карточка настройки. instances — число экземпляров на сервере: у MAX_AGENTS при нескольких экземплярах
 * подсказка, что лимиты складываются (лимит действует на каждый экземпляр отдельно).
 */
export function cardView(s, lang, { instances = instanceCount() } = {}) {
  const value = savedValue(s);
  const changed = runningValue(s) !== value;
  const hint = s.key === 'MAX_AGENTS' && instances > 1 ? `\n\n${t('cfg.instancesHint', lang, { n: instances, now: value, total: instances * Number(value) })}` : '';
  const note = (s.linuxOnly && process.platform !== 'linux' ? `\n\n${t('cfg.linuxOnly', lang)}` : '') + hint;
  const text = t('cfg.card', lang, { key: s.key, desc: t(`cfg.desc.${s.key}`, lang), now: valueText(s, value, lang), def: valueText(s, defaultOf(s), lang) }) + note + (changed ? `\n\n${t('cfg.cardChanged', lang)}` : '');
  const mark = (on) => (on ? '✓ ' : '');
  let rows;
  if (s.type === 'bool') {
    rows = [[
      { text: `${mark(value === '1')}${t('cfg.btn.on', lang)}`, callback_data: `cfg:v:${s.key}:1` },
      { text: `${mark(value === '0')}${t('cfg.btn.off', lang)}`, callback_data: `cfg:v:${s.key}:0` },
    ]];
  } else if (s.type === 'enum') {
    rows = s.choices.filter((c) => !unavailable(s, c)).map((c) => [{ text: `${mark(value === c)}${c === '' ? t('cfg.val.off', lang) : c}`, callback_data: `cfg:v:${s.key}:${c}` }]);
  } else {
    rows = [
      ...chunk(s.presets.map((n) => ({ text: `${mark(value === String(n))}${n}`, callback_data: `cfg:v:${s.key}:${n}` })), 4),
      [{ text: t('cfg.btn.input', lang), callback_data: `cfg:i:${s.key}` }],
    ];
  }
  if (pendingSettings().length) rows.push([{ text: t('cfg.btn.restart', lang), callback_data: 'cfg:R' }]);
  rows.push([{ text: t('cfg.btn.default', lang), callback_data: `cfg:r:${s.key}` }]);
  rows.push(backRow(`cfg:c:${s.cat}`, lang));
  return { text, markup: { inline_keyboard: rows } };
}

export function restartView(lang) {
  const pending = pendingSettings();
  if (!pending.length) return { text: t('cfg.restart.none', lang), markup: { inline_keyboard: [backRow('cfg:h', lang)] } };
  const text = t('cfg.restart.head', lang, { keys: pending.map((s) => s.key).join(', '), n: activeSessions().length });
  const rows = idleWaiter
    ? [[{ text: t('cfg.restart.stopWait', lang), callback_data: 'cfg:rw' }]]
    : [[{ text: t('cfg.restart.now', lang), callback_data: 'cfg:rn' }], [{ text: t('cfg.restart.idle', lang), callback_data: 'cfg:rw' }]];
  rows.push([{ text: t('cfg.btn.revert', lang), callback_data: 'cfg:rv' }]);
  rows.push(backRow('cfg:h', lang));
  return { text: idleWaiter ? `${text}\n\n${t('cfg.restart.waiting', lang)}` : text, markup: { inline_keyboard: rows } };
}

/** Перезапуск: маркер с перечнем изменений, затем бот завершается, а служба поднимает его снова. */
function restartBot(st) {
  requestRestartMarker();
  log('перезапуск бота по запросу администратора |', st.userId);
  setTimeout(() => restartHandler?.(), EXIT_DELAY_MS);
}

/** /settings — главный экран настроек. */
export async function handleSettings(st) {
  const v = homeView(langOf(st.userId));
  return say(st.to, v.text, { reply_markup: v.markup });
}

/** Кнопки cfg:*. Вызываются только от администратора (проверяется в botRouting). */
export async function onSettingsCallback(st, cb) {
  const lang = langOf(st.userId);
  const { ack, edit } = cbCtx(st, cb, { label: 'settings:' });
  const [, action, arg, extra] = (cb.data || '').split(':');
  const s = settingByKey(arg);
  // любая кнопка, кроме начала ввода, отменяет ожидание числа
  if (action !== 'i') cancelSettingsInput(st.userId);
  if (action === 'a' || action === 'ar' || action === 'ap' || action === 'ad' || action === 'ady' || action === 'ah') return onAppCallback(st, cb, { ack, edit }, action);

  if (action === 'h') {
    await ack();
    return edit(homeView(lang));
  }
  if (action === 'c') {
    if (!CATEGORIES.includes(arg)) return ack(t('proj.stale', lang));
    await ack();
    return edit(categoryView(arg, lang));
  }
  if (action === 's') {
    if (!s) return ack(t('proj.stale', lang));
    await ack();
    return edit(cardView(s, lang));
  }
  if (action === 'x') {
    await ack();
    return edit(s ? cardView(s, lang) : homeView(lang));
  }
  if (action === 'R') {
    await ack();
    return edit(restartView(lang));
  }
  if (action === 'rw') {
    if (idleWaiter) {
      stopWaiting();
      await ack();
      return edit(restartView(lang));
    }
    if (!pendingSettings().length) return ack(t('cfg.restart.none', lang));
    if (!managedByService()) return ack(t('cfg.restart.notManaged', lang));
    idleWaiter = setInterval(() => {
      if (!pendingSettings().length) {
        stopWaiting();
        return;
      }
      if (activeSessions().length) return;
      stopWaiting();
      log('все агенты свободны: перезапуск бота по ожиданию администратора |', st.userId);
      requestRestartMarker();
      say(st.to, t('cfg.restart.going', lang));
      setTimeout(() => restartHandler?.(), EXIT_DELAY_MS);
    }, IDLE_CHECK_MS);
    await ack();
    return edit(restartView(lang));
  }
  if (action === 'rn') {
    if (!pendingSettings().length) return ack(t('cfg.restart.none', lang));
    if (!managedByService()) {
      await ack();
      return edit({ text: t('cfg.restart.notManaged', lang), markup: { inline_keyboard: [backRow('cfg:h', lang)] } });
    }
    stopWaiting();
    await ack();
    await edit({ text: t('cfg.restart.going', lang) });
    return restartBot(st);
  }
  if (action === 'rv') {
    stopWaiting();
    const reverted = revertSettings();
    await ack(t(reverted ? 'cfg.reverted' : 'cfg.revertNone', lang));
    return edit(homeView(lang));
  }

  if (!s) return ack(t('proj.stale', lang));
  if (action === 'v' || action === 'r') {
    const check = action === 'r' ? { ok: true, value: null } : checkValue(s, extra);
    if (!check.ok) return ack(t('cfg.badNumber', lang, { min: s.min ?? 0, max: s.max ?? 0 }));
    if (unavailable(s, check.value)) return ack(t('cfg.linuxOnly', lang));
    try {
      if (applySetting(s.key, check.value)) log('настройка изменена администратором:', s.key, '|', check.value ?? 'по умолчанию');
    } catch (e) {
      log('настройки: запись .env:', e.message, '| администратор', st.userId);
      return ack(t('cfg.failed', lang, { msg: e.message }));
    }
    await ack(t('cfg.saved', lang));
    return edit(cardView(s, lang));
  }
  if (action === 'i') {
    await ack();
    startSettingsInput(st.userId, s.key);
    return edit({
      text: t('cfg.askValue', lang, { key: s.key, min: s.min, max: s.max }),
      markup: cancelMarkup(s.key, lang),
    });
  }
  return ack(t('proj.stale', lang));
}

/** Ожидание числа — на уровне администратора, а не диалога: ответ принимается из любой темы или из General. */
const waiting = new Map();

export function startSettingsInput(userId, key, now = Date.now()) {
  waiting.set(String(userId), { kind: 'cfgValue', key, at: now });
}

export function cancelSettingsInput(userId) {
  waiting.delete(String(userId));
  cancelAppInput(userId); // команда или кнопка другого экрана снимает и ожидание папки приложения
}

/**
 * Текст администратора, пока бот ждёт число для настройки или (карточка сотрудника) название папки и путь.
 * Возвращает true, если текст обработан здесь.
 */
export async function onSettingsInput(st, text, now = Date.now()) {
  const wait = waiting.get(String(st.userId));
  if (!wait) return (await onAppFolderInput(st, text, now)) || onUserRootInput(st, text, now);
  const lang = langOf(st.userId);
  const s = settingByKey(wait.key);
  if (!s || isPendingExpired(wait, now)) {
    cancelSettingsInput(st.userId);
    await say(st.to, t('cfg.askExpired', lang));
    return true;
  }
  const check = checkValue(s, text);
  if (!check.ok) {
    startSettingsInput(st.userId, s.key, now);
    await say(st.to, t('cfg.badNumber', lang, { min: s.min, max: s.max }), { reply_markup: cancelMarkup(s.key, lang) });
    return true;
  }
  cancelSettingsInput(st.userId);
  try {
    if (applySetting(s.key, check.value)) log('настройка изменена администратором:', s.key, '|', check.value ?? 'по умолчанию');
  } catch (e) {
    log('настройки: запись .env:', e.message, '| администратор', st.userId);
    await say(st.to, t('cfg.failed', lang, { msg: e.message }));
    return true;
  }
  const rows = pendingSettings().length ? [[{ text: t('cfg.btn.restart', lang), callback_data: 'cfg:R' }]] : [];
  rows.push([{ text: t('cfg.btn.home', lang), callback_data: 'cfg:h' }]);
  await say(st.to, t('cfg.saved', lang), {
    reply_markup: { inline_keyboard: rows },
  });
  return true;
}

/**
 * Сообщение администратору после старта, если бот перезапускался из настроек (маркер из configRestart).
 * @returns {string|null}
 */
export function restartNotice(marker, lang) {
  if (!marker) return null;
  const keys = (marker.keys ?? []).join(', ') || '—';
  return t(marker.rolledBack ? 'cfg.rolledBack' : 'cfg.restarted', lang, { keys });
}
