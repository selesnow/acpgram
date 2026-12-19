// Права и провайдерские ключи OpenCode: конфиг прав по уровню доступа, ключ Google и разбор каталога моделей.
// Режима ACP «без подтверждений» у OpenCode нет (build / plan), права задаются конфигом:
// бот передаёт его процессу агента в OPENCODE_CONFIG_CONTENT. Без него в build правки и команды идут без вопросов,
// а в plan запрещены только правки (bash остаётся) — поэтому конфиг передаётся всегда, на любом уровне.
// deny — инструмент вообще не доступен модели; ask — запрос разрешения кнопками в Telegram.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DATA_DIR } from '../../app.mjs';
import { nonEmptyFile } from './auth.mjs';
import { removePersonalFiles } from './personal.mjs';

const OPENCODE_PERMISSIONS = {
  read: { edit: 'deny', bash: 'deny', webfetch: 'ask' },
  normal: { edit: 'ask', bash: 'ask', webfetch: 'ask' },
  full: { edit: 'allow', bash: 'allow', webfetch: 'allow', external_directory: 'allow' },
};

/**
 * Права пользователя приложения: без вопросов. Правки — только в папках writable (правила по путям, последнее
 * совпадение побеждает), выход за папку проекта закрыт. Запросов «ask» нет: заказчик на них не отвечает.
 * @param {string[]} writable папки вида «work/» относительно проекта
 */
export function opencodeAppPermissions(writable = []) {
  const edit = writable.length ? { '*': 'deny', ...Object.fromEntries(writable.map((w) => [`${w}**`, 'allow'])) } : 'deny';
  return { edit, bash: 'allow', webfetch: 'allow', external_directory: 'deny' };
}

/** Конфиг прав OpenCode для уровня доступа (администратор — «Полный»; неизвестный уровень — «Чтение»). */
export function opencodeConfig({ admin = false, level, app = null } = {}) {
  if (app) return { permission: opencodeAppPermissions(app.writable) };
  const key = admin ? 'full' : Object.hasOwn(OPENCODE_PERMISSIONS, level ?? '') ? level : 'read';
  return { permission: OPENCODE_PERMISSIONS[key] };
}

/**
 * Ключ Google для OpenCode. Провайдера Google OpenCode находит по GEMINI_API_KEY / GOOGLE_API_KEY и показывает его модели,
 * но запросы его библиотека шлёт только с GOOGLE_GENERATIVE_AI_API_KEY — без неё «provider authentication required»
 * (проверено на 1.19.5). Если эта переменная не задана, передаём в неё имеющийся ключ.
 */
export function opencodeGoogleKey(env = process.env) {
  if (env.GOOGLE_GENERATIVE_AI_API_KEY) return {};
  const key = env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
  return key ? { GOOGLE_GENERATIVE_AI_API_KEY: key } : {};
}

/**
 * Сведения о моделях из `opencode models --verbose`: блоки «провайдер/модель» + JSON с ценой и возможностями.
 * free — нулевая цена ввода и вывода; tools — модель умеет вызывать инструменты (без этого агент работать не может:
 * так отсеиваются модели генерации картинок и музыки, у которых цена тоже 0).
 * @returns {Map<string, {free: boolean, tools: boolean}>}
 */
export function parseOpencodeModels(text) {
  const meta = new Map();
  let id = null;
  let buf = [];
  const flush = () => {
    if (!id) return;
    try {
      const j = JSON.parse(buf.join('\n'));
      const c = j.cost ?? {};
      meta.set(id, {
        free: Number(c.input) === 0 && Number(c.output) === 0 && c.input != null && c.output != null,
        tools: j.capabilities?.toolcall !== false && j.status !== 'deprecated',
      });
    } catch {
      /* блок не разобрался — о модели ничего не знаем, она остаётся без пометок */
    }
  };
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (/^[^\s{}"[\]]+\/[^\s{}"[\]]+$/.test(line)) {
      flush();
      id = line;
      buf = [];
    } else if (id) buf.push(line);
  }
  flush();
  return meta;
}

/**
 * Путь к кэшу каталога моделей OpenCode (`models.json`). Начиная с 2.x команду `opencode models --verbose`
 * убрали, но OpenCode сам держит каталог models.dev в этом файле: оттуда берём цену и возможности моделей.
 */
export function opencodeModelsPath(env = process.env) {
  const cache = env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return join(cache, 'opencode', 'models.json');
}

/**
 * Сведения о моделях из кэша OpenCode `models.json`: провайдер → модели, у каждой цена и tool_call.
 * Формат отличается от старого `models --verbose`: провайдер — ключ верхнего уровня, модели — его `.models`,
 * а возможности помечены `tool_call` (не `capabilities.toolcall`). free — нулевая цена ввода и вывода;
 * tools — модель умеет вызывать инструменты (иначе агент работать не может: так отсеиваются эмбеддинги и
 * генераторы картинок/музыки, у которых цена тоже 0).
 * @returns {Map<string, {free: boolean, tools: boolean}>} ключ — `провайдер/модель`, как в `/model`
 */
export function parseOpencodeModelsJson(text) {
  const meta = new Map();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return meta;
  }
  if (!data || typeof data !== 'object') return meta;
  for (const [provider, providerData] of Object.entries(data)) {
    const models = providerData?.models;
    if (!models || typeof models !== 'object') continue;
    for (const [key, model] of Object.entries(models)) {
      if (!model || typeof model !== 'object') continue;
      const id = typeof model.id === 'string' && model.id ? model.id : key;
      const cost = model.cost ?? {};
      meta.set(`${provider}/${id}`, {
        free: Number(cost.input) === 0 && Number(cost.output) === 0 && cost.input != null && cost.output != null,
        tools: model.tool_call !== false,
      });
    }
  }
  return meta;
}

/**
 * Ключи провайдеров для OpenCode (имена переменных — как в справочнике провайдеров OpenCode, models.dev).
 * Каждый ключ добавляет модели своего провайдера — отдельной группой в /model.
 */
export const OPENCODE_KEYS = [
  { name: 'GEMINI_API_KEY', label: 'Google Gemini' },
  { name: 'ANTHROPIC_API_KEY', label: 'Anthropic Claude' },
  { name: 'OPENAI_API_KEY', label: 'OpenAI' },
  { name: 'OPENROUTER_API_KEY', label: 'OpenRouter' },
  { name: 'GROQ_API_KEY', label: 'Groq' },
  { name: 'DEEPSEEK_API_KEY', label: 'DeepSeek' },
  { name: 'MISTRAL_API_KEY', label: 'Mistral' },
];

/** Ключи для OpenCode, которые мастер ещё не спрашивал у других движков. */
export function opencodeKeysToAsk(asked = []) {
  const askedSet = new Set(asked);
  return OPENCODE_KEYS.filter((key) => !askedSet.has(key.name));
}

/** Путь к auth.json OpenCode: входы провайдеров, полученные `opencode auth login` (в окружении их не видно). */
export function opencodeAuthPath(env = process.env) {
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'opencode', 'auth.json');
}

/** Отметка «вход из бота выполнен» (OpenCode 2.x хранит входы в своей базе, файла auth.json может не быть). */
export const opencodeLoginMarker = (base = DATA_DIR) => join(base, 'opencode', 'login.ok');

/** Есть ли сохранённый вход OpenCode: по auth.json старых версий или по отметке бота. */
export const opencodeHasLogin = (env = process.env, base = DATA_DIR) =>
  nonEmptyFile(opencodeAuthPath(env)) || existsSync(opencodeLoginMarker(base));

/**
 * Личные каталоги OpenCode сотрудника: стандартные XDG-пути внутри его домашней папки data/homes/<id>. Так вход и
 * настройки лежат там же, где их ищет агент в песочнице (HOME сотрудника), а у процесса без песочницы XDG_* указывают
 * на ту же папку.
 */
export function opencodePersonalDirs(userId, base = DATA_DIR) {
  const home = join(base, 'homes', String(userId ?? 0));
  return {
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_CACHE_HOME: join(home, '.cache'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    XDG_CONFIG_HOME: join(home, '.config'),
  };
}

/** Каталоги OpenCode пользователя: изолированный envHome (пользователь приложения) или data/homes/<id>. */
export function opencodeDirsFor(who, base = DATA_DIR) {
  const o = who && typeof who === 'object' ? who : { userId: who };
  if (o.envHome) {
    const home = String(o.envHome);
    return {
      XDG_DATA_HOME: join(home, '.local', 'share'),
      XDG_CACHE_HOME: join(home, '.cache'),
      XDG_STATE_HOME: join(home, '.local', 'state'),
      XDG_CONFIG_HOME: join(home, '.config'),
    };
  }
  return opencodePersonalDirs(o.userId, base);
}

/** Окружение процесса OpenCode сотрудника на личном входе (каталоги создаются). */
export function opencodePersonalEnv(who = {}, base = DATA_DIR) {
  const dirs = opencodeDirsFor(who, base);
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dirs;
}

/**
 * Отзыв доступа: убирает папку `opencode` во всех четырёх XDG-каталогах сотрудника (данные, настройки, кэш, состояние).
 * Соседние папки других движков в его домашней папке не трогаются.
 */
export function opencodePersonalWipe(userId, base = DATA_DIR) {
  for (const dir of Object.values(opencodeDirsFor(userId, base))) removePersonalFiles(dir, ['opencode']);
}

/** Отметка «вход из бота выполнен» у сотрудника: рядом с данными его OpenCode (выход удаляет её вместе с ними). */
export const opencodePersonalMarker = (userId, base = DATA_DIR) => join(opencodeDirsFor(userId, base).XDG_DATA_HOME, 'opencode', 'acpgram-login.ok');

/**
 * Таблицы входа в базе OpenCode 2.x (`opencode.db`): ключи и токены интеграций (`credential`) и учётные записи
 * OpenCode. `account_state` ссылается на `account`, поэтому идёт первой. Остальные таблицы (сессии) не трогаем.
 */
const OPENCODE_AUTH_TABLES = ['account_state', 'credential', 'account', 'control_account'];

/** База OpenCode в каталоге данных (XDG_DATA_HOME). */
export const opencodeDbPath = (dataHome) => join(dataHome, 'opencode', 'opencode.db');

/** Существующие таблицы входа в открытой базе OpenCode: схема может отличаться между версиями CLI. */
const authTables = (db) => {
  const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => String(row.name)));
  return OPENCODE_AUTH_TABLES.filter((name) => have.has(name));
};

/**
 * Удаляет вход из базы OpenCode сотрудника, сохраняя сессии. `opencode auth logout` без терминала требует ID записи и
 * работает через службу OpenCode, поэтому строки входа удаляются напрямую. Процессы движка закрыты до вызова.
 * @returns {number} сколько записей удалено
 */
export function opencodeClearDbAuth(dataHome) {
  const file = opencodeDbPath(dataHome);
  if (!existsSync(file)) return 0;
  const db = new DatabaseSync(file);
  try {
    let removed = 0;
    for (const name of authTables(db)) removed += Number(db.prepare(`DELETE FROM "${name}"`).run().changes);
    return removed;
  } finally {
    db.close();
  }
}

/** Есть ли вход в базе OpenCode (ключ интеграции или учётная запись). Ошибка чтения — входа не видно. */
export function opencodeDbHasAuth(dataHome) {
  const file = opencodeDbPath(dataHome);
  if (!existsSync(file)) return false;
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return authTables(db).some((name) => name !== 'account_state' && Number(db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get()?.n) > 0);
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/** Есть ли у сотрудника сохранённый вход OpenCode (auth.json, вход в opencode.db или отметка бота). */
export const opencodePersonalHasLogin = (userId, base = DATA_DIR) => {
  const dirs = opencodeDirsFor(userId, base);
  return nonEmptyFile(opencodeAuthPath(dirs)) || existsSync(opencodePersonalMarker(userId, base)) || opencodeDbHasAuth(dirs.XDG_DATA_HOME);
};

/** «Выйти» в OpenCode сотрудника: вход из opencode.db, auth.json (OpenCode 1.x) и отметка бота; сессии остаются. */
export function opencodePersonalLogout(userId, base = DATA_DIR) {
  const dataHome = opencodeDirsFor(userId, base).XDG_DATA_HOME;
  opencodeClearDbAuth(dataHome);
  for (const name of ['opencode/auth.json', 'opencode/acpgram-login.ok']) rmSync(join(dataHome, name), { force: true, maxRetries: 5, retryDelay: 100 });
}

/** Отпечаток входа для обновления каталога моделей после `/login` (время отметки; 'none' — входа не было). */
export function opencodeLoginSig(base = DATA_DIR) {
  try {
    return String(Math.trunc(statSync(opencodeLoginMarker(base)).mtimeMs));
  } catch {
    return 'none';
  }
}

/** Отпечаток имён подключённых провайдеров из auth.json OpenCode: `opencode auth login` не виден в окружении. */
export function opencodeAuthSig(env = process.env) {
  try {
    const file = opencodeAuthPath(env);
    const fd = openSync(file, 'r');
    try {
      const info = fstatSync(fd);
      const keys = Object.keys(JSON.parse(readFileSync(fd, 'utf8'))).sort();
      return createHash('sha256').update(`${info.mtimeMs}:${info.size}:${keys.join(',')}`).digest('hex').slice(0, 12);
    } finally {
      closeSync(fd);
    }
  } catch {
    return 'none';
  }
}

