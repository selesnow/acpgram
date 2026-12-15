// Настройки бота, которые администратор меняет в Telegram (/settings). Секреты сюда не входят: их только показываем
// как «задан / не задан» (SECRET_KEYS), значения не читаем для вывода и не принимаем из чата.
import { ENGINES } from './engines.mjs';

/** Разделы экрана /settings по порядку. */
export const CATEGORIES = Object.freeze(['limits', 'access', 'engines', 'interface', 'git', 'keys']);

/**
 * type: int (min..max, presets — кнопки), bool, enum (choices). def — значение по умолчанию (как в коде и .env.example).
 * Все настройки читаются при старте бота, поэтому любое изменение требует перезапуска.
 */
export const SETTINGS = Object.freeze([
  { key: 'MAX_AGENTS', cat: 'limits', type: 'int', min: 1, max: 50, def: 3, presets: [1, 2, 3, 4, 6] },
  { key: 'MAX_AGENTS_PER_USER', cat: 'limits', type: 'int', min: 1, max: 50, def: 2, presets: [1, 2, 3, 4] },
  { key: 'ADMIN_MAX_AGENTS', cat: 'limits', type: 'int', min: 1, max: 50, def: 4, presets: [2, 4, 6, 8] },
  { key: 'IDLE_MINUTES', cat: 'limits', type: 'int', min: 1, max: 10080, def: 30, presets: [15, 30, 60, 120] },
  { key: 'AGENT_START_TIMEOUT', cat: 'limits', type: 'int', min: 10, max: 900, def: 120, presets: [60, 120, 300] },
  { key: 'TURN_IDLE_MINUTES', cat: 'limits', type: 'int', min: 0, max: 1440, def: 0, presets: [0, 15, 60] },
  { key: 'UPLOADS_QUOTA_MB', cat: 'limits', type: 'int', min: 0, max: 10000000, def: 0, presets: [0, 500, 2000] },
  { key: 'HISTORY_KEEP_DAYS', cat: 'limits', type: 'int', min: 0, max: 3650, def: 0, presets: [0, 30, 90, 365] },
  { key: 'SCHEDULE_CONCURRENCY', cat: 'limits', type: 'int', min: 1, max: 20, def: 2, presets: [1, 2, 3, 5] },
  { key: 'SCHEDULE_DAILY_MAX', cat: 'limits', type: 'int', min: 1, max: 100000, def: 200, presets: [50, 200, 1000] },
  { key: 'LOGS_KEEP', cat: 'limits', type: 'int', min: 0, max: 3650, def: 0, presets: [0, 7, 30] },
  { key: 'FILES_KEEP_DAYS', cat: 'limits', type: 'int', min: 0, max: 3650, def: 7, presets: [0, 7, 30] },
  { key: 'ADMIN_SANDBOX', cat: 'access', type: 'bool', def: false },
  { key: 'USER_WORKSPACES', cat: 'access', type: 'bool', def: false },
  { key: 'API_KEY_PROXY', cat: 'access', type: 'bool', def: false },
  { key: 'SCHEDULE_USERS', cat: 'access', type: 'enum', choices: ['off', 'admin', 'all'], def: 'off' },
  { key: 'AGENT_SANDBOX', cat: 'access', type: 'enum', choices: ['', 'bwrap'], def: '', linuxOnly: true },
  { key: 'DEFAULT_ENGINE', cat: 'engines', type: 'enum', choices: Object.keys(ENGINES), def: 'gemini' },
  { key: 'DEFAULT_LANG', cat: 'interface', type: 'enum', choices: ['en', 'ru', 'uk'], def: 'en' },
  { key: 'ANIMATED_ICONS', cat: 'interface', type: 'bool', def: true },
  { key: 'WIDGETS', cat: 'interface', type: 'bool', def: false },
  { key: 'ACPGRAM_DEBUG', cat: 'interface', type: 'bool', def: false },
  { key: 'GIT_AGENT_AUTH', cat: 'git', type: 'bool', def: true },
]);

/** Ключи и входы: в Telegram только статус «задан / не задан». */
export const SECRET_KEYS = Object.freeze([
  'TELEGRAM_BOT_TOKEN',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'DEEPSEEK_API_KEY',
  'MISTRAL_API_KEY',
  'XAI_API_KEY',
  'COPILOT_GITHUB_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'DASHSCOPE_API_KEY',
]);

export const settingByKey = (key) => SETTINGS.find((s) => s.key === key) ?? null;

/** Каноническое значение по умолчанию в виде строки .env. */
export function defaultOf(s) {
  if (s.type === 'bool') return s.def ? '1' : '0';
  return String(s.def);
}

/**
 * Значение, как его понимает бот, из строки .env (или process.env). Пусто или непонятно — значение по умолчанию.
 * Булевы: 1/true/yes/on — включено. Числа — число. Перечисления — как есть, если входят в choices.
 */
export function normalize(s, raw) {
  const text = raw == null ? '' : String(raw).trim();
  if (text === '') return defaultOf(s);
  if (s.type === 'bool') return ['1', 'true', 'yes', 'on'].includes(text.toLowerCase()) ? '1' : '0';
  if (s.type === 'int') {
    const n = Number(text);
    return Number.isInteger(n) && n >= s.min && n <= s.max ? String(n) : defaultOf(s);
  }
  return s.choices.includes(text) ? text : defaultOf(s);
}

/**
 * Проверка значения, введённого в чате (текст) или выбранного кнопкой (канонический вид).
 * @returns {{ok: true, value: string|null} | {ok: false, reason: 'number'|'choice'|'range'}}
 *   value null — убрать строку из .env (значение по умолчанию); для перечислений '' тоже означает «по умолчанию».
 */
export function checkValue(s, raw) {
  const text = String(raw ?? '').trim();
  if (s.type === 'bool') return text === '1' || text === '0' ? { ok: true, value: text } : { ok: false, reason: 'choice' };
  if (s.type === 'int') {
    if (!/^\d+$/.test(text)) return { ok: false, reason: 'number' };
    const n = Number(text);
    if (n < s.min || n > s.max) return { ok: false, reason: 'range' };
    return { ok: true, value: String(n) };
  }
  if (!s.choices.includes(text)) return { ok: false, reason: 'choice' };
  return { ok: true, value: text === '' ? null : text };
}
