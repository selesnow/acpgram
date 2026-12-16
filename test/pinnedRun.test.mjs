import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { outputFiles, runPinned, spawnAsync } from '../src/pinnedRun.mjs';

const base = mkdtempSync(join(tmpdir(), 'acp-pinrun-'));
after(() => rmSync(base, { recursive: true, force: true }));
const src = join(base, 'src');
mkdirSync(src, { recursive: true });
writeFileSync(join(src, 'out.csv'), 'a,b');

const run = (over = {}) => runPinned({ command: 'node', args: ['run.mjs'], cwd: base, srcDir: src, outputs: ['out.csv'], env: { A: '1' }, ...over });

test('успех: stdout (маскированный) и файлы результата; аргументы точно [entry], среда передана как есть', async () => {
  const calls = [];
  const r = await run({
    // скрипт создаёт результат заново (прежний удаляется перед запуском)
    spawn: async (command, args, o) => (calls.push({ command, args, o }), writeFileSync(join(src, 'out.csv'), 'a,b'), { code: 0, stdout: 'Итог: token=SECRET\n', stderr: '', timedOut: false }),
    mask: (t) => t.replace('SECRET', '***'),
  });
  assert.equal(r.status, 'ok');
  assert.equal(r.text, 'Итог: token=***');
  assert.equal(r.files.length, 1);
  assert.ok(r.files[0].endsWith('out.csv'));
  assert.deepEqual(calls[0].args, ['run.mjs']);
  assert.equal(calls[0].o.cwd, base);
  assert.deepEqual(calls[0].o.env, { A: '1' });
});

test('код ≠ 0: ошибка с маскированным хвостом stderr, без файлов', async () => {
  const r = await run({ spawn: async () => ({ code: 3, stdout: '', stderr: 'boom\nSECRET leaked', timedOut: false }), mask: (t) => t.replace('SECRET', '***') });
  assert.equal(r.status, 'error');
  assert.match(r.error, /exit 3/);
  assert.match(r.error, /\*\*\* leaked/);
  assert.ok(!r.error.includes('SECRET'));
  assert.deepEqual(r.files, []);
});

test('таймаут и ошибка запуска процесса', async () => {
  assert.equal((await run({ spawn: async () => ({ code: null, stdout: '', stderr: '', timedOut: true }) })).error, 'timeout');
  assert.match((await run({ spawn: async () => ({ code: null, stdout: '', stderr: '', timedOut: false, error: 'spawn ENOENT' }) })).error, /ENOENT/);
});

test('обёртка песочницы подменяет команду, аргументы и среду; её сбой — ошибка запуска', async () => {
  const seen = [];
  const r = await run({
    wrap: ({ command, args, env }) => ({ command: 'bwrap', args: ['--x', '--', command, ...args], env: { ...env, SANDBOX: '1' } }),
    spawn: async (command, args, o) => (seen.push({ command, args, env: o.env }), { code: 0, stdout: 'ok', stderr: '', timedOut: false }),
  });
  assert.equal(r.status, 'ok');
  assert.deepEqual(seen[0], { command: 'bwrap', args: ['--x', '--', 'node', 'run.mjs'], env: { A: '1', SANDBOX: '1' } });
  const bad = await run({ wrap: () => { throw new Error('папка нельзя'); }, spawn: async () => assert.fail('не должен запускаться') });
  assert.equal(bad.status, 'error');
  assert.match(bad.error, /нельзя/);
});

test('прежний файл-результат удаляется перед запуском: скрипт, который его не создал, не «отправит» устаревший', async () => {
  writeFileSync(join(src, 'out.csv'), 'старый результат проверочного запуска');
  const r = await run({ spawn: async () => ({ code: 0, stdout: 'готово', stderr: '', timedOut: false }) });
  assert.equal(r.status, 'ok');
  assert.deepEqual(r.files, []);
  writeFileSync(join(src, 'out.csv'), 'a,b'); // для следующих тестов
});

test('outputFiles: только существующие обычные файлы внутри папки вывода; ссылка наружу и выход через .. отбрасываются', () => {
  writeFileSync(join(base, 'outside.txt'), 'x');
  try {
    symlinkSync(join(base, 'outside.txt'), join(src, 'link.txt'));
  } catch {
    /* ссылки недоступны */
  }
  const files = outputFiles(src, ['out.csv', 'missing.csv', 'link.txt', '../outside.txt']);
  assert.equal(files.length, 1);
  assert.ok(files[0].endsWith('out.csv'));
  assert.deepEqual(outputFiles(join(base, 'нет-папки'), ['a']), []);
});

test('spawnAsync: настоящий процесс без оболочки; вывод ограничен, таймаут убивает процесс', async () => {
  const ok = await spawnAsync(process.execPath, ['-e', 'console.log("привет")'], { cwd: base, env: process.env, timeoutMs: 20_000 });
  assert.deepEqual([ok.code, ok.stdout.trim(), ok.timedOut], [0, 'привет', false]);
  const big = await spawnAsync(process.execPath, ['-e', 'process.stdout.write("x".repeat(200000))'], { cwd: base, env: process.env, timeoutMs: 20_000 });
  assert.equal(big.stdout.length, 64 * 1024);
  const slow = await spawnAsync(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { cwd: base, env: process.env, timeoutMs: 400 });
  assert.equal(slow.timedOut, true);
  const missing = await spawnAsync(join(base, 'no-such-program'), [], { cwd: base, env: process.env, timeoutMs: 5000 });
  assert.ok(missing.error);
});

test('настоящий процесс: копия скрипта в другой папке, рабочая папка — папка вывода; результат по относительному пути попадает туда', async () => {
  const copy = join(base, 'copy');
  const out = join(base, 'out');
  mkdirSync(copy, { recursive: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(copy, 'run.mjs'), "import { writeFileSync } from 'node:fs';\nwriteFileSync('report.csv', 'x,y');\nconsole.log('отчёт готов');\n");
  const r = await runPinned({ command: process.execPath, args: [join(copy, 'run.mjs')], cwd: out, srcDir: out, outputs: ['report.csv'], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NODE_TEST'))), timeoutMs: 30_000 });
  assert.equal(r.status, 'ok', r.error);
  assert.equal(r.text, 'отчёт готов');
  assert.equal(r.files.length, 1);
  assert.ok(r.files[0].endsWith('report.csv'));
});
