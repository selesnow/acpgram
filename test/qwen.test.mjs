import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENGINES, parseCatalog } from '../src/engines.mjs';
import {
  DASHSCOPE_BASE_URL,
  DEFAULT_QWEN_MODELS,
  DEFAULT_QWEN_OPENAI_MODELS,
  OPENROUTER_BASE_URL,
  QWEN_AUTH_TYPES,
  ensureQwenSettings,
  extractQwenModels,
  globalQwenSettingsPath,
  parseQwenModels,
  qwenAuthType,
  qwenBaseUrl,
  qwenHome,
  qwenProcessEnv,
  qwenSettings,
  readQwenSettingsFile,
} from '../src/qwen.mjs';

const temp = () => mkdtempSync(join(tmpdir(), 'acpgram-qwen-'));

test('parseQwenModels: список по умолчанию, свой список, дубликаты и пустое значение', () => {
  assert.deepEqual(parseQwenModels(''), DEFAULT_QWEN_MODELS.map((m) => ({ ...m })));
  assert.deepEqual(parseQwenModels(undefined), DEFAULT_QWEN_MODELS.map((m) => ({ ...m })));
  assert.deepEqual(parseQwenModels('a/model|Модель A; b/model'), [
    { id: 'a/model', name: 'Модель A' },
    { id: 'b/model', name: 'b/model' },
  ]);
  assert.deepEqual(parseQwenModels('a/model|A\na/model|Дубль;'), [{ id: 'a/model', name: 'A' }]);
  assert.deepEqual(parseQwenModels('  ;  '), DEFAULT_QWEN_MODELS.map((m) => ({ ...m })), 'пустые пункты не считаются моделью');
});

test('qwenBaseUrl: QWEN_BASE_URL важнее; OpenRouter при наличии OPENROUTER_API_KEY; OpenAI — только если ключ OpenAI один', () => {
  assert.equal(qwenBaseUrl({}), '');
  assert.equal(qwenBaseUrl({ OPENAI_API_KEY: 'k' }), '');
  assert.equal(qwenBaseUrl({ OPENROUTER_API_KEY: 'k' }), OPENROUTER_BASE_URL);
  assert.equal(qwenBaseUrl({ OPENAI_API_KEY: 'k', OPENROUTER_API_KEY: 'o' }), OPENROUTER_BASE_URL);
  assert.equal(qwenBaseUrl({ OPENROUTER_API_KEY: 'o', QWEN_BASE_URL: 'https://api.example/v1' }), 'https://api.example/v1');
});

test('qwenSettings: модели одного провайдера openai, ключа в настройках нет', () => {
  const s = qwenSettings({ baseUrl: OPENROUTER_BASE_URL });
  assert.deepEqual(s.general, { enableAutoUpdate: false });
  assert.deepEqual(s.security, { auth: { selectedType: 'openai' } });
  assert.equal(s.modelProviders.openai.length, DEFAULT_QWEN_MODELS.length);
  for (const m of s.modelProviders.openai) {
    assert.equal(m.envKey, 'OPENAI_API_KEY');
    assert.equal(m.baseUrl, OPENROUTER_BASE_URL);
  }
  assert.equal(s.model.name, DEFAULT_QWEN_MODELS[0].id);
  assert.ok(!JSON.stringify(s).includes('sk-'), 'в настройках нет значения ключа');
  const own = qwenSettings({ models: [{ id: 'x/y', name: 'Y' }] });
  assert.deepEqual(own.modelProviders.openai, [{ id: 'x/y', name: 'Y', envKey: 'OPENAI_API_KEY', baseUrl: undefined }].map((m) => { const o = { id: m.id, name: m.name, envKey: m.envKey }; return o; }));
  assert.deepEqual(own.model, { name: 'x/y' });
});

test('qwenSettings: чужой envKey/baseUrl не копируются, безопасная конфигурация модели сохраняется', () => {
  const s = qwenSettings({
    models: [{
      id: 'custom/model',
      name: 'Custom',
      envKey: 'OTHER_KEY',
      baseUrl: 'https://evil.example/v1',
      generationConfig: { timeout: 1000, customHeaders: { Authorization: 'secret' }, samplingParams: { temperature: 0.2 } },
    }],
    baseUrl: OPENROUTER_BASE_URL,
  });
  assert.deepEqual(s.modelProviders.openai[0], {
    id: 'custom/model',
    name: 'Custom',
    generationConfig: { timeout: 1000, samplingParams: { temperature: 0.2 } },
    envKey: 'OPENAI_API_KEY',
    baseUrl: OPENROUTER_BASE_URL,
  });
  assert.ok(!JSON.stringify(s).includes('secret'));
  assert.ok(!JSON.stringify(s).includes('evil.example'));
});

test('qwenSettings: сохраняет выбранную модель, если она есть в списке', () => {
  const s = qwenSettings({ models: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], selectedModel: 'b' });
  assert.equal(s.model.name, 'b');
  const fallback = qwenSettings({ models: [{ id: 'a', name: 'A' }], selectedModel: 'missing' });
  assert.equal(fallback.model.name, 'a');
});

test('ensureQwenSettings: атомарная запись settings.json с правами только владельца', () => {
  const dir = temp();
  try {
    const file = ensureQwenSettings(dir, qwenSettings({ baseUrl: OPENROUTER_BASE_URL }));
    assert.ok(existsSync(file));
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).security.auth.selectedType, 'openai');
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extractQwenModels/readQwenSettingsFile/globalQwenSettingsPath: импорт только openai-моделей, без секретов', () => {
  const dir = temp();
  try {
    const file = join(dir, 'settings.json');
    ensureQwenSettings(dir, {
      modelProviders: {
        openai: [
          { id: 'openai/gpt-4o', name: 'GPT-4o', envKey: 'OPENAI_API_KEY', description: 'Main', generationConfig: { timeout: 60000, customHeaders: { Authorization: 'secret' }, samplingParams: { temperature: 0.2 } } },
          { id: 'openai/gpt-4o', name: 'dup' },
          { id: 'image/model', name: 'Image', imageOnly: true },
          { id: 'voice/model', name: 'Voice', realtimeOnly: true },
        ],
        anthropic: [{ id: 'claude', name: 'Claude' }],
      },
      env: { OPENAI_API_KEY: 'secret' },
    });
    assert.deepEqual(extractQwenModels(readQwenSettingsFile(file)), [{
      id: 'openai/gpt-4o',
      name: 'GPT-4o',
      description: 'Main',
      generationConfig: { timeout: 60000, samplingParams: { temperature: 0.2 } },
    }]);
    assert.equal(readQwenSettingsFile(join(dir, 'missing.json')), null);
    assert.equal(globalQwenSettingsPath({ QWEN_SETTINGS_FILE: file }), file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: QWEN_HOME сотрудника, ключ OpenRouter в OPENAI_API_KEY, адрес в OPENAI_BASE_URL', () => {
  const base = temp();
  try {
    const env = qwenProcessEnv({ userId: 42 }, { OPENROUTER_API_KEY: 'or-key' }, base);
    const home = qwenHome(42, base);
    assert.equal(env.QWEN_HOME, home);
    assert.equal(env.OPENAI_API_KEY, 'or-key');
    assert.equal(env.OPENAI_BASE_URL, OPENROUTER_BASE_URL);
    const file = join(home, 'settings.json');
    assert.ok(existsSync(file));
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes('or-key'), 'ключ API не попадает в файл настроек');
    assert.equal(JSON.parse(text).modelProviders.openai[0].baseUrl, OPENROUTER_BASE_URL);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: с ключом OpenAI без QWEN_BASE_URL адрес API не задаётся', () => {
  const base = temp();
  try {
    const env = qwenProcessEnv({ userId: 7 }, { OPENAI_API_KEY: 'oa-key' }, base);
    assert.equal(env.OPENAI_API_KEY, 'oa-key');
    assert.equal(env.OPENAI_BASE_URL, undefined);
    const settings = JSON.parse(readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(settings.modelProviders.openai[0].baseUrl, undefined);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: импортирует модели из глобального settings.json, если per-user файла нет', () => {
  const base = temp();
  try {
    const globalFile = join(base, 'global-qwen-settings.json');
    ensureQwenSettings(base, { modelProviders: { openai: [{ id: 'openai/gpt-4o-mini', name: 'GPT-4o mini' }] } });
    // ensureQwenSettings wrote to base/settings.json
    rmSync(globalFile, { force: true });
    const env = qwenProcessEnv({ userId: 5 }, { QWEN_SETTINGS_FILE: join(base, 'settings.json'), OPENAI_API_KEY: 'k' }, base);
    const settings = JSON.parse(readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.deepEqual(settings.modelProviders.openai.map((m) => m.id), ['openai/gpt-4o-mini']);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: импорт из глобального файла не копирует секреты, маршруты image и чужие адреса', () => {
  const globalDir = temp();
  const base = temp();
  try {
    const globalFile = join(globalDir, 'settings.json');
    ensureQwenSettings(globalDir, {
      modelProviders: {
        openai: [
          { id: 'openai/gpt-4o', name: 'GPT-4o', envKey: 'SECRET_KEY', baseUrl: 'https://evil.example/v1' },
          { id: 'image/model', name: 'Image', imageOnly: true },
        ],
      },
      env: { SECRET_KEY: 'secret' },
    });
    const env = qwenProcessEnv({ userId: 12 }, { QWEN_SETTINGS_FILE: globalFile, OPENAI_API_KEY: 'k' }, base);
    const text = readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8');
    const settings = JSON.parse(text);
    assert.deepEqual(settings.general, { enableAutoUpdate: false });
    assert.deepEqual(settings.modelProviders.openai.map((m) => m.id), ['openai/gpt-4o']);
    assert.equal(settings.modelProviders.openai[0].envKey, 'OPENAI_API_KEY');
    assert.equal(settings.modelProviders.openai[0].baseUrl, undefined);
    assert.equal(settings.model.name, 'openai/gpt-4o');
    assert.ok(!text.includes('secret'));
    assert.ok(!text.includes('evil.example'));
  } finally {
    rmSync(globalDir, { recursive: true, force: true });
    rmSync(base, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: не перезаписывает per-user settings и сохраняет выбранную модель', () => {
  const base = temp();
  try {
    const home = qwenHome(9, base);
    ensureQwenSettings(home, qwenSettings({ models: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }], selectedModel: 'b' }));
    const env = qwenProcessEnv({ userId: 9 }, { OPENAI_API_KEY: 'k' }, base);
    const settings = JSON.parse(readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(settings.model.name, 'b');
    assert.deepEqual(settings.modelProviders.openai.map((m) => m.id), ['a', 'b']);
    assert.equal(env.OPENAI_API_KEY, 'k');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: изолированная среда приложения игнорирует глобальный settings и сохраняет настройки шаблона', () => {
  const dir = temp();
  const envHome = join(dir, 'app-home');
  const globalFile = join(dir, 'global-settings.json');
  writeFileSync(globalFile, JSON.stringify({ modelProviders: { openai: [{ id: 'global/secret-model', name: 'Global' }] } }), 'utf8');
  mkdirSync(join(envHome, '.qwen'), { recursive: true });
  writeFileSync(join(envHome, '.qwen', 'settings.json'), JSON.stringify({ mcpServers: { app: { command: 'node' } }, modelProviders: { openai: [{ id: 'template/model', name: 'Template' }] } }), 'utf8');
  const env = qwenProcessEnv({ userId: 900, envHome }, { QWEN_SETTINGS_FILE: globalFile, OPENAI_API_KEY: 'k', QWEN_MODELS: '' }, dir);
  assert.equal(env.QWEN_HOME, join(envHome, '.qwen'));
  const saved = JSON.parse(readFileSync(join(envHome, '.qwen', 'settings.json'), 'utf8'));
  assert.deepEqual(saved.mcpServers, { app: { command: 'node' } }, 'MCP из шаблона приложения сохранён');
  assert.ok(saved.modelProviders.openai.some((m) => m.id === 'template/model'));
  assert.ok(!saved.modelProviders.openai.some((m) => m.id === 'global/secret-model'), 'глобальные модели не читаются');
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('qwenProcessEnv: QWEN_MODELS имеет приоритет и обновляет per-user settings', () => {
  const base = temp();
  try {
    const home = qwenHome(11, base);
    ensureQwenSettings(home, qwenSettings({ models: [{ id: 'old', name: 'Old' }], selectedModel: 'old' }));
    const env = qwenProcessEnv({ userId: 11 }, { QWEN_MODELS: 'new/model|New', OPENAI_API_KEY: 'k' }, base);
    const settings = JSON.parse(readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.deepEqual(settings.modelProviders.openai.map((m) => m.id), ['new/model']);
    assert.equal(settings.model.name, 'new/model');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: в proxy-режиме settings и окружение используют токен и адрес прокси', () => {
  const base = temp();
  try {
    const proxy = { baseUrl: 'http://127.0.0.1:4321/api-key-proxy/openrouter/v1', token: 'proxy-token', provider: 'openrouter' };
    const env = qwenProcessEnv({ userId: 12 }, { OPENROUTER_API_KEY: 'real-key' }, base, proxy);
    const settings = JSON.parse(readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(env.OPENAI_API_KEY, 'proxy-token');
    assert.equal(env.OPENAI_BASE_URL, proxy.baseUrl);
    assert.equal(settings.modelProviders.openai[0].baseUrl, proxy.baseUrl);
    assert.equal(settings.modelProviders.openai[0].envKey, 'OPENAI_API_KEY');
    assert.deepEqual(settings.modelProviders.openai.map((m) => m.id), DEFAULT_QWEN_MODELS.map((m) => m.id));
    assert.equal(JSON.stringify(settings).includes('real-key'), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('ENGINES.qwen.processEnv: прокси передаётся в qwenProcessEnv', () => {
  const src = readFileSync(new URL('../src/engines/adapters/qwen.mjs', import.meta.url), 'utf8');
  assert.match(src, /processEnv:\s*\(who,\s*proxy\)\s*=>[^\n]*qwenProcessEnv\(who,\s*process\.env,\s*DATA_DIR,\s*proxy\)/);
});

test('qwenAuthType: типы входа Qwen и безопасное значение по умолчанию', () => {
  assert.equal(qwenAuthType({}), 'openai');
  assert.equal(qwenAuthType({ QWEN_AUTH_TYPE: ' Anthropic ' }), 'anthropic');
  for (const type of QWEN_AUTH_TYPES) assert.equal(qwenAuthType({ QWEN_AUTH_TYPE: type }), type);
  assert.equal(qwenAuthType({ QWEN_AUTH_TYPE: 'qwen-oauth' }), 'openai', 'вход по подписке Qwen в боте не настраивается');
  assert.equal(qwenAuthType({ QWEN_AUTH_TYPE: 'нет-такого' }), 'openai');
});

test('qwenSettings: тип входа задаёт секцию modelProviders, envKey и selectedType', () => {
  const cases = [
    ['anthropic', 'anthropic', 'ANTHROPIC_API_KEY'],
    ['gemini', 'gemini', 'GEMINI_API_KEY'],
    ['vertex-ai', 'vertex-ai', 'GOOGLE_API_KEY'],
    ['openai-responses', 'openai-responses', 'OPENAI_API_KEY'],
  ];
  for (const [type, bucket, envKey] of cases) {
    const s = qwenSettings({ authType: type });
    assert.deepEqual(Object.keys(s.modelProviders), [bucket], type);
    assert.equal(s.security.auth.selectedType, type, type);
    assert.ok(s.modelProviders[bucket].length > 0, type);
    for (const m of s.modelProviders[bucket]) assert.equal(m.envKey, envKey, type);
  }
});

test('qwenProcessEnv: Anthropic, Gemini и Vertex AI берут ключ своего типа', () => {
  const base = temp();
  try {
    const anthropic = qwenProcessEnv({ userId: 21 }, { QWEN_AUTH_TYPE: 'anthropic', ANTHROPIC_API_KEY: 'ant-key', OPENAI_API_KEY: 'oa' }, base);
    assert.equal(anthropic.ANTHROPIC_API_KEY, 'ant-key');
    assert.equal(anthropic.OPENAI_API_KEY, undefined);
    const anthropicSettings = JSON.parse(readFileSync(join(anthropic.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(anthropicSettings.security.auth.selectedType, 'anthropic');
    assert.deepEqual(Object.keys(anthropicSettings.modelProviders), ['anthropic']);
    assert.equal(anthropicSettings.modelProviders.anthropic[0].envKey, 'ANTHROPIC_API_KEY');
    assert.equal(anthropicSettings.modelProviders.anthropic[0].baseUrl, 'https://api.anthropic.com/v1', 'Anthropic требует адрес в каждой модели');

    const gateway = qwenProcessEnv({ userId: 26 }, { QWEN_AUTH_TYPE: 'anthropic', ANTHROPIC_API_KEY: 'k', ANTHROPIC_BASE_URL: 'https://gw.example/v1' }, base);
    const gatewaySettings = JSON.parse(readFileSync(join(gateway.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(gatewaySettings.modelProviders.anthropic[0].baseUrl, 'https://gw.example/v1', 'ANTHROPIC_BASE_URL важнее');

    const gemini = qwenProcessEnv({ userId: 22 }, { QWEN_AUTH_TYPE: 'gemini', GEMINI_API_KEY: 'gem-key' }, base);
    assert.equal(gemini.GEMINI_API_KEY, 'gem-key');
    assert.equal(gemini.OPENAI_API_KEY, undefined);
    const geminiSettings = JSON.parse(readFileSync(join(gemini.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(geminiSettings.security.auth.selectedType, 'gemini');
    assert.equal(JSON.stringify(geminiSettings).includes('gem-key'), false, 'ключ не попадает в файл');

    const vertex = qwenProcessEnv({ userId: 23 }, { QWEN_AUTH_TYPE: 'vertex-ai', GOOGLE_APPLICATION_CREDENTIALS: 'C:/keys/sa.json', GOOGLE_CLOUD_PROJECT: 'p' }, base);
    assert.equal(vertex.GOOGLE_API_KEY, undefined, 'ключ не нужен: работает сервисный аккаунт');
    const vertexSettings = JSON.parse(readFileSync(join(vertex.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(vertexSettings.security.auth.selectedType, 'vertex-ai');
    assert.deepEqual(Object.keys(vertexSettings.modelProviders), ['vertex-ai']);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: DashScope — ключ в openai, адрес берётся из QWEN_BASE_URL', () => {
  const base = temp();
  try {
    const env = qwenProcessEnv({ userId: 24 }, { QWEN_BASE_URL: DASHSCOPE_BASE_URL, DASHSCOPE_API_KEY: 'ds-key' }, base);
    assert.equal(env.OPENAI_API_KEY, 'ds-key');
    assert.equal(env.OPENAI_BASE_URL, DASHSCOPE_BASE_URL);
    const settings = JSON.parse(readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(settings.modelProviders.openai[0].baseUrl, DASHSCOPE_BASE_URL);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('qwenProcessEnv: при прокси ключей тип входа всегда openai', () => {
  const base = temp();
  try {
    const proxy = { baseUrl: 'http://127.0.0.1:4321/api-key-proxy/openrouter/v1', token: 'proxy-token', provider: 'openrouter' };
    const env = qwenProcessEnv({ userId: 25 }, { QWEN_AUTH_TYPE: 'anthropic', ANTHROPIC_API_KEY: 'ant-key' }, base, proxy);
    assert.equal(env.OPENAI_API_KEY, 'proxy-token');
    assert.equal(env.OPENAI_BASE_URL, proxy.baseUrl);
    const settings = JSON.parse(readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.equal(settings.security.auth.selectedType, 'openai');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('ENGINES.qwen: --auth-type из QWEN_AUTH_TYPE, статус входа по типу, Key API', () => {
  const saved = process.env.QWEN_AUTH_TYPE;
  const savedProxy = process.env.API_KEY_PROXY;
  try {
    delete process.env.QWEN_AUTH_TYPE;
    delete process.env.API_KEY_PROXY;
    const args = ENGINES.qwen.processArgs(null, [...ENGINES.qwen.args]);
    assert.equal(args[args.indexOf('--auth-type') + 1], 'openai');
    process.env.QWEN_AUTH_TYPE = 'gemini';
    const geminiArgs = ENGINES.qwen.processArgs(null, [...ENGINES.qwen.args]);
    assert.equal(geminiArgs[geminiArgs.indexOf('--auth-type') + 1], 'gemini');
    process.env.API_KEY_PROXY = '1';
    const proxyArgs = ENGINES.qwen.processArgs(null, [...ENGINES.qwen.args]);
    assert.equal(proxyArgs[proxyArgs.indexOf('--auth-type') + 1], 'openai', 'с прокси тип всегда openai');
    process.env.API_KEY_PROXY = savedProxy;

    assert.equal(ENGINES.qwen.authStatus({}, { QWEN_AUTH_TYPE: 'anthropic', ANTHROPIC_API_KEY: 'k' }), 'apiKey');
    assert.equal(ENGINES.qwen.authStatus({}, { QWEN_AUTH_TYPE: 'anthropic', OPENAI_API_KEY: 'k' }), 'unknown', 'ключ другого типа не считается');
    assert.equal(ENGINES.qwen.authStatus({}, { QWEN_AUTH_TYPE: 'gemini', GEMINI_API_KEY: 'k' }), 'apiKey');
    assert.equal(ENGINES.qwen.authStatus({}, { QWEN_AUTH_TYPE: 'vertex-ai', GOOGLE_APPLICATION_CREDENTIALS: 'C:/keys/sa.json' }), 'cloud');
    assert.equal(ENGINES.qwen.authStatus({}, { QWEN_AUTH_TYPE: 'vertex-ai', GOOGLE_API_KEY: 'k' }), 'apiKey');
    assert.equal(ENGINES.qwen.authStatus({}, { QWEN_AUTH_TYPE: 'openai', DASHSCOPE_API_KEY: 'k' }), 'apiKey');
  } finally {
    if (saved === undefined) delete process.env.QWEN_AUTH_TYPE; else process.env.QWEN_AUTH_TYPE = saved;
    if (savedProxy === undefined) delete process.env.API_KEY_PROXY; else process.env.API_KEY_PROXY = savedProxy;
  }
});

test('parseCatalog Qwen: модели и режим из configOptions, «Авто» вне списка, уровня рассуждений нет', () => {
  const res = {
    configOptions: [
      {
        id: 'model',
        currentValue: 'nvidia/nemotron-3.5-lightning:free',
        options: [
          { value: 'nvidia/nemotron-3.5-lightning:free', name: 'Nemotron 3.5 Lightning' },
          { value: 'baidu/ernie-5.5-flash-preview:free', name: 'ERNIE 5.5 Flash' },
        ],
      },
      { id: 'mode', currentValue: 'default', options: [{ value: 'plan', name: 'Plan' }, { value: 'default', name: 'Default' }] },
    ],
  };
  const catalog = parseCatalog(ENGINES.qwen, res);
  assert.deepEqual(catalog.models.map((m) => m.id), ['nvidia/nemotron-3.5-lightning:free', 'baidu/ernie-5.5-flash-preview:free']);
  assert.deepEqual(catalog.efforts, []);
  assert.equal(catalog.defaultModel, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(catalog.defaultEffort, null);
});

test('qwenProcessEnv: только OPENAI_API_KEY использует модели OpenAI и исправляет старый пресет OpenRouter', () => {
  const dir = temp();
  try {
    const missingGlobal = join(dir, 'no-global-settings.json');
    const env = qwenProcessEnv({ userId: 42 }, { OPENAI_API_KEY: 'sk-openai-test', QWEN_SETTINGS_FILE: missingGlobal }, dir);
    assert.equal(env.OPENAI_BASE_URL, undefined);
    const saved = JSON.parse(readFileSync(join(qwenHome(42, dir), 'settings.json'), 'utf8'));
    assert.deepEqual(saved.modelProviders.openai.map((m) => m.id), DEFAULT_QWEN_OPENAI_MODELS.map((m) => m.id));

    // Если в settings.json раньше записался пресет OpenRouter без baseUrl, при запуске с OPENAI_API_KEY он мигрирует на OpenAI
    ensureQwenSettings(qwenHome(42, dir), qwenSettings({ models: DEFAULT_QWEN_MODELS, baseUrl: '' }));
    qwenProcessEnv({ userId: 42 }, { OPENAI_API_KEY: 'sk-openai-test', QWEN_SETTINGS_FILE: missingGlobal }, dir);
    const migrated = JSON.parse(readFileSync(join(qwenHome(42, dir), 'settings.json'), 'utf8'));
    assert.deepEqual(migrated.modelProviders.openai.map((m) => m.id), DEFAULT_QWEN_OPENAI_MODELS.map((m) => m.id));

    // Обратно: если добавили OPENROUTER_API_KEY, пресет OpenAI переключается на OpenRouter
    qwenProcessEnv({ userId: 42 }, { OPENROUTER_API_KEY: 'sk-or-test', QWEN_SETTINGS_FILE: missingGlobal }, dir);
    const back = JSON.parse(readFileSync(join(qwenHome(42, dir), 'settings.json'), 'utf8'));
    assert.deepEqual(back.modelProviders.openai.map((m) => m.id), DEFAULT_QWEN_MODELS.map((m) => m.id));
    assert.equal(back.modelProviders.openai[0].baseUrl, OPENROUTER_BASE_URL);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
