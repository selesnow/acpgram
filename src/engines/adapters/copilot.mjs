import { createHash } from 'node:crypto';
import { DATA_DIR } from '../../app.mjs';
import { defineEngine, envMode } from '../contract.mjs';
import { anyKey } from '../helpers/auth.mjs';
import { copilotProcessEnv } from '../helpers/copilot.mjs';
import { personalKeyStatus, removePersonalDir } from '../helpers/personal.mjs';

const COPILOT_VERSION = '1.0.122';
// id режимов ACP у Copilot — полные URI (проверено на 1.0.122); короткие имена session/set_mode не принимает.
const MODE = {
  agent: 'https://agentclientprotocol.com/protocol/session-modes#agent',
  plan: 'https://agentclientprotocol.com/protocol/session-modes#plan',
  autopilot: 'https://agentclientprotocol.com/protocol/session-modes#autopilot',
};
const modes = { read: MODE.plan, normal: MODE.agent, full: MODE.agent };
const adminMode = MODE[envMode('COPILOT_ADMIN_MODE', 'autopilot', ['plan', 'agent', 'autopilot'])];

/**
 * Права: plan — только чтение; для полного и администратора — allow-флаги CLI. Autopilot в ACP сам включает allow-all
 * и остается включённым в сессии, поэтому «Полный» использует agent + --allow-all-tools, а не autopilot.
 */
function accessFlags(mode, who, level) {
  if (mode === MODE.plan) return ['--deny-tool=write', '--deny-tool=shell'];
  if (who?.admin && mode === MODE.autopilot) return ['--allow-all'];
  if (!who?.admin && level === 'full') return ['--allow-all-tools'];
  return [];
}

export default defineEngine({
  id: 'copilot',
  label: 'GitHub Copilot CLI',
  short: 'Copilot',
  envVar: 'COPILOT_COMMAND',
  defaultCommand: 'copilot',
  args: ['--acp', '--stdio'],
  versionArgs: ['--version'],
  install: `npm i -g @github/copilot@${COPILOT_VERSION} (нужен план GitHub Copilot Free или платный; COPILOT_GITHUB_TOKEN — fine-grained PAT с правом Copilot Requests или токен gh auth token, classic ghp_ не подходит)`,
  installKey: 'install.copilot',
  // Токен передаётся только процессу Copilot через processEnv: в PROVIDER_KEYS он не попадает и в OpenCode не утечёт.
  apiKeys: [],
  defaultAllowed: true,
  defaultOrder: 8,
  minVersion: COPILOT_VERSION,
  // версия, на которой проверена интеграция; более новая — доступна с предупреждением
  testedVersion: COPILOT_VERSION,
  strictVersion: true,
  update: `npm i -g @github/copilot@${COPILOT_VERSION}`,
  configDirs: ['.copilot'],
  // COPILOT_GITHUB_TOKEN нужен процессу агента и в песочнице (иначе вход не работает), но из окружения
  // его команд его убирает --secret-env-vars.
  sandboxEnv: ['COPILOT_HOME', 'COPILOT_AUTO_UPDATE', 'COPILOT_GITHUB_TOKEN'],
  // CLI принимает и GH_TOKEN / GITHUB_TOKEN (после COPILOT_GITHUB_TOKEN), а COPILOT_PROVIDER_* — свой провайдер (BYOK):
  // адрес, тип, ключ или токен. Секреты получает только Copilot.
  authEnv: ['GH_TOKEN', 'GITHUB_TOKEN', 'COPILOT_PROVIDER_*'],
  // Личный режим — свой токен GitHub (fine-grained PAT с правом Copilot Requests): `copilot login` кладёт токен в
  // хранилище учётных данных Windows, общее для всех пользователей сервера, так что личного входа из бота нет.
  // Общий токен администратора из окружения личному режиму не передаётся. По умолчанию движок общий.
  personal: {
    defaultMode: 'shared',
    // токены GitHub: fine-grained PAT, OAuth-токены приложений и классический PAT
    keys: [{ name: 'COPILOT_GITHUB_TOKEN', prefix: ['github_pat_', 'gho_', 'ghu_', 'ghp_'] }],
    env: (who) => copilotProcessEnv(who, DATA_DIR, {}),
    status: personalKeyStatus(['COPILOT_GITHUB_TOKEN']),
    logout: () => {},
    // доступ отозван: личный каталог Copilot сотрудника удаляется целиком
    wipe: (who) => removePersonalDir(who?.userId, '.copilot'),
  },
  authStatus: (_who, env = process.env) =>
    anyKey(env, ['COPILOT_PROVIDER_API_KEY', 'COPILOT_PROVIDER_BEARER_TOKEN', 'COPILOT_PROVIDER_API_KEY_COMMAND'])
      ? 'apiKey'
      : anyKey(env, ['COPILOT_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'])
        ? 'token'
        : 'unknown',
  // Вход из бота: `copilot login --device-code` печатает ссылку и код; токен сохраняется в хранилище учётной записи,
  // поэтому вход общий для сервера — только администратор.
  loginFromBot: { command: ['login', '--device-code'], env: (who) => copilotProcessEnv(who), admin: true },
  modes,
  modeRank: [MODE.plan, MODE.agent, MODE.autopilot],
  adminMode,
  denyPermissionsInModes: [MODE.plan],
  modelSource: 'config',
  autoModel: 'auto',
  // На Copilot Free в configOptions есть mode/allow_all, но нет опции model — агент работает только в Auto.
  autoOnlyCatalog: true,
  effortConfig: 'reasoning_effort',
  autoEffort: null,
  processArgs: (who, argv) => {
    const level = who?.level && !modes[who.level] ? 'read' : who?.level;
    const mode = who?.admin ? adminMode : level ? modes[level] : null;
    const flags = mode ? accessFlags(mode, who, level) : [];
    if (process.env.COPILOT_GITHUB_TOKEN || who?.auth?.keys?.COPILOT_GITHUB_TOKEN) flags.push('--secret-env-vars=COPILOT_GITHUB_TOKEN');
    return flags.length ? [...argv, ...flags] : argv;
  },
  // на личном ключе общий токен администратора из окружения не передаётся (свой токен добавляет бот из personal.keys)
  processEnv: (who) => copilotProcessEnv(who, DATA_DIR, who?.auth?.mode === 'personal' ? {} : process.env),
  // GitHub Copilot CLI — обычный ACP-агент для автоматизации, а не интерактивный клиент.
  clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, _meta: { 'github.com/copilot': { interactive: false } } },
  probe: { who: { level: 'read' }, tempHomeEnv: 'COPILOT_HOME' },
  catalogEnvSig: (env = {}) => (env.COPILOT_GITHUB_TOKEN
    ? `copilot:${createHash('sha256').update(env.COPILOT_GITHUB_TOKEN).digest('hex').slice(0, 12)}`
    : 'copilot:none'),
  setup: {
    noteKey: 'setup.copilotNote',
    keys: [{ name: 'COPILOT_GITHUB_TOKEN', hintKey: 'setup.keyCopilot' }],
    keysAskKey: 'setup.copilotKeysAsk',
    keysLaterKey: 'setup.copilotKeysLater',
  },
  chatNoteKey: 'copilot.note',
  levelI18nPrefix: 'level.copilot',
  cleanText: (s) => s,
  toolName: (u) => u._meta?.toolName || u.kind || u.title || u.toolCallId || 'tool',
  toolDescription: (u) => u.title || u.rawInput?.description || '',
});
