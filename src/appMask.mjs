// Маска команд пользователя приложения: какие команды ему доступны сейчас (зависит от политики приложения и выданного).
// Разработчикам и администратору разрешено всё. Сами правила — в app/policy.mjs, здесь только данные пользователя.
import { userEngines } from './access.mjs';
import { appConfig, readHelp, readWelcome } from './app/config.mjs';
import { appCaps, appCommandAllowed } from './app/policy.mjs';
import { isAppUser } from './ctx.mjs';
import { quickPromptRichRows } from './quickPromptsView.mjs';
import { secretMasker } from './secretMask.mjs';

/** Что показывать в ответе: ход работы, токены и стоимость, модель. У разработчика и администратора — всё. */
const SHOW_ALL = Object.freeze({ showSteps: true, showTokens: true, showModel: true });
/** Пользователь приложения без готового конфига: технические детали скрыты. */
const SHOW_MIN = Object.freeze({ showSteps: true, showTokens: false, showModel: false });

/** Настройки отображения ответа пользователя (ui из app.json у пользователя приложения). */
export const uiOf = (/** @type {number} */ userId) => (isAppUser(userId) ? (appConfig()?.ui ?? SHOW_MIN) : SHOW_ALL);

/**
 * Экран /start пользователя приложения: название, приветствие из файла и показ модели. Не пользователь приложения — null.
 * Пока конфиг не готов, название — общее, приветствие по умолчанию.
 */
export const appStartOf = (/** @type {number} */ userId, lang = 'en') => {
  if (!isAppUser(userId)) return null;
  const c = appConfig();
  return { name: c?.name ?? '—', welcome: readWelcome(c?.welcome ?? null), showModel: Boolean(c?.ui.showModel), quick: quickPromptRichRows(userId, lang) };
};

/**
 * Справка пользователя приложения: null — пользователь не приложения или help в app.json не задан (обычный /help);
 * {text: null} — help задан, но файл не прочитан; {text} — текст файла с маскированием секретов приложения.
 */
export const appHelpOf = (/** @type {number} */ userId) => {
  if (!isAppUser(userId)) return null;
  const rel = appConfig()?.help ?? null;
  if (!rel) return null;
  const raw = readHelp(rel);
  if (!raw) return { text: null };
  const masker = secretMasker(userId);
  return { text: masker ? masker.mask(raw) : raw };
};

/** Возможности интерфейса пользователя приложения: выбор движка и модели, личный вход, расписание. */
export const appCapsOf = (/** @type {number} */ userId) =>
  appCaps(appConfig(), userEngines(userId).map((e) => e.id), { scheduleOpen: true });

/** Предикат разрешённых команд пользователя: вычисляет возможности один раз на экран или меню. */
export function commandAllowOf(/** @type {number} */ userId) {
  if (!isAppUser(userId)) return () => true;
  const caps = appCapsOf(userId);
  return (/** @type {string} */ name) => appCommandAllowed(name, caps);
}

/** Разрешена ли команда пользователю. Не пользователю приложения — всегда да. */
export const commandAllowed = (/** @type {number} */ userId, /** @type {string} */ name) => !isAppUser(userId) || appCommandAllowed(name, appCapsOf(userId));
