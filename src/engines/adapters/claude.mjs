import { defineEngine, envMode } from '../contract.mjs';
import { claudeCloud, hasClaudeLogin, hasEnv } from '../helpers/auth.mjs';
import { ensureHomeDir, homeDir, removeHomeDir, removePersonalFiles } from '../helpers/personal.mjs';

/** Каталог настроек и входа Claude Code сотрудника (CLAUDE_CONFIG_DIR). */
const claudeConfigEnv = (who) => ({ CLAUDE_CONFIG_DIR: ensureHomeDir(who, '.claude') });

/** Имя инструмента по умолчанию: метаданные Claude Code, имя или вид действия. */
const genericToolName = (u) => u._meta?.claudeCode?.toolName || u.name || u.kind || u.toolCallId || 'tool';

// Варианты разрешений Claude Code (мост claude-agent-acp, permissions/options/shared.js)
/** Постоянные правила: мост записывает их в .claude/settings.local.json проекта — для всех будущих сессий и всех сотрудников. */
const CLAUDE_PERSISTENT = new Set(['allow-with-updates', 'allow-skill-exact', 'allow-skill-prefix']);
/** Выход из режима плана переключает сессию в другой режим. */
const CLAUDE_EXIT_PLAN = {
  'exit-plan-default': 'default',
  'exit-plan-accept-edits': 'acceptEdits',
  'exit-plan-clear-accept-edits': 'acceptEdits',
  'exit-plan-auto': 'auto',
  'exit-plan-clear-auto': 'auto',
  'exit-plan-bypass': 'bypassPermissions',
  'exit-plan-clear-bypass': 'bypassPermissions',
};

export default defineEngine({
  id: 'claude',
  label: 'Claude Code',
  short: 'Claude',
  envVar: 'CLAUDE_COMMAND',
  apiKeys: ['ANTHROPIC_API_KEY'],
  defaultCommand: 'claude-agent-acp', // мост ACP: npm i -g @agentclientprotocol/claude-agent-acp
  args: [],
  versionArgs: ['--version'],
  install: 'npm i -g @agentclientprotocol/claude-agent-acp',
  defaultOrder: 2,
  proxyProvider: () => 'anthropic',
  canFallbackToLogin: (env) => hasClaudeLogin(env),
  // Способы входа Claude Code кроме ANTHROPIC_API_KEY: токен подписки (claude setup-token), шлюз, Bedrock, Vertex AI,
  // Microsoft Foundry. Секретные из них получает только Claude Code и только без прокси ключей.
  authEnv: [
    'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_CUSTOM_HEADERS',
    'CLAUDE_CODE_USE_BEDROCK', 'ANTHROPIC_BEDROCK_BASE_URL', 'AWS_*',
    'CLAUDE_CODE_USE_VERTEX', 'ANTHROPIC_VERTEX_PROJECT_ID', 'ANTHROPIC_VERTEX_BASE_URL', 'CLOUD_ML_REGION', 'VERTEX_REGION_*', 'GOOGLE_APPLICATION_CREDENTIALS',
    'CLAUDE_CODE_USE_FOUNDRY', 'ANTHROPIC_FOUNDRY_*',
  ],
  authStatus: (_who, env = process.env) => (claudeCloud(env) ? 'cloud' : hasEnv(env, 'ANTHROPIC_API_KEY') ? 'apiKey' : hasEnv(env, 'CLAUDE_CODE_OAUTH_TOKEN') ? 'token' : hasClaudeLogin(env) ? 'login' : 'unknown'),
  // Общий вход администратора из бота: `claude setup-token` печатает ссылку, ждёт код и выдаёт долгоживущий токен.
  // Токен бот забирает из вывода и пишет в .env; в чат он не попадает. Это вход самого администратора (общий режим),
  // сотрудники входят под своей учётной записью (personal). `--cli` — мост запускает свой же Claude CLI.
  loginFromBot: {
    command: ['--cli', 'setup-token'],
    prompt: true,
    capture: 'token',
    tokenPattern: /CLAUDE_CODE_OAUTH_TOKEN=(\S+)/,
    tokenEnv: 'CLAUDE_CODE_OAUTH_TOKEN',
    admin: true,
  },
  // Личный вход: у сотрудника свой CLAUDE_CONFIG_DIR, вход `claude auth login` сохраняет сам Claude Code
  // (подписка Pro/Max/Team сотрудника, его лимиты и тариф). Бот токен не видит и не хранит.
  // личный CLAUDE_CONFIG_DIR в песочнице: иначе .claude.json лёг бы в HOME, а не в личный каталог (его удаляет отзыв)
  sandboxHomeEnv: ['CLAUDE_CONFIG_DIR'],
  personal: {
    env: claudeConfigEnv,
    status: (who) => (hasClaudeLogin({ CLAUDE_CONFIG_DIR: homeDir(who, '.claude') }) ? 'login' : 'unknown'),
    login: { command: ['--cli', 'auth', 'login', '--claudeai'], env: claudeConfigEnv, prompt: true },
    // «Выйти» убирает только данные входа: история и настройки Claude Code (.claude.json) остаются у сотрудника
    logout: (who) => removePersonalFiles(homeDir(who, '.claude'), ['.credentials.json']),
    // доступ отозван: личный каталог Claude Code удаляется целиком (вход, настройки, история и проекты)
    wipe: (who) => removeHomeDir(who, '.claude'),
  },
  // В песочнице HOME сотрудника — data/homes/<id>, и `~/.claude` совпадает с его личным CLAUDE_CONFIG_DIR.
  configDirs: ['.claude'],
  skillEnvDirs: ['CLAUDE_CONFIG_DIR'],
  // acpgram skill install: Claude Code не читает общую .agents/skills
  skillInstallDir: '.claude/skills',
  skillHomeEnv: 'CLAUDE_CONFIG_DIR',
  // Изолированная среда приложения: каталог настроек Claude — всегда свой, даже при общем входе
  processEnv: (who) => (who?.envHome ? claudeConfigEnv(who) : {}),
  setup: { keys: [{ name: 'ANTHROPIC_API_KEY', hintKey: 'setup.keyClaude' }] },
  // «Полный» — без подтверждений вообще (bypassPermissions); по умолчанию мост стартует в режиме auto, поэтому режим задаём всегда
  modes: { read: 'plan', normal: 'default', full: 'bypassPermissions' },
  modeRank: ['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'],
  // модель и уровень рассуждений — настройки сессии (configOptions model / effort), смена — session/set_config_option
  modelSource: 'config',
  autoModel: 'default',
  effortConfig: 'effort',
  autoEffort: 'default',
  adminMode: envMode('CLAUDE_ADMIN_MODE', 'bypassPermissions', ['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions']),
  permanentOption: (o) => CLAUDE_PERSISTENT.has(o.optionId),
  optionMode: (o) => CLAUDE_EXIT_PLAN[o.optionId] ?? null,
  cleanText: (s) => s,
  toolName: genericToolName,
  toolDescription: (u) => u.rawInput?.description || '',
  // мост пишет в stderr трассировку каждого этапа сессии — в лог бота её не пускаем, ошибки и предупреждения остаются
  quietStderr: /^\[(session\/[\w-]+|idle-compaction)\]|^\(Use `node --trace-warnings|CLAUDE_SDK_CAN_USE_TOOL_SHADOWED/,
});
