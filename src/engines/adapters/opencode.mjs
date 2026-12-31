import { defineEngine, envMode } from '../contract.mjs';
import { nonEmptyFile } from '../helpers/auth.mjs';
import { opencodeAuthPath, opencodeAuthSig, opencodeConfig, opencodeGoogleKey, opencodeHasLogin, opencodeKeysToAsk, opencodeLoginMarker, opencodeLoginSig, opencodeModelsPath, opencodePersonalEnv, opencodePersonalHasLogin, opencodePersonalLogout, opencodePersonalMarker, opencodePersonalWipe, parseOpencodeModels, parseOpencodeModelsJson } from '../helpers/opencode.mjs';

// Пока подробностей нет (и всегда — у навыка и файловых инструментов), в title обновлений стоит само имя инструмента:
// название навыка и путь к файлу берутся из rawInput (проверено на OpenCode 2.4.5; filePath — поле версий 1.x).
const BARE_TITLES = new Set(['skill', 'read', 'edit', 'write', 'patch']);
const PATH_SHOWN = 70;

function toolTitle(u) {
  if (!BARE_TITLES.has(u.title)) return u.title ?? null;
  const input = u.rawInput ?? {};
  if (u.title === 'skill') return input.id ?? input.name ?? null;
  const path = input.path ?? input.filePath;
  if (typeof path !== 'string' || !path) return null;
  // строка хода работы обрезается с конца: у длинного пути отрезаем начало, чтобы имя файла оставалось видно
  return path.length > PATH_SHOWN ? `…${path.slice(1 - PATH_SHOWN)}` : path;
}

const OPENCODE_LOGIN = ['auth', 'login', 'github-copilot', '--method', 'device', '--answer', 'deploymentType=github.com'];
// Личный вход — своим сервером OpenCode (`--standalone`): без него команда идёт в общую фоновую службу OpenCode,
// которая работает с каталогами её владельца (или занимает порт для всех) — вход сотрудника туда не попадёт.
const OPENCODE_PERSONAL_LOGIN = [...OPENCODE_LOGIN, '--standalone'];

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
  // навыки вне <configDirs>/skills — путь от домашней папки
  skillDirs: ['.config/opencode/skills'],
  configFiles: ['opencode.json'],
  catalogEnvSig: (env) => `opencode-auth:${opencodeAuthSig(env)}:${opencodeLoginSig()}`,
  // OpenCode знает десятки провайдеров (models.dev): ключ любого — переменная *_API_KEY; облака — AWS, Azure, Vertex.
  // Ненужный ключ скрывается AGENT_ENV_HIDE. Другим движкам эти переменные не передаются.
  authEnv: ['*_API_KEY', 'AWS_*', 'AZURE_*', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_VERTEX_*', 'VERTEX_*'],
  // вход, сохранённый `opencode auth login` (auth.json или база OpenCode 2.x): при отказе ключа повтор без ключа
  canFallbackToLogin: (env) => nonEmptyFile(opencodeAuthPath(env)) || opencodeHasLogin(env),
  authStatus: (_who, env = process.env) => {
    if (Object.entries(env).some(([name, value]) => /_API_KEY$/i.test(name) && String(value ?? '').trim())) return 'apiKey';
    return nonEmptyFile(opencodeAuthPath(env)) || opencodeHasLogin(env) ? 'login' : 'free';
  },
  // Вход из бота: device-flow GitHub Copilot (`--method device`, тип развёртывания GitHub.com); вход общий для сервера,
  // поэтому только администратор. Для GitHub Enterprise достаточно токена в .env.
  loginFromBot: {
    command: OPENCODE_LOGIN,
    marker: () => opencodeLoginMarker(),
    admin: true,
  },
  // Личный вход: свои XDG-каталоги сотрудника; бесплатные модели OpenCode Zen работают и без входа.
  personal: {
    env: (who) => opencodePersonalEnv(who),
    status: (who) => (opencodePersonalHasLogin(who) ? 'login' : 'unknown'),
    loginRequired: false,
    login: { command: OPENCODE_PERSONAL_LOGIN, env: (who) => opencodePersonalEnv(who), marker: (who) => opencodePersonalMarker(who) },
    // «Выйти» убирает только вход (записи входа в opencode.db, auth.json и отметку бота): сессии, логи и кэш остаются
    logout: (who) => opencodePersonalLogout(who),
    // доступ отозван: папки OpenCode сотрудника (данные, настройки, кэш, состояние) удаляются целиком
    wipe: (who) => opencodePersonalWipe(who),
  },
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
  // права пользователя приложения — правилами по путям (who.app.writable, helpers/opencode.mjs); требуют живой проверки версии
  appWritable: true,
  // ключ Google администратора личному входу не передаётся; в изолированной среде приложения XDG-каталоги всегда свои
  processEnv: (who) => ({
    OPENCODE_CONFIG_CONTENT: JSON.stringify(opencodeConfig(who)),
    ...(who?.envHome ? opencodePersonalEnv(who) : {}),
    ...(who?.auth?.mode === 'personal' ? {} : opencodeGoogleKey()),
  }),
  cleanText: (s) => s,
  // имя инструмента (bash, todowrite, webfetch…) — в title начального tool_call; в обновлениях и запросах разрешения
  // берётся вид действия
  toolName: (u) => (u.sessionUpdate === 'tool_call' && u.title) || u.kind || u.toolCallId || 'tool',
  toolDescription: (u) => u.rawInput?.description || '',
  toolTitle,
});
