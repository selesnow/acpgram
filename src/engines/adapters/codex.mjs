import { defineEngine, envMode } from '../contract.mjs';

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
  configDirs: ['.codex'],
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
