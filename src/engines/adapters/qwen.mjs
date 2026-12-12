import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_DIR } from '../../app.mjs';
import { DASHSCOPE_BASE_URL, qwenAuthType, qwenProcessEnv } from '../../qwen.mjs';
import { defineEngine, envMode } from '../contract.mjs';
import { anyKey } from '../helpers/auth.mjs';
import { personalKeyStatus, removePersonalDir } from '../helpers/personal.mjs';

/** Ключи, которые Qwen принимает при типе входа openai (OpenRouter, OpenAI, DashScope): их может задать сотрудник. */
const QWEN_PERSONAL_KEYS = ['OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'DASHSCOPE_API_KEY'];
/** Как начинаются ключи провайдеров Qwen: сообщение не того вида бот не сохранит как ключ. */
const QWEN_KEY_PREFIX = { OPENROUTER_API_KEY: ['sk-or-'], OPENAI_API_KEY: ['sk-'], DASHSCOPE_API_KEY: ['sk-'] };
// Настройки администратора, которые не должны попасть личному входу: ключи, облако и адреса API (иначе ключ сотрудника
// ушёл бы на шлюз администратора, а модели его per-user settings.json подставились бы сотруднику).
const QWEN_ADMIN_ENV = new Set([
  'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'DASHSCOPE_API_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_GENAI_USE_VERTEXAI',
  'OPENAI_BASE_URL', 'ANTHROPIC_BASE_URL', 'QWEN_BASE_URL', 'QWEN_MODELS', 'QWEN_SETTINGS_FILE',
]);

const isPersonalQwen = (who) => who?.auth?.mode === 'personal';

/** Окружение настроек Qwen сотрудника на личном ключе: окружение бота без ключей и адресов администратора плюс его ключи. */
function personalQwenEnv(who) {
  const out = {};
  for (const [name, value] of Object.entries(process.env)) if (!QWEN_ADMIN_ENV.has(name.toUpperCase())) out[name] = value;
  for (const name of QWEN_PERSONAL_KEYS) if (String(who?.auth?.keys?.[name] ?? '').trim()) out[name] = who.auth.keys[name];
  out.QWEN_AUTH_TYPE = 'openai'; // личные ключи — только типа openai; тип входа администратора здесь ни при чём
  // адрес API — по ключу сотрудника: только ключ DashScope → совместимый API DashScope (иначе ключ ушёл бы в OpenAI);
  // OpenRouter qwenBaseUrl выбирает сам, у ключа OpenAI адрес по умолчанию (OPENAI_BASE_URL администратора вычищен)
  if (out.DASHSCOPE_API_KEY && !out.OPENAI_API_KEY && !out.OPENROUTER_API_KEY) out.QWEN_BASE_URL = DASHSCOPE_BASE_URL;
  return out;
}

const QWEN_EXIT_PLAN = {
  proceed_always: 'auto-edit',
  proceed_once: 'default',
};

const qwenPlanMode = (o) => {
  if (o.optionId === 'restore_previous') {
    const mode = /restore previous mode \((.+?)\)/i.exec(o.name ?? '')?.[1]?.trim().toLowerCase().replace(/_/g, '-');
    return mode === 'autoedit' ? 'auto-edit' : mode || 'auto';
  }
  return QWEN_EXIT_PLAN[o.optionId] ?? null;
};

/** Qwen Code: OpenAI-совместимый API (OpenRouter или OpenAI), Anthropic, Gemini, Vertex AI либо готовый settings.json. */
async function configureQwen({ prompt, env, tc, askKey }) {
  const globalQwen = env.QWEN_SETTINGS_FILE || process.env.QWEN_SETTINGS_FILE || join(homedir(), '.qwen', 'settings.json');
  const hasGlobal = existsSync(globalQwen);
  console.log(tc('setup.qwenNote'));
  if (hasGlobal) console.log(tc('setup.qwenFound', { path: globalQwen }));
  const hasOpenRouter = !!(env.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY);
  const hasOpenAi = !!(env.OPENAI_API_KEY || process.env.OPENAI_API_KEY);
  const hasBase = !!(env.QWEN_BASE_URL || process.env.QWEN_BASE_URL);
  const hasAnthropic = !!(env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY);
  const hasGemini = !!(env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || env.GOOGLE_API_KEY || process.env.GOOGLE_API_KEY);
  const hasDashScope = !!(env.DASHSCOPE_API_KEY || process.env.DASHSCOPE_API_KEY);
  const detected = [
    hasOpenRouter ? 'OpenRouter' : null,
    hasOpenAi ? 'OPENAI_API_KEY' : null,
    hasBase ? 'QWEN_BASE_URL' : null,
    hasAnthropic ? 'ANTHROPIC_API_KEY' : null,
    hasGemini ? 'GEMINI_API_KEY' : null,
    hasDashScope ? 'DASHSCOPE_API_KEY' : null,
  ].filter(Boolean);
  if (detected.length) console.log(tc('setup.qwenDetected', { list: detected.join(', ') }));
  const def = hasOpenRouter ? '1' : (hasOpenAi || hasBase) ? '2' : hasAnthropic ? '4' : hasGemini ? '5' : hasDashScope ? '6' : hasGlobal ? '3' : '1';
  let mode = (await prompt.ask(tc('setup.qwenModeAsk'), def)).trim();
  if (!['1', '2', '3', '4', '5', '6'].includes(mode)) mode = def;
  if (mode === '1') {
    env.QWEN_AUTH_TYPE = 'openai';
    await askKey('OPENROUTER_API_KEY', tc('setup.keyQwen'));
  } else if (mode === '2') {
    env.QWEN_AUTH_TYPE = 'openai';
    await askKey('OPENAI_API_KEY', tc('setup.keyQwenOpenAi'));
    const base = await prompt.ask(tc('setup.qwenBaseUrlOptional'), env.QWEN_BASE_URL || process.env.QWEN_BASE_URL || '');
    if (base) env.QWEN_BASE_URL = base;
  } else if (mode === '4') {
    env.QWEN_AUTH_TYPE = 'anthropic';
    await askKey('ANTHROPIC_API_KEY', tc('setup.keyQwenAnthropic'));
  } else if (mode === '5') {
    env.QWEN_AUTH_TYPE = 'gemini';
    await askKey('GEMINI_API_KEY', tc('setup.keyQwenGemini'));
  } else if (mode === '6') {
    env.QWEN_AUTH_TYPE = 'openai';
    env.QWEN_BASE_URL = DASHSCOPE_BASE_URL;
    await askKey('DASHSCOPE_API_KEY', tc('setup.keyQwenDashScope'));
  } else {
    console.log(tc('setup.qwenSkip'));
  }
}

/** Переменные ключей по типу входа Qwen: что считать ключом API для статуса в /engine. */
const STATUS_KEYS = {
  openai: ['OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'DASHSCOPE_API_KEY'],
  'openai-responses': ['OPENAI_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  'vertex-ai': ['GOOGLE_API_KEY'],
};

export default defineEngine({
  id: 'qwen',
  label: 'Qwen Code',
  short: 'Qwen',
  envVar: 'QWEN_COMMAND',
  // типы входа QWEN_AUTH_TYPE: openai (OpenRouter, OpenAI, DashScope), openai-responses, anthropic, gemini, vertex-ai
  apiKeys: ['OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'DASHSCOPE_API_KEY'],
  defaultCommand: 'qwen',
  args: ['--acp', '--auth-type', 'openai', '--channel', 'ACP'],
  versionArgs: ['--version'],
  install: 'npm i -g @qwen-code/qwen-code@0.29.0 (тип входа — QWEN_AUTH_TYPE: OpenRouter/OpenAI/DashScope, Anthropic, Gemini или Vertex AI; список моделей — QWEN_MODELS)',
  installKey: 'install.qwen',
  defaultOrder: 5,
  minVersion: '0.29.0',
  // версия, на которой проверена интеграция; более новая — доступна с предупреждением
  testedVersion: '0.29.0',
  strictVersion: true,
  update: 'npm i -g @qwen-code/qwen-code@0.29.0',
  proxyProvider: (env) => (env.OPENROUTER_API_KEY ? 'openrouter' : env.OPENAI_API_KEY ? 'openai' : null),
  proxyEnv: (proxy) => ({ OPENAI_API_KEY: proxy.token, QWEN_BASE_URL: proxy.baseUrl }),
  // бот передаёт тип входа флагом и в settings.json; при прокси ключей всегда openai — токен и адрес даёт прокси
  processArgs: (who, argv) => {
    const type = isPersonalQwen(who) ? 'openai' : process.env.API_KEY_PROXY ? 'openai' : qwenAuthType(process.env);
    const at = argv.indexOf('--auth-type');
    return at < 0 || argv[at + 1] === type ? argv : argv.map((value, i) => (i === at + 1 ? type : value));
  },
  // секреты, которые не проходят как ключи провайдеров: DashScope, сервисный аккаунт и проект Vertex AI
  authEnv: ['DASHSCOPE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_LOCATION', 'GOOGLE_GENAI_USE_VERTEXAI'],
  authStatus: (_who, env = process.env) => {
    const type = qwenAuthType(env);
    const keys = STATUS_KEYS[type] ?? STATUS_KEYS.openai;
    if (type === 'vertex-ai' && String(env.GOOGLE_APPLICATION_CREDENTIALS ?? '').trim()) return 'cloud';
    return anyKey(env, keys) ? 'apiKey' : 'unknown';
  },
  configDirs: ['.qwen'],
  sandboxEnv: ['QWEN_BASE_URL', 'QWEN_HOME'],
  // Служебная переменная бота (путь к глобальному settings.json) агенту не нужна.
  hiddenEnv: ['QWEN_SETTINGS_FILE'],
  setup: { configure: configureQwen },
  // ACP-режимы Qwen: plan / default / auto-edit / auto (классификатор) / yolo; по умолчанию сессия стартует в auto,
  // поэтому режим задаём всегда. «Полный» — auto (правки и команды без подтверждений классификатора).
  modes: { read: 'plan', normal: 'default', full: 'auto' },
  modeRank: ['plan', 'default', 'auto-edit', 'auto', 'yolo'],
  // модели и режим — настройки сессии (configOptions model / mode); уровня рассуждений у OpenAI-совместимых моделей нет
  modelSource: 'config',
  effortConfig: null,
  adminMode: envMode('QWEN_ADMIN_MODE', 'yolo', ['plan', 'default', 'auto-edit', 'auto', 'yolo']),
  optionMode: (o) => qwenPlanMode(o),
  // настройки моделей и каталог QWEN_HOME — на каждого сотрудника (файл создаёт бот, ключа в нём нет)
  // личный ключ: настройки и ключ собирает personal.env (процессу не должен достаться ключ администратора)
  processEnv: (who, proxy) => (isPersonalQwen(who) ? {} : qwenProcessEnv(who, process.env, DATA_DIR, proxy)),
  // Личный режим — свой ключ OpenRouter, OpenAI или DashScope (тип входа openai): нативного входа у Qwen Code нет.
  // По умолчанию движок общий: сотрудник сам задаёт свой ключ командой /login.
  personal: {
    defaultMode: 'shared',
    keys: QWEN_PERSONAL_KEYS.map((name) => ({ name, prefix: QWEN_KEY_PREFIX[name] })),
    // personal: true — не читать per-user settings.json администратора (иначе его модели и адрес API достались бы сотруднику)
    env: (who) => qwenProcessEnv(who, personalQwenEnv(who), DATA_DIR, null, { personal: true }),
    status: personalKeyStatus(QWEN_PERSONAL_KEYS),
    logout: () => {},
    // доступ отозван: каталог Qwen сотрудника (настройки и сессии) удаляется целиком
    wipe: (who) => removePersonalDir(who?.userId, '.qwen'),
  },
  cleanText: (s) => s,
  // имя инструмента — в _meta.toolName (read_file, run_shell_command…), иначе заголовок или вид действия
  toolName: (u) => u._meta?.toolName || u.title || u.kind || u.toolCallId || 'tool',
  toolDescription: (u) => u.rawInput?.description || '',
  // Qwen предупреждает о неподдерживаемой версии Node и о непонятном шаблоне в Windows — к работе не относится
  quietStderr: /^(?:Warning: Node\.js|INFO: Could not find files)/,
});
