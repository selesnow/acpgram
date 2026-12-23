import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AcpAgent, availableCommandNames } from '../src/acp.mjs';
import { ENGINES } from '../src/engines.mjs';

const PROTOCOL = fileURLToPath(new URL('./fixtures/protocol-agent.mjs', import.meta.url));
const dirs = [];

function makeAgent({ scenario, onPermission, onQuestion, onPlan, onUpdate } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-acp-protocol-'));
  dirs.push(dir);
  const log = join(dir, 'rpc.jsonl');
  const agent = new AcpAgent({
    cwd: dir,
    command: process.execPath,
    args: [PROTOCOL],
    env: { ...process.env, ACPGRAM_HOME: dir, FAKE_PROTOCOL: scenario, FAKE_LOG: log },
    name: 'Protocol',
    reverseRequests: ENGINES.grok.reverseRequests,
    onPermission,
    onQuestion,
    onPlan,
    onUpdate,
  });
  const messages = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line).msg) : [];
  return { agent, messages };
}

async function closeAgent(agent) {
  if (agent.closed) return;
  const done = new Promise((resolve) => {
    agent.onExit = resolve;
  });
  agent.close();
  await done;
}

async function waitFor(fn, ms = 3000) {
  const start = Date.now();
  for (;;) {
    if (fn()) return;
    if (Date.now() - start > ms) throw new Error('условие не выполнено');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const OVERFLOW_SCRIPT = `
import { spawn } from 'node:child_process';
import readline from 'node:readline';

const heartbeat = process.env.FAKE_HEARTBEAT;
spawn(process.execPath, ['-e', 'setInterval(() => require("fs").appendFileSync(process.argv[1], Date.now() + "\\\\n"), 50)', heartbeat], { stdio: 'ignore' });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === 'initialize') return send({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  if (msg.method === 'session/new') return send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's1', modes: { currentModeId: 'default' } } });
  if (msg.method === 'session/prompt') setTimeout(() => process.stdout.write('x'.repeat(33 * 1024 * 1024) + "\\n"), 50);
});
`;

function makeOverflowAgent() {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-acp-overflow-'));
  dirs.push(dir);
  const script = join(dir, 'overflow-agent.mjs');
  const heartbeat = join(dir, 'heartbeat.log');
  writeFileSync(script, OVERFLOW_SCRIPT);
  const agent = new AcpAgent({
    cwd: dir,
    command: process.execPath,
    args: [script],
    env: { ...process.env, FAKE_HEARTBEAT: heartbeat },
    name: 'Overflow',
  });
  return { agent, heartbeat };
}

async function waitStable(path, stableMs = 700, timeoutMs = 5000) {
  const start = Date.now();
  let last = -1;
  let changed = Date.now();
  for (;;) {
    const size = existsSync(path) ? statSync(path).size : -1;
    if (size !== last) {
      last = size;
      changed = Date.now();
    }
    if (last > 0 && Date.now() - changed > stableMs) return;
    if (Date.now() - start > timeoutMs) throw new Error('потомок агента не остановился');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

after(() => {
  // Windows не сразу отпускает папку только что завершённого процесса: повторяем, чтобы один сбой не выглядел как два
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('availableCommandNames: команды из session/new и session/update нормализуются', () => {
  assert.deepEqual([...availableCommandNames({ availableCommands: ['/Compact', { name: 'Model' }] })], ['compact', 'model']);
  assert.deepEqual([...availableCommandNames({ params: { availableCommands: [{ name: '//Review' }] } })], ['review']);
  assert.deepEqual([...availableCommandNames({ sessionUpdate: 'available_commands_update', availableCommands: [] })], []);
  assert.equal(availableCommandNames({}), null);
});

test('AcpAgent: availableCommands из session/new доступны сразу после запуска', async () => {
  const { agent } = makeAgent({ scenario: 'commands' });
  try {
    await agent.init('default');
    assert.deepEqual([...agent.commands].sort(), ['compact', 'model']);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: availableCommands из session/load доступны сразу после возобновления', async () => {
  const { agent } = makeAgent({ scenario: 'commands' });
  try {
    await agent.init('default', { resume: 's1' });
    assert.equal(agent.resumeFailed, false);
    assert.deepEqual([...agent.commands].sort(), ['compact', 'model']);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: authenticate между initialize и session/new, clientCapabilities Grok', async () => {
  const { agent, messages } = makeAgent({ scenario: 'auth' });
  agent.engine = { auth: ENGINES.grok.auth, clientCapabilities: ENGINES.grok.clientCapabilities };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await agent.init('default');
    const order = messages().map((m) => m.method);
    assert.ok(order.indexOf('initialize') < order.indexOf('authenticate'), 'authenticate после initialize');
    assert.ok(order.indexOf('authenticate') < order.indexOf('session/new'), 'authenticate до создания сессии');
    assert.deepEqual(messages().find((m) => m.method === 'authenticate')?.params, { methodId: 'xai.api_key', _meta: { headless: true } });
    assert.deepEqual(messages().find((m) => m.method === 'initialize')?.params.clientCapabilities, { fs: { readTextFile: false, writeTextFile: false }, terminal: false });
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: без XAI_API_KEY Grok не вызывает браузерный grok.com', async () => {
  const { agent, messages } = makeAgent({ scenario: 'auth' });
  agent.engine = { auth: ENGINES.grok.auth, skipSessionMode: true };
  delete agent.env.XAI_API_KEY;
  try {
    await agent.init('default');
    assert.equal(messages().some((m) => m.method === 'authenticate'), false);
    assert.equal(messages().some((m) => m.method === 'session/set_mode'), false);
    assert.equal(messages().some((m) => m.method === 'session/new'), true);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: полный уровень Grok передаёт yoloMode и не шлёт set_mode', async () => {
  const { agent, messages } = makeAgent({ scenario: 'auth' });
  agent.engine = { auth: ENGINES.grok.auth, skipSessionMode: true, sessionParams: ENGINES.grok.sessionParams };
  agent.who = { level: 'full' };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await agent.init('default');
    const created = messages().find((m) => m.method === 'session/new');
    assert.equal(created.params._meta.yoloMode, true);
    assert.equal(messages().some((m) => m.method === 'session/set_mode'), false);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: без authMethods Grok использует fallback с XAI_API_KEY', async () => {
  const { agent, messages } = makeAgent({ scenario: 'plain' });
  agent.engine = { auth: ENGINES.grok.auth };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await agent.init('default');
    assert.equal(messages().find((m) => m.method === 'authenticate')?.params.methodId, 'xai.api_key');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: ошибка authenticate прерывает инициализацию до создания сессии', async () => {
  const { agent, messages } = makeAgent({ scenario: 'auth_error' });
  agent.engine = { auth: ENGINES.grok.auth };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await assert.rejects(agent.init('default'), /ACP -73: auth failed/);
    assert.equal(messages().some((m) => m.method === 'session/new'), false);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: уже выполненный authenticate не мешает созданию сессии', async () => {
  const { agent, messages } = makeAgent({ scenario: 'auth_already' });
  agent.engine = { auth: ENGINES.grok.auth };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await agent.init('default');
    assert.equal(messages().some((m) => m.method === 'authenticate'), true);
    assert.equal(messages().some((m) => m.method === 'session/new'), true);
    assert.equal(agent.sessionId, 's1');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: Grok с lazyAuth не вызывает authenticate, если сессия создаётся без него', async () => {
  const { agent, messages } = makeAgent({ scenario: 'auth' });
  agent.engine = { auth: ENGINES.grok.auth, lazyAuth: true, skipSessionMode: true };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await agent.init('default');
    assert.equal(messages().some((m) => m.method === 'authenticate'), false);
    assert.equal(messages().some((m) => m.method === 'session/new'), true);
    assert.equal(agent.sessionId, 's1');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: Grok с lazyAuth вызывает authenticate только после ошибки входа', async () => {
  const { agent, messages } = makeAgent({ scenario: 'lazy_required' });
  agent.engine = { auth: ENGINES.grok.auth, lazyAuth: true, skipSessionMode: true };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await agent.init('default');
    const order = messages().map((m) => m.method);
    assert.ok(order.indexOf('session/new') < order.indexOf('authenticate'));
    assert.ok(order.indexOf('authenticate') < order.lastIndexOf('session/new'));
    assert.equal(messages().filter((m) => m.method === 'session/new').length, 2);
    assert.equal(agent.sessionId, 's1');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: Grok с lazyAuth без ключа не повторяет session/new', async () => {
  const { agent, messages } = makeAgent({ scenario: 'lazy_required' });
  agent.engine = { auth: ENGINES.grok.auth, lazyAuth: true, skipSessionMode: true };
  delete agent.env.XAI_API_KEY;
  try {
    await assert.rejects(agent.init('default'), /Authentication required/);
    assert.equal(messages().some((m) => m.method === 'authenticate'), false);
    assert.equal(messages().filter((m) => m.method === 'session/new').length, 1);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: Gemini при отказе входа выбирает ключ API, не запуская вход Google', async () => {
  const { agent, messages } = makeAgent({ scenario: 'lazy_gemini' });
  agent.engine = { auth: ENGINES.gemini.auth, lazyAuth: true, skipSessionMode: true };
  delete agent.env.GOOGLE_GENAI_USE_VERTEXAI;
  agent.env.GEMINI_API_KEY = 'test-key';
  try {
    await agent.init('default');
    assert.equal(messages().find((m) => m.method === 'authenticate')?.params.methodId, 'gemini-api-key');
    assert.equal(agent.sessionId, 's1');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: Gemini с Vertex AI выбирает vertex-ai, а без ключа вход Google не начинает', async () => {
  const vertex = makeAgent({ scenario: 'lazy_gemini' });
  vertex.agent.engine = { auth: ENGINES.gemini.auth, lazyAuth: true, skipSessionMode: true };
  delete vertex.agent.env.GEMINI_API_KEY;
  vertex.agent.env.GOOGLE_GENAI_USE_VERTEXAI = 'true';
  try {
    await vertex.agent.init('default');
    assert.equal(vertex.messages().find((m) => m.method === 'authenticate')?.params.methodId, 'vertex-ai');
  } finally {
    await closeAgent(vertex.agent);
  }
  const lazyGemini = makeAgent({ scenario: 'lazy_gemini' });
  lazyGemini.agent.engine = { auth: ENGINES.gemini.auth, lazyAuth: true, skipSessionMode: true };
  delete lazyGemini.agent.env.GEMINI_API_KEY;
  delete lazyGemini.agent.env.GOOGLE_GENAI_USE_VERTEXAI;
  try {
    await assert.rejects(lazyGemini.agent.init('default'), /Authentication required/);
    assert.equal(lazyGemini.messages().some((m) => m.method === 'authenticate'), false, 'вход Google не запускается');
  } finally {
    await closeAgent(lazyGemini.agent);
  }
});

test('AcpAgent: Codex при отказе входа выбирает ключ API, не запуская вход ChatGPT', async () => {
  const { agent, messages } = makeAgent({ scenario: 'lazy_codex' });
  agent.engine = { auth: ENGINES.codex.auth, lazyAuth: true, skipSessionMode: true };
  agent.env.OPENAI_API_KEY = 'test-key';
  try {
    await agent.init('default');
    assert.equal(messages().find((m) => m.method === 'authenticate')?.params.methodId, 'api-key');
  } finally {
    await closeAgent(agent);
  }
  const login = makeAgent({ scenario: 'lazy_codex' });
  login.agent.engine = { auth: ENGINES.codex.auth, lazyAuth: true, skipSessionMode: true };
  delete login.agent.env.OPENAI_API_KEY;
  try {
    await assert.rejects(login.agent.init('default'), /Authentication required/);
    assert.equal(login.messages().some((m) => m.method === 'authenticate'), false, 'вход ChatGPT не запускается');
  } finally {
    await closeAgent(login.agent);
  }
});

test('AcpAgent: вход из бота получает ссылку и код через elicitation/create', async () => {
  const { agent, messages } = makeAgent({ scenario: 'auth_elicitation' });
  const seen = [];
  agent.engine = {
    clientCapabilities: ENGINES.codex.clientCapabilities,
    reverseRequests: ENGINES.codex.reverseRequests,
    loginFromBot: ENGINES.codex.loginFromBot,
  };
  agent.onElicitation = async (p) => {
    seen.push(p);
    return { action: 'accept' };
  };
  try {
    await agent.login('chat-gpt-device-code', { timeoutMs: 10_000 });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, 'https://example.test/device');
    assert.match(seen[0].message, /ABCD-EFGH/);
    const init = messages().find((m) => m.method === 'initialize');
    assert.ok(init.params.clientCapabilities.elicitation.url, 'клиент объявляет elicitation.url');
    assert.equal(messages().filter((m) => m.method === 'authenticate').length, 1);
    assert.deepEqual(messages().find((m) => m.method === 'authenticate')?.params, { methodId: 'chat-gpt-device-code' });
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: отказ пользователя в elicitation не завершает вход', async () => {
  const { agent } = makeAgent({ scenario: 'auth_elicitation' });
  agent.engine = { reverseRequests: ENGINES.codex.reverseRequests, clientCapabilities: ENGINES.codex.clientCapabilities };
  agent.onElicitation = async () => ({ action: 'decline' });
  try {
    await assert.rejects(agent.login('chat-gpt-device-code', { timeoutMs: 10_000 }), /Authentication required/);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: login отклоняет способ, которого нет в authMethods', async () => {
  const { agent } = makeAgent({ scenario: 'commands' });
  try {
    await assert.rejects(agent.login('нет-такого', { timeoutMs: 5_000 }), /не поддерживается/);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: Grok с lazyAuth после ошибки session/load создаёт новую сессию', async () => {
  const { agent, messages } = makeAgent({ scenario: 'lazy_resume_required' });
  agent.engine = { auth: ENGINES.grok.auth, lazyAuth: true, skipSessionMode: true };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await agent.init('default', { resume: 'old-session' });
    const order = messages().map((m) => m.method);
    assert.ok(order.indexOf('session/load') < order.indexOf('authenticate'));
    assert.equal(messages().filter((m) => m.method === 'session/new').length, 1);
    assert.equal(agent.sessionId, 's1');
    assert.equal(agent.resumeFailed, true);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: authenticate перед session/load при resume', async () => {
  const { agent, messages } = makeAgent({ scenario: 'auth_resume' });
  agent.engine = { auth: ENGINES.grok.auth };
  agent.env.XAI_API_KEY = 'test-key';
  try {
    await agent.init('default', { resume: 'old-session' });
    const order = messages().map((m) => m.method);
    assert.ok(order.indexOf('authenticate') < order.indexOf('session/load'));
    assert.equal(agent.sessionId, 'old-session');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: outcome разрешения уходит агенту тем же id и возвращается в ответе', async () => {
  const outcome = { outcome: 'selected', optionId: 'allow' };
  let request;
  const { agent, messages } = makeAgent({
    scenario: 'permission',
    onPermission: async (params) => {
      request = params;
      return outcome;
    },
  });
  try {
    await agent.init();
    const res = await agent.prompt('продолжить');
    assert.equal(request.options[0].optionId, 'allow');
    assert.deepEqual(res.outcome, outcome);
    const reply = messages().find((msg) => msg.id === 9001 && !msg.method && msg.result?.outcome);
    assert.deepEqual(reply.result.outcome, outcome, 'ответ с outcome ушёл с id запроса агента');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: исключение в обработчике разрешения превращается в cancelled', async () => {
  const { agent, messages } = makeAgent({
    scenario: 'permission',
    onPermission: async () => {
      throw new Error('boom');
    },
  });
  try {
    await agent.init();
    const res = await agent.prompt('продолжить');
    assert.deepEqual(res.outcome, { outcome: 'cancelled' });
    const reply = messages().find((msg) => msg.id === 9001 && !msg.method && msg.result?.outcome);
    assert.deepEqual(reply.result.outcome, { outcome: 'cancelled' });
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: вопрос Grok _x.ai/ask_user_question получает ответ клиента с тем же id', async () => {
  let request;
  const answer = { outcome: 'accepted', answers: { 'Continue?': 'Yes' }, annotations: {} };
  const { agent, messages } = makeAgent({
    scenario: 'question',
    onQuestion: async (params) => {
      request = params;
      return answer;
    },
  });
  try {
    await agent.init();
    const res = await agent.prompt('вопрос');
    assert.equal(request.questions[0].question, 'Continue?');
    assert.deepEqual(res.answers, { 'Continue?': 'Yes' });
    const reply = messages().find((msg) => msg.id === 9003 && !msg.method && msg.result);
    assert.deepEqual(reply.result, answer);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: ответ на _x.ai/ask_user_question при ошибке обработчика — cancelled, не -32601', async () => {
  const { agent, messages } = makeAgent({
    scenario: 'question',
    onQuestion: async () => {
      throw new Error('boom');
    },
  });
  try {
    await agent.init();
    await agent.prompt('вопрос');
    const reply = messages().find((msg) => msg.id === 9003 && !msg.method);
    assert.deepEqual(reply.result, { outcome: 'cancelled' });
    assert.equal(reply.error, undefined);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: x.ai/exit_plan_mode получает fail-closed cancelled', async () => {
  const { agent, messages } = makeAgent({ scenario: 'plan' });
  try {
    await agent.init();
    await agent.prompt('план');
    const reply = messages().find((msg) => msg.id === 9004 && !msg.method);
    assert.deepEqual(reply.result, { outcome: 'cancelled' });
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: неизвестный метод агента получает -32601 и пишется в debug-лог', async () => {
  const { agent, messages } = makeAgent({ scenario: 'unknown_method' });
  const oldDebug = process.env.ACPGRAM_DEBUG;
  const oldLog = console.log;
  const logs = [];
  process.env.ACPGRAM_DEBUG = '1';
  console.log = (...parts) => logs.push(parts.join(' '));
  try {
    await agent.init();
    const res = await agent.prompt('вопрос');
    assert.deepEqual(res.botError, { code: -32601, message: 'Method not supported' });
    const reply = messages().find((msg) => msg.id === 9002 && !msg.method && msg.error);
    assert.deepEqual(reply.error, { code: -32601, message: 'Method not supported' });
    assert.ok(logs.some((line) => line.includes('неизвестный метод') && line.includes('custom/ask')));
  } finally {
    console.log = oldLog;
    if (oldDebug === undefined) delete process.env.ACPGRAM_DEBUG;
    else process.env.ACPGRAM_DEBUG = oldDebug;
    await closeAgent(agent);
  }
});

test('AcpAgent: method из Object.prototype (toString) — -32601, не cancelled', async () => {
  const { agent, messages } = makeAgent({ scenario: 'proto_method' });
  try {
    await agent.init();
    const res = await agent.prompt('вопрос');
    assert.deepEqual(res.botError, { code: -32601, message: 'Method not supported' });
    const reply = messages().find((msg) => msg.id === 9005 && !msg.method && msg.error);
    assert.deepEqual(reply.error, { code: -32601, message: 'Method not supported' });
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: ошибка JSON-RPC отклоняет ожидающий запрос', async () => {
  const { agent } = makeAgent({ scenario: 'prompt_error' });
  try {
    await agent.init();
    await assert.rejects(agent.prompt('привет'), /ACP -42: boom/);
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: бросающий onUpdate не роняет обмен и не оставляет unhandledRejection', async () => {
  const updates = [];
  const rejections = [];
  const onRejection = (error) => rejections.push(error);
  process.on('unhandledRejection', onRejection);
  const { agent } = makeAgent({
    scenario: 'update_throw',
    onUpdate: (update) => {
      updates.push(update);
      throw new Error('обработчик обновления упал');
    },
  });
  try {
    await agent.init();
    const res = await agent.prompt('привет');
    assert.equal(res.stopReason, 'end_turn');
    assert.equal(updates[0].content.text, 'событие');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(rejections, []);
  } finally {
    process.off('unhandledRejection', onRejection);
    await closeAgent(agent);
  }
});

test('AcpAgent: resume загружает сессию, дожидается истории и не меняет совпадающий режим', async () => {
  const updates = [];
  const { agent, messages } = makeAgent({
    scenario: 'resume',
    onUpdate: (update) => updates.push(update.content.text),
  });
  try {
    await agent.init('default', { resume: 'old-session' });
    assert.equal(agent.sessionId, 'old-session');
    assert.deepEqual(updates, ['старая история', 'конец истории']);
    const sent = messages();
    assert.ok(sent.some((msg) => msg.method === 'session/load' && msg.params.sessionId === 'old-session'));
    assert.equal(sent.some((msg) => msg.method === 'session/set_mode'), false);
    assert.equal((await agent.prompt('новое сообщение')).stopReason, 'end_turn');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: недоступная история создаёт новую сессию без повтора session/load', async () => {
  const { agent, messages } = makeAgent({ scenario: 'load_fail' });
  try {
    await agent.init('default', { resume: 'old-session' });
    const sent = messages();
    assert.equal(sent.filter((m) => m.method === 'session/load').length, 1);
    assert.equal(sent.filter((m) => m.method === 'session/new').length, 1);
    assert.equal(agent.sessionId, 's1');
    assert.equal(agent.resumeFailed, true);
    assert.equal((await agent.prompt('новое сообщение')).stopReason, 'end_turn');
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: cancel до init безопасен, после init отправляет session/cancel', async () => {
  const { agent, messages } = makeAgent({ scenario: 'plain' });
  agent.cancel();
  try {
    await agent.init();
    agent.cancel();
    await waitFor(() => messages().some((msg) => msg.method === 'session/cancel'));
    const cancel = messages().find((msg) => msg.method === 'session/cancel');
    assert.deepEqual(cancel.params, { sessionId: 's1' });
  } finally {
    await closeAgent(agent);
  }
});

test('AcpAgent: строка агента больше 32 МБ завершает процесс вместе с потомками', async () => {
  const { agent, heartbeat } = makeOverflowAgent();
  let exitCode = 'не завершался';
  agent.onExit = (code) => {
    exitCode = code;
  };
  try {
    await agent.init();
    const error = await agent.prompt('много').then(() => null, (e) => e);
    assert.equal(error?.i18n?.key, 'err.agentLineTooLong');
    assert.match(error.message, /строка агента больше 32 МБ/);
    await waitFor(() => existsSync(heartbeat));
    // на загруженном CI под SYSTEM taskkill отрабатывает заметно дольше обычных долей секунды
    await waitStable(heartbeat, 700, 20_000);
    assert.equal(exitCode, null);
  } finally {
    await closeAgent(agent);
  }
});
