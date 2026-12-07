// @ts-check
// Языки интерфейса бота и общие функции выбора языка, локалей и множественного числа.
// Все тексты, которые видит пользователь в Telegram, — в src/i18n/messages/ по доменам: у каждого ключа есть
// перевод на каждый язык (test/i18n.test.mjs это проверяет). Логи и сообщения в консоли остаются на русском.

export const LANGS = { en: 'English', ru: 'Русский', uk: 'Українська' };
export const LANG_CODES = Object.keys(LANGS);

/** Код языка («ru», «ru-RU», «UK») → допустимый код из LANGS или null. */
export function normLang(v) {
  const code = String(v ?? '').trim().toLowerCase().slice(0, 2);
  return LANG_CODES.includes(code) ? code : null;
}

/** Язык по умолчанию: DEFAULT_LANG из .env, иначе английский. */
export const DEFAULT_LANG = normLang(process.env.DEFAULT_LANG) ?? 'en';

/** Первый поддерживаемый язык из списка кандидатов (код Telegram «ru-RU», выбор пользователя и т. п.), иначе язык по умолчанию. */
export const pickLang = (...candidates) => candidates.map(normLang).find(Boolean) ?? DEFAULT_LANG;

/** Локаль для дат (toLocaleString). */
export const LOCALES = { en: 'en-US', ru: 'ru-RU', uk: 'uk-UA' };

/** Единицы с множественным числом: en — ед./мн., ru и uk — три формы (1 / 2–4 / 5+). */
const UNITS = {
  step: { en: ['step', 'steps'], ru: ['шаг', 'шага', 'шагов'], uk: ['крок', 'кроки', 'кроків'] },
  request: { en: ['request', 'requests'], ru: ['запрос', 'запроса', 'запросов'], uk: ['запит', 'запити', 'запитів'] },
};

/** Славянская форма: 1, 2–4, 5+ (с исключением для 11–14). Одинакова для русского и украинского. */
const slavicForm = (n) => {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 0;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 1;
  return 2;
};

/** «1 step», «3 steps» / «1 шаг», «2 шага», «5 шагов». */
export function plural(n, unit = 'step', lang = DEFAULT_LANG) {
  const forms = UNITS[unit][lang] ?? UNITS[unit].en;
  const idx = lang === 'en' ? (n === 1 ? 0 : 1) : slavicForm(n);
  return `${n} ${forms[idx]}`;
}

/** Выбор языка до того, как он сохранён: показываем сразу на трёх языках. */
export const LANG_PICK = 'Choose your language:\nВыберите язык:\nОберіть мову:';
