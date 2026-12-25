import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineEngine, envMode } from '../contract.mjs';
import { anyKey, googleCloud, hasGeminiLogin } from '../helpers/auth.mjs';
import { ensureHomeDir, ensureUserHome, removeHomeDir, removePersonalDir, personalKeyStatus } from '../helpers/personal.mjs';
import { hasFullAccess } from '../helpers/access.mjs';

const GOOGLE_KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'];

/** Изолированный каталог Gemini в среде приложения: HOME пользователя, системные настройки отключены пустым файлом. */
function geminiIsolatedEnv(who) {
  const home = ensureUserHome(who);
  const system = join(home, '.gemini-system-settings.json');
  try {
    if (!existsSync(system)) writeFileSync(system, '{}\n', { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (/** @type {any} */ (e)?.code !== 'EEXIST') throw e;
  }
  return { GEMINI_CLI_HOME: home, GEMINI_CLI_SYSTEM_SETTINGS_PATH: system };
}

/** Каталог настроек Gemini CLI сотрудника: в среде приложения — изолированный HOME, иначе его личный gemini-home. */
function geminiHomeEnv(who) {
  if (who?.envHome) return geminiIsolatedEnv(who);
  return { GEMINI_CLI_HOME: ensureHomeDir(who, 'gemini-home') };
}

/** Служебная строка Gemini «[MODE_UPDATE] <режим>» приходит как текст ответа — убираем её из начала. */
const stripGeminiModeUpdate = (s) => s.replace(/^\s*\[MODE_UPDATE\]\s*(?:default|autoEdit|auto_edit|yolo|plan)/, '');

/**
 * Gemini CLI 0.72+ в недоверенной папке запрещает привилегированные режимы (`autoEdit`, `yolo`) и отвечает
 * через ACP ошибкой -32603 Internal error. Бот сам выдаёт эти режимы на «Полном» уровне и администратору,
 * поэтому для таких сессий доверяем текущую рабочую папку через штатную переменную Gemini CLI.
 */
function workspaceTrustEnv(who) {
  return hasFullAccess(who) ? { GEMINI_CLI_TRUST_WORKSPACE: 'true' } : {};
}

export default defineEngine({
  id: 'gemini',
  label: 'Gemini CLI',
  short: 'Gemini',
  envVar: 'GEMINI_COMMAND',
  apiKeys: GOOGLE_KEYS,
  defaultCommand: 'gemini',
  args: ['--acp'],
  versionArgs: ['--version'],
  install: 'npm i -g @google/gemini-cli',
  defaultOrder: 1,
  proxyProvider: () => 'google',
  // Живой initialize Gemini CLI 0.72.1: oauth-personal, gemini-api-key, vertex-ai, gateway. Вход Google и браузерный
  // шлюз бот не запускает: authenticate только переключает уже настроенный способ (ключ или Vertex) после отказа входа.
  auth: {
    prefer: ['vertex-ai', 'gemini-api-key'],
    env: { 'vertex-ai': 'GOOGLE_GENAI_USE_VERTEXAI', 'gemini-api-key': 'GEMINI_API_KEY' },
    ignoreAlreadyAuthenticated: true,
  },
  lazyAuth: true,
  // Vertex AI и сервисный аккаунт Google: флаги и путь к ключу, в песочнице тоже
  authEnv: ['GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_APPLICATION_CREDENTIALS'],
  // вход Google (oauth_creds.json): при отказе ключа повтор без ключа
  canFallbackToLogin: (env) => hasGeminiLogin(env),
  authStatus: (_who, env = process.env) => (googleCloud(env) ? 'cloud' : anyKey(env, GOOGLE_KEYS) ? 'apiKey' : hasGeminiLogin(env) ? 'login' : 'unknown'),
  // Личный режим — свой ключ Gemini API: вход Google в Gemini CLI идёт через браузер на машине с CLI, из бота его не
  // выполнить. Каталог GEMINI_CLI_HOME у сотрудника свой, поэтому вход Google и настройки администратора (~/.gemini)
  // процессу сотрудника недоступны, а способ входа по ключу выбирает бот (auth ниже). По умолчанию движок общий:
  // сотрудник сам задаёт свой ключ командой /login.
  // личный каталог Gemini CLI (GEMINI_CLI_HOME) в песочнице: иначе Gemini работал бы в HOME/.gemini — каталоге Antigravity
  sandboxHomeEnv: ['GEMINI_CLI_HOME', 'GEMINI_CLI_SYSTEM_SETTINGS_PATH'],
  personal: {
    defaultMode: 'shared',
    keys: [{ name: 'GEMINI_API_KEY', prefix: ['AIza'] }],
    env: geminiHomeEnv,
    status: personalKeyStatus(['GEMINI_API_KEY']),
    logout: () => {},
    // доступ отозван: личный каталог Gemini CLI сотрудника удаляется целиком; в среде приложения — только .gemini
    wipe: (who) => (who?.envHome ? removeHomeDir(who, '.gemini') : removePersonalDir(who?.userId, 'gemini-home')),
  },
  configDirs: ['.gemini'],
  // Изолированная среда приложения: даже при общем входе Gemini пишет только в свой HOME; на «Полном» и у
  // администратора дополнительно доверяем рабочую папку, иначе yolo/autoEdit падают в недоверенном каталоге
  processEnv: (who) => ({ ...(who?.envHome ? geminiIsolatedEnv(who) : {}), ...workspaceTrustEnv(who) }),
  setup: { keys: [{ name: 'GEMINI_API_KEY' }] },
  modes: { read: 'plan', normal: 'default', full: 'yolo' },
  modeRank: ['plan', 'default', 'autoEdit', 'yolo'],
  // модели — в ответе session/new (models.availableModels), смена — session/set_model; уровня рассуждений нет
  modelSource: 'models',
  autoModel: 'auto',
  effortConfig: null,
  adminMode: envMode(['GEMINI_ADMIN_MODE', 'ACP_MODE'], 'yolo', ['plan', 'default', 'autoEdit', 'yolo']),
  // «навсегда» (сохранение в политику агента) из удалённого чата не даём
  permanentOption: (o) => /_and_save$/.test(o.optionId),
  cleanText: stripGeminiModeUpdate,
  // Под службой (без консоли) вспомогательный процесс node-pty внутри Gemini CLI падает с «AttachConsole failed»
  // после каждой команды оболочки — на работу не влияет (команды выполняются), но засоряет журнал трассировкой
  // на ~16 строк. Пропускаем этот блок целиком: от строки с conpty_console_list_agent.js до «Node.js vXX».
  quietStderrBlock: { start: /conpty_console_list_agent\.js/, end: /^Node\.js v\d/ },
  // У Gemini имя инструмента зашито в toolCallId: «read_file__call_…»
  toolName: (u) => {
    const id = u.toolCallId || '';
    return id.includes('__call_') ? id.split('__call_')[0] : u.name || id || 'tool';
  },
});
