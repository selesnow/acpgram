import assert from 'node:assert/strict';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AcpAgent, checkCommand, quietStderrFilter, readLines, spawnCommand } from '../src/acp.mjs';
import { errText } from '../src/i18n.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-agent.mjs', import.meta.url));

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function waitDead(pids, ms = 8000) {
  const start = Date.now();
  while (pids.some(alive) && Date.now() - start < ms) await new Promise((r) => setTimeout(r, 100));
  return pids.filter(alive);
}

test('AcpAgent: обмен JSON-RPC и завершение всего дерева процессов', async () => {
  const updates = [];
  let exitCode;
  const exited = new Promise((r) => {
    exitCode = r;
  });
  const agent = new AcpAgent({ cwd: process.cwd(), command: process.execPath, args: [FAKE], onUpdate: (u) => updates.push(u), onExit: (c) => exitCode(c) });

  await agent.init('plan');
  assert.equal(agent.sessionId, 's1');
  assert.equal(agent.mode, 'plan');

  const res = await agent.prompt('привет');
  assert.equal(res.stopReason, 'end_turn');
  const text = updates.map((u) => u.content?.text).find((t) => t?.startsWith('pids'));
  assert.ok(text, 'агент прислал session/update');
  const pids = text.split(' ').slice(1).map(Number);

  agent.close();
  await exited;
  assert.deepEqual(await waitDead(pids), [], 'после close() не осталось живых процессов агента');
  assert.equal(agent.closed, true);
});

test('AcpAgent: синхронная ошибка записи отклоняет запрос и не оставляет pending', async () => {
  const agent = new AcpAgent({ cwd: process.cwd(), command: process.execPath, args: [FAKE] });
  const exited = new Promise((r) => (agent.onExit = r));
  await agent.init();
  const write = agent.proc.stdin.write.bind(agent.proc.stdin);
  agent.proc.stdin.write = () => {
    throw new Error('sync write failure');
  };
  await assert.rejects(agent.prompt('до'), /sync write failure/);
  assert.equal(agent.pending.size, 0);
  agent.proc.stdin.write = write;
  const res = await agent.prompt('после');
  assert.equal(res.stopReason, 'end_turn');
  agent.close();
  await exited;
});

test('AcpAgent: несуществующая команда не роняет процесс, ожидающие запросы отклоняются', async () => {
  const agent = new AcpAgent({ cwd: process.cwd(), command: 'no-such-gemini-command-xyz', args: ['--acp'] });
  await assert.rejects(agent.init());
  assert.equal(agent.closed, true);
});

test('checkCommand: рабочая и несуществующая команда', async () => {
  const ok = await checkCommand(process.execPath);
  assert.equal(ok.ok, true);
  assert.match(ok.version, /^v\d+/);

  const bad = await checkCommand('no-such-gemini-command-xyz');
  assert.equal(bad.ok, false);
  assert.ok(bad.error);

  const failed = await checkCommand(process.execPath, ['-e', 'process.exit(7)']);
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.errorI18n, { key: 'err.checkExit', vars: { code: 7 } });

  const timeout = await checkCommand(process.execPath, ['-e', 'setTimeout(() => {}, 2000)'], 200);
  assert.equal(timeout.ok, false);
  assert.equal(timeout.timeout, true);
  assert.deepEqual(timeout.errorI18n, { key: 'err.checkTimeout', vars: { sec: 0.2 } });
});

test('spawnCommand: noShell передаёт аргументы массивом и сохраняет пробелы', async () => {
  const proc = spawnCommand(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', 'a b'], { noShell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  proc.stdout.on('data', (d) => (out += d));
  const [code] = await once(proc, 'close');
  assert.equal(code, 0);
  assert.equal(out, 'a b');
});

test('AcpAgent: запрос к закрытому агенту сразу отклоняется, а не висит (закрытие сессии во время запуска)', async () => {
  const agent = new AcpAgent({ cwd: process.cwd(), command: process.execPath, args: [FAKE] });
  const exited = new Promise((r) => (agent.onExit = r));
  await agent.init();
  agent.close();
  const t0 = Date.now();
  await assert.rejects(agent.prompt('после закрытия'), /уже завершён/);
  await assert.rejects(agent.request('session/set_mode', { modeId: 'plan' }), /уже завершён/);
  assert.ok(Date.now() - t0 < 1000, 'отказ мгновенный');
  await exited;
});

test('AcpAgent: возможности агента сохраняются, prompt принимает строку и блоки', async () => {
  const agent = new AcpAgent({ cwd: process.cwd(), command: process.execPath, args: [FAKE] });
  const exited = new Promise((r) => (agent.onExit = r));
  assert.deepEqual(agent.caps, {}, 'до initialize возможностей нет');
  await agent.init();
  assert.equal(agent.caps.promptCapabilities.image, true);
  const byText = await agent.prompt('просто текст');
  assert.deepEqual(byText._meta.blocks, ['text']);
  const byBlocks = await agent.prompt([{ type: 'text', text: 'что на фото?' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }]);
  assert.deepEqual(byBlocks._meta.blocks, ['text', 'image']);
  agent.close();
  await exited;
});

test('AcpAgent: зависший при запуске агент — ошибка START_TIMEOUT и завершение процесса', async () => {
  const agent = new AcpAgent({ cwd: process.cwd(), command: process.execPath, args: [FAKE] });
  const exited = new Promise((r) => (agent.onExit = r));
  process.env.FAKE_HANG = 'session/new'; // окружение копируется при запуске процесса (синхронно внутри init)
  const started = agent.init(null, { timeoutMs: 800 });
  delete process.env.FAKE_HANG;
  const t0 = Date.now();
  await assert.rejects(started, (e) => e.code === 'START_TIMEOUT' && /нет ответа за 1 с/.test(e.message));
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(agent.closed, true);
  await exited;
});

test('AcpAgent: тайм-аут запуска не мешает агенту, который отвечает вовремя', async () => {
  const agent = new AcpAgent({ cwd: process.cwd(), command: process.execPath, args: [FAKE] });
  const exited = new Promise((r) => (agent.onExit = r));
  await agent.init('plan', { timeoutMs: 15_000 });
  assert.equal(agent.mode, 'plan');
  agent.close();
  await exited;
});

test('quietStderrFilter: служебный блок (трассировка AttachConsole) пропускается целиком, прочие ошибки — нет', () => {
  const skip = quietStderrFilter(/^\[session\//, { start: /conpty_console_list_agent\.js/, end: /^Node\.js v\d/ });
  const trace = [
    'C:\\npm\\node_modules\\@lydell\\node-pty\\conpty_console_list_agent.js:11',
    'var consoleProcessList = getConsoleProcessList(shellPid);',
    '                         ^',
    '',
    'Error: AttachConsole failed',
    '    at Object.<anonymous> (conpty_console_list_agent.js:11:26)',
    '',
    'Node.js v24.13.1',
  ];
  assert.deepEqual(trace.map(skip), trace.map(() => true));
  assert.equal(skip('Error: настоящая ошибка агента'), false, 'после блока фильтр снова пропускает в лог');
  assert.equal(skip('    at somewhere (x.js:1:1)'), false);
  assert.equal(skip('[session/load] служебное'), true);
});

test('AcpAgent: ошибки процесса несут перевод для пользователя (errText)', async () => {
  const agent = new AcpAgent({ cwd: process.cwd(), command: process.execPath, args: [FAKE], name: 'Fake' });
  const exited = new Promise((r) => (agent.onExit = r));
  await agent.init();
  agent.close();
  const e = await agent.prompt('после закрытия').catch((x) => x);
  assert.equal(errText(e, 'en'), 'Fake: the agent process has already exited');
  assert.equal(errText(e, 'ru'), e.message);
  await exited;
});

test('AcpAgent: строки «null», число и подобные в выводе агента не роняют бот', async () => {
  const rejections = [];
  const onRejection = (e) => rejections.push(e);
  process.on('unhandledRejection', onRejection);
  const agent = new AcpAgent({ cwd: process.cwd(), command: process.execPath, args: [FAKE], env: { ...process.env, FAKE_JUNK: '1' } });
  try {
    await agent.init('plan');
    const res = await agent.prompt('привет');
    assert.equal(res.stopReason, 'end_turn', 'после мусорных строк обмен продолжается');
    await new Promise((r) => setTimeout(r, 50)); // необработанное отклонение пришло бы на следующем обороте цикла событий
    assert.deepEqual(rejections, [], 'обработчик строки не оставляет необработанных отклонений');
  } finally {
    process.off('unhandledRejection', onRejection);
    agent.close();
  }
});

test('readLines: строки разделяются по \\n, CR отбрасывается, лимит длины срабатывает один раз', async () => {
  const stream = new PassThrough();
  const lines = [];
  let overflows = 0;
  const ended = once(stream, 'end');
  readLines(stream, (l) => lines.push(l), { maxBytes: 8, onOverflow: () => overflows++ });
  stream.write('abc\r\n');
  stream.write('123456789');
  stream.write('остаток строки игнорируется\n');
  stream.end('и хвост тоже');
  await ended;
  assert.deepEqual(lines, ['abc'], 'короткая строка дошла, после превышения новые строки не разбираются');
  assert.equal(overflows, 1);
});
