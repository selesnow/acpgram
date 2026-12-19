import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { setCliLang, tc } from '../src/cli-i18n.mjs';
import { appProjectOfHome, instanceArgs, instancesReport, serviceStateOf } from '../src/instanceCli.mjs';
import { route } from '../src/cli.mjs';
import { upsertInstance } from '../src/instances.mjs';

setCliLang('ru');

const registry = [
  { name: 'sales', home: '/bots/sales', service: 'acpgram-sales', tokenHash: 'aaa' },
  { name: 'hr', home: '/bots/hr', service: 'acpgram-hr', tokenHash: 'aaa' },
  { name: null, home: '/bots/main', service: 'acpgram', tokenHash: 'bbb' },
];

test('instanceArgs: --home передаётся дочернему процессу как ACPGRAM_HOME, флаг убирается', () => {
  const r = instanceArgs(['service', '--home', 'C:/b/x', 'restart'], { env: { A: '1' }, registry });
  assert.deepEqual(r.argv, ['service', 'restart']);
  assert.equal(r.env.ACPGRAM_HOME, resolve('C:/b/x'));
  assert.equal(r.env.A, '1');
  assert.equal(instanceArgs(['--home=/q', 'setup'], { env: {}, registry }).env.ACPGRAM_HOME, resolve('/q'));
});

test('instanceArgs: --instance ищет папку в реестре, в любом месте строки', () => {
  const r = instanceArgs(['service', 'status', '--instance', 'Sales'], { env: {}, registry });
  assert.deepEqual(r.argv, ['service', 'status']);
  assert.equal(r.env.ACPGRAM_HOME, '/bots/sales');
});

test('instanceArgs: ошибки — неизвестное имя, оба флага, повтор, нет значения', () => {
  assert.match(instanceArgs(['--instance', 'zzz'], { registry }).error, /Неизвестный экземпляр «zzz».*sales, hr/);
  assert.equal(instanceArgs(['--home', 'a', '--instance', 'sales'], { registry }).error, tc('inst.both'));
  assert.equal(instanceArgs(['--home', 'a', '--home', 'b'], { registry }).error, tc('inst.twice', { flag: '--home' }));
  assert.equal(instanceArgs(['--instance'], { registry }).error, tc('inst.noValue', { flag: '--instance' }));
  assert.equal(instanceArgs(['--home', '--dry-run'], { registry }).error, tc('inst.noValue', { flag: '--home' }));
});

test('instanceArgs: без флагов окружение и аргументы не меняются', () => {
  const env = { X: '1' };
  const r = instanceArgs(['service', 'install', '--name', 'x'], { env, registry });
  assert.deepEqual(r.argv, ['service', 'install', '--name', 'x']);
  assert.equal(r.env, env);
});

test('route: instances — команда самого cli', () => {
  assert.deepEqual(route(['instances']), { instances: true });
});

test('instancesReport: пустой реестр, строки экземпляров и предупреждение о совпадающем токене', () => {
  assert.equal(instancesReport({ registry: [], state: () => 'absent' }), tc('inst.none'));
  const text = instancesReport({ registry, state: (e) => (e.name === 'sales' ? 'running' : 'stopped') });
  assert.match(text, /sales\n\s+данные:\s+\/bots\/sales\n\s+служба:\s+acpgram-sales — работает/);
  assert.match(text, /\(по умолчанию\)/);
  const warns = text.split('\n').filter((l) => l.includes('⚠️'));
  assert.equal(warns.length, 2, 'предупреждение у обоих экземпляров с общим токеном');
  assert.ok(warns[0].includes('hr') && warns[1].includes('sales'));
});

test('instancesReport: показывает папку приложения из APP_PROJECT и не выводит секреты .env', () => {
  const home = mkdtempSync(join(tmpdir(), 'acpgram-cli-app-'));
  try {
    const appHome = join(home, 'app');
    const plainHome = join(home, 'plain');
    mkdirSync(appHome, { recursive: true });
    mkdirSync(plainHome, { recursive: true });
    writeFileSync(join(appHome, '.env'), 'TELEGRAM_BOT_TOKEN=SECRET-TOKEN\nAPP_PROJECT=C:\\apps\\demo\nOTHER=SECRET-VALUE\n', 'utf8');
    writeFileSync(join(plainHome, '.env'), 'TELEGRAM_BOT_TOKEN=SECRET-TOKEN\nOTHER=SECRET-VALUE\n', 'utf8');
    const text = instancesReport({
      registry: [
        { name: 'demo', home: appHome, service: 'acpgram-demo' },
        { name: 'plain', home: plainHome, service: 'acpgram-plain' },
        { name: 'missing', home: join(home, 'missing'), service: 'acpgram-missing' },
      ],
      state: () => 'running',
    });
    assert.match(text, /demo\n\s+данные:\s+[^\n]+\n\s+приложение:\s+C:\\apps\\demo\n\s+служба:\s+acpgram-demo — работает/);
    assert.equal((text.match(/приложение:/g) ?? []).length, 1, 'только у экземпляра с APP_PROJECT');
    assert.ok(!text.includes('SECRET-TOKEN') && !text.includes('SECRET-VALUE'));
    assert.equal(appProjectOfHome(appHome), 'C:\\apps\\demo');
    assert.equal(appProjectOfHome(plainHome), null);
    assert.equal(appProjectOfHome(join(home, 'missing')), null);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('serviceStateOf: разбор состояния по платформам (подменённый запуск)', () => {
  const e = { name: 'sales', service: 'acpgram-sales' };
  const sc = (status, out) => () => ({ status, stdout: Buffer.from(out), stderr: Buffer.from('') });
  assert.equal(serviceStateOf(e, 'win32', sc(0, 'STATE              : 4  RUNNING')), 'running');
  assert.equal(serviceStateOf(e, 'win32', sc(0, 'STATE              : 1  STOPPED')), 'stopped');
  assert.equal(serviceStateOf(e, 'win32', sc(1060, '')), 'absent');
  assert.equal(serviceStateOf(e, 'win32', sc(5, '')), 'unknown');
  assert.equal(serviceStateOf(e, 'linux', () => ({ status: 0, stdout: 'active\n' })), 'running');
  assert.equal(serviceStateOf(e, 'linux', () => ({ status: 3, stdout: 'inactive\n' })), 'stopped');
  assert.equal(serviceStateOf(e, 'darwin', () => ({ status: 113, stdout: '' })), 'absent');
});

test('acpgram instances / --instance: команда читает реестр учётной записи (HOME подменён)', () => {
  const home = mkdtempSync(join(tmpdir(), 'acpgram-cli-inst-'));
  try {
    const appHome = join(home, 'sales');
    mkdirSync(appHome, { recursive: true });
    writeFileSync(join(appHome, '.env'), 'APP_PROJECT=C:\\apps\\sales\n', 'utf8');
    upsertInstance({ name: 'sales', home: appHome, service: 'acpgram-sales' }, join(home, '.acpgram', 'instances.json'));
    const env = { ...process.env, HOME: home, USERPROFILE: home, ACPGRAM_LANG: 'ru' };
    const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
    const list = spawnSync(process.execPath, [cli, 'instances'], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, /acpgram-sales/);
    assert.match(list.stdout, /приложение:\s+C:\\apps\\sales/);
    const bad = spawnSync(process.execPath, [cli, '--instance', 'zzz', 'version'], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /Неизвестный экземпляр «zzz»/);
    const both = spawnSync(process.execPath, [cli, '--instance', 'sales', '--home', 'x', 'version'], { env, encoding: 'utf8', timeout: 20_000 });
    assert.equal(both.status, 2);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('instanceArgs: --instance default выбирает экземпляр без имени, а список подсказывает это слово', () => {
  assert.equal(instanceArgs(['service', 'status', '--instance', 'default'], { env: {}, registry }).env.ACPGRAM_HOME, '/bots/main');
  assert.match(instanceArgs(['--instance', 'zzz'], { registry }).error, /sales, hr, default/);
});
