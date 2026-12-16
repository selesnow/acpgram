import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { installPin, pinFailureOutcome, runtimeCommand, safeRelative, validatePin, verifyPin } from '../src/schedulePin.mjs';

const base = mkdtempSync(join(tmpdir(), 'acp-pin-'));
let n = 0;
after(() => rmSync(base, { recursive: true, force: true }));
const find = (name) => (['Rscript', 'python3', 'python'].includes(name) ? `/usr/bin/${name}` : null);

/** Папка со скриптом и манифестом. */
function script(manifest, { entry = 'run.mjs', body = 'console.log("ok")' } = {}) {
  const dir = join(base, `s${++n}`);
  mkdirSync(dir, { recursive: true });
  if (entry) writeFileSync(join(dir, entry), body);
  if (manifest !== undefined) writeFileSync(join(dir, 'pin.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  return dir;
}

test('validatePin: корректный манифест принимается, outputs нормализуются', () => {
  const r = validatePin(script({ runtime: 'node', entry: 'run.mjs', outputs: ['out/a.xlsx'] }), { find });
  assert.equal(r.ok, true);
  assert.deepEqual(r.manifest, { runtime: 'node', entry: 'run.mjs', outputs: [join('out', 'a.xlsx')] });
  assert.equal(validatePin(script({ runtime: 'python', entry: 'run.py' }, { entry: 'run.py' }), { find }).ok, true);
});

test('validatePin: нет манифеста, битый JSON, чужая среда, плохое имя файла и расширение', () => {
  assert.equal(validatePin(script(undefined), { find }).error, 'noManifest');
  assert.equal(validatePin(script('{oops'), { find }).error, 'badManifest');
  assert.equal(validatePin(script([1]), { find }).error, 'badManifest');
  assert.equal(validatePin(script({ runtime: 'bash', entry: 'run.sh' }), { find }).error, 'runtime');
  for (const entry of ['../run.mjs', 'sub/run.mjs', 'sub\\run.mjs', '', 'missing.mjs', 'run.py']) {
    assert.equal(validatePin(script({ runtime: 'node', entry }), { find }).error, 'entry', entry);
  }
});

test('validatePin: ссылка вместо файла и слишком большой файл отклоняются', () => {
  const dir = script({ runtime: 'node', entry: 'link.mjs' }, { entry: 'run.mjs' });
  try {
    symlinkSync(join(dir, 'run.mjs'), join(dir, 'link.mjs'));
    assert.equal(validatePin(dir, { find }).error, 'entry');
  } catch {
    /* нет прав на ссылки (Windows без режима разработчика): проверка пропускается */
  }
  const big = script({ runtime: 'node', entry: 'run.mjs' }, { body: 'x'.repeat(256 * 1024 + 1) });
  assert.equal(validatePin(big, { find }).error, 'entryBig');
});

test('validatePin: outputs — до 5 относительных путей внутри папки', () => {
  const m = (outputs) => validatePin(script({ runtime: 'node', entry: 'run.mjs', outputs }), { find }).error;
  assert.equal(m(['a', 'b', 'c', 'd', 'e', 'f']), 'outputs');
  assert.equal(m(['../x']), 'outputs');
  assert.equal(m(['/etc/passwd']), 'outputs');
  assert.equal(m(['C:\\x.txt']), 'outputs');
  assert.equal(m('x'), 'outputs');
  assert.equal(m([1]), 'outputs');
  assert.equal(m(['ok.txt']), undefined);
  assert.equal(safeRelative('a/../b'), join('b'));
  assert.equal(safeRelative('..'), null);
});

test('validatePin: нет программы для запуска и секрет в файле', () => {
  assert.equal(validatePin(script({ runtime: 'rscript', entry: 'run.R' }, { entry: 'run.R' }), { find: () => null }).error, 'noRuntime');
  const masker = { names: (text) => (text.includes('S3CRET-TOKEN-VALUE') ? ['API_TOKEN'] : []) };
  const r = validatePin(script({ runtime: 'node', entry: 'run.mjs' }, { body: 'const t = "S3CRET-TOKEN-VALUE"' }), { find, masker });
  assert.deepEqual([r.ok, r.error, r.names], [false, 'secret', ['API_TOKEN']]);
  assert.equal(validatePin(script({ runtime: 'node', entry: 'run.mjs' }), { find, masker }).ok, true);
});

test('runtimeCommand: без оболочки, в аргументах только имя файла; Windows пробует .exe', () => {
  assert.deepEqual(runtimeCommand('node', 'run.mjs', { find, execPath: '/node' }), { command: '/node', args: ['run.mjs'] });
  assert.deepEqual(runtimeCommand('rscript', 'run.R', { find }), { command: '/usr/bin/Rscript', args: ['run.R'] });
  assert.equal(runtimeCommand('python', 'run.py', { find, platform: 'linux' }).command, '/usr/bin/python3');
  assert.equal(runtimeCommand('python', 'run.py', { find: (x) => (x === 'python.exe' ? 'C:/py/python.exe' : null), platform: 'win32' }).command, 'C:/py/python.exe');
  assert.equal(runtimeCommand('ruby', 'x.rb', { find }), null);
});

test('installPin и verifyPin: копия с хешем; подмена копии обнаруживается; большой набор файлов отклоняется', () => {
  const src = script({ runtime: 'node', entry: 'run.mjs' });
  writeFileSync(join(src, 'helper.mjs'), 'export {}');
  mkdirSync(join(src, 'nested'));
  const dest = join(base, `copy${++n}`);
  const r = installPin(src, dest, 'run.mjs');
  assert.equal(r.ok, true);
  const pin = { entry: 'run.mjs', sha256: r.sha256 };
  assert.deepEqual(verifyPin(pin, dest), { ok: true });
  writeFileSync(join(dest, 'run.mjs'), 'process.exit(1)');
  assert.deepEqual(verifyPin(pin, dest), { ok: false, reason: 'hash' });
  assert.deepEqual(verifyPin({ entry: 'gone.mjs', sha256: 'x' }, dest), { ok: false, reason: 'missing' });
  writeFileSync(join(src, 'huge.bin'), Buffer.alloc(1024 * 1024 + 1));
  assert.equal(installPin(src, join(base, `copy${++n}`), 'run.mjs').error, 'copyBig');
});

test('pinFailureOutcome: открепление после двух сбоев подряд', () => {
  assert.deepEqual(pinFailureOutcome(0), { failures: 1, unpin: false });
  assert.deepEqual(pinFailureOutcome(1), { failures: 2, unpin: true });
});
