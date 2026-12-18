import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse as parsePath, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { setCliLang, tc } from '../src/cli-i18n.mjs';
import { loadAppConfig, validateAppConfig, APP_CONFIG_PATH } from '../src/app/config.mjs';
import {
  GITIGNORE,
  applyScaffold,
  buildAppConfig,
  checkTarget,
  classifyFolder,
  expandPath,
  initGit,
  inspectGit,
  normalizeWritable,
  ownerWarning,
  parseArgs,
  planScaffold,
  runAppInit,
} from '../src/appInit.mjs';

setCliLang('en');

const CLI = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const ENGINE_IDS = ['gemini', 'claude', 'agy', 'codex', 'qwen', 'grok', 'opencode', 'copilot'];
const tempDirs = [];
// GitLab Runner on Windows runs as LocalSystem: os.tmpdir() is inside C:\Windows, which checkTarget rightly
// rejects as a system folder. Such tests use a temporary folder next to the project instead.
const fallbackTemp = process.platform === 'win32' && /^[a-z]:[\\/]windows(?:[\\/]|$)/i.test(tmpdir());
const tempRoot = fallbackTemp ? join(process.cwd(), `.acpgram-test-tmp-${process.pid}`) : tmpdir();
if (fallbackTemp) mkdirSync(tempRoot, { recursive: true });
after(() => {
  tempDirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
  if (fallbackTemp) rmSync(tempRoot, { recursive: true, force: true });
});

const tempDir = (prefix = 'acpgram-app-init-') => {
  const dir = mkdtempSync(join(tempRoot, prefix));
  tempDirs.push(dir);
  return dir;
};

const collect = () => {
  const out = [];
  const err = [];
  return { out, err, log: (...a) => out.push(a.join(' ')), error: (...a) => err.push(a.join(' ')) };
};

const fakeSpawn = (calls, { hasCommits = false, commitStatus = 0, initStatus = 0 } = {}) => (cmd, args, opts) => {
  calls.push({ cmd, args: args.slice(), cwd: opts?.cwd });
  if (args.includes('--short')) return { status: 0, stdout: 'abc123\n', stderr: '' };
  if (args.includes('--show-toplevel')) return { status: 1, stdout: '', stderr: '' };
  if (args.includes('--verify')) return { status: hasCommits ? 0 : 1, stdout: '', stderr: '' };
  if (args[0] === 'init') return { status: initStatus, stdout: '', stderr: initStatus ? 'init failed' : '' };
  if (args[0] === 'add') return { status: 0, stdout: '', stderr: '' };
  if (args[0] === 'commit') return { status: commitStatus, stdout: '', stderr: commitStatus ? 'Please tell me who you are' : '' };
  return { status: 1, stdout: '', stderr: '' };
};

test('expandPath: ~ и относительный путь', () => {
  const home = tempDir('home-');
  const cwd = tempDir('cwd-');
  assert.equal(expandPath('~/apps/demo', { cwd, home }), resolve(home, 'apps', 'demo'));
  assert.equal(expandPath('apps/demo', { cwd, home }), resolve(cwd, 'apps', 'demo'));
  assert.equal(expandPath('', { cwd, home }), resolve(cwd));
});

test('parseArgs: позиционная папка, флаги, ошибки', () => {
  const r = parseArgs(['my-app', '--name=Sales', '--engine', 'opencode', '--writable', 'work,out', '--yes', '--no-git', '--dry-run']);
  assert.equal(r.ok, true);
  assert.equal(r.folder, 'my-app');
  assert.deepEqual(r.opts, { name: 'Sales', engine: 'opencode', writable: 'work,out', yes: true, noGit: true, dryRun: true });
  assert.equal(parseArgs(['--name', 'a', '--name', 'b']).key, 'appInit.err.argTwice');
  assert.equal(parseArgs(['--name']).key, 'appInit.err.argValue');
  assert.equal(parseArgs(['--bogus']).key, 'appInit.err.unknownFlag');
  assert.equal(parseArgs(['a', 'b']).key, 'appInit.err.extraArg');
  assert.equal(parseArgs(['--help']).opts.help, true);
  assert.deepEqual(parseArgs(['--writable', '']).opts, { writable: '' });
  assert.deepEqual(parseArgs(['--model', '']).opts, { model: '' });
});

test('checkTarget: опасные и недопустимые пути отклоняются', () => {
  const base = tempDir();
  const home = join(base, 'home');
  mkdirSync(join(home, 'data'), { recursive: true });
  const root = parsePath(resolve(base)).root;
  assert.equal(checkTarget(root, { homeDir: home }).code, 'root');
  const system = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'Temp', 'x') : '/etc/acpgram-test';
  assert.equal(checkTarget(system, { homeDir: home }).code, 'system');
  assert.equal(checkTarget(home, { homeDir: home }).code, 'botData');
  assert.equal(checkTarget(join(home, 'data', 'project'), { homeDir: home }).code, 'botData');
  assert.equal(checkTarget(base, { homeDir: home, platform: process.platform }).code, 'botData', 'папка, содержащая данные бота, запрещена');
  const file = join(base, 'file.txt');
  writeFileSync(file, 'x');
  assert.equal(checkTarget(file, { homeDir: home }).code, 'notDir');
  assert.equal(checkTarget(join(file, 'sub'), { homeDir: home }).code, 'ancestorFile');
  const project = join(base, 'project');
  assert.equal(checkTarget(project, { homeDir: home }).ok, true);
});

test('classifyFolder: empty / skeleton / unrelated', () => {
  const base = tempDir();
  assert.equal(classifyFolder(join(base, 'missing')).kind, 'empty');
  const empty = join(base, 'empty');
  mkdirSync(empty);
  assert.equal(classifyFolder(empty).kind, 'empty');
  const skeleton = join(base, 'skeleton');
  mkdirSync(skeleton);
  writeFileSync(join(skeleton, 'AGENTS.md'), 'x');
  const s = classifyFolder(skeleton);
  assert.equal(s.kind, 'skeleton');
  assert.deepEqual(s.markers, ['AGENTS.md']);
  const unrelated = join(base, 'unrelated');
  mkdirSync(unrelated);
  writeFileSync(join(unrelated, 'notes.txt'), 'x');
  assert.equal(classifyFolder(unrelated).kind, 'unrelated');
  assert.equal(classifyFolder(unrelated).count, 1);
});

test('normalizeWritable: значения по умолчанию, нормализация, ошибки', () => {
  assert.deepEqual(normalizeWritable(undefined), { ok: true, value: ['work/', 'output/'] });
  assert.deepEqual(normalizeWritable('work, out\\results'), { ok: true, value: ['work/', 'out/results/'] });
  assert.deepEqual(normalizeWritable(''), { ok: true, value: [] });
  assert.equal(normalizeWritable('/abs').ok, false);
  assert.equal(normalizeWritable('../outside').ok, false);
  assert.equal(normalizeWritable('.git/x').ok, false);
  assert.equal(normalizeWritable('.acpgram').ok, false);
});

test('buildAppConfig + validateAppConfig: минимальный конфиг валиден', () => {
  const base = tempDir();
  const project = join(base, 'app');
  const config = buildAppConfig({ name: 'Demo', engine: 'opencode', model: '', writable: ['work/', 'output/'] });
  const r = validateAppConfig(config, { engineIds: ENGINE_IDS, projectDir: project });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.config.engines.default, 'opencode');
  assert.deepEqual(r.config.engines.allowed.opencode.models, { mode: 'any', values: [] });
  const fixed = buildAppConfig({ name: 'Demo', engine: 'opencode', model: 'openai/gpt-test', writable: [] });
  const rf = validateAppConfig(fixed, { engineIds: ENGINE_IDS, projectDir: project });
  assert.equal(rf.ok, true, JSON.stringify(rf.errors));
  assert.deepEqual(rf.config.engines.allowed.opencode.models, { mode: 'fixed', values: ['openai/gpt-test'] });
});

test('planScaffold + applyScaffold: создаёт файлы, повторно ничего не меняет, существующее не трогает', () => {
  const base = tempDir();
  const project = join(base, 'project');
  const config = buildAppConfig({ name: 'Demo', engine: 'opencode', model: '', writable: ['work/', 'output/'] });
  const plan = planScaffold(project, { config, lang: 'en' });
  assert.equal(plan.ok, true);
  const dry = applyScaffold(project, plan, { dryRun: true });
  assert.equal(existsSync(project), false, 'dry-run ничего не создаёт');
  assert.ok(dry.every((s) => s.action === 'wouldCreate'));
  const applied = applyScaffold(project, plan);
  assert.ok(applied.every((s) => s.action === 'created'));
  const appJson = join(project, APP_CONFIG_PATH);
  assert.ok(existsSync(appJson));
  assert.ok(existsSync(join(project, 'AGENTS.md')));
  assert.ok(existsSync(join(project, 'welcome.md')));
  assert.ok(existsSync(join(project, 'HELP.md')));
  assert.ok(readFileSync(join(project, 'HELP.md'), 'utf8').includes('Demo'));
  assert.equal(readFileSync(join(project, '.gitignore'), 'utf8'), GITIGNORE);
  assert.ok(existsSync(join(project, 'work', '.gitkeep')));
  assert.ok(existsSync(join(project, 'output', '.gitkeep')));
  const loaded = loadAppConfig(project, { engineIds: ENGINE_IDS });
  assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
  assert.equal(loaded.config.name, 'Demo');
  assert.equal(loaded.config.help, 'HELP.md');

  // существующие файлы не перезаписываются, повторный запуск идемпотентен
  writeFileSync(join(project, 'AGENTS.md'), 'custom agents', 'utf8');
  const plan2 = planScaffold(project, { config, lang: 'en' });
  assert.equal(plan2.ok, true);
  assert.ok(plan2.items.find((i) => i.rel === 'AGENTS.md').exists);
  const applied2 = applyScaffold(project, plan2);
  assert.ok(applied2.every((s) => s.action === 'kept'));
  assert.equal(readFileSync(join(project, 'AGENTS.md'), 'utf8'), 'custom agents');
});

test('runAppInit: новый проект с --yes --no-git создаёт валидный скаффолд', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'demo-app');
  const io = collect();
  const code = await runAppInit([target, '--yes', '--no-git', '--name', 'Demo App', '--engine', 'opencode'], {
    cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: false,
  });
  assert.equal(code, 0, io.err.join('\n'));
  assert.equal(io.err.length, 0);
  const loaded = loadAppConfig(target, { engineIds: ENGINE_IDS });
  assert.equal(loaded.ok, true, JSON.stringify(loaded.errors));
  assert.equal(loaded.config.name, 'Demo App');
  assert.ok(existsSync(join(target, 'work', '.gitkeep')));
  assert.ok(io.out.some((l) => l.includes('Project ready')));
  assert.ok(io.out.some((l) => l.includes('APP_PROJECT=')));
});

test('runAppInit: непустая чужая папка без --yes в non-interactive — отказ, с --yes — существующее сохраняется', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'unrelated');
  mkdirSync(target);
  writeFileSync(join(target, 'notes.txt'), 'keep me', 'utf8');
  const io1 = collect();
  const c1 = await runAppInit([target, '--no-git'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io1.log, error: io1.error, interactive: false });
  assert.equal(c1, 2);
  assert.equal(existsSync(join(target, 'AGENTS.md')), false);
  assert.ok(io1.err.join('\n').includes('--yes'));
  const io2 = collect();
  const calls = [];
  const c2 = await runAppInit([target, '--yes', '--no-git'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io2.log, error: io2.error, interactive: false, spawn: fakeSpawn(calls) });
  assert.equal(c2, 0, io2.err.join('\n'));
  assert.equal(readFileSync(join(target, 'notes.txt'), 'utf8'), 'keep me');
  assert.ok(existsSync(join(target, 'AGENTS.md')));
});

test('runAppInit: частично готовый проект дополняется, существующий AGENTS.md не коммитится', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'skeleton');
  mkdirSync(target);
  writeFileSync(join(target, 'AGENTS.md'), 'my agents', 'utf8');
  const calls = [];
  const io = collect();
  const code = await runAppInit([target, '--yes', '--name', 'Demo', '--engine', 'opencode'], {
    cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: false, spawn: fakeSpawn(calls),
  });
  assert.equal(code, 0, io.err.join('\n'));
  assert.equal(readFileSync(join(target, 'AGENTS.md'), 'utf8'), 'my agents');
  const add = calls.find((c) => c.args[0] === 'add');
  assert.ok(add, 'git add выполнен');
  const added = add.args.slice(2);
  assert.ok(added.includes('.acpgram/app.json'));
  assert.ok(!added.includes('AGENTS.md'), 'существующий AGENTS.md не добавлен в коммит');
  assert.ok(calls.some((c) => c.args[0] === 'commit'));
});

test('runAppInit: битый app.json не перезаписывается и останавливает работу с кодом 1', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'broken');
  mkdirSync(join(target, '.acpgram'), { recursive: true });
  writeFileSync(join(target, APP_CONFIG_PATH), '{ broken', 'utf8');
  const io = collect();
  const code = await runAppInit([target, '--yes', '--no-git'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: false });
  assert.equal(code, 1);
  assert.equal(readFileSync(join(target, APP_CONFIG_PATH), 'utf8'), '{ broken');
  assert.equal(existsSync(join(target, 'AGENTS.md')), false);
  assert.ok(io.err.some((l) => /\.acpgram[\\/]app\.json/.test(l)));
});

test('runAppInit: --dry-run ничего не записывает', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'dry');
  const io = collect();
  const code = await runAppInit([target, '--yes', '--dry-run'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: false });
  assert.equal(code, 0, io.err.join('\n'));
  assert.equal(existsSync(target), false);
  assert.ok(io.out.some((l) => l.includes('Dry run')));
});

test('runAppInit: --no-git не вызывает git; при ошибке коммита предупреждает', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'nogit');
  const calls = [];
  const io = collect();
  const code = await runAppInit([target, '--yes', '--no-git'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: false, spawn: fakeSpawn(calls) });
  assert.equal(code, 0);
  assert.equal(calls.length, 0);
  assert.ok(io.out.some((l) => l.includes('--no-git')));

  const target2 = join(base, 'commitfail');
  const calls2 = [];
  const io2 = collect();
  const code2 = await runAppInit([target2, '--yes'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io2.log, error: io2.error, interactive: false, spawn: fakeSpawn(calls2, { commitStatus: 1 }) });
  assert.equal(code2, 0);
  assert.ok(io2.out.some((l) => l.includes('first commit was not created')));
  assert.ok(io2.out.some((l) => l.includes('project guard')));
});

test('initGit: init/add/commit и ошибки; inspectGit: repo с коммитами и без', () => {
  const calls = [];
  const ok = initGit('C:/tmp/project', ['AGENTS.md', 'work/.gitkeep'], { spawn: fakeSpawn(calls) });
  assert.equal(ok.ok, true);
  assert.equal(ok.hash, 'abc123');
  assert.deepEqual(calls.map((c) => c.args[0]), ['init', 'add', 'commit', 'rev-parse']);
  assert.deepEqual(calls[1].args, ['add', '--', 'AGENTS.md', 'work/.gitkeep']);

  const fail = initGit('C:/tmp/project', ['AGENTS.md'], { spawn: fakeSpawn([], { commitStatus: 1 }) });
  assert.equal(fail.ok, false);
  assert.equal(fail.stage, 'commit');

  const noFilesCalls = [];
  const noFiles = initGit('C:/tmp/project', [], { spawn: fakeSpawn(noFilesCalls) });
  assert.deepEqual(noFiles, { ok: true, hash: null, noFiles: true });
  assert.deepEqual(noFilesCalls.map((c) => c.args[0]), ['init']);

  const base = tempDir();
  mkdirSync(join(base, '.git'));
  const repo = inspectGit(base, { spawn: fakeSpawn([], { hasCommits: true }) });
  assert.deepEqual(repo, { state: 'repo', hasCommits: true });
  const repoNo = inspectGit(base, { spawn: fakeSpawn([], { hasCommits: false }) });
  assert.deepEqual(repoNo, { state: 'repo', hasCommits: false });
  const parentDir = tempDir();
  const parentSpawn = (_cmd, args) => (args.includes('--show-toplevel') ? { status: 0, stdout: resolve(dirname(parentDir)) + '\n', stderr: '' } : { status: 1 });
  assert.equal(inspectGit(parentDir, { spawn: parentSpawn }).state, 'parent');
});

test('runAppInit: существующий git-репозиторий не коммитится', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'repo');
  mkdirSync(join(target, '.git'), { recursive: true });
  const calls = [];
  const io = collect();
  const code = await runAppInit([target, '--yes'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: false, spawn: fakeSpawn(calls, { hasCommits: false }) });
  assert.equal(code, 0, io.err.join('\n'));
  assert.ok(!calls.some((c) => c.args[0] === 'commit'));
  assert.ok(io.out.some((l) => l.includes('no commits yet')));
});

test('ownerWarning: живой замок другого экземпляра даёт предупреждение', () => {
  const base = tempDir();
  const target = join(base, 'locked');
  mkdirSync(join(target, '.git'), { recursive: true });
  const owner = { home: join(base, 'other-home'), instance: 'sales', pid: process.pid, at: Date.now() };
  writeFileSync(join(target, '.git', 'acpgram-owner.json'), JSON.stringify(owner), 'utf8');
  const w = ownerWarning(target, { homeDir: join(base, 'my-home') });
  assert.deepEqual(w, { instance: 'sales' });
  assert.equal(ownerWarning(target, { homeDir: owner.home }), null);
  assert.equal(ownerWarning(target, { homeDir: join(base, 'my-home'), now: owner.at + 11 * 60_000 }), null);
});

test('cli.mjs: app init запускает скаффолдер, app без init — ошибка использования', () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'cli-app');
  const res = spawnSync(process.execPath, [CLI, 'app', 'init', target, '--yes', '--no-git', '--name', 'CLI App', '--engine', 'opencode'], {
    cwd: base, encoding: 'utf8', env: { ...process.env, ACPGRAM_HOME: home, ACPGRAM_LANG: 'en' },
  });
  assert.equal(res.status, 0, `${res.stderr}\n${res.stdout}`);
  assert.ok(existsSync(join(target, APP_CONFIG_PATH)));
  assert.ok(existsSync(join(target, 'AGENTS.md')));
  const bad = spawnSync(process.execPath, [CLI, 'app'], { encoding: 'utf8', env: { ...process.env, ACPGRAM_LANG: 'en' } });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Usage:\n\s+acpgram app init/);
  assert.match(bad.stderr, /acpgram app check/);
});

test('runAppInit: интерактивный мастер спрашивает параметры и уважает отмену в чужой папке', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'new-app');
  const asked = [];
  const prompter = () => ({
    ask: async (q, def) => {
      asked.push(['ask', q, def]);
      if (asked.length === 1) return target;
      const answers = { 2: 'Interactive', 3: 'opencode', 4: '', 5: 'work' };
      return answers[asked.length] ?? def;
    },
    yes: async (q, def) => {
      asked.push(['yes', q, def]);
      return true;
    },
    close: () => {},
  });
  const io = collect();
  const calls = [];
  const code = await runAppInit([], {
    cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: true, makePrompter: prompter, spawn: fakeSpawn(calls),
  });
  assert.equal(code, 0, io.err.join('\n'));
  assert.equal(asked[0][0], 'ask');
  assert.ok(existsSync(join(target, 'AGENTS.md')));
  const loaded = loadAppConfig(target, { engineIds: ENGINE_IDS });
  assert.equal(loaded.config.name, 'Interactive');
  assert.deepEqual(loaded.config.writable, ['work/']);

  // отмена в непустой чужой папке
  const unrel = join(base, 'foreign');
  mkdirSync(unrel);
  writeFileSync(join(unrel, 'keep.txt'), 'x');
  const io2 = collect();
  const cancelPrompter = () => ({
    ask: async () => unrel,
    yes: async () => false,
    close: () => {},
  });
  const c2 = await runAppInit([], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io2.log, error: io2.error, interactive: true, makePrompter: cancelPrompter });
  assert.equal(c2, 0);
  assert.ok(io2.out.some((l) => l.includes('Cancelled')));
  assert.equal(existsSync(join(unrel, 'AGENTS.md')), false);
});

test('welcomeNotices: отсутствующий, небезопасный и слишком большой welcome-файл', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'welcome');
  mkdirSync(join(target, '.acpgram'), { recursive: true });
  const config = { name: 'Demo', welcome: '../outside.md', engines: { mode: 'fixed', default: 'opencode', allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } } }, writable: ['work/'] };
  writeFileSync(join(base, 'outside.md'), 'secret', 'utf8');
  writeFileSync(join(target, APP_CONFIG_PATH), JSON.stringify(config), 'utf8');
  const io = collect();
  const code = await runAppInit([target, '--yes', '--no-git'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: false });
  assert.equal(code, 0, io.err.join('\n'));
  assert.ok(io.out.some((l) => l.includes('../outside.md') && l.includes('not found')));
});

test('runAppInit: существующий валидный app.json используется как источник (writable, name, welcome) без повторных вопросов', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'existing');
  mkdirSync(join(target, '.acpgram'), { recursive: true });
  const existingCfg = {
    name: 'Sales Bot',
    welcome: null,
    engines: { mode: 'fixed', default: 'opencode', allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } } },
    writable: ['reports/'],
  };
  writeFileSync(join(target, APP_CONFIG_PATH), JSON.stringify(existingCfg, null, 2), 'utf8');
  const asked = [];
  const prompter = () => ({
    ask: async (q) => {
      asked.push(q);
      throw new Error(`unexpected ask: ${q}`);
    },
    yes: async () => true,
    close: () => {},
  });
  const io = collect();
  const code = await runAppInit([target, '--no-git'], {
    cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: true, makePrompter: prompter,
  });
  assert.equal(code, 0, io.err.join('\n'));
  assert.equal(asked.length, 0, 'не должно быть вопросов о параметрах при существующем app.json');
  assert.ok(existsSync(join(target, 'reports', '.gitkeep')), 'создана writable-папка из app.json');
  assert.equal(existsSync(join(target, 'work')), false, 'дефолтная work/ не создана');
  assert.equal(existsSync(join(target, 'welcome.md')), false, 'welcome.md не создан при welcome: null');
  assert.ok(readFileSync(join(target, 'AGENTS.md'), 'utf8').includes('Sales Bot'));
});

test('inspectGit: несуществующая папка внутри родительского git-репозитория определяется как parent', () => {
  const parentDir = tempDir();
  const missingChild = join(parentDir, 'nested', 'new-app');
  const parentSpawn = (_cmd, args) => (args.includes('--show-toplevel') ? { status: 0, stdout: `${resolve(parentDir)}\n`, stderr: '' } : { status: 1 });
  const info = inspectGit(missingChild, { spawn: parentSpawn });
  assert.equal(info.state, 'parent');
  assert.equal(info.root, resolve(parentDir));
});

test('runAppInit: git init без созданных файлов не падает на commit и предупреждает о noCommits', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const target = join(base, 'already-full');
  mkdirSync(join(target, '.acpgram'), { recursive: true });
  mkdirSync(join(target, 'work'), { recursive: true });
  const cfg = {
    name: 'Full',
    welcome: 'welcome.md',
    engines: { mode: 'fixed', default: 'opencode', allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } } },
    writable: ['work/'],
  };
  writeFileSync(join(target, APP_CONFIG_PATH), JSON.stringify(cfg), 'utf8');
  writeFileSync(join(target, 'AGENTS.md'), 'agents', 'utf8');
  writeFileSync(join(target, 'welcome.md'), 'hello', 'utf8');
  writeFileSync(join(target, '.gitignore'), '.env\n', 'utf8');
  writeFileSync(join(target, 'work', 'file.txt'), 'data', 'utf8');
  const calls = [];
  const io = collect();
  const code = await runAppInit([target, '--yes'], {
    cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, interactive: false, spawn: fakeSpawn(calls),
  });
  assert.equal(code, 0, io.err.join('\n'));
  assert.ok(calls.some((c) => c.args[0] === 'init'));
  assert.ok(!calls.some((c) => c.args[0] === 'commit'), 'git commit не вызывается при отсутствии созданных файлов');
  assert.ok(io.out.some((l) => l.includes('no commits yet')));
  assert.ok(io.out.some((l) => l.includes('project guard')));
});

test('тексты usage на всех языках содержат команду', () => {
  for (const lang of ['en', 'ru', 'uk']) assert.ok(tc('appInit.usage', {}, lang).includes('acpgram app init'));
  assert.ok(GITIGNORE.includes('.env'));
});
