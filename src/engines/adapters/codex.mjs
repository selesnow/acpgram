import { defineEngine, envMode } from '../contract.mjs';
import { anyKey, hasCodexLogin } from '../helpers/auth.mjs';
import { ensureHomeDir, homeDir, removeHomeDir, removePersonalFiles } from '../helpers/personal.mjs';

/** Каталог настроек и входа Codex сотрудника (CODEX_HOME). */
const codexHomeEnv = (who) => ({ CODEX_HOME: ensureHomeDir(who, '.codex') });

/** Имя инструмента по умолчанию: метаданные Claude Code, имя или вид действия. */
const genericToolName = (u) => u._meta?.claudeCode?.toolName || u.name || u.kind || u.toolCallId || 'tool';

export default defineEngine({
  id: 'codex',
  label: 'OpenAI Codex',
  short: 'Codex',
  envVar: 'CODEX_COMMAND',
  apiKeys: ['OPENAI_API_KEY'],
  defaultCommand: 'codex-acp', // мост ACP: npm i -g @agentclientprotocol/codex-acp
  args: [],
  versionArgs: ['--version'],
  install: 'npm i -g @agentclientprotocol/codex-acp (нужен установленный Codex CLI и вход: codex login)',
  installKey: 'install.codex',
  defaultOrder: 3,
  proxyProvider: () => 'openai',
  // CODEX_API_KEY мост читает наравне с OPENAI_API_KEY; AZURE_OPENAI_API_KEY — провайдер Azure из config.toml.
  // CODEX_HOME здесь не нужен: это не секрет, и в песочнице он указывал бы на домашнюю папку бота.
  authEnv: ['CODEX_API_KEY', 'AZURE_OPENAI_API_KEY'],
  // вход ChatGPT (codex login): при отказе ключа повтор без ключа
  canFallbackToLogin: (env) => hasCodexLogin(env),
  authStatus: (_who, env = process.env) => (anyKey(env, ['CODEX_API_KEY', 'OPENAI_API_KEY', 'AZURE_OPENAI_API_KEY']) ? 'apiKey' : hasCodexLogin(env) ? 'login' : 'unknown'),
  // Живой initialize codex-acp 2.6.0: api-key и chat-gpt (браузер). authenticate с api-key перелогинивает по ключу
  // из окружения; вход ChatGPT бот не запускает.
  auth: { prefer: ['api-key'], env: { 'api-key': 'OPENAI_API_KEY' }, ignoreAlreadyAuthenticated: true },
  lazyAuth: true,
  // Вход из бота: при наличии elicitation.url codex-acp объявляет способ chat-gpt-device-code и присылает
  // ссылку с кодом обратным запросом elicitation/create. Вход общий для сервера — только администратор.
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { url: {} } },
  reverseRequests: { 'elicitation/create': 'onElicitation' },
  loginFromBot: { acp: 'chat-gpt-device-code', admin: true },
  // Личный вход: у сотрудника свой CODEX_HOME, вход ChatGPT (тот же ACP-способ) сохраняет сам Codex в его auth.json.
  personal: {
    env: codexHomeEnv,
    status: (who) => (hasCodexLogin({ CODEX_HOME: homeDir(who, '.codex') }) ? 'login' : 'unknown'),
    login: { acp: 'chat-gpt-device-code' },
    logout: (who) => removePersonalFiles(homeDir(who, '.codex'), ['auth.json']),
    // доступ отозван: личный каталог Codex удаляется целиком (вход, сессии и история)
    wipe: (who) => removeHomeDir(who, '.codex'),
  },
  configDirs: ['.codex'],
  skillEnvDirs: ['CODEX_HOME'],
  sandboxHomeEnv: ['CODEX_HOME'],
  // Изолированная среда приложения: CODEX_HOME всегда свой, даже при общем входе
  processEnv: (who) => (who?.envHome ? codexHomeEnv(who) : {}),
  setup: { keys: [{ name: 'OPENAI_API_KEY', hintKey: 'setup.keyCodex' }] },
  // «Полный» — доступ ко всему без подтверждений; «workspace-write» — правки в рабочей папке, остальное по запросу
  modes: { read: 'read-only', normal: 'workspace-write', full: 'agent-full-access' },
  modeRank: ['read-only', 'workspace-write', 'agent', 'agent-full-access'],
  // модель и уровень рассуждений — configOptions model / reasoning_effort, смена — session/set_config_option
  modelSource: 'config',
  effortConfig: 'reasoning_effort',
  adminMode: envMode('CODEX_ADMIN_MODE', 'agent-full-access', ['read-only', 'workspace-write', 'agent', 'agent-full-access']),
  cleanText: (s) => s,
  toolName: genericToolName,
  toolDescription: (u) => u.rawInput?.description || '',
});
