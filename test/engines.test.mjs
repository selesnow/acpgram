import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import {
  DEFAULT_ENGINE, ENGINES, PROVIDER_KEYS, agentEnv, checkEngines, cleanupGrokHomeBins, createAgent, copilotHome, copilotProcessEnv, engineCommand, engineMode, engineVersionState, getEngine, grokAuthSource, grokHome, grokLaunch, grokProcessEnv, isAvailable, isRequired, modeAllowed, permissionOptions, resolveEngine, setAvailability, isAuthError, needsLogin, setNeedsLogin, opencodeConfig, opencodeGoogleKey, opencodeModelsPath, parseCatalog, parseOpencodeModels, parseOpencodeModelsJson, vendorName,
} from '../src/engines.mjs';
import { parseTool } from '../src/tools.mjs';
import { agyDirFlags } from '../src/engines/helpers/agy.mjs';

// ключи уровней доступа из ctx.mjs (сам ctx.mjs не импортируем: он открывает базу бота)
const LEVEL_KEYS = ['read', 'normal', 'full'];
const FAKE = fileURLToPath(new URL('./fixtures/fake-agent.mjs', import.meta.url));

test('реестр: у каждого движка полный контракт, Gemini — по умолчанию и обязательный', () => {
  assert.equal(DEFAULT_ENGINE, 'gemini');
  assert.equal(getEngine('нет-такого'), ENGINES.gemini);
  assert.equal(getEngine(undefined), ENGINES.gemini);
  for (const e of Object.values(ENGINES)) {
    for (const k of ['id', 'label', 'envVar', 'defaultCommand', 'install']) assert.equal(typeof e[k], 'string', `${e.id}.${k}`);
    assert.ok(Array.isArray(e.args) && Array.isArray(e.versionArgs), e.id);
    assert.equal(typeof e.cleanText, 'function', e.id);
    assert.equal(typeof e.toolName, 'function', e.id);
    assert.equal(typeof e.short, 'string', `${e.id}.short`);
    // режим задан для каждого уровня доступа и для администратора
    for (const level of LEVEL_KEYS) assert.ok(e.modes?.[level], `${e.id}: режим для ${level}`);
    assert.ok(e.adminMode, `${e.id}: режим администратора`);
  }
  // обязателен только движок по умолчанию
  assert.deepEqual(Object.values(ENGINES).filter(isRequired).map((e) => e.id), ['gemini']);
  assert.deepEqual(ENGINES.gemini.args, ['--acp']);
  assert.deepEqual(ENGINES.agy.args, ['acp']);
  assert.deepEqual(ENGINES.codex.args, []);
  assert.deepEqual(ENGINES.qwen.args, ['--acp', '--auth-type', 'openai', '--channel', 'ACP']);
  assert.equal(ENGINES.qwen.minVersion, '0.29.0');
  assert.equal(ENGINES.qwen.testedVersion, '0.29.0');
  assert.equal(ENGINES.qwen.strictVersion, true);
  assert.match(ENGINES.qwen.install, /@qwen-code\/qwen-code@0\.29\.0/);
  assert.equal(ENGINES.qwen.update, 'npm i -g @qwen-code/qwen-code@0.29.0');
  assert.deepEqual(ENGINES.grok.args, ['agent', 'stdio']);
  assert.deepEqual(ENGINES.grok.versionArgs, ['version']);
  assert.deepEqual(ENGINES.grok.modes, { read: 'plan', normal: 'default', full: 'default' });
  assert.deepEqual(ENGINES.grok.auth.prefer, ['xai.api_key']);
  assert.equal(ENGINES.grok.lazyAuth, true);
  assert.equal(ENGINES.grok.minVersion, '1.0.92');
  assert.equal(ENGINES.grok.testedVersion, '1.0.92');
  assert.equal(ENGINES.grok.strictVersion, true);
  assert.equal(ENGINES.grok.skipSessionMode, true);
  assert.equal(ENGINES.grok.effortConfig, null);
  assert.equal(ENGINES.grok.efforts, undefined);
  assert.ok(!ENGINES.grok.agentCommands.includes('effort'));
  assert.deepEqual(ENGINES.grok.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  assert.ok(PROVIDER_KEYS.has('XAI_API_KEY'));
  assert.deepEqual(ENGINES.copilot.args, ['--acp', '--stdio']);
  assert.deepEqual(ENGINES.copilot.versionArgs, ['--version']);
  const acpMode = (name) => `https://agentclientprotocol.com/protocol/session-modes#${name}`;
  assert.deepEqual(ENGINES.copilot.modes, { read: acpMode('plan'), normal: acpMode('agent'), full: acpMode('agent') });
  assert.deepEqual(ENGINES.copilot.modeRank, [acpMode('plan'), acpMode('agent'), acpMode('autopilot')]);
  assert.equal(ENGINES.copilot.adminMode, acpMode('autopilot'));
  assert.equal(ENGINES.copilot.minVersion, '1.0.122');
  assert.equal(ENGINES.copilot.testedVersion, '1.0.122');
  assert.equal(ENGINES.copilot.strictVersion, true);
  assert.deepEqual(ENGINES.copilot.apiKeys, []);
  assert.equal(ENGINES.copilot.autoModel, 'auto');
  assert.equal(ENGINES.copilot.effortConfig, 'reasoning_effort');
  assert.equal(ENGINES.copilot.defaultAllowed, true);
  assert.equal(ENGINES.copilot.defaultOrder, 8);
  assert.ok(ENGINES.copilot.sandboxEnv.includes('COPILOT_HOME'));
  assert.ok(ENGINES.copilot.sandboxEnv.includes('COPILOT_AUTO_UPDATE'));
  assert.ok(ENGINES.copilot.sandboxEnv.includes('COPILOT_GITHUB_TOKEN'));
  assert.ok(!PROVIDER_KEYS.has('COPILOT_GITHUB_TOKEN'), 'токен Copilot не общий провайдерский ключ');
});

test('engineMode: уровни Gemini, неизвестный уровень — чтение, администратор — свой режим', () => {
  const g = ENGINES.gemini;
  assert.equal(engineMode(g, { level: 'read' }), 'plan');
  assert.equal(engineMode(g, { level: 'normal' }), 'default');
  assert.equal(engineMode(g, { level: 'full' }), 'yolo');
  assert.equal(engineMode(g, { level: 'что-то' }), 'plan');
  assert.equal(engineMode(g, {}), 'plan');
  assert.equal(engineMode(g, { admin: true, level: 'read' }), g.adminMode);
  assert.equal(engineMode(g, { admin: true }), 'yolo');
  // режимы, проверенные по ответу session/new реальных агентов
  assert.deepEqual(ENGINES.claude.modes, { read: 'plan', normal: 'default', full: 'bypassPermissions' });
  assert.deepEqual(ENGINES.agy.modes, { read: 'plan', normal: 'default', full: 'accept-edits' });
  assert.equal(engineMode(ENGINES.claude, { level: 'неизвестный' }), 'plan');
  assert.equal(engineMode(ENGINES.claude, { admin: true }), 'bypassPermissions');
  assert.equal(engineMode(ENGINES.agy, { admin: true }), 'accept-edits');
  // codex-acp 2.6.0: режимы из ответа session/new
  assert.deepEqual(ENGINES.codex.modes, { read: 'read-only', normal: 'workspace-write', full: 'agent-full-access' });
  assert.equal(engineMode(ENGINES.codex, { level: 'неизвестный' }), 'read-only');
  assert.equal(engineMode(ENGINES.codex, { admin: true }), 'agent-full-access');
  // Qwen Code: «Полный» — auto, администратор — yolo (по умолчанию)
  assert.deepEqual(ENGINES.qwen.modes, { read: 'plan', normal: 'default', full: 'auto' });
  assert.equal(engineMode(ENGINES.qwen, { level: 'read' }), 'plan');
  assert.equal(engineMode(ENGINES.qwen, { level: 'full' }), 'auto');
  assert.equal(engineMode(ENGINES.qwen, { admin: true }), 'yolo');
});

test('agy processArgs: --dangerously-skip-permissions только для админа и уровня full', () => {
  const { processArgs } = ENGINES.agy;
  const dirs = agyDirFlags({});
  assert.deepEqual(processArgs({ admin: true }, ['acp']), ['acp', ...dirs, '--dangerously-skip-permissions']);
  assert.deepEqual(processArgs({ level: 'full' }, ['acp']), ['acp', ...dirs, '--dangerously-skip-permissions']);
  assert.deepEqual(processArgs({ level: 'normal' }, ['acp']), ['acp', ...dirs]);
  assert.deepEqual(processArgs({ level: 'read' }, ['acp']), ['acp', ...dirs]);
  assert.deepEqual(processArgs(null, ['acp']), ['acp', ...dirs]);
  assert.equal(dirs.includes('--gemini-dir'), true, 'у каждого сотрудника свой каталог');
  assert.equal(dirs.includes('--app-data-dir'), false, 'agy принимает в --app-data-dir только относительный путь');
});

test('доступность: недоступный движок не выбирается, пользователь откатывается на движок по умолчанию', () => {
  try {
    setAvailability([
      { engine: ENGINES.gemini, ok: true },
      { engine: ENGINES.claude, ok: false, error: 'not found' },
      { engine: ENGINES.agy, ok: false, timeout: true }, // медленный, но установлен — считаем доступным
      { engine: ENGINES.codex, ok: false, error: 'not found' },
      { engine: ENGINES.opencode, ok: false, error: 'not found' },
    ]);
    assert.equal(isAvailable('claude'), false);
    assert.equal(isAvailable('agy'), true);
    assert.equal(isAvailable('нет-такого'), false);
    assert.equal(resolveEngine('claude'), ENGINES.gemini);
    assert.equal(resolveEngine('agy'), ENGINES.agy);
    assert.equal(resolveEngine(null), ENGINES.gemini);
  } finally {
    setAvailability([]);
  }
  assert.equal(resolveEngine('claude'), ENGINES.claude);
});

test('engineCommand: переменная окружения важнее команды по умолчанию', () => {
  const e = { envVar: 'TEST_ENGINE_COMMAND_XYZ', defaultCommand: 'default-cmd' };
  assert.equal(engineCommand(e), 'default-cmd');
  process.env.TEST_ENGINE_COMMAND_XYZ = '/opt/agent';
  try {
    assert.equal(engineCommand(e), '/opt/agent');
  } finally {
    delete process.env.TEST_ENGINE_COMMAND_XYZ;
  }
});

test('cleanText: служебная строка Gemini убирается, у других движков текст не трогается', () => {
  assert.equal(ENGINES.gemini.cleanText('[MODE_UPDATE] autoEdit Готово'), ' Готово');
  assert.equal(ENGINES.gemini.cleanText('Текст [MODE_UPDATE] plan'), 'Текст [MODE_UPDATE] plan');
  assert.equal(ENGINES.claude.cleanText('[MODE_UPDATE] plan'), '[MODE_UPDATE] plan');
});

test('parseTool: имя инструмента по правилам движка', () => {
  const gem = { toolCallId: 'read_file__call_123', kind: 'read', title: 'a.txt', status: 'completed' };
  assert.equal(parseTool(gem).tool, 'read_file'); // по умолчанию — Gemini, как раньше
  assert.equal(parseTool(gem, ENGINES.gemini).tool, 'read_file');
  const claude = { toolCallId: 'toolu_01', kind: 'read', title: 'Read a.txt', _meta: { claudeCode: { toolName: 'Read' } } };
  assert.equal(parseTool(claude, ENGINES.claude).tool, 'Read');
  assert.equal(parseTool({ toolCallId: 't1', kind: 'edit' }, ENGINES.agy).tool, 'edit');
  const grok = {
    sessionUpdate: 'tool_call',
    toolCallId: 'call_1',
    title: 'read_file',
    rawInput: { target_file: 'probe.txt' },
    _meta: { 'x.ai/tool': { name: 'read_file', kind: 'file_read' } },
  };
  assert.equal(parseTool(grok, ENGINES.grok).tool, 'read_file');
  const grokAsk = {
    sessionUpdate: 'tool_call',
    toolCallId: 'call_2',
    title: 'ask_user_question',
    rawInput: { questions: [] },
    _meta: { 'x.ai/tool': { name: 'ask_user_question', kind: 'ask_user' } },
  };
  assert.equal(parseTool(grokAsk, ENGINES.grok).tool, 'ask_user_question');
});

test('createAgent: клиент получает команду и аргументы движка', async () => {
  const fake = { ...ENGINES.gemini, id: 'fake', label: 'Fake', envVar: 'TEST_FAKE_AGENT_CMD', defaultCommand: process.execPath, args: [FAKE] };
  const a = createAgent(fake, { cwd: process.cwd() });
  assert.equal(a.engine, fake);
  assert.equal(a.command, process.execPath);
  assert.deepEqual(a.args, [FAKE]);
  await a.init(engineMode(fake, { level: 'read' }));
  assert.equal(a.sessionId, 's1');
  assert.equal(a.mode, 'plan');
  const exited = new Promise((r) => (a.onExit = r));
  a.close();
  await exited;
});

test('createAgent: Grok ставит флаги доступа у подкоманды agent', () => {
  const read = createAgent(ENGINES.grok, { cwd: process.cwd(), who: { level: 'read' }, launch: false });
  assert.deepEqual(read.args, ['--tools', 'read_file,grep,list_dir', '--permission-mode', 'dontAsk', 'agent', 'stdio']);
  const normal = createAgent(ENGINES.grok, { cwd: process.cwd(), who: { level: 'normal' }, launch: false });
  assert.deepEqual(normal.args, ['agent', 'stdio']);
  const full = createAgent(ENGINES.grok, { cwd: process.cwd(), who: { level: 'full' }, launch: false });
  assert.deepEqual(full.args, ['agent', '--always-approve', 'stdio']);
  const probe = createAgent(ENGINES.grok, { cwd: process.cwd(), who: {}, launch: false });
  assert.deepEqual(probe.args, ['agent', 'stdio'], 'пробник каталога без флагов доступа');
  const wrapped = createAgent(ENGINES.grok, {
    cwd: process.cwd(),
    who: { admin: true },
    wrap: { command: 'bwrap', args: ['bwrap', '--ro', '/x', '--', 'grok'], env: (e) => e },
  });
  assert.deepEqual(wrapped.args, ['bwrap', '--ro', '/x', '--', 'grok', 'agent', '--always-approve', 'stdio']);
  const wrappedRead = createAgent(ENGINES.grok, {
    cwd: process.cwd(),
    who: { level: 'read' },
    wrap: { command: 'bwrap', args: ['bwrap', '--', 'grok'], env: (e) => e },
  });
  assert.deepEqual(wrappedRead.args, ['bwrap', '--', 'grok', '--tools', 'read_file,grep,list_dir', '--permission-mode', 'dontAsk', 'agent', 'stdio']);
  assert.equal(full.env.GROK_DISABLE_AUTOUPDATER, '1');
});

test('createAgent: Copilot задаёт права флагами CLI и свой COPILOT_HOME', () => {
  const saved = process.env.COPILOT_GITHUB_TOKEN;
  process.env.COPILOT_GITHUB_TOKEN = 'cp-token';
  try {
    const base = ['--acp', '--stdio'];
    const secret = '--secret-env-vars=COPILOT_GITHUB_TOKEN';
    const deny = ['--deny-tool=write', '--deny-tool=shell'];
    const read = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: { level: 'read' }, launch: false });
    assert.deepEqual(read.args, [...base, ...deny, secret]);
    assert.equal(read.env.COPILOT_HOME, copilotHome(0));
    assert.equal(read.env.COPILOT_GITHUB_TOKEN, 'cp-token');
    assert.equal(read.env.COPILOT_AUTO_UPDATE, 'false');
    const normal = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: { level: 'normal' }, launch: false });
    assert.deepEqual(normal.args, [...base, secret]);
    const full = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: { level: 'full' }, launch: false });
    assert.deepEqual(full.args, [...base, '--allow-all-tools', secret]);
    const admin = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: { admin: true }, launch: false });
    assert.deepEqual(admin.args, [...base, '--allow-all', secret]);
    // неизвестный уровень — как «Чтение», а пустой who (пробник) — без флагов доступа
    const unknown = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: { level: 'нет-такого' }, launch: false });
    assert.deepEqual(unknown.args, [...base, ...deny, secret]);
    const probe = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: {}, launch: false });
    assert.deepEqual(probe.args, [...base, secret], 'пробник каталога без флагов доступа');
    delete process.env.COPILOT_GITHUB_TOKEN;
    const noToken = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: {}, launch: false });
    assert.deepEqual(noToken.args, base);
    assert.equal(noToken.env.COPILOT_GITHUB_TOKEN, undefined);
  } finally {
    if (saved === undefined) delete process.env.COPILOT_GITHUB_TOKEN;
    else process.env.COPILOT_GITHUB_TOKEN = saved;
  }
});

test('grokLaunch: на Windows находит bin пакета и возвращает запуск через node без оболочки', () => {
  const root = join(tmpdir(), 'grok-npm-root-test');
  const npmCli = join(tmpdir(), 'npm-cli-test.js');
  const bin = join(root, '@xai-official', 'grok', 'bin', 'grok');
  const execPath = 'C:\\Program Files\\nodejs\\node.exe';
  const seen = [];
  const deps = {
    platform: 'win32',
    execPath,
    env: { npm_execpath: npmCli },
    existsFile: (p) => p === npmCli || p === bin,
    run: (cmd, args) => {
      seen.push([cmd, args]);
      return `${root}\r\n`;
    },
  };
  assert.deepEqual(grokLaunch('grok', deps), { command: execPath, args: [bin], noShell: true });
  assert.equal(seen[0][0], execPath);
  assert.match(seen[0][1][0], /npm-cli-test\.js$/);
  assert.equal(grokLaunch('C:\\tools\\grok.cmd', deps), null);
});

test('grokLaunch: если bin пакета не найден, остаётся обычный запуск', () => {
  const npmCli = join(tmpdir(), 'npm-cli-test.js');
  assert.equal(grokLaunch('grok', {
    platform: 'win32',
    execPath: process.execPath,
    env: {},
    existsFile: (p) => p === npmCli,
    run: () => `${join(tmpdir(), 'grok-npm-root-test')}\n`,
  }), null);
});

test('grokLaunch: распаковывает один общий нативный бинарник из .br в data/bin и переиспользует его', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'acpgram-grok-bin-'));
  try {
    const root = join(tmp, 'npm-root');
    const data = join(tmp, 'data');
    const pkgDir = join(root, '@xai-official', 'grok');
    const platBinDir = join(pkgDir, 'node_modules', '@xai-official', 'grok-win32-x64', 'bin');
    const npmCli = join(tmp, 'npm-cli.js');
    mkdirSync(platBinDir, { recursive: true });
    writeFileSync(npmCli, '');
    writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ version: '1.0.92' }));
    writeFileSync(join(platBinDir, 'grok.exe.br'), brotliCompressSync(Buffer.from('fake-grok-binary')));

    const deps = {
      platform: 'win32',
      arch: 'x64',
      execPath: process.execPath,
      env: { npm_execpath: npmCli },
      base: data,
      run: () => `${root}\n`,
    };
    const first = grokLaunch('grok', deps);
    const expected = join(data, 'bin', 'grok-1.0.92.exe');
    assert.deepEqual(first, { command: expected, args: [], noShell: true });
    assert.equal(readFileSync(expected, 'utf8'), 'fake-grok-binary');

    // Повторный вызов переиспользует уже распакованный файл без .br
    rmSync(join(platBinDir, 'grok.exe.br'));
    writeFileSync(join(platBinDir, 'grok.exe'), 'ignored');
    const second = grokLaunch('grok', deps);
    assert.deepEqual(second, { command: expected, args: [], noShell: true });
    assert.equal(readFileSync(expected, 'utf8'), 'fake-grok-binary');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('cleanupGrokHomeBins: удаляет только .grok/bin и не трогает сессии и auth.json', () => {
  const base = mkdtempSync(join(tmpdir(), 'acpgram-grok-clean-'));
  try {
    const user1 = join(base, 'homes', '101', '.grok');
    const user2 = join(base, 'homes', '202', '.grok');
    mkdirSync(join(user1, 'bin'), { recursive: true });
    mkdirSync(join(user1, 'sessions'), { recursive: true });
    mkdirSync(join(user2, 'sessions'), { recursive: true });
    writeFileSync(join(user1, 'bin', 'grok.exe'), 'x');
    writeFileSync(join(user1, 'auth.json'), '{}');
    writeFileSync(join(user1, 'sessions', 's1.json'), '{}');
    writeFileSync(join(user2, 'sessions', 's2.json'), '{}');

    assert.equal(cleanupGrokHomeBins(base), 1);
    assert.equal(existsSync(join(user1, 'bin')), false);
    assert.equal(existsSync(join(user1, 'auth.json')), true);
    assert.equal(existsSync(join(user1, 'sessions', 's1.json')), true);
    assert.equal(existsSync(join(user2, 'sessions', 's2.json')), true);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('createAgent: прямой запуск Grok не собирает cmd-строку', () => {
  const direct = createAgent(ENGINES.grok, { cwd: process.cwd(), launch: { command: process.execPath, args: [FAKE], noShell: true } });
  assert.equal(direct.command, process.execPath);
  assert.deepEqual(direct.args, [FAKE, 'agent', 'stdio']);
  assert.equal(direct.noShell, true);
});

test('agentEnv: XAI_API_KEY — ключ Grok, чужим движкам он не передаётся', () => {
  const env = { XAI_API_KEY: 'x-key', GEMINI_API_KEY: 'g-key', TELEGRAM_BOT_TOKEN: 'bot-token' };
  assert.equal(agentEnv(ENGINES.grok, env).XAI_API_KEY, 'x-key');
  assert.equal(agentEnv(ENGINES.grok, env).GEMINI_API_KEY, undefined);
  assert.equal(agentEnv(ENGINES.grok, env).TELEGRAM_BOT_TOKEN, undefined);
  assert.equal(agentEnv(ENGINES.gemini, env).XAI_API_KEY, undefined);
  assert.equal(agentEnv(ENGINES.opencode, env).XAI_API_KEY, 'x-key');
});

test('agentEnv: QWEN_SETTINGS_FILE не передаётся агенту', () => {
  const env = { QWEN_SETTINGS_FILE: 'C:\\bot\\qwen\\settings.json', OPENAI_API_KEY: 'k' };
  const out = agentEnv(ENGINES.qwen, env);
  assert.equal(out.QWEN_SETTINGS_FILE, undefined);
  assert.equal(out.OPENAI_API_KEY, 'k');
});

test('checkEngines: доступный и недоступный движок проверяются параллельно', async () => {
  const ok = { id: 'ok', label: 'OK', envVar: 'TEST_OK_CMD', defaultCommand: process.execPath, versionArgs: ['--version'] };
  const bad = { id: 'bad', label: 'Bad', envVar: 'TEST_BAD_CMD', defaultCommand: 'no-such-agent-command-xyz', versionArgs: ['--version'] };
  const [r1, r2] = await checkEngines([ok, bad]);
  assert.equal(r1.engine, ok);
  assert.equal(r1.ok, true);
  assert.match(r1.version, /^v\d+/);
  assert.equal(r2.engine, bad);
  assert.equal(r2.ok, false);
  assert.equal(r2.command, 'no-such-agent-command-xyz');
});

test('parseTool: описание действия Claude Code (rawInput.description) и Antigravity (toolSummary)', () => {
  // события сняты с живых агентов
  const claude = parseTool(
    { _meta: { claudeCode: { toolName: 'PowerShell' } }, toolCallId: 'toolu_01', sessionUpdate: 'tool_call_update', rawInput: { command: 'echo hello', description: 'Print hello' }, content: [{ type: 'content', content: { type: 'text', text: 'Print hello' } }] },
    ENGINES.claude,
  );
  assert.equal(claude.tool, 'PowerShell');
  assert.equal(claude.description, 'Print hello');
  assert.equal(claude.output, '', 'описание не пишется в вывод команды');
  const agy = parseTool({ sessionUpdate: 'tool_call', toolCallId: 'call_1', name: 'run_command', args: { CommandLine: 'echo hello', toolSummary: 'Run echo hello command' }, status: 'in_progress', kind: 'execute', title: 'echo hello', rawInput: { CommandLine: 'echo hello', toolSummary: 'Run echo hello command' } }, ENGINES.agy);
  assert.equal(agy.tool, 'run_command');
  assert.equal(agy.description, 'Run echo hello command');
});

test('quietStderr: служебная трассировка моста Claude не попадает в лог, ошибки — попадают', () => {
  const q = ENGINES.claude.quietStderr;
  assert.ok(q.test('[session/create] sessionId=6fa1 phase=settings durationMs=26 totalMs=27'));
  assert.ok(q.test('[session/load] sessionId=812b phase=replay durationMs=0'));
  assert.ok(q.test('[idle-compaction] skip: cache TTL is 5m, not 1h'));
  assert.ok(!q.test('Error: Invalid API key'));
  assert.ok(!q.test('API Error: 401 authentication_error'));
});

test('modeAllowed: выше режима уровня доступа не пускаем, неизвестный режим — только если совпадает', () => {
  const c = ENGINES.claude;
  assert.equal(modeAllowed(c, 'plan', 'plan'), true);
  assert.equal(modeAllowed(c, 'default', 'plan'), false);
  assert.equal(modeAllowed(c, 'bypassPermissions', 'default'), false);
  assert.equal(modeAllowed(c, 'acceptEdits', 'bypassPermissions'), true);
  assert.equal(modeAllowed(c, 'что-то-новое', 'bypassPermissions'), false);
  assert.equal(modeAllowed(ENGINES.gemini, 'yolo', 'autoEdit'), false);
  assert.equal(modeAllowed(ENGINES.agy, 'accept-edits', 'default'), false);
  assert.equal(modeAllowed(ENGINES.codex, 'agent-full-access', 'workspace-write'), false);
  assert.equal(modeAllowed(ENGINES.codex, 'read-only', 'workspace-write'), true);
});

test('permissionOptions: без постоянных правил и без выхода из плана выше уровня доступа', () => {
  // варианты моста claude-agent-acp 0.106.0
  const exitPlan = ['exit-plan-bypass', 'exit-plan-auto', 'exit-plan-accept-edits', 'exit-plan-default'].map((id) => ({ optionId: id, kind: 'allow_always', name: id }));
  const reject = { optionId: 'reject', kind: 'reject_once', name: 'No' };
  const ids = (list) => list.map((o) => o.optionId);
  const c = ENGINES.claude;
  assert.deepEqual(ids(permissionOptions(c, [...exitPlan, reject], engineMode(c, { level: 'read' }))), ['reject']);
  assert.deepEqual(ids(permissionOptions(c, [...exitPlan, reject], engineMode(c, { level: 'normal' }))), ['exit-plan-default', 'reject']);
  assert.deepEqual(ids(permissionOptions(c, [...exitPlan, reject], engineMode(c, { level: 'full' }))), [...ids(exitPlan), 'reject']);
  const tool = [{ optionId: 'allow-once', kind: 'allow_once' }, { optionId: 'allow-with-updates', kind: 'allow_always' }, { optionId: 'allow-skill-prefix', kind: 'allow_always' }, reject];
  assert.deepEqual(ids(permissionOptions(c, tool, 'bypassPermissions')), ['allow-once', 'reject'], 'постоянные правила не даём даже администратору');
  const gem = [{ optionId: 'proceed_once', kind: 'allow_once' }, { optionId: 'proceed_always', kind: 'allow_always' }, { optionId: 'proceed_always_and_save', kind: 'allow_always' }, { optionId: 'cancel', kind: 'reject_once' }];
  assert.deepEqual(ids(permissionOptions(ENGINES.gemini, gem, 'default')), ['proceed_once', 'proceed_always', 'cancel']);
});

test('permissionOptions: Qwen в плане не показывает выход из plan', () => {
  const opts = [
    { optionId: 'restore_previous', kind: 'allow_once', name: 'Yes, restore previous mode (auto)' },
    { optionId: 'proceed_always', kind: 'allow_always', name: 'Yes, and auto-accept edits' },
    { optionId: 'proceed_once', kind: 'allow_once', name: 'Yes, and manually approve edits' },
    { optionId: 'cancel', kind: 'reject_once', name: 'No, keep planning (esc)' },
  ];
  const ids = (list) => list.map((o) => o.optionId);
  const q = ENGINES.qwen;
  assert.deepEqual(ids(permissionOptions(q, opts, engineMode(q, { level: 'read' }))), ['cancel']);
  assert.deepEqual(ids(permissionOptions(q, opts, engineMode(q, { level: 'normal' }))), ['proceed_once', 'cancel']);
  assert.deepEqual(ids(permissionOptions(q, opts, engineMode(q, { level: 'full' }))), ['restore_previous', 'proceed_always', 'proceed_once', 'cancel']);
});

test('permissionOptions: Grok в режиме чтения не показывает кнопки разрешения', () => {
  const opts = [
    { optionId: 'always-allow', kind: 'allow_always' },
    { optionId: 'allow-once', kind: 'allow_once' },
    { optionId: 'reject-once', kind: 'reject_once' },
    { optionId: 'reject-always', kind: 'reject_always' },
  ];
  const ids = (list) => list.map((o) => o.optionId);
  assert.deepEqual(permissionOptions(ENGINES.grok, opts, engineMode(ENGINES.grok, { level: 'read' })), []);
  assert.deepEqual(ids(permissionOptions(ENGINES.grok, opts, engineMode(ENGINES.grok, { level: 'normal' }))), ['allow-once', 'reject-once']);
});

test('ENGINES без прототипа: id из кнопки вроде constructor не считается движком', () => {
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.equal(isAvailable(id), false, id);
    assert.equal(getEngine(id), ENGINES[DEFAULT_ENGINE], id);
    assert.equal(resolveEngine(id), ENGINES[DEFAULT_ENGINE], id);
  }
  assert.equal(engineMode(ENGINES.claude, { level: 'constructor' }), 'plan');
  assert.throws(() => { ENGINES.evil = {}; });
});

test('checkEngines: слишком старая версия движка — недоступен, с подсказкой обновления', async () => {
  // «движок» — node: его версия v24 «старше» минимальной 99 не будет
  const old = { id: 'old', label: 'Old', envVar: 'TEST_OLD_CMD', defaultCommand: process.execPath, versionArgs: ['--version'], minVersion: '99.0.0', update: 'old update' };
  const fresh = { ...old, id: 'fresh', minVersion: '1.0.0' };
  const [a, b] = await checkEngines([old, fresh]);
  assert.equal(a.ok, false);
  assert.equal(a.tooOld, true);
  assert.match(a.error, /нужна 99\.0\.0\+ — обновите: old update/);
  assert.deepEqual(a.errorI18n, { key: 'err.engineOld.update', vars: { version: a.version, min: '99.0.0', update: 'old update' } });
  assert.equal(b.ok, true);
  assert.equal(ENGINES.agy.minVersion, '1.5.0');
  assert.deepEqual(['agy', 'codex', 'opencode', 'qwen'].map((id) => ENGINES[id].installKey), ['install.agy', 'install.codex', 'install.opencode', 'install.qwen']);

  const noUpdate = { ...old, id: 'old-no-update', update: '' };
  const [c] = await checkEngines([noUpdate]);
  assert.equal(c.tooOld, true);
  assert.deepEqual(c.errorI18n, { key: 'err.engineOld.noUpdate', vars: { version: c.version, min: '99.0.0' } });
});

test('checkEngines: strictVersion блокирует ответ без разбираемой версии', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-strict-version-'));
  const cmd = join(dir, 'unknown-version.mjs');
  writeFileSync(cmd, 'process.stdout.write("version unknown\\n");\n');
  try {
    const strict = { id: 'strict', label: 'Strict', envVar: '__SETUP_NONE__', defaultCommand: process.execPath, versionArgs: [cmd], minVersion: '1.0.92', strictVersion: true, update: 'strict update' };
    const soft = { ...strict, id: 'soft', strictVersion: false };
    const [a, b] = await checkEngines([strict, soft]);
    assert.equal(a.ok, false);
    assert.equal(a.tooOld, true);
    assert.match(a.error, /нужна 1\.0\.92/);
    assert.equal(b.ok, true);
    assert.equal(b.versionState?.kind, 'unknown', 'неразбираемая версия — повод для предупреждения');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkEngines: Qwen младше 0.29.0 — недоступен, с подсказкой обновления', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-qwen-version-'));
  const cmd = join(dir, 'old-qwen.mjs');
  writeFileSync(cmd, 'process.stdout.write("0.28.0\\n");\n');
  try {
    const qwen = { ...ENGINES.qwen, envVar: '__SETUP_NONE__', defaultCommand: process.execPath, versionArgs: [cmd] };
    const [res] = await checkEngines([qwen]);
    assert.equal(res.ok, false);
    assert.equal(res.tooOld, true);
    assert.match(res.error, /нужна 0\.29\.0\+/);
    assert.equal(res.errorI18n.vars.min, '0.29.0');
    assert.deepEqual(res.versionState, { level: 'blocked', kind: 'old', version: '0.28.0', min: '0.29.0', update: 'npm i -g @qwen-code/qwen-code@0.29.0' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkEngines: ENGINE_VERSION_POLICY=warn оставляет старую версию доступной с предупреждением', async () => {
  const old = { id: 'old', label: 'Old', envVar: 'TEST_OLD_CMD', defaultCommand: process.execPath, versionArgs: ['--version'], minVersion: '99.0.0', update: 'old update' };
  const env = { ...process.env, ENGINE_VERSION_POLICY: 'warn' };
  const [res] = await checkEngines([old], undefined, env);
  assert.equal(res.ok, true);
  assert.equal(res.tooOld, undefined);
  assert.equal(res.versionState.level, 'warn');
  assert.equal(res.versionState.kind, 'old');
  assert.equal(res.versionState.min, '99.0.0');
  assert.equal(res.versionState.update, 'old update');
  assert.match(res.versionState.version, /^\d+\.\d+\.\d+$/);
  assert.equal(res.error, undefined);

  setAvailability([res]);
  assert.equal(engineVersionState('old')?.kind, 'old');
  setAvailability([]);
  assert.equal(engineVersionState('old'), null);
});

test('checkEngines: <ID>_MIN_VERSION переопределяет минимум, неразбираемое значение игнорируется', async () => {
  const old = { id: 'old', label: 'Old', envVar: 'TEST_OLD_CMD', defaultCommand: process.execPath, versionArgs: ['--version'], minVersion: '99.0.0', update: 'old update' };
  const [loose] = await checkEngines([old], undefined, { ...process.env, OLD_MIN_VERSION: '1.0.0' });
  assert.equal(loose.ok, true);
  assert.equal(loose.versionState, undefined);
  const [bad] = await checkEngines([old], undefined, { ...process.env, OLD_MIN_VERSION: 'not-a-version' });
  assert.equal(bad.ok, false);
  assert.equal(bad.tooOld, true);
});

test('checkEngines: неразбираемая версия strict-движка — предупреждение при warn-политике', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-strict-warn-'));
  const cmd = join(dir, 'unknown-version.mjs');
  writeFileSync(cmd, 'process.stdout.write("version unknown\\n");\n');
  try {
    const strict = { id: 'strict', label: 'Strict', envVar: '__SETUP_NONE__', defaultCommand: process.execPath, versionArgs: [cmd], minVersion: '1.0.92', strictVersion: true, update: 'strict update' };
    const [blocked] = await checkEngines([strict]);
    assert.equal(blocked.ok, false);
    assert.equal(blocked.versionState.kind, 'unknown');
    assert.equal(blocked.versionState.level, 'blocked');
    const [warned] = await checkEngines([strict], undefined, { ...process.env, ENGINE_VERSION_POLICY: 'warn' });
    assert.equal(warned.ok, true);
    assert.equal(warned.tooOld, undefined);
    assert.deepEqual(warned.versionState, { level: 'warn', kind: 'unknown', version: null, min: '1.0.92' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checkEngines: версия новее проверенной — доступна с предупреждением', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-newer-version-'));
  const cmd = join(dir, 'newer.mjs');
  writeFileSync(cmd, 'process.stdout.write("1.2.3\\n");\n');
  try {
    const engine = { id: 'newer', label: 'Newer', envVar: '__SETUP_NONE__', defaultCommand: process.execPath, versionArgs: [cmd], minVersion: '1.0.0', testedVersion: '1.0.0' };
    const [res] = await checkEngines([engine]);
    assert.equal(res.ok, true);
    assert.deepEqual(res.versionState, { level: 'warn', kind: 'newer', version: '1.2.3', tested: '1.0.0' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isAuthError: ошибки входа и ключей API отличаются от прочих', () => {
  for (const m of ['Authentication required', 'Gemini API key is missing or not configured.', 'Please log in', 'HTTP 401 Unauthorized', 'No credentials found', 'Authorization failed']) {
    assert.equal(isAuthError(new Error(`ACP -32000: ${m}`)), true, m);
  }
  for (const m of ['нет ответа', 'недавняя попытка не удалась, повтор позже', 'spawn ENOENT', 'Connection reset', 'author mismatch', 'code 14012']) assert.equal(isAuthError(new Error(m)), false, m);
  assert.equal(isAuthError(undefined), false);
});

test('needsLogin: отметка ставится и снимается', () => {
  setNeedsLogin('agy', true);
  assert.equal(needsLogin('agy'), true);
  assert.equal(needsLogin('claude'), false);
  setNeedsLogin('agy', false);
  assert.equal(needsLogin('agy'), false);
});

// ---------- OpenCode ----------

test('OpenCode: запуск opencode acp, режимы plan / build, без своего «навсегда»', () => {
  const o = ENGINES.opencode;
  assert.deepEqual(o.args, ['acp']);
  assert.equal(o.defaultCommand, 'opencode');
  assert.equal(engineMode(o, { level: 'read' }), 'plan');
  assert.equal(engineMode(o, { level: 'normal' }), 'build');
  assert.equal(engineMode(o, { level: 'full' }), 'build');
  assert.equal(engineMode(o, { admin: true }), 'build');
  assert.equal(modeAllowed(o, 'build', 'plan'), false);
  // «always» у OpenCode живёт в памяти процесса (проверено на 1.19.5) — это «на эту сессию», его оставляем
  const opts = [{ optionId: 'once', kind: 'allow_once' }, { optionId: 'always', kind: 'allow_always' }, { optionId: 'reject', kind: 'reject_once' }];
  assert.deepEqual(permissionOptions(o, opts, 'build').map((x) => x.optionId), ['once', 'always', 'reject']);
});

test('opencodeConfig: права по уровню доступа, неизвестный уровень — чтение', () => {
  assert.deepEqual(opencodeConfig({ level: 'read' }).permission, { edit: 'deny', bash: 'deny', webfetch: 'ask' });
  assert.deepEqual(opencodeConfig({ level: 'normal' }).permission, { edit: 'ask', bash: 'ask', webfetch: 'ask' });
  assert.equal(opencodeConfig({ level: 'full' }).permission.bash, 'allow');
  assert.equal(opencodeConfig({ admin: true, level: 'read' }).permission.edit, 'allow');
  assert.equal(opencodeConfig({ level: 'constructor' }).permission.edit, 'deny');
  assert.equal(opencodeConfig({}).permission.bash, 'deny');
  const env = ENGINES.opencode.processEnv({ level: 'normal' });
  assert.deepEqual(JSON.parse(env.OPENCODE_CONFIG_CONTENT), { permission: { edit: 'ask', bash: 'ask', webfetch: 'ask' } });
});

test('opencodeGoogleKey: ключ Google для OpenCode из GEMINI_API_KEY / GOOGLE_API_KEY, свой не перезаписывается', () => {
  assert.deepEqual(opencodeGoogleKey({ GEMINI_API_KEY: 'g' }), { GOOGLE_GENERATIVE_AI_API_KEY: 'g' });
  assert.deepEqual(opencodeGoogleKey({ GOOGLE_API_KEY: 'k' }), { GOOGLE_GENERATIVE_AI_API_KEY: 'k' });
  assert.deepEqual(opencodeGoogleKey({ GEMINI_API_KEY: 'g', GOOGLE_API_KEY: 'k' }), { GOOGLE_GENERATIVE_AI_API_KEY: 'g' });
  assert.deepEqual(opencodeGoogleKey({ GOOGLE_GENERATIVE_AI_API_KEY: 'own', GEMINI_API_KEY: 'g' }), {});
  assert.deepEqual(opencodeGoogleKey({}), {});
});

test('createAgent: переменные движка (processEnv) доходят до процесса агента, без who — не передаются', async () => {
  const fake = { ...ENGINES.gemini, id: 'fake', label: 'Fake', envVar: 'TEST_FAKE_AGENT_CMD', defaultCommand: process.execPath, args: [FAKE], processEnv: (who) => ({ ACPGRAM_TEST_ENV: `level=${who.level}` }) };
  for (const [who, want] of [[{ level: 'normal' }, 'level=normal'], [undefined, null]]) {
    const a = createAgent(fake, { cwd: process.cwd(), ...(who ? { who } : {}) });
    await a.init(null);
    const res = await a.prompt('hi');
    assert.equal(res._meta.env, want);
    const exited = new Promise((r) => (a.onExit = r));
    a.close();
    await exited;
  }
});

test('parseOpencodeModels: цена и умение вызывать инструменты из opencode models --verbose', () => {
  const block = (id, cost, toolcall = true, status = 'active') =>
    `${id}\n${JSON.stringify({ id, status, ...(cost ? { cost } : {}), capabilities: { toolcall } }, null, 2)}`;
  const text = [
    block('opencode/big-pickle', { input: 0, output: 0, cache: { read: 0, write: 0 } }),
    block('anthropic/claude-haiku-4-5', { input: 1, output: 5 }),
    block('google/lyria-3-pro-preview', { input: 0, output: 0 }, false),
    block('openai/old', { input: 1, output: 1 }, true, 'deprecated'),
    block('x/no-cost', null),
    'opencode/broken\n{ не JSON',
  ].join('\r\n');
  const m = parseOpencodeModels(text);
  assert.deepEqual(m.get('opencode/big-pickle'), { free: true, tools: true });
  assert.deepEqual(m.get('anthropic/claude-haiku-4-5'), { free: false, tools: true });
  assert.equal(m.get('google/lyria-3-pro-preview').tools, false, 'генерация музыки: цена 0, но без инструментов');
  assert.equal(m.get('openai/old').tools, false, 'устаревшая модель');
  assert.equal(m.get('x/no-cost').free, false, 'неизвестная цена — не бесплатная');
  assert.equal(m.has('opencode/broken'), false);
  assert.equal(parseOpencodeModels('').size, 0);
});

test('OpenCode: сведения о моделях берутся из кэша models.json, а не из убранного models --verbose', () => {
  assert.equal(typeof ENGINES.opencode.modelMeta.file, 'function');
  assert.deepEqual(ENGINES.opencode.modelMeta.args, []);
  assert.equal(ENGINES.opencode.modelMeta.fileParse, parseOpencodeModelsJson);
});

test('opencodeModelsPath: путь к кэшу models.json с учётом XDG_CACHE_HOME', () => {
  assert.equal(opencodeModelsPath({ XDG_CACHE_HOME: join('D:', 'cache') }), join('D:', 'cache', 'opencode', 'models.json'));
  assert.equal(opencodeModelsPath({}), join(homedir(), '.cache', 'opencode', 'models.json'));
});

test('parseOpencodeModelsJson: цена и tool_call из кэша OpenCode models.json', () => {
  const json = JSON.stringify({
    'opencode-go': {
      models: {
        'step-5-free': { id: 'step-5-free', cost: { input: 0, output: 0 }, tool_call: true },
        'paid/model': { id: 'paid/model', cost: { input: 1, output: 2 }, tool_call: true },
        'image-only': { id: 'image-only', cost: { input: 0, output: 0 }, tool_call: false },
        'no-cost': { id: 'no-cost' },
      },
    },
    'no-models': { id: 'empty' },
  });
  const m = parseOpencodeModelsJson(json);
  assert.deepEqual(m.get('opencode-go/step-5-free'), { free: true, tools: true });
  assert.deepEqual(m.get('opencode-go/paid/model'), { free: false, tools: true });
  assert.equal(m.get('opencode-go/image-only').tools, false, 'без вызова инструментов отсеивается');
  assert.equal(m.get('opencode-go/no-cost').free, false, 'неизвестная цена — не бесплатная');
  assert.equal(parseOpencodeModelsJson('не json').size, 0);
  assert.equal(parseOpencodeModelsJson('').size, 0);
});

test('parseCatalog: модели OpenCode с группами провайдеров, пометкой бесплатных и без моделей без инструментов', () => {
  const res = {
    configOptions: [
      {
        id: 'model',
        currentValue: 'opencode/big-pickle',
        options: [
          { value: 'anthropic/claude-haiku-4-5', name: 'Anthropic/Claude Haiku 4.5' },
          { value: 'google/lyria-3-pro-preview', name: 'Google/Lyria 3 Pro' },
          { value: 'opencode/big-pickle', name: 'OpenCode Zen/Big Pickle' },
        ],
      },
      { id: 'mode', currentValue: 'build', options: [{ value: 'build' }, { value: 'plan' }] },
    ],
  };
  const meta = new Map([
    ['anthropic/claude-haiku-4-5', { free: false, tools: true }],
    ['google/lyria-3-pro-preview', { free: true, tools: false }],
    ['opencode/big-pickle', { free: true, tools: true }],
  ]);
  const c = parseCatalog(ENGINES.opencode, res, meta);
  assert.deepEqual(c.models, [
    { id: 'anthropic/claude-haiku-4-5', name: 'Anthropic/Claude Haiku 4.5', group: 'anthropic', groupLabel: 'Anthropic', short: 'Claude Haiku 4.5' },
    { id: 'opencode/big-pickle', name: 'OpenCode Zen/Big Pickle', group: 'opencode', groupLabel: 'OpenCode Zen', short: 'Big Pickle', free: true },
  ]);
  assert.equal(c.defaultModel, 'opencode/big-pickle');
  assert.deepEqual(c.efforts, []);
  // без сведений о моделях — все модели, без пометок
  assert.equal(parseCatalog(ENGINES.opencode, res).models.length, 3);
  // у движков без групп модели как раньше
  const claude = parseCatalog(ENGINES.claude, { configOptions: [{ id: 'model', options: [{ value: 'opus', name: 'Opus' }] }] });
  assert.deepEqual(claude.models, [{ id: 'opus', name: 'Opus' }]);
});

test('parseCatalog: у моделей OpenRouter — вендор (sub) и его название из «Вендор: модель»', () => {
  const res = { configOptions: [{ id: 'model', options: [
    { value: 'openrouter/anthropic/claude-sonnet-4.5', name: 'OpenRouter/Anthropic: Claude Sonnet 4.5' },
    { value: 'openrouter/qwen/qwen3-coder:free', name: 'OpenRouter/qwen3-coder' },
    { value: 'anthropic/claude-haiku-4-5', name: 'Anthropic/Claude Haiku 4.5' },
    { value: 'openrouter/~openai/gpt-latest', name: 'OpenRouter/GPT Latest' },
    { value: 'openrouter/z-ai/glm-5', name: 'OpenRouter/GLM 5' },
  ] }] };
  const [a, q, h, latest, z] = parseCatalog(ENGINES.opencode, res).models;
  assert.equal(a.group, 'openrouter');
  assert.equal(a.sub, 'anthropic');
  assert.equal(a.subLabel, 'Anthropic');
  assert.equal(a.short, 'Anthropic: Claude Sonnet 4.5');
  assert.equal(q.sub, 'qwen');
  assert.equal(q.subLabel, 'Qwen', 'без «Вендор:» в названии — по id вендора');
  assert.equal(h.sub, undefined, 'у обычного провайдера вендора нет');
  assert.equal(latest.sub, 'openai', '«~openai» — псевдоним «последняя версия», тот же вендор');
  assert.equal(latest.subLabel, 'OpenAI');
  assert.equal(z.subLabel, 'Z.ai');
  assert.equal(vendorName('somecorp'), 'Somecorp');
});

test('agentEnv: токен бота и ключи чужих провайдеров до процесса агента не доходят', () => {
  const env = {
    PATH: '/bin', HTTPS_PROXY: 'http://p', PLANFIX_API_KEY: 'pf', GITHUB_TOKEN: 'gh', GH_TOKEN: 'gh2', COPILOT_GITHUB_TOKEN: 'cp', DEPT_EMAIL_PWD: 'mail', Telegram_Bot_Token: 't', TELEGRAM_BOT_TOKEN: 't', ALLOWED_USER_ID: '1', ALLOWED_USERNAME: 'u',
    GEMINI_API_KEY: 'g', GOOGLE_API_KEY: 'gg', ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'o', OPENROUTER_API_KEY: 'r', GROQ_API_KEY: 'q',
  };
  const keys = (id) => Object.keys(agentEnv(ENGINES[id], env)).sort();
  const common = ['HTTPS_PROXY', 'PATH']; // системные переменные — как есть
  assert.deepEqual(keys('claude'), ['ANTHROPIC_API_KEY', ...common]);
  assert.deepEqual(keys('codex'), [...common.slice(0, 1), 'OPENAI_API_KEY', ...common.slice(1)]);
  assert.deepEqual(keys('gemini'), ['GEMINI_API_KEY', 'GOOGLE_API_KEY', ...common]);
  assert.deepEqual(keys('agy'), keys('gemini'));
  // OpenCode работает с моделями всех провайдеров — любые *_API_KEY (authEnv), но не переменные бота и не прочие секреты
  assert.deepEqual(keys('opencode'), ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GROQ_API_KEY', 'HTTPS_PROXY', 'OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'PATH', 'PLANFIX_API_KEY']);
  // Copilot без провайдерских ключей; GH_TOKEN и GITHUB_TOKEN — его способ входа (authEnv), COPILOT_GITHUB_TOKEN добавляет processEnv
  assert.deepEqual(keys('copilot'), ['GH_TOKEN', 'GITHUB_TOKEN', ...common]);
  for (const id of Object.keys(ENGINES).filter((x) => x !== 'copilot')) {
    for (const hidden of ['GITHUB_TOKEN', 'GH_TOKEN']) assert.ok(!Object.keys(agentEnv(ENGINES[id], env)).includes(hidden), `${id}: ${hidden}`);
  }
  for (const hidden of ['GITHUB_TOKEN', 'GH_TOKEN', 'COPILOT_GITHUB_TOKEN', 'PLANFIX_API_KEY', 'DEPT_EMAIL_PWD', 'TELEGRAM_BOT_TOKEN']) assert.ok(!Object.keys(agentEnv(ENGINES.gemini, env)).includes(hidden), hidden);
  for (const id of Object.keys(ENGINES)) assert.ok(!('DEPT_EMAIL_PWD' in agentEnv(ENGINES[id], env)), `${id}: пароль ни одному движку`);
  assert.equal(env.TELEGRAM_BOT_TOKEN, 't', 'исходное окружение не меняется');
  // у каждого движка ключи заданы явно: забытое поле означало бы «все ключи»
  for (const e of Object.values(ENGINES)) assert.ok(e.apiKeys === null ? e.id === 'opencode' : e.apiKeys.every((k) => PROVIDER_KEYS.has(k)), e.id);
});

test('agentEnv: AGENT_ENV_HIDE и AGENT_ENV_PASS задают исключения из фильтра секретов', () => {
  const env = { PATH: '/bin', PLANFIX_API_KEY: 'pf', CUSTOM_SECRET: 's', AGENT_ENV_HIDE: 'PATH', AGENT_ENV_PASS: 'PLANFIX_API_KEY' };
  assert.deepEqual(agentEnv(ENGINES.gemini, env), { PLANFIX_API_KEY: 'pf' });
});

test('agentEnv: переменные входа (authEnv) получает только свой движок и только без прокси ключей', () => {
  const env = {
    PATH: '/bin', CLAUDE_CODE_OAUTH_TOKEN: 'oauth', ANTHROPIC_AUTH_TOKEN: 'gw', AWS_SECRET_ACCESS_KEY: 'aws', AWS_SESSION_TOKEN: 'sess',
    ANTHROPIC_FOUNDRY_API_KEY: 'fd', CODEX_API_KEY: 'cx', AZURE_OPENAI_API_KEY: 'az', FIREWORKS_API_KEY: 'fw', CLAUDE_CODE_USE_BEDROCK: '1',
    COPILOT_PROVIDER_API_KEY: 'byok', COPILOT_PROVIDER_TYPE: 'openai',
  };
  const keys = (id, extra = {}) => Object.keys(agentEnv(ENGINES[id], { ...env, ...extra })).sort();
  assert.deepEqual(keys('claude'), ['ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_FOUNDRY_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'COPILOT_PROVIDER_TYPE', 'PATH']);
  assert.deepEqual(keys('codex'), ['AZURE_OPENAI_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CODEX_API_KEY', 'COPILOT_PROVIDER_TYPE', 'PATH'], 'несекретный флаг Claude виден всем, как и раньше');
  assert.deepEqual(keys('gemini'), ['CLAUDE_CODE_USE_BEDROCK', 'COPILOT_PROVIDER_TYPE', 'PATH']);
  // Copilot: GH_TOKEN / GITHUB_TOKEN — вход, COPILOT_PROVIDER_API_KEY — свой провайдер (BYOK); чужой движок их не получает
  assert.deepEqual(keys('copilot'), ['CLAUDE_CODE_USE_BEDROCK', 'COPILOT_PROVIDER_API_KEY', 'COPILOT_PROVIDER_TYPE', 'PATH']);
  assert.ok(!keys('gemini').includes('COPILOT_PROVIDER_API_KEY'), 'BYOK-ключ только у Copilot');
  assert.ok(!keys('copilot', { API_KEY_PROXY: '1' }).includes('COPILOT_PROVIDER_API_KEY'), 'с прокси секреты не передаются');
  // OpenCode: любые *_API_KEY и облако AWS / Azure — но не токены Claude
  assert.deepEqual(keys('opencode'), ['ANTHROPIC_FOUNDRY_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AZURE_OPENAI_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CODEX_API_KEY', 'COPILOT_PROVIDER_API_KEY', 'COPILOT_PROVIDER_TYPE', 'FIREWORKS_API_KEY', 'PATH']);
  // с прокси ключей секреты входа не передаются никому, флаги — как обычно
  assert.deepEqual(keys('claude', { API_KEY_PROXY: '1' }), ['API_KEY_PROXY', 'CLAUDE_CODE_USE_BEDROCK', 'COPILOT_PROVIDER_TYPE', 'PATH']);
  assert.deepEqual(keys('opencode', { API_KEY_PROXY: '1' }), ['API_KEY_PROXY', 'CLAUDE_CODE_USE_BEDROCK', 'COPILOT_PROVIDER_TYPE', 'PATH']);
  // AGENT_ENV_HIDE по-прежнему сильнее
  assert.ok(!keys('claude', { AGENT_ENV_HIDE: 'CLAUDE_CODE_OAUTH_TOKEN' }).includes('CLAUDE_CODE_OAUTH_TOKEN'));
});

test('authStatus: движок сообщает способ входа по окружению (файлы входа — в auth.test.mjs)', () => {
  const clean = { USERPROFILE: join(tmpdir(), 'acpgram-auth-status-none'), HOME: join(tmpdir(), 'acpgram-auth-status-none'), XDG_DATA_HOME: join(tmpdir(), 'acpgram-auth-status-data') };
  const status = (id, extra = {}) => ENGINES[id].authStatus({ userId: 1 }, { ...clean, ...extra });
  assert.equal(status('qwen', { OPENROUTER_API_KEY: 'k' }), 'apiKey');
  assert.equal(status('qwen', { OPENAI_API_KEY: 'k' }), 'apiKey');
  assert.equal(status('qwen'), 'unknown', 'бот всегда запускает Qwen с --auth-type openai');
  assert.equal(status('claude', { ANTHROPIC_API_KEY: 'k' }), 'apiKey');
  assert.equal(status('claude', { CLAUDE_CODE_OAUTH_TOKEN: 't' }), 'token');
  assert.equal(status('claude', { CLAUDE_CODE_USE_BEDROCK: '1' }), 'cloud');
  assert.equal(status('claude'), 'unknown');
  assert.equal(status('gemini', { GEMINI_API_KEY: 'k' }), 'apiKey');
  assert.equal(status('gemini', { GOOGLE_GENAI_USE_VERTEXAI: 'true' }), 'cloud');
  assert.equal(status('gemini'), 'unknown');
  assert.equal(status('agy', { GOOGLE_API_KEY: 'k' }), 'apiKey');
  assert.equal(status('agy', { GOOGLE_GENAI_USE_VERTEXAI: 'true' }), 'cloud');
  assert.equal(status('agy'), 'unknown', 'вход Antigravity бот проверить не умеет');
  assert.equal(status('codex', { CODEX_API_KEY: 'k' }), 'apiKey');
  assert.equal(status('codex', { AZURE_OPENAI_API_KEY: 'k' }), 'apiKey');
  assert.equal(status('codex'), 'unknown');
  assert.equal(status('copilot', { GH_TOKEN: 'k' }), 'token');
  assert.equal(status('copilot', { GITHUB_TOKEN: 'k' }), 'token');
  assert.equal(status('copilot', { COPILOT_PROVIDER_API_KEY: 'k' }), 'apiKey', 'свой провайдер (BYOK)');
  assert.equal(status('copilot', { COPILOT_PROVIDER_API_KEY_COMMAND: 'cmd' }), 'apiKey');
  assert.equal(status('copilot'), 'unknown');
  assert.equal(status('opencode', { FIREWORKS_API_KEY: 'k' }), 'apiKey');
  assert.equal(status('opencode'), 'free', 'без ключей — бесплатные модели');
});

test('agentEnv: при API_KEY_PROXY ключи провайдеров не доходят ни к какому движку', () => {
  const env = { PATH: '/bin', API_KEY_PROXY: '1', GEMINI_API_KEY: 'g-key', OPENAI_API_KEY: 'o-key', XAI_API_KEY: 'x-key' };
  assert.deepEqual(agentEnv(ENGINES.gemini, env), { PATH: '/bin', API_KEY_PROXY: '1' });
  assert.deepEqual(agentEnv(ENGINES.agy, env), { PATH: '/bin', API_KEY_PROXY: '1' });
  assert.deepEqual(agentEnv(ENGINES.opencode, env), { PATH: '/bin', API_KEY_PROXY: '1' });
});

test('createAgent: в proxy-режиме агент получает токен прокси, а не реальный ключ', () => {
  const savedProxy = process.env.API_KEY_PROXY;
  const savedKey = process.env.GEMINI_API_KEY;
  process.env.API_KEY_PROXY = '1';
  process.env.GEMINI_API_KEY = 'real-key';
  const base = 'http://127.0.0.1:4321/api-key-proxy/google';
  try {
    const proxy = { token: 'proxy-token', env: { GEMINI_API_KEY: 'proxy-token', GOOGLE_GEMINI_BASE_URL: base } };
    const a = createAgent(ENGINES.gemini, { cwd: process.cwd(), proxy });
    const agy = createAgent(ENGINES.agy, { cwd: process.cwd(), proxy });
    for (const agent of [a, agy]) {
      assert.equal(agent.env.GEMINI_API_KEY, 'proxy-token');
      assert.equal(agent.env.GOOGLE_GEMINI_BASE_URL, base);
      assert.equal(agent.env.ANTHROPIC_API_KEY, undefined);
    }
  } finally {
    if (savedProxy === undefined) delete process.env.API_KEY_PROXY;
    else process.env.API_KEY_PROXY = savedProxy;
    if (savedKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = savedKey;
  }
});

test('createAgent: процесс агента не видит токен бота и чужие ключи, свои — видит', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { TELEGRAM_BOT_TOKEN: 'bot-token', ANTHROPIC_API_KEY: 'a-key', GEMINI_API_KEY: 'g-key' });
  // фальшивый агент возвращает в _meta.env значение ACPGRAM_TEST_ENV — в него собираем то, что он видит
  const probe = { ...ENGINES.gemini, id: 'fake', label: 'Fake', envVar: 'TEST_FAKE_AGENT_CMD', defaultCommand: process.execPath, args: [FAKE] };
  try {
    const a = createAgent(probe, { cwd: process.cwd() });
    assert.equal(a.env.TELEGRAM_BOT_TOKEN, undefined);
    assert.equal(a.env.ANTHROPIC_API_KEY, undefined);
    assert.equal(a.env.GEMINI_API_KEY, 'g-key');
    assert.ok(a.env.PATH ?? a.env.Path, 'PATH передаётся');
    await a.init(null);
    const exited = new Promise((r) => (a.onExit = r));
    a.close();
    await exited;
  } finally {
    for (const k of ['TELEGRAM_BOT_TOKEN', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) {
      if (k in saved) process.env[k] = saved[k];
      else delete process.env[k];
    }
  }
});

test('DEFAULT_ENGINE: grok из env игнорируется — движок выдаётся только через /engine', () => {
  const moduleUrl = pathToFileURL(fileURLToPath(new URL('../src/engines.mjs', import.meta.url))).href;
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `import('${moduleUrl}').then((m) => console.log(m.DEFAULT_ENGINE))`],
    { env: { ...process.env, DEFAULT_ENGINE: 'grok' }, encoding: 'utf8' },
  );
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.trim(), 'gemini');
});

test('parseCatalog: Grok берёт модели из session/new и скрывает image/video', () => {
  const res = {
    models: {
      currentModelId: 'grok-4.3',
      availableModels: [
        { modelId: 'grok-4.3', name: 'Grok 4.3' },
        { modelId: 'grok-imagine-image', name: 'Grok Imagine Image' },
        { modelId: 'grok-imagine-video', name: 'Grok Imagine Video' },
        { modelId: 'grok-4', name: '' },
      ],
    },
  };
  const c = parseCatalog(ENGINES.grok, res);
  assert.deepEqual(c.models, [
    { id: 'grok-4.3', name: 'Grok 4.3' },
    { id: 'grok-4', name: 'grok-4' },
  ]);
  assert.equal(c.defaultModel, 'grok-4.3');
  assert.deepEqual(c.efforts, [], 'живой Grok не принимает уровень рассуждений через ACP');
  assert.equal(c.defaultEffort, null);
});

test('parseCatalog: Grok скрывает модели с image/video и мультиагентные по возможностям агента', () => {
  const c = parseCatalog(ENGINES.grok, {
    models: {
      availableModels: [
        { modelId: 'grok-4.3', name: 'Grok 4.3', capabilities: ['text'] },
        { modelId: 'grok-image-new', name: 'Image', outputModalities: ['text', 'image'] },
        { modelId: 'grok-video-new', name: 'Video', modelCapabilities: { video: true } },
        { modelId: 'grok-4.20-multi-agent', name: 'Multi' },
      ],
    },
  });
  assert.deepEqual(c.models, [{ id: 'grok-4.3', name: 'Grok 4.3' }]);
});

test('parseCatalog: текущая модель Grok берётся из configOptions, если currentModelId нет', () => {
  const c = parseCatalog(ENGINES.grok, {
    models: { availableModels: [{ modelId: 'grok-4.3', name: 'Grok 4.3' }] },
    configOptions: [{ id: 'model', currentValue: 'grok-4.3' }],
  });
  assert.equal(c.defaultModel, 'grok-4.3');
});

test('parseCatalog: Grok не предлагает effort даже если агент прислал похожий configOption', () => {
  const c = parseCatalog(ENGINES.grok, {
    models: { availableModels: [{ modelId: 'grok-4.3', name: 'Grok 4.3' }] },
    configOptions: [
      { id: 'model', currentValue: 'grok-4.3' },
      { id: 'reasoning_effort', currentValue: 'low', options: [{ value: 'low', name: 'Low' }] },
    ],
  });
  assert.deepEqual(c.efforts, []);
  assert.equal(c.defaultEffort, null);
});

test('parseTool: Grok использует name/kind, описание из rawInput и вывод из content', () => {
  const u = {
    toolCallId: 'call-1',
    name: 'shell',
    kind: 'execute',
    rawInput: { description: 'echo done' },
    content: [{ type: 'content', content: { type: 'text', text: 'done' } }],
  };
  assert.deepEqual(parseTool({ ...u, status: 'in_progress' }, ENGINES.grok), {
    toolCallId: 'call-1',
    tool: 'shell',
    kind: 'execute',
    title: null,
    description: 'echo done',
    output: '',
    status: 'in_progress',
  });
  assert.deepEqual(parseTool({ ...u, status: 'completed' }, ENGINES.grok), {
    toolCallId: 'call-1',
    tool: 'shell',
    kind: 'execute',
    title: null,
    description: 'echo done',
    output: 'done',
    status: 'completed',
  });
});

test('parseTool: Grok разбирает имена инструментов из rawInput, name и title', () => {
  assert.equal(parseTool({ sessionUpdate: 'tool_call', title: 'run_terminal_cmd', content: [] }, ENGINES.grok).tool, 'run_terminal_cmd');
  assert.equal(parseTool({ toolCallId: 'c1', rawInput: { tool: 'functions.spawn_subagent' } }, ENGINES.grok).tool, 'spawn_subagent');
  assert.equal(parseTool({ name: 'tools.search_replace', kind: 'edit' }, ENGINES.grok).tool, 'search_replace');
  assert.equal(parseTool({ sessionUpdate: 'tool_call_update', title: '/p/a.js', rawInput: { tool: 'write' } }, ENGINES.grok).tool, 'write');
});

test('Grok конфиг: установка и Docker закреплены на одной версии, общего GROK_HOME нет', () => {
  const read = (name) => readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), 'utf8');
  const docs = ['README.md', 'README.en.md', 'README.ru.md']
    .map((name) => new URL(`../${name}`, import.meta.url))
    .filter((url) => existsSync(fileURLToPath(url)))
    .map((url) => readFileSync(url, 'utf8'));
  const docker = read('Dockerfile');
  const compose = read('docker-compose.yml');
  const env = read('.env.example');
  assert.ok(docs.length >= 2);
  assert.match(docker, /ARG GROK_VERSION=1\.0\.92/);
  assert.match(docker, /@xai-official\/grok@\$\{GROK_VERSION\}/);
  assert.match(ENGINES.grok.install, /@xai-official\/grok@1\.0\.92$/);
  assert.equal(ENGINES.grok.auth.ignoreAlreadyAuthenticated, true);
  for (const text of [env, ...docs]) assert.match(text, /@xai-official\/grok@1\.0\.92/);
  for (const text of [env, ...docs]) assert.match(text, /homes\/<id>\/\.grok/);
  assert.doesNotMatch(compose, /GROK_HOME/);
  assert.doesNotMatch(compose, /grok-home/);
  assert.match(compose, /homes\/<id>\/\.grok/);
});

test('grokProcessEnv: каталог Grok создаётся отдельно для каждого сотрудника', () => {
  const base = mkdtempSync(join(tmpdir(), 'acpgram-grok-home-'));
  try {
    assert.equal(grokHome(7, base), join(base, 'homes', '7', '.grok'));
    const env = grokProcessEnv({ userId: 7 }, base);
    assert.equal(env.GROK_HOME, join(base, 'homes', '7', '.grok'));
    assert.equal(env.GROK_DISABLE_AUTOUPDATER, '1');
    assert.equal(env.GROK_MANAGED_BY_NPM, '1');
    assert.ok(existsSync(env.GROK_HOME));
    const probe = grokProcessEnv({}, base);
    assert.equal(probe.GROK_HOME, join(base, 'homes', '0', '.grok'));
    assert.ok(existsSync(probe.GROK_HOME));
    const existing = join(base, 'homes', '9', '.grok');
    mkdirSync(existing, { recursive: true });
    if (process.platform !== 'win32') chmodSync(existing, 0o777);
    const existingEnv = grokProcessEnv({ userId: 9 }, base);
    assert.equal(existingEnv.GROK_HOME, existing);
    if (process.platform !== 'win32') assert.equal(statSync(existing).mode & 0o777, 0o700);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('grokAuthSource: конфигурация бота — API-ключ важнее локального входа, auth.json считается входом', () => {
  const base = mkdtempSync(join(tmpdir(), 'acpgram-grok-auth-'));
  try {
    const home = grokHome(7, base);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, 'auth.json'), '{}');
    assert.equal(grokAuthSource(7, base, {}), 'local');
    assert.equal(grokAuthSource(7, base, { XAI_API_KEY: 'x' }), 'apiKey');
    assert.equal(grokAuthSource(8, base, {}), 'unknown');
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('copilotProcessEnv: каталог Copilot создаётся отдельно для каждого сотрудника, токен — только процессу', () => {
  const base = mkdtempSync(join(tmpdir(), 'acpgram-copilot-home-'));
  try {
    assert.equal(copilotHome(7, base), join(base, 'homes', '7', '.copilot'));
    const env = copilotProcessEnv({ userId: 7 }, base, { COPILOT_GITHUB_TOKEN: 'cp-token' });
    assert.equal(env.COPILOT_HOME, join(base, 'homes', '7', '.copilot'));
    assert.equal(env.COPILOT_AUTO_UPDATE, 'false');
    assert.equal(env.COPILOT_GITHUB_TOKEN, 'cp-token');
    assert.ok(existsSync(env.COPILOT_HOME));
    const probe = copilotProcessEnv({}, base, {});
    assert.equal(probe.COPILOT_HOME, join(base, 'homes', '0', '.copilot'));
    assert.equal(probe.COPILOT_GITHUB_TOKEN, undefined);
    assert.ok(existsSync(probe.COPILOT_HOME));
    const existing = join(base, 'homes', '9', '.copilot');
    mkdirSync(existing, { recursive: true });
    if (process.platform !== 'win32') chmodSync(existing, 0o777);
    const existingEnv = copilotProcessEnv({ userId: 9 }, base, {});
    assert.equal(existingEnv.COPILOT_HOME, existing);
    if (process.platform !== 'win32') assert.equal(statSync(existing).mode & 0o777, 0o700);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('parseCatalog: Copilot скрывает Auto из списка и оставляет его моделью по умолчанию', () => {
  const c = parseCatalog(ENGINES.copilot, {
    configOptions: [
      { id: 'model', currentValue: 'auto', options: [{ value: 'auto', name: 'Auto' }, { value: 'gpt-5.6-sol', name: 'GPT-5.6 Sol' }] },
      { id: 'reasoning_effort', currentValue: 'medium', options: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }] },
    ],
  });
  assert.deepEqual(c.models, [{ id: 'gpt-5.6-sol', name: 'GPT-5.6 Sol' }]);
  assert.equal(c.defaultModel, 'auto');
  assert.deepEqual(c.efforts, [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }]);
  assert.equal(c.defaultEffort, 'medium');
  // Copilot Free: в ответе только Auto (или в configOptions вообще нет опции model — только mode/allow_all)
  const free = parseCatalog(ENGINES.copilot, { configOptions: [{ id: 'model', currentValue: 'auto', options: [{ value: 'auto', name: 'Auto' }] }] });
  assert.deepEqual(free.models, []);
  assert.deepEqual(free.efforts, []);
  assert.equal(free.defaultModel, 'auto');
  const freeNoModel = parseCatalog(ENGINES.copilot, { configOptions: [{ id: 'mode', currentValue: 'agent', options: [] }, { id: 'allow_all', currentValue: 'off', options: [] }] });
  assert.deepEqual(freeNoModel.models, []);
  assert.deepEqual(freeNoModel.efforts, []);
  assert.equal(freeNoModel.defaultModel, 'auto');
  // Пустой/битый ответ всё равно не даёт ложного каталога
  assert.equal(parseCatalog(ENGINES.copilot, {}).defaultModel, null);
});

test('Copilot конфиг: установка и Docker закреплены на одной версии, отдельный COPILOT_HOME', () => {
  const read = (name) => readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), 'utf8');
  const docs = ['README.md', 'README.en.md', 'README.ru.md']
    .map((name) => new URL(`../${name}`, import.meta.url))
    .filter((url) => existsSync(fileURLToPath(url)))
    .map((url) => readFileSync(url, 'utf8'));
  const docker = read('Dockerfile');
  const compose = read('docker-compose.yml');
  const env = read('.env.example');
  assert.ok(docs.length >= 2);
  assert.match(docker, /ARG COPILOT_VERSION=1\.0\.122/);
  assert.match(docker, /@github\/copilot@\$\{COPILOT_VERSION\}/);
  assert.match(ENGINES.copilot.install, /@github\/copilot@1\.0\.122/);
  assert.equal(ENGINES.copilot.update, 'npm i -g @github/copilot@1.0.122');
  for (const text of [env, ...docs]) assert.match(text, /@github\/copilot@1\.0\.122/);
  for (const text of [env, ...docs]) assert.match(text, /homes\/<id>\/\.copilot/);
  assert.match(compose, /COPILOT_COMMAND/);
  assert.match(compose, /COPILOT_AUTO_UPDATE/);
  assert.match(compose, /COPILOT_GITHUB_TOKEN/);
  assert.doesNotMatch(compose, /COPILOT_HOME/);
});

test('publish-public: xAI-ключ ловится проверкой секретов, внутренние аудиты исключены', async (t) => {
  const url = new URL('../scripts/publish-public.mjs', import.meta.url);
  if (!existsSync(fileURLToPath(url))) return t.skip('internal-only script');
  const { checkText, EXCLUDE } = await import(url.href);
  const problems = checkText('.env', `XAI_API_KEY=xai-${'a'.repeat(40)}`);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /xai-/);
  assert.ok(EXCLUDE.some((r) => r.test('QWEN_AUDIT.md')));
  assert.ok(EXCLUDE.some((r) => r.test('QWEN_AUDIT_2.md')));
  assert.ok(EXCLUDE.some((r) => r.test('GROK_AUDIT.md')));
  assert.ok(EXCLUDE.some((r) => r.test('PLAN_SOMETHING.md')));
  assert.ok(EXCLUDE.some((r) => r.test('test/syncGithub.test.mjs')));
});

test('publish-public: белый список сохраняет публичные пути и блокирует новые внутренние', async (t) => {
  const url = new URL('../scripts/publish-public.mjs', import.meta.url);
  if (!existsSync(fileURLToPath(url))) return t.skip('internal-only script');
  const { EXCLUDE, INCLUDE } = await import(url.href);
  const publicPaths = [
    '.dockerignore', '.env.example', '.gitattributes', '.gitignore', 'CONTRIBUTING.md', 'Dockerfile', 'LICENSE',
    'README.md', 'README.en.md', 'SECURITY.md', 'docker-compose.yml', 'eslint.config.mjs', 'install.ps1',
    'install.sh', 'package.json', 'package-lock.json', '.github/dependabot.yml', '.github/release-notes/en.md',
    '.github/scripts/clear-release-notes.mjs', '.github/workflows/ci.yml', 'docs/images/npm-provenance.png',
    'logo/acpgram-logo-dark.svg', 'src/bot.mjs', 'src/engines/index.mjs', 'src/engines/adapters/gemini.mjs',
    'src/engines/helpers/grok.mjs', 'scripts/engine-smoke.mjs', 'test/turn.test.mjs', 'test/fixtures/fake-agent.mjs',
    'test/fixtures/live/grok-cheap-model.live.json',
  ];
  const internalPaths = [
    'secrets.md', 'ops/keys.txt', 'src/internal-notes.txt', 'scripts/publish-public.mjs', 'scripts/sync-github.mjs', 'AGENTS.md', '.gitlab-ci.yml',
  ];
  for (const p of publicPaths) {
    assert.ok(INCLUDE.some((r) => r.test(p)), `должен быть публичным: ${p}`);
    assert.ok(!EXCLUDE.some((r) => r.test(p)), `не должен исключаться: ${p}`);
  }
  for (const p of internalPaths) assert.ok(!INCLUDE.some((r) => r.test(p)), `должен быть закрыт: ${p}`);
});

test('publish-public: дополнительные шаблоны секретов ловятся', async (t) => {
  const url = new URL('../scripts/publish-public.mjs', import.meta.url);
  if (!existsSync(fileURLToPath(url))) return t.skip('internal-only script');
  const { checkText } = await import(url.href);
  assert.ok(checkText('notes', `ASIA${'A'.repeat(16)}`).length, 'AWS temporary key');
  assert.ok(checkText('notes', `GOCSPX-${'a'.repeat(25)}`).length, 'Google OAuth secret');
  assert.ok(checkText('notes', `SG.${'a'.repeat(22)}.${'b'.repeat(43)}`).length, 'SendGrid key');
});
