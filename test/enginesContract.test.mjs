import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ENGINE_CONTRACT_VERSION, defineEngine, envMode, validateEngine } from '../src/engines/contract.mjs';
import { messages_engine } from '../src/i18n/messages/engine.mjs';
import {
  ADAPTERS,
  ENGINES,
  createAgent,
  engineCommand,
  engineProviderKeys,
  engineMode,
  modeAllowed,
  parseCatalog,
  permissionOptions,
  selectionRequest,
} from '../src/engines.mjs';

const LEVEL_KEYS = ['read', 'normal', 'full'];
const FAKE = fileURLToPath(new URL('./fixtures/fake-agent.mjs', import.meta.url));

const minimal = () => ({
  id: 'test',
  label: 'Test',
  short: 'Test',
  envVar: 'TEST_COMMAND',
  defaultCommand: 'test',
  install: 'npm i -g test',
  apiKeys: ['OPENAI_API_KEY'],
  modes: { read: 'plan', normal: 'default', full: 'auto' },
  adminMode: 'auto',
  modeRank: ['plan', 'default', 'auto'],
  cleanText: (s) => s,
  toolName: () => 'tool',
});

test('контракт: версия объявлена', () => {
  assert.equal(ENGINE_CONTRACT_VERSION, 1);
});

test('реестр: каждый движок проходит контракт v1', () => {
  for (const engine of Object.values(ENGINES)) {
    assert.equal(validateEngine(engine), engine, engine.id);
  }
});

test('адаптеры: id совпадает с именем файла и ключом реестра, порядок сохранён', async () => {
  const names = ['gemini', 'claude', 'agy', 'codex', 'qwen', 'grok', 'opencode', 'copilot'];
  assert.deepEqual(ADAPTERS.map((engine) => engine.id), names);
  assert.deepEqual(Object.keys(ENGINES), names);
  for (const name of names) {
    const { default: engine } = await import(`../src/engines/adapters/${name}.mjs`);
    assert.equal(engine.id, name, name);
    assert.equal(ENGINES[name], engine, name);
    assert.equal(validateEngine(engine), engine, name);
  }
});

test('реестр: у каждого движка режимы для всех уровней, администратора и modeRank', () => {
  for (const engine of Object.values(ENGINES)) {
    for (const level of LEVEL_KEYS) assert.ok(engine.modes[level], `${engine.id}: режим для ${level}`);
    assert.ok(engine.adminMode, `${engine.id}: режим администратора`);
    for (const mode of [...Object.values(engine.modes), engine.adminMode]) {
      assert.ok(engine.modeRank.includes(mode), `${engine.id}: modeRank без «${mode}»`);
    }
  }
});

test('реестр: apiKeys задан явно, proxyProvider возвращает известного провайдера или null', () => {
  for (const engine of Object.values(ENGINES)) {
    assert.ok(engine.apiKeys === null || Array.isArray(engine.apiKeys), `${engine.id}: apiKeys`);
    if (typeof engine.proxyProvider === 'function') {
      const provider = engine.proxyProvider({});
      assert.ok(provider === null || ['google', 'anthropic', 'openai', 'openrouter'].includes(provider), `${engine.id}: провайдер`);
      const real = engine.proxyProvider({ GEMINI_API_KEY: 'x', ANTHROPIC_API_KEY: 'x', OPENAI_API_KEY: 'x', OPENROUTER_API_KEY: 'x' });
      assert.ok(['google', 'anthropic', 'openai', 'openrouter'].includes(real), `${engine.id}: провайдер при заданных ключах`);
    }
  }
});

test('реестр без прототипа и заморожен: движок нельзя подменить из callback-данных', () => {
  assert.equal(Object.getPrototypeOf(ENGINES), null);
  assert.ok(Object.isFrozen(ENGINES));
  assert.equal(Object.hasOwn(ENGINES, '__proto__'), false);
});

test('defineEngine: заполняет безопасные значения по умолчанию и замораживает адаптер', () => {
  const engine = defineEngine(minimal());
  assert.deepEqual(engine.args, []);
  assert.deepEqual(engine.versionArgs, ['--version']);
  assert.equal(engine.modelSource, 'config');
  assert.equal(engine.defaultAllowed, true);
  assert.ok(Object.isFrozen(engine));
  assert.ok(Object.isFrozen(engine.modes));
  assert.ok(Object.isFrozen(engine.modeRank));
  assert.throws(() => {
    engine.args.push('--evil');
  }, TypeError);
});

test('defineEngine: неверный адаптер падает при загрузке с id и полем', () => {
  const cases = [
    [() => ({ ...minimal(), id: '' }), /id:/],
    [() => { const e = minimal(); delete e.label; return e; }, /label:/],
    [() => ({ ...minimal(), args: '--acp' }), /args:/],
    [() => ({ ...minimal(), modes: { read: 'plan', normal: 'default' } }), /modes\.full:/],
    [() => ({ ...minimal(), adminMode: '' }), /adminMode:/],
    [() => ({ ...minimal(), modeRank: ['plan', 'default'] }), /modeRank/],
    [() => ({ ...minimal(), apiKeys: undefined }), /apiKeys:/],
    [() => ({ ...minimal(), apiKeys: 'OPENAI_API_KEY' }), /apiKeys:/],
    [() => ({ ...minimal(), cleanText: 'no' }), /cleanText:/],
    [() => ({ ...minimal(), toolName: null }), /toolName:/],
    [() => ({ ...minimal(), modelSource: 'magic' }), /modelSource:/],
    [() => ({ ...minimal(), proxyProvider: () => 'unknown' }), /proxyProvider:/],
    [() => ({ ...minimal(), reverseRequests: { 'x.ai/ask': 'onUnknown' } }), /reverseRequests/],
  ];
  for (const [make, pattern] of cases) {
    assert.throws(() => defineEngine(make()), pattern);
  }
});

test('createAgent: processArgs не видит wrap.args, обёртка остаётся префиксом', () => {
  const engine = defineEngine({ ...minimal(), args: ['serve'], processArgs: (_who, argv) => ['--flag', ...argv] });
  const wrap = { command: 'bwrap', args: ['bwrap', '--', 'engine'], env: (env) => env };
  const agent = createAgent(engine, { cwd: process.cwd(), wrap, launch: false });
  assert.deepEqual(agent.args, ['bwrap', '--', 'engine', '--flag', 'serve']);
});

test('engineCommand: envVar важнее defaultCommand у каждого адаптера', () => {
  for (const engine of ADAPTERS) {
    const saved = process.env[engine.envVar];
    try {
      delete process.env[engine.envVar];
      assert.equal(engineCommand(engine), engine.defaultCommand, engine.id);
      process.env[engine.envVar] = `/custom/${engine.id}`;
      assert.equal(engineCommand(engine), `/custom/${engine.id}`, engine.id);
    } finally {
      if (saved === undefined) delete process.env[engine.envVar];
      else process.env[engine.envVar] = saved;
    }
  }
});

test('engineMode: режим для всех уровней, администратора и неизвестного уровня', () => {
  for (const engine of ADAPTERS) {
    for (const level of LEVEL_KEYS) {
      const mode = engineMode(engine, { level });
      assert.ok(Object.values(engine.modes).includes(mode), `${engine.id}: ${level} → ${mode}`);
    }
    assert.equal(engineMode(engine, { admin: true }), engine.adminMode, engine.id);
    assert.equal(engineMode(engine, { level: 'unknown' }), engine.modes.read, engine.id);
  }
});

test('selectionRequest: правильный ACP-метод для модели и уровня рассуждений', () => {
  for (const engine of ADAPTERS) {
    const [modelMethod, modelParams] = selectionRequest(engine, 's1', 'model', 'm1');
    if (engine.modelSource === 'models') {
      assert.equal(modelMethod, 'session/set_model', engine.id);
      assert.deepEqual(modelParams, { sessionId: 's1', modelId: 'm1' }, engine.id);
    } else {
      assert.equal(modelMethod, 'session/set_config_option', engine.id);
      assert.deepEqual(modelParams, { sessionId: 's1', configId: 'model', value: 'm1' }, engine.id);
    }
    if (engine.effortConfig) {
      const [effortMethod, effortParams] = selectionRequest(engine, 's1', 'effort', 'high');
      assert.equal(effortMethod, 'session/set_config_option', engine.id);
      assert.deepEqual(effortParams, { sessionId: 's1', configId: engine.effortConfig, value: 'high' }, engine.id);
    }
  }
});

test('parseCatalog: пустой ответ и полный ответ разбираются у каждого адаптера', () => {
  for (const engine of ADAPTERS) {
    const empty = parseCatalog(engine, {});
    assert.ok(Array.isArray(empty.models), engine.id);
    assert.ok(Array.isArray(empty.efforts), engine.id);
    const full = parseCatalog(engine, {
      models: { currentModelId: 'agent-model', availableModels: [{ modelId: 'agent-model', name: 'Agent model' }] },
      configOptions: [
        { id: 'model', currentValue: 'config-model', options: [{ value: 'config-model', name: 'Config model' }] },
        ...(engine.effortConfig ? [{ id: engine.effortConfig, currentValue: 'high', options: [{ value: 'high', name: 'High' }] }] : []),
      ],
    });
    assert.ok(Array.isArray(full.models), engine.id);
    if (engine.modelSource === 'models') assert.ok(full.models.some((m) => m.id === 'agent-model'), engine.id);
    else assert.ok(full.models.some((m) => m.id === 'config-model'), engine.id);
    if (engine.effortConfig) assert.ok(full.efforts.some((e) => e.id === 'high'), engine.id);
  }
});

test('permissionOptions: без постоянных правил и без режима выше разрешённого', () => {
  const options = [
    { optionId: 'allow_once', kind: 'allow_once', name: 'Allow once' },
    { optionId: 'allow_always', kind: 'allow_always', name: 'Always' },
    { optionId: 'exit-plan-bypass', kind: 'other', name: 'Bypass' },
  ];
  for (const engine of ADAPTERS) {
    const allowed = engineMode(engine, { level: 'normal' });
    const result = permissionOptions(engine, options, allowed);
    assert.ok(result.length <= options.length, engine.id);
    for (const option of result) {
      assert.equal(Boolean(engine.permanentOption?.(option)), false, `${engine.id}: постоянное правило`);
      const target = engine.optionMode?.(option);
      if (target) assert.ok(modeAllowed(engine, target, allowed), `${engine.id}: выход за ${allowed}`);
    }
  }
});

test('фиктивный ACP: createAgent → init → prompt → close для каждого адаптера', { timeout: 120_000 }, async () => {
  for (const engine of ADAPTERS) {
    const saved = process.env[engine.envVar];
    process.env[engine.envVar] = process.execPath;
    // Проверяем общий путь createAgent: аргументы CLI и специфичные hooks движка покрыты отдельными тестами.
    const fake = { ...engine, args: [FAKE], processArgs: undefined, processEnv: undefined, launch: undefined };
    const agent = createAgent(fake, { cwd: process.cwd(), who: { level: 'read' } });
    try {
      const res = await agent.init(engineMode(engine, { level: 'read' }), { timeoutMs: 20_000 });
      assert.equal(res.sessionId, 's1', engine.id);
      const answer = await agent.prompt('ping');
      assert.equal(answer.stopReason, 'end_turn', engine.id);
      assert.ok(Array.isArray(answer._meta?.blocks), engine.id);
    } finally {
      agent.close();
      if (saved === undefined) delete process.env[engine.envVar];
      else process.env[engine.envVar] = saved;
    }
  }
});

test('контракт: id ограничен безопасным форматом', () => {
  for (const id of ['__proto__', 'constructor', 'a:b', '../x', 'A', 'a b']) {
    assert.throws(() => defineEngine({ ...minimal(), id }), /id:/, id);
  }
});

test('контракт: reverseRequests без прототипа и только с известными обработчиками', () => {
  const engine = defineEngine({ ...minimal(), reverseRequests: { 'x.ai/ask': 'onQuestion' } });
  assert.equal(Object.getPrototypeOf(engine.reverseRequests), null);
  assert.equal(Object.hasOwn(engine.reverseRequests, 'toString'), false);
  assert.equal(engine.reverseRequests['x.ai/ask'], 'onQuestion');
  assert.throws(() => defineEngine({ ...minimal(), reverseRequests: { 'x.ai/ask': 'onDelete' } }), /reverseRequests/);
});

test('контракт: loginFromBot — способ ACP или команда CLI и кому он доступен', () => {
  const acp = defineEngine({ ...minimal(), loginFromBot: { acp: 'chat-gpt-device-code', admin: true } });
  assert.equal(acp.loginFromBot.acp, 'chat-gpt-device-code');
  const command = defineEngine({ ...minimal(), loginFromBot: { command: ['login'], env: () => ({ HOME: '/x' }) } });
  assert.deepEqual(command.loginFromBot.command, ['login']);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: {} }), /loginFromBot/);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { acp: '' } }), /loginFromBot\.acp/);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { command: [] } }), /loginFromBot\.command/);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { command: ['x'], env: {} } }), /loginFromBot\.env/);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { command: ['x'], admin: 'yes' } }), /loginFromBot\.admin/);
  // ввод кода — только у команды; токен требует разбора и переменной
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { acp: 'x', prompt: true } }), /loginFromBot\.prompt/);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { command: ['x'], prompt: 'yes' } }), /loginFromBot\.prompt/);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { command: ['x'], marker: 'path' } }), /loginFromBot\.marker/);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { command: ['x'], capture: 'token' } }), /loginFromBot\.capture/);
  assert.throws(() => defineEngine({ ...minimal(), loginFromBot: { command: ['x'], capture: 'token', tokenPattern: /(\S+)/ } }), /loginFromBot\.capture/);
  const token = defineEngine({ ...minimal(), loginFromBot: { command: ['x'], capture: 'token', tokenPattern: /X=(\S+)/, tokenEnv: 'X_TOKEN', prompt: true, marker: () => '/tmp/x' } });
  assert.equal(token.loginFromBot.tokenEnv, 'X_TOKEN');
});

test('контракт: RegExp не замораживается, флаги g/y запрещены', () => {
  const quiet = /trace/;
  const engine = defineEngine({ ...minimal(), quietStderr: quiet });
  assert.equal(engine.quietStderr, quiet);
  assert.equal(engine.quietStderr.lastIndex, 0);
  assert.throws(() => defineEngine({ ...minimal(), quietStderr: /trace/g }), /quietStderr/);
  assert.throws(() => defineEngine({ ...minimal(), quietStderrBlock: { start: /a/y, end: /b/ } }), /quietStderrBlock/);
});

test('контракт: setup.keys единый формат и обязательный keysLaterKey', () => {
  const engine = defineEngine({ ...minimal(), setup: { keys: [{ name: 'FOO_API_KEY', label: 'Foo' }] } });
  assert.equal(engine.setup.keys[0].name, 'FOO_API_KEY');
  assert.throws(() => defineEngine({ ...minimal(), setup: { keys: [['FOO_API_KEY', 'Foo']] } }), /setup.keys/);
  assert.throws(() => defineEngine({ ...minimal(), setup: { keysAskKey: 'ask' } }), /setup.keysLaterKey/);
});

test('контракт: authEnv — имя переменной, «ПРЕФИКС*» или «*СУФФИКС», остальное отклоняется', () => {
  const engine = defineEngine({ ...minimal(), authEnv: ['FOO_API_KEY', 'AWS_*', '*_TOKEN'] });
  assert.deepEqual(engine.authEnv, ['FOO_API_KEY', 'AWS_*', '*_TOKEN']);
  for (const bad of ['*', 'A*B', '*A*', 'a b', '']) {
    assert.throws(() => defineEngine({ ...minimal(), authEnv: [bad] }), /authEnv/, bad);
  }
  assert.throws(() => defineEngine({ ...minimal(), authEnv: 'FOO_API_KEY' }), /authEnv/);
  assert.throws(() => defineEngine({ ...minimal(), authEnv: [5] }), /authEnv/);
});

test('реестр: каждый движок сообщает способ входа статусом с переводом на en/ru/uk', () => {
  const statuses = ['apiKey', 'token', 'login', 'cloud', 'local', 'free', 'unknown'];
  for (const status of statuses) {
    const message = messages_engine[`eng.auth.${status}`];
    assert.ok(message, `eng.auth.${status}`);
    for (const lang of ['en', 'ru', 'uk']) assert.ok(message[lang], `eng.auth.${status}.${lang}`);
  }
  // без ключей и без файлов входа: домашняя папка заведомо пустая, чтобы не зависеть от машины
  const clean = { USERPROFILE: join(tmpdir(), 'acpgram-contract-no-home'), HOME: join(tmpdir(), 'acpgram-contract-no-home') };
  for (const engine of Object.values(ENGINES)) {
    assert.equal(typeof engine.authStatus, 'function', engine.id);
    const status = engine.authStatus({ userId: 1 }, clean);
    assert.ok(statuses.includes(status), `${engine.id}: ${status}`);
  }
});

test('контракт: denyPermissionsInModes и probe проверяются', () => {
  assert.throws(() => defineEngine({ ...minimal(), denyPermissionsInModes: 'plan' }), /denyPermissionsInModes/);
  assert.throws(() => defineEngine({ ...minimal(), denyPermissionsInModes: ['nope'] }), /denyPermissionsInModes/);
  assert.throws(() => defineEngine({ ...minimal(), probe: { tempHomeEnv: 5 } }), /probe.tempHomeEnv/);
});

test('envMode: невалидное значение из .env не роняет старт', () => {
  const name = 'ACPGRAM_TEST_ADMIN_MODE';
  const saved = process.env[name];
  const warn = console.warn;
  const warnings = [];
  console.warn = (line) => warnings.push(String(line));
  try {
    process.env[name] = 'auto_edit';
    assert.equal(envMode(name, 'autoEdit', ['plan', 'autoEdit']), 'autoEdit');
    assert.ok(warnings.some((line) => line.includes(name)));
    process.env[name] = 'plan';
    assert.equal(envMode(name, 'autoEdit', ['plan', 'autoEdit']), 'plan');
  } finally {
    console.warn = warn;
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  }
});

test('PROVIDER_KEYS: новый ключ адаптера попадает в набор без правки ядра', () => {
  const custom = { ...minimal(), apiKeys: ['TOGETHER_API_KEY', 'lower_case_key'] };
  const keys = engineProviderKeys([custom]);
  assert.ok(keys.has('TOGETHER_API_KEY'));
  assert.ok(keys.has('LOWER_CASE_KEY'));
});

test('границы: адаптеры зарегистрированы, вне src/engines нет сравнений engine.id со строкой', () => {
  const adapterDir = fileURLToPath(new URL('../src/engines/adapters/', import.meta.url));
  const files = readdirSync(adapterDir).filter((name) => name.endsWith('.mjs')).map((name) => name.slice(0, -4)).sort();
  assert.deepEqual(files, ADAPTERS.map((engine) => engine.id).sort());
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const walk = (dir, prefix = '') => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? join(prefix, entry.name) : entry.name;
    return entry.isDirectory() ? walk(join(dir, entry.name), rel) : [rel];
  });
  const bad = [];
  for (const rel of walk(root)) {
    if (!rel.endsWith('.mjs') || rel.startsWith(`engines${sep}`) || rel === 'engines.mjs') continue;
    const text = readFileSync(join(root, rel), 'utf8');
    if (/\.id\s*[!=]==?\s*['"]/.test(text)) bad.push(rel);
  }
  assert.deepEqual(bad, []);
});
