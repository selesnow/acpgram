// @ts-check
// Контракт адаптера движка: обязательные поля, необязательные hooks и безопасные значения по умолчанию.
// Ядро не знает id конкретных движков: всё, что относится к CLI, объявляет адаптер в src/engines/adapters.
export const ENGINE_CONTRACT_VERSION = 1;

/** Провайдеры, которых умеет прокси ключей API (apiKeyProxy.mjs). */
export const ENGINE_PROXY_PROVIDERS = Object.freeze(['google', 'anthropic', 'openai', 'openrouter']);

export const ENGINE_LEVEL_KEYS = Object.freeze(['read', 'normal', 'full']);
const MODEL_SOURCES = new Set(['models', 'config']);
const REVERSE_HANDLERS = new Set(['onQuestion', 'onPlan', 'onElicitation']);
const ENGINE_ID = /^[a-z][a-z0-9_-]*$/;
const RESERVED_IDS = new Set(['constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty']);
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// Шаблон переменной в authEnv: имя, «ПРЕФИКС*» (AWS_*) или «*СУФФИКС» (*_API_KEY); звёздочка только с одного края.
const ENV_PATTERN = /^(?:\*[A-Za-z0-9_]+|[A-Za-z_][A-Za-z0-9_]*\*?)$/;

/**
 * Проверка имени переменной по списку authEnv (без учёта регистра): точное имя, «ПРЕФИКС*» или «*СУФФИКС».
 * @param {readonly string[]|undefined} patterns
 * @returns {(name: string) => boolean}
 */
export function envMatcher(patterns) {
  const exact = new Set();
  const prefixes = [];
  const suffixes = [];
  for (const raw of patterns ?? []) {
    const p = String(raw).toUpperCase();
    if (p.startsWith('*')) suffixes.push(p.slice(1));
    else if (p.endsWith('*')) prefixes.push(p.slice(0, -1));
    else exact.add(p);
  }
  return (name) => {
    const key = String(name).toUpperCase();
    return exact.has(key) || prefixes.some((p) => key.startsWith(p)) || suffixes.some((s) => key.endsWith(s));
  };
}

const REQUIRED_STRINGS = ['id', 'label', 'short', 'envVar', 'defaultCommand', 'install'];
const OPTIONAL_STRINGS = ['installKey', 'chatNoteKey', 'authNoteKey', 'levelI18nPrefix', 'minVersion', 'testedVersion', 'skillInstallDir', 'skillHomeEnv'];
const HOOK_FUNCTIONS = [
  'launch', 'processArgs', 'processEnv', 'sessionParams', 'permanentOption', 'optionMode',
  'toolDescription', 'toolTitle', 'formatError', 'modelFilter', 'proxyProvider', 'proxyEnv', 'authStatus', 'catalogEnvSig',
  'canFallbackToLogin',
];

/** @returns {never} */
function fail(id, field, message) {
  throw new Error(`ENGINE_CONTRACT v${ENGINE_CONTRACT_VERSION}: ${id || '<без id>'} — ${field}: ${message}`);
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isFilledString = (value) => typeof value === 'string' && value.trim() !== '';

function requireString(id, spec, field) {
  if (!isFilledString(spec[field])) fail(id, field, 'ожидается непустая строка');
}

function optionalString(id, spec, field) {
  if (spec[field] !== undefined && typeof spec[field] !== 'string') fail(id, field, 'ожидается строка');
}

function stringArray(id, field, value, { allowEmpty = true } = {}) {
  if (!Array.isArray(value)) fail(id, field, 'ожидается массив строк');
  if (!allowEmpty && value.length === 0) fail(id, field, 'массив не должен быть пустым');
  for (const item of value) if (typeof item !== 'string' || item === '') fail(id, field, 'элементы — непустые строки');
}

function validateModes(id, spec) {
  if (!isObject(spec.modes)) fail(id, 'modes', 'ожидается объект { read, normal, full }');
  for (const level of ENGINE_LEVEL_KEYS) {
    if (!isFilledString(spec.modes[level])) fail(id, `modes.${level}`, 'ожидается непустая строка');
  }
  if (!isFilledString(spec.adminMode)) fail(id, 'adminMode', 'ожидается непустая строка');
}

function validateModeRank(id, spec) {
  stringArray(id, 'modeRank', spec.modeRank, { allowEmpty: false });
  const used = new Set([...Object.values(spec.modes), spec.adminMode]);
  for (const mode of used) {
    if (!spec.modeRank.includes(mode)) fail(id, 'modeRank', `нет режима «${mode}»`);
  }
  if (spec.denyPermissionsInModes !== undefined) {
    stringArray(id, 'denyPermissionsInModes', spec.denyPermissionsInModes);
    for (const mode of spec.denyPermissionsInModes) {
      if (!spec.modeRank.includes(mode)) fail(id, 'denyPermissionsInModes', `нет режима «${mode}»`);
    }
  }
}

function validateApiKeys(id, spec) {
  if (spec.apiKeys === null) return;
  if (!Array.isArray(spec.apiKeys)) fail(id, 'apiKeys', 'ожидается null или массив строк');
  for (const key of spec.apiKeys) {
    if (!isFilledString(key) || !ENV_NAME.test(key)) fail(id, 'apiKeys', 'элементы — имена переменных окружения');
  }
}

function validateRegExp(id, field, re) {
  if (!(re instanceof RegExp)) fail(id, field, 'ожидается RegExp');
  if (/[gy]/.test(re.flags)) fail(id, field, 'флаги g/y запрещены: lastIndex делает проверки нестабильными');
}

function validateHooks(id, spec) {
  for (const field of HOOK_FUNCTIONS) {
    if (spec[field] !== undefined && typeof spec[field] !== 'function') fail(id, field, 'ожидается функция');
  }
  for (const field of ['cleanText', 'toolName']) {
    if (typeof spec[field] !== 'function') fail(id, field, 'ожидается функция');
  }
  if (spec.quietStderr !== undefined) validateRegExp(id, 'quietStderr', spec.quietStderr);
  if (spec.quietStderrBlock !== undefined) {
    const block = spec.quietStderrBlock;
    if (!isObject(block)) fail(id, 'quietStderrBlock', 'ожидается { start: RegExp, end: RegExp }');
    validateRegExp(id, 'quietStderrBlock.start', block.start);
    validateRegExp(id, 'quietStderrBlock.end', block.end);
  }
}

/** Вход из бота, который движок умеет сам: способ ACP `authenticate` или команда CLI, кому доступен (admin — общий вход). */
function validateLoginFromBot(id, value) {
  if (value === undefined) return;
  if (!isObject(value)) fail(id, 'loginFromBot', 'ожидается объект { acp?, command?, env?, admin? }');
  if (value.acp !== undefined && !isFilledString(value.acp)) fail(id, 'loginFromBot.acp', 'ожидается непустая строка');
  if (value.command !== undefined && typeof value.command !== 'function') stringArray(id, 'loginFromBot.command', value.command, { allowEmpty: false });
  if (!value.acp && !value.command) fail(id, 'loginFromBot', 'нужен acp или command');
  if (value.env !== undefined && typeof value.env !== 'function') fail(id, 'loginFromBot.env', 'ожидается функция who → объект');
  if (value.admin !== undefined && typeof value.admin !== 'boolean') fail(id, 'loginFromBot.admin', 'ожидается boolean');
  if (value.prompt !== undefined && typeof value.prompt !== 'boolean') fail(id, 'loginFromBot.prompt', 'ожидается boolean');
  if (value.prompt && !value.command) fail(id, 'loginFromBot.prompt', 'ввод кода возможен только с command');
  if (value.marker !== undefined && typeof value.marker !== 'function') fail(id, 'loginFromBot.marker', 'ожидается функция who → путь');
  if (value.capture !== undefined && value.capture !== 'token') fail(id, 'loginFromBot.capture', 'поддерживается только token');
  if (value.tokenPattern !== undefined) validateRegExp(id, 'loginFromBot.tokenPattern', value.tokenPattern);
  if (value.tokenEnv !== undefined && !ENV_NAME.test(value.tokenEnv)) fail(id, 'loginFromBot.tokenEnv', 'ожидается имя переменной');
  if (value.capture === 'token' && (!value.tokenPattern || !value.tokenEnv)) fail(id, 'loginFromBot.capture', 'нужны tokenPattern и tokenEnv');
}

/**
 * Личный вход сотрудника: у движка есть собственный каталог входа, который бот подставляет процессу сотрудника.
 * env(who) — переменные, указывающие на каталог сотрудника (и создающие его); status(who) — 'login' или 'unknown';
 * login — как войти из бота (как loginFromBot, но доступно каждому); logout(who) — удаляет только данные входа
 * (история и настройки сотрудника остаются); wipe(who) — убирает всё личное при отзыве доступа (необязателен);
 * loginRequired — без входа работать нельзя (у OpenCode бесплатные модели идут и без входа).
 */
function validatePersonal(id, value) {
  if (value === undefined) return;
  if (!isObject(value)) fail(id, 'personal', 'ожидается объект { env, status, login, logout, loginRequired? }');
  for (const field of ['env', 'status', 'logout']) {
    if (typeof value[field] !== 'function') fail(id, `personal.${field}`, 'ожидается функция who → …');
  }
  if (value.loginRequired !== undefined && typeof value.loginRequired !== 'boolean') fail(id, 'personal.loginRequired', 'ожидается boolean');
  if (value.wipe !== undefined && typeof value.wipe !== 'function') fail(id, 'personal.wipe', 'ожидается функция who → …');
  if (value.defaultMode !== undefined && value.defaultMode !== 'personal' && value.defaultMode !== 'shared') fail(id, 'personal.defaultMode', 'ожидается personal или shared');
  if (value.keys !== undefined) {
    // личные ключи: движок без входа в учётную запись (или рядом с ним) принимает от сотрудника ключ API / токен
    if (!Array.isArray(value.keys) || !value.keys.length) fail(id, 'personal.keys', 'ожидается непустой массив { name }');
    for (const key of value.keys) {
      if (!isObject(key) || typeof key.name !== 'string' || !ENV_NAME.test(key.name)) fail(id, 'personal.keys', 'элемент — объект с именем переменной окружения в name');
      // prefix — известные начала ключа: сообщение не того вида бот не сохранит как ключ
      if (key.prefix !== undefined && (!Array.isArray(key.prefix) || !key.prefix.length || !key.prefix.every(isFilledString))) fail(id, 'personal.keys', 'prefix — непустой массив строк');
    }
  }
  if (value.login === undefined && value.keys === undefined) fail(id, 'personal.login', 'нужен способ входа { acp | command } или личные ключи keys');
  if (value.login === undefined) return;
  validateLoginFromBot(id, value.login);
  if (value.login.admin) fail(id, 'personal.login.admin', 'личный вход доступен каждому: admin не задаётся');
  if (value.login.capture) fail(id, 'personal.login.capture', 'бот не перехватывает токены личного входа: вход сохраняет сам CLI');
}

// skillInstallDir — куда acpgram skill install кладёт навык (путь от домашней папки или проекта, по умолчанию
// .agents/skills); skillHomeEnv — переменная с каталогом настроек движка, заменяющим домашний при глобальной установке
function validateLists(id, spec) {
  // sandboxHomeEnv — переменные-каталоги движка, которые проходят в песочницу, только если указывают внутрь домашней
  // папки сотрудника в песочнице (личный каталог входа); каталог администратора туда не попадает
  for (const field of ['configDirs', 'configFiles', 'sandboxEnv', 'sandboxHomeEnv', 'hiddenEnv', 'agentCommands', 'skillDirs', 'skillEnvDirs']) {
    if (spec[field] !== undefined) stringArray(id, field, spec[field]);
  }
  if (spec.hiddenEnv !== undefined) {
    for (const key of spec.hiddenEnv) if (!ENV_NAME.test(key)) fail(id, 'hiddenEnv', `не имя переменной: ${key}`);
  }
  if (spec.authEnv !== undefined) {
    stringArray(id, 'authEnv', spec.authEnv);
    for (const key of spec.authEnv) if (!ENV_PATTERN.test(key)) fail(id, 'authEnv', `ожидается имя переменной, «ПРЕФИКС*» или «*СУФФИКС»: ${key}`);
  }
  if (spec.reverseRequests !== undefined) {
    if (!isObject(spec.reverseRequests)) fail(id, 'reverseRequests', 'ожидается объект { метод: обработчик }');
    for (const [method, handler] of Object.entries(spec.reverseRequests)) {
      if (!isFilledString(method) || !REVERSE_HANDLERS.has(handler)) fail(id, `reverseRequests.${method}`, 'обработчик — onQuestion или onPlan');
    }
  }
}

function validateSetupKeys(id, keys) {
  if (!Array.isArray(keys)) fail(id, 'setup.keys', 'ожидается массив { name, label?, hintKey? }');
  for (const key of keys) {
    if (!isObject(key) || !isFilledString(key.name)) fail(id, 'setup.keys', 'элемент — объект с непустым name');
    for (const field of ['label', 'hintKey']) {
      if (key[field] !== undefined && typeof key[field] !== 'string') fail(id, `setup.keys.${field}`, 'ожидается строка');
    }
  }
}

function validateSetupInstall(id, install) {
  if (!isObject(install)) fail(id, 'setup.install', 'ожидается объект');
  stringArray(id, 'setup.install.args', install.args, { allowEmpty: false });
  for (const field of ['bin', 'envVar', 'offerKey', 'installingKey', 'failKey']) {
    if (!isFilledString(install[field])) fail(id, `setup.install.${field}`, 'ожидается непустая строка');
  }
}

function validateSetup(id, spec) {
  if (spec.setup === undefined) return;
  const setup = spec.setup;
  if (!isObject(setup)) fail(id, 'setup', 'ожидается объект');
  for (const field of ['noteKey', 'keysAskKey', 'keysLaterKey']) {
    if (setup[field] !== undefined && !isFilledString(setup[field])) fail(id, `setup.${field}`, 'ожидается непустая строка');
  }
  if (setup.configure !== undefined && typeof setup.configure !== 'function') fail(id, 'setup.configure', 'ожидается функция');
  if (setup.keys !== undefined && typeof setup.keys !== 'function') validateSetupKeys(id, setup.keys);
  if (setup.keysAskKey && !setup.keysLaterKey) fail(id, 'setup.keysLaterKey', 'нужен при setup.keysAskKey');
  if (setup.install !== undefined) validateSetupInstall(id, setup.install);
}

function validateModel(id, spec) {
  if (!MODEL_SOURCES.has(spec.modelSource)) fail(id, 'modelSource', 'ожидается models или config');
  if (spec.modelMeta === undefined) return;
  const meta = spec.modelMeta;
  if (!isObject(meta)) fail(id, 'modelMeta', 'ожидается { args, parse } или { file, fileParse }');
  stringArray(id, 'modelMeta.args', meta.args ?? []);
  if (meta.parse !== undefined && typeof meta.parse !== 'function') fail(id, 'modelMeta.parse', 'ожидается функция');
  if (meta.file !== undefined && typeof meta.file !== 'function') fail(id, 'modelMeta.file', 'ожидается функция (env) => путь');
  if (meta.fileParse !== undefined && typeof meta.fileParse !== 'function') fail(id, 'modelMeta.fileParse', 'ожидается функция');
  const hasCommand = (meta.args?.length ?? 0) > 0;
  const hasFile = typeof meta.file === 'function';
  if (!hasCommand && !hasFile) fail(id, 'modelMeta', 'нужен непустой args (команда) или file (файл)');
  if (hasCommand && typeof meta.parse !== 'function') fail(id, 'modelMeta.parse', 'ожидается функция');
  if (hasFile && typeof meta.fileParse !== 'function') fail(id, 'modelMeta.fileParse', 'ожидается функция');
}

function validateProbe(id, spec) {
  if (spec.probe !== undefined) {
    if (!isObject(spec.probe)) fail(id, 'probe', 'ожидается объект');
    if (spec.probe.tempHomeEnv !== undefined && !isFilledString(spec.probe.tempHomeEnv)) fail(id, 'probe.tempHomeEnv', 'ожидается имя переменной');
    if (spec.probe.who !== undefined && !isObject(spec.probe.who)) fail(id, 'probe.who', 'ожидается объект');
  }
  if (spec.proxyProvider !== undefined) {
    let provider;
    try {
      provider = spec.proxyProvider({});
    } catch (error) {
      fail(id, 'proxyProvider', `ошибка вызова: ${error.message}`);
    }
    if (provider !== null && !ENGINE_PROXY_PROVIDERS.includes(provider)) fail(id, 'proxyProvider', `неизвестный провайдер «${provider}»`);
  }
}

/**
 * Проверяет описание движка по контракту v1. Бросает ошибку с id и полем, если адаптер нарушает договорённость.
 * @param {any} spec
 * @returns {any} тот же объект (для удобства цепочки)
 */
export function validateEngine(spec) {
  if (!isObject(spec)) fail('', 'engine', 'ожидается объект');
  const id = spec.id;
  for (const field of REQUIRED_STRINGS) requireString(id, spec, field);
  if (!ENGINE_ID.test(id) || RESERVED_IDS.has(id)) fail(id, 'id', 'ожидается ^[a-z][a-z0-9_-]*$ и не имя свойства прототипа');
  for (const field of OPTIONAL_STRINGS) optionalString(id, spec, field);
  stringArray(id, 'args', spec.args);
  stringArray(id, 'versionArgs', spec.versionArgs);
  validateModes(id, spec);
  validateModeRank(id, spec);
  validateApiKeys(id, spec);
  validateHooks(id, spec);
  validateLists(id, spec);
  validateModel(id, spec);
  validateSetup(id, spec);
  if (spec.defaultAllowed !== undefined && typeof spec.defaultAllowed !== 'boolean') fail(id, 'defaultAllowed', 'ожидается boolean');
  if (spec.defaultOrder !== undefined && !Number.isFinite(spec.defaultOrder)) fail(id, 'defaultOrder', 'ожидается число');
  // appWritable: движок сам ограничивает запись папками writable для пользователя приложения (адаптер читает who.app);
  // у остальных защиту даёт бот (запросы разрешений, git-страж)
  if (spec.appWritable !== undefined && typeof spec.appWritable !== 'boolean') fail(id, 'appWritable', 'ожидается boolean');
  validateLoginFromBot(id, spec.loginFromBot);
  validatePersonal(id, spec.personal);
  validateProbe(id, spec);
  return spec;
}

/**
 * Режим администратора из переменной окружения с безопасным откатом на значение по умолчанию:
 * опечатка в .env не должна ронять бота, а неизвестное значение — попадать в ACP.
 * @param {string|string[]} names переменные по приоритету
 * @param {string} fallback режим по умолчанию (обязан быть в modeRank)
 * @param {string[]} allowed допустимые режимы (modeRank)
 */
export function envMode(names, fallback, allowed) {
  const list = (Array.isArray(names) ? names : [names]).filter(Boolean);
  const values = new Set(allowed);
  for (const name of list) {
    const value = process.env[name]?.trim();
    if (!value) continue;
    if (values.has(value)) return value;
    console.warn(`[engines] ${name}=${value} не поддерживается (${allowed.join(', ')}), используется ${fallback}`);
  }
  return fallback;
}

function deepFreeze(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || value instanceof RegExp || seen.has(value)) return value;
  seen.add(value);
  for (const item of Object.values(value)) deepFreeze(item, seen);
  return Object.freeze(value);
}

/**
 * Заполняет безопасные значения по умолчанию, проверяет и замораживает описание движка.
 * reverseRequests пересобирается без прототипа: method от агента не должен находить toString/constructor.
 * @param {object} spec
 * @returns {object} замороженный адаптер
 */
export function defineEngine(spec) {
  /** @type {any} */
  const filled = {
    args: [],
    versionArgs: ['--version'],
    modelSource: 'config',
    defaultAllowed: true,
    ...spec,
  };
  validateEngine(filled);
  if (filled.reverseRequests) filled.reverseRequests = Object.assign(Object.create(null), filled.reverseRequests);
  return deepFreeze(filled);
}
