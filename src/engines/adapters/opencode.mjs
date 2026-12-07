import { defineEngine, envMode } from '../contract.mjs';
import { opencodeAuthSig, opencodeConfig, opencodeGoogleKey, opencodeKeysToAsk, opencodeModelsPath, parseOpencodeModels, parseOpencodeModelsJson } from '../helpers/opencode.mjs';

export default defineEngine({
  id: 'opencode',
  label: 'OpenCode',
  short: 'OpenCode',
  envVar: 'OPENCODE_COMMAND',
  apiKeys: null, // модели любых провайдеров, чьи ключи заданы
  defaultCommand: 'opencode',
  args: ['acp'],
  versionArgs: ['--version'],
  install: 'npm i -g opencode-ai (модели: ключи API провайдеров в окружении или opencode auth login; бесплатные модели OpenCode Zen — без ключа)',
  installKey: 'install.opencode',
  defaultOrder: 0,
  update: 'npm i -g opencode-ai@latest',
  configDirs: ['.opencode'],
  configFiles: ['opencode.json'],
  catalogEnvSig: (env) => `opencode-auth:${opencodeAuthSig(env)}`,
  setup: {
    noteKey: 'setup.opencodeNote',
    keys: ({ askedKeys }) => opencodeKeysToAsk([...(askedKeys ?? [])]),
    keysAskKey: 'setup.opencodeKeysAsk',
    keysLaterKey: 'setup.opencodeKeysLater',
    install: {
      args: ['install', '-g', 'opencode-ai'],
      bin: 'opencode',
      envVar: 'OPENCODE_COMMAND',
      offerKey: 'setup.opencodeOffer',
      installingKey: 'setup.opencodeInstalling',
      failKey: 'setup.opencodeFail',
    },
  },
  // режимы ACP — build и plan; разница между «Обычным» и «Полным» — в конфиге прав (processEnv)
  modes: { read: 'plan', normal: 'build', full: 'build' },
  modeRank: ['plan', 'build'],
  // модели — configOptions model («провайдер/модель», только подключённые провайдеры); уровня рассуждений в ACP нет
  modelSource: 'config',
  effortConfig: null,
  // моделей много (сотни у подключённых провайдеров): в /model — по группам «Бесплатные» и провайдеры
  modelGroups: true,
  // цена и возможности моделей — из кэша OpenCode models.json (с 2.x команду `models --verbose` убрали).
  // args оставлен пустым: файловый источник основной, командный — запасной для старых версий/тестов.
  modelMeta: { file: (env) => opencodeModelsPath(env), fileParse: parseOpencodeModelsJson, args: [], parse: parseOpencodeModels },
  adminMode: envMode('OPENCODE_ADMIN_MODE', 'build', ['plan', 'build']),
  processEnv: (who) => ({ OPENCODE_CONFIG_CONTENT: JSON.stringify(opencodeConfig(who)), ...opencodeGoogleKey() }),
  cleanText: (s) => s,
  // имя инструмента (bash, todowrite, webfetch…) — в title начального tool_call; в обновлениях и запросах разрешения
  // title — уже путь к файлу или команда, там — вид действия
  toolName: (u) => (u.sessionUpdate === 'tool_call' && u.title) || u.kind || u.toolCallId || 'tool',
  toolDescription: (u) => u.rawInput?.description || '',
});
