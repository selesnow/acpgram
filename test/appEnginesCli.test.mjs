import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { setCliLang } from '../src/cli-i18n.mjs';
import { APP_CONFIG_PATH } from '../src/app/config.mjs';
import { parseEnginesArgs, runAppEngines } from '../src/appEnginesCli.mjs';
import { route } from '../src/cli.mjs';

setCliLang('ru');

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const ENGINE_IDS = ['gemini', 'claude', 'opencode'];
// GitLab Runner on Windows runs as LocalSystem: os.tmpdir() is inside C:\Windows, which checkTarget rightly
// rejects as a system folder. Such tests use a temporary folder next to the project instead.
const fallbackTemp = process.platform === 'win32' && /^[a-z]:[\\/]windows(?:[\\/]|$)/i.test(tmpdir());
const tempRoot = fallbackTemp ? join(process.cwd(), `.acpgram-test-tmp-${process.pid}`) : tmpdir();
if (fallbackTemp) mkdirSync(tempRoot, { recursive: true });
after(() => {
  if (fallbackTemp) rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const tempDir = (prefix) => mkdtempSync(join(tempRoot, prefix));

const config = () => ({
  name: 'Demo App',
  welcome: 'welcome.md',
  engines: { mode: 'fixed', default: 'opencode', allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } } },
  ui: { showSteps: true, showTokens: false, showModel: false },
  writable: ['work/'],
});

const collect = () => {
  const out = [];
  const err = [];
  return { out, err, log: (...a) => out.push(a.join(' ')), error: (...a) => err.push(a.join(' ')) };
};

function makeProject() {
  const dir = tempDir('acpgram-app-engines-cli-');
  mkdirSync(join(dir, '.acpgram'), { recursive: true });
  writeFileSync(join(dir, APP_CONFIG_PATH), `${JSON.stringify(config(), null, 2)}\n`, 'utf8');
  return dir;
}

test('route и parseEnginesArgs: подкоманда app engines и разбор аргументов', () => {
  assert.deepEqual(route(['app', 'engines']), { run: 'appEnginesCli.mjs', args: [] });
  assert.deepEqual(route(['app', 'engines', 'add', 'claude', '--project', 'C:\\app']), { run: 'appEnginesCli.mjs', args: ['add', 'claude', '--project', 'C:\\app'] });
  assert.deepEqual(parseEnginesArgs(['list', '--project', 'p', '--no-commit']), { ok: true, opts: { help: false, commit: false, project: 'p', action: 'list', engine: null } });
  assert.equal(parseEnginesArgs([]).opts.action, 'list');
  assert.equal(parseEnginesArgs(['add', 'claude']).opts.engine, 'claude');
  assert.equal(parseEnginesArgs(['add']).key, 'appEngines.err.missingEngine');
  assert.equal(parseEnginesArgs(['bogus']).key, 'appEngines.err.unknownAction');
  assert.equal(parseEnginesArgs(['add', 'claude', 'extra']).key, 'appEngines.err.extraArg');
  assert.equal(parseEnginesArgs(['--project']).key, 'appEngines.err.argValue');
  assert.equal(parseEnginesArgs(['--nope']).key, 'appEngines.err.unknownFlag');
  assert.equal(parseEnginesArgs(['--project=p']).opts.project, 'p');
});

test('runAppEngines: список, добавление, основной и выключение движков', async () => {
  const dir = makeProject();
  try {
    let io = collect();
    let code = await runAppEngines(['list', '--project', dir], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 0, io.err.join('\n'));
    assert.match(io.out.join('\n'), /Движки приложения:/);
    assert.match(io.out.join('\n'), /OpenCode \(opencode\) — по умолчанию/);
    assert.match(io.out.join('\n'), /⬜ Claude Code \(claude\)/);

    io = collect();
    code = await runAppEngines(['add', 'claude', '--project', dir, '--no-commit'], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 0, io.err.join('\n'));
    assert.match(io.out.join('\n'), /Движок «claude» включён/);
    assert.match(io.out.join('\n'), /режим: choice/);
    assert.match(io.out.join('\n'), /Перечитать конфиг/);
    let cfg = JSON.parse(readFileSync(join(dir, APP_CONFIG_PATH), 'utf8'));
    assert.equal(cfg.engines.mode, 'choice');
    assert.deepEqual(cfg.engines.allowed.claude, { auth: 'shared', models: { mode: 'any' } });

    io = collect();
    code = await runAppEngines(['default', 'claude', '--project', dir, '--no-commit'], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 0, io.err.join('\n'));
    assert.match(io.out.join('\n'), /Движок по умолчанию: «claude»/);
    cfg = JSON.parse(readFileSync(join(dir, APP_CONFIG_PATH), 'utf8'));
    assert.equal(cfg.engines.default, 'claude');

    io = collect();
    code = await runAppEngines(['remove', 'opencode', '--project', dir, '--no-commit'], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 0, io.err.join('\n'));
    cfg = JSON.parse(readFileSync(join(dir, APP_CONFIG_PATH), 'utf8'));
    assert.equal(cfg.engines.mode, 'fixed');
    assert.deepEqual(Object.keys(cfg.engines.allowed), ['claude']);

    io = collect();
    code = await runAppEngines(['remove', 'claude', '--project', dir, '--no-commit'], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 1);
    assert.match(io.err.join('\n'), /основной/);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(dir, APP_CONFIG_PATH), 'utf8')).engines.allowed), ['claude']);

    io = collect();
    code = await runAppEngines(['add', 'nope', '--project', dir, '--no-commit'], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 1);
    assert.match(io.err.join('\n'), /Неизвестный движок/);

    io = collect();
    code = await runAppEngines(['add', 'claude', '--project', dir, '--no-commit'], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 1);
    assert.match(io.err.join('\n'), /уже включён/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('runAppEngines: нет проекта, нет app.json, неверные аргументы и справка', async () => {
  const dir = makeProject();
  const home = tempDir('acpgram-app-engines-home-');
  const empty = tempDir('acpgram-app-engines-empty-');
  try {
    let io = collect();
    let code = await runAppEngines(['list'], { env: {}, homeDir: home, engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 2);
    assert.match(io.err.join('\n'), /APP_PROJECT/);

    io = collect();
    code = await runAppEngines(['list', '--project', empty], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 1);
    assert.match(io.err.join('\n'), /app\.json не найден/);

    io = collect();
    code = await runAppEngines(['list', '--project', join(empty, 'missing')], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 1);
    assert.match(io.err.join('\n'), /app\.json не найден/);

    io = collect();
    code = await runAppEngines(['--help'], { ...io });
    assert.equal(code, 0);
    assert.match(io.out.join('\n'), /app engines add/);

    io = collect();
    code = await runAppEngines(['add', '--project', dir], { engineIds: ENGINE_IDS, ...io });
    assert.equal(code, 2);
    assert.match(io.err.join('\n'), /Укажите id движка/);
    assert.equal(existsSync(join(dir, APP_CONFIG_PATH)), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(empty, { recursive: true, force: true });
  }
});

test('cli.mjs app engines: команда запускается через маршрутизатор CLI', () => {
  const dir = makeProject();
  try {
    const r = spawnSync(process.execPath, [CLI, 'app', 'engines', '--project', dir], {
      encoding: 'utf8',
      env: { ...process.env, ACPGRAM_LANG: 'ru' },
      timeout: 30_000,
    });
    assert.equal(r.status, 0, `${r.stderr}\n${r.stdout}`);
    assert.match(r.stdout, /Движки приложения:/);
    assert.match(r.stdout, /opencode/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
