import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse as parsePath, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { setCliLang, tc } from '../src/cli-i18n.mjs';
import { APP_CONFIG_PATH } from '../src/app/config.mjs';
import { checkProject, collectProjectChecks, parseCheckArgs, readAppProject, runAppCheck, toJsonReport } from '../src/appCheck.mjs';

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

const tempDir = (prefix = 'acpgram-app-check-') => {
  const dir = mkdtempSync(join(tempRoot, prefix));
  tempDirs.push(dir);
  return dir;
};

const collect = () => {
  const out = [];
  const err = [];
  return { out, err, log: (...a) => out.push(a.join(' ')), error: (...a) => err.push(a.join(' ')) };
};

const baseConfig = (overrides = {}) => ({
  name: 'Demo App',
  welcome: 'welcome.md',
  engines: { mode: 'fixed', default: 'opencode', allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } } },
  ui: { showSteps: true, showTokens: false, showModel: false },
  writable: ['work/'],
  ...overrides,
});

function makeProject(base, {
  dir = 'app',
  appJson = true,
  config = {},
  agents = true,
  welcome = true,
  welcomeContent = '# Welcome\n',
  createWritable = true,
  fileWritable = null,
  git = false,
  gitFile = false,
} = {}) {
  const project = join(base, dir);
  mkdirSync(join(project, '.acpgram'), { recursive: true });
  if (appJson !== false) {
    const content = typeof appJson === 'string' ? appJson : JSON.stringify(baseConfig(config), null, 2);
    writeFileSync(join(project, APP_CONFIG_PATH), content, 'utf8');
  }
  if (agents) writeFileSync(join(project, 'AGENTS.md'), '# AGENTS\n', 'utf8');
  if (welcome) writeFileSync(join(project, typeof welcome === 'string' ? welcome : 'welcome.md'), welcomeContent, 'utf8');
  if (git) mkdirSync(join(project, '.git'), { recursive: true });
  if (gitFile) writeFileSync(join(project, '.git'), 'gitdir: ../worktree\n', 'utf8');
  for (const w of config.writable ?? ['work/']) {
    if (!createWritable) break;
    const full = join(project, w.replace(/\/+$/, ''));
    if (fileWritable === w) writeFileSync(full, 'not a folder', 'utf8');
    else mkdirSync(full, { recursive: true });
  }
  return project;
}

const fakeGit = ({ hasCommits = true, dirty = '', toplevel = null, missing = false } = {}) => (_cmd, args) => {
  if (missing) {
    const e = new Error('git not found');
    e.code = 'ENOENT';
    return { error: e };
  }
  const line = args.join(' ');
  if (line.includes('--verify')) return { status: hasCommits ? 0 : 1, stdout: '', stderr: '' };
  if (line.includes('--show-toplevel')) return { status: toplevel ? 0 : 1, stdout: toplevel ? `${toplevel}\n` : '', stderr: '' };
  if (line.includes('--short')) return { status: 0, stdout: 'abc1234\n', stderr: '' };
  if (args.includes('status')) return { status: 0, stdout: dirty, stderr: '' };
  return { status: 1, stdout: '', stderr: '' };
};

const opts = (base, extra = {}) => {
  const home = join(base, 'home');
  return { engineIds: ENGINE_IDS, homeDir: home, lang: 'en', spawn: fakeGit(), parentRoot: base, ...extra };
};

test('parseCheckArgs: флаги, папка, ошибки', () => {
  const r = parseCheckArgs(['my-app', '--json', '--strict']);
  assert.equal(r.ok, true);
  assert.equal(r.folder, 'my-app');
  assert.deepEqual(r.opts, { json: true, strict: true, help: false });
  assert.equal(parseCheckArgs(['--json=1']).key, 'appCheck.err.unknownFlag');
  assert.equal(parseCheckArgs(['--bogus']).key, 'appCheck.err.unknownFlag');
  assert.equal(parseCheckArgs(['a', 'b']).key, 'appCheck.err.extraArg');
  assert.equal(parseCheckArgs(['--help']).opts.help, true);
});

test('readAppProject: читает APP_PROJECT из .env и окружения', () => {
  const base = tempDir();
  const home = join(base, 'home');
  mkdirSync(home);
  const envPath = join(home, '.env');
  writeFileSync(envPath, 'APP_PROJECT=C:/apps/demo\n', 'utf8');
  assert.equal(readAppProject({}, envPath), 'C:/apps/demo');
  writeFileSync(envPath, 'TELEGRAM_BOT_TOKEN=x\n', 'utf8');
  assert.equal(readAppProject({ APP_PROJECT: 'C:/apps/from-env' }, envPath), 'C:/apps/from-env');
  writeFileSync(envPath, 'APP_PROJECT=C:/apps/from-file\n', 'utf8');
  assert.equal(readAppProject({ APP_PROJECT: 'C:/apps/from-env' }, envPath), 'C:/apps/from-file');
  assert.equal(readAppProject({}, join(base, 'missing.env')), null);
});

test('checkProject: полностью валидный проект — все проверки ok', () => {
  const base = tempDir();
  const project = makeProject(base, { git: true });
  const calls = [];
  const spawn = (cmd, args) => {
    calls.push(args.join(' '));
    return fakeGit()(cmd, args);
  };
  const result = checkProject(project, opts(base, { spawn }));
  assert.equal(result.ok, true, JSON.stringify(result, null, 2));
  assert.equal(result.summary.fail, 0);
  assert.equal(result.summary.warn, 0);
  assert.deepEqual(result.config, { name: 'Demo App', engine: 'opencode', welcome: 'welcome.md', help: null });
  assert.deepEqual(result.checks.map((c) => [c.id, c.status]), [
    ['agents', 'ok'],
    ['config', 'ok'],
    ['welcome', 'ok'],
    ['help', 'skip'],
    ['writable', 'ok'],
    ['isolation', 'ok'],
    ['home', 'skip'],
    ['git', 'ok'],
    ['lock', 'ok'],
  ]);
  assert.ok(calls.length > 0);
  assert.ok(calls.every((line) => !/\b(init|add|commit|checkout|reset)\b/.test(line)), 'команда только читает git');
});

test('checkProject: нет app.json / битый app.json — fail и ошибки конфига', () => {
  const base = tempDir();
  const missing = makeProject(base, { dir: 'no-config', appJson: false });
  const r1 = checkProject(missing, opts(base));
  assert.equal(r1.ok, false);
  const cfg1 = r1.checks.find((c) => c.id === 'config');
  assert.equal(cfg1.status, 'fail');
  assert.equal(cfg1.code, 'config.missing');
  assert.equal(r1.checks.find((c) => c.id === 'welcome').status, 'skip');
  assert.equal(r1.checks.find((c) => c.id === 'help').status, 'skip');
  assert.equal(r1.checks.find((c) => c.id === 'writable').status, 'skip');

  const broken = makeProject(base, { dir: 'broken', appJson: '{ broken' });
  const r2 = checkProject(broken, opts(base));
  assert.equal(r2.ok, false);
  const cfg2 = r2.checks.find((c) => c.id === 'config');
  assert.equal(cfg2.status, 'fail');
  assert.equal(cfg2.code, 'config.invalid');
  assert.ok(cfg2.details.length >= 1);
  const json = toJsonReport(r2);
  assert.equal(json.checks.find((c) => c.id === 'config').status, 'fail');
  assert.equal(readFileSync(join(broken, APP_CONFIG_PATH), 'utf8'), '{ broken', 'файл не изменён');
});

test('checkProject: AGENTS.md, welcome и writable — warn/fail по правилам', () => {
  const base = tempDir();
  const p1 = makeProject(base, { dir: 'no-agents', agents: false, git: true });
  const r1 = checkProject(p1, opts(base));
  assert.equal(r1.checks.find((c) => c.id === 'agents').code, 'agents.missing');
  assert.equal(r1.checks.find((c) => c.id === 'agents').status, 'warn');
  assert.equal(r1.ok, true, 'без strict предупреждение не роняет проверку');
  const strict = checkProject(p1, opts(base, { strict: true }));
  assert.equal(strict.ok, false, 'в strict предупреждение считается ошибкой');

  const p2 = makeProject(base, { dir: 'no-welcome', welcome: false, git: true });
  const r2 = checkProject(p2, opts(base));
  assert.equal(r2.checks.find((c) => c.id === 'welcome').code, 'welcome.missing');

  const p3 = makeProject(base, { dir: 'big-welcome', welcomeContent: 'x'.repeat(9000), git: true });
  const r3 = checkProject(p3, opts(base));
  assert.equal(r3.checks.find((c) => c.id === 'welcome').code, 'welcome.big');

  const p4 = makeProject(base, { dir: 'missing-dir', config: { writable: ['work/'] }, createWritable: false, git: true });
  const r4 = checkProject(p4, opts(base));
  const w4 = r4.checks.find((c) => c.id === 'writable');
  assert.equal(w4.status, 'warn');
  assert.equal(w4.code, 'writable.missing');
  assert.deepEqual(w4.details, ['work/']);

  const p5 = makeProject(base, { dir: 'file-dir', config: { writable: ['work/'] }, fileWritable: 'work/', git: true });
  const r5 = checkProject(p5, opts(base));
  const w5 = r5.checks.find((c) => c.id === 'writable');
  assert.equal(w5.status, 'fail');
  assert.equal(w5.code, 'writable.bad');
  assert.equal(r5.ok, false);

  const p6 = makeProject(base, { dir: 'no-writable', config: { writable: [] }, git: true });
  const r6 = checkProject(p6, opts(base));
  assert.equal(r6.checks.find((c) => c.id === 'writable').status, 'skip');
});

test('checkProject: изоляция настроек — включена по умолчанию, выключение и внешние промпты в предупреждениях', () => {
  const base = tempDir();
  const off = makeProject(base, { dir: 'iso-off', config: { isolated: false }, git: true });
  const rOff = checkProject(off, opts(base));
  assert.equal(rOff.checks.find((c) => c.id === 'isolation').code, 'isolation.off');
  assert.equal(rOff.checks.find((c) => c.id === 'isolation').status, 'warn');

  const outer = join(base, 'outer');
  mkdirSync(outer, { recursive: true });
  writeFileSync(join(outer, 'CLAUDE.md'), '# parent prompt\n', 'utf8');
  const child = makeProject(outer, { dir: 'child-app', git: true });
  const rParent = checkProject(child, opts(base));
  const iso = rParent.checks.find((c) => c.id === 'isolation');
  assert.equal(iso.code, 'isolation.external');
  assert.equal(iso.status, 'warn');
  assert.ok(iso.details.some((p) => p.endsWith('CLAUDE.md')));
  assert.equal(rParent.checks.find((c) => c.id === 'isolation' && c.vars?.count)?.vars.count, 1);
});

test('checkProject: шаблон общих настроек .acpgram/home — ok, skip и bad', () => {
  const base = tempDir();
  const ok = makeProject(base, { dir: 'home-ok', git: true });
  mkdirSync(join(ok, '.acpgram', 'home', '.claude'), { recursive: true });
  writeFileSync(join(ok, '.acpgram', 'home', '.claude', 'CLAUDE.md'), '# app prompt\n', 'utf8');
  const rOk = checkProject(ok, opts(base));
  const homeCheck = rOk.checks.find((c) => c.id === 'home');
  assert.equal(homeCheck.status, 'ok');
  assert.equal(homeCheck.code, 'home.ok');
  assert.equal(homeCheck.vars.count, 1);

  const bad = makeProject(base, { dir: 'home-bad', git: true });
  mkdirSync(join(bad, '.acpgram', 'home', 'dir'), { recursive: true });
  writeFileSync(join(bad, '.acpgram', 'home', '.hidden'), 'x');
  // .acpgram/home как файл — не папка шаблона
  const bad2 = makeProject(base, { dir: 'home-bad2', git: true });
  writeFileSync(join(bad2, '.acpgram', 'home'), 'not a folder\n');
  const rBad2 = checkProject(bad2, opts(base));
  assert.equal(rBad2.checks.find((c) => c.id === 'home').status, 'warn');
  assert.equal(rBad2.checks.find((c) => c.id === 'home').code, 'home.bad');
});

test('checkProject: ссылку в шаблоне .acpgram/home не считает файлом для синхронизации', (t) => {
  const base = tempDir();
  const project = makeProject(base, { dir: 'home-link', git: true });
  mkdirSync(join(project, '.acpgram', 'home'), { recursive: true });
  try {
    symlinkSync(join(base, 'outside'), join(project, '.acpgram', 'home', 'leak'));
  } catch {
    t.skip('ссылки недоступны');
    return;
  }
  const r = checkProject(project, opts(base));
  const h = r.checks.find((c) => c.id === 'home');
  assert.equal(h.status, 'warn');
  assert.equal(h.code, 'home.issues');
  assert.ok(h.details.some((d) => d.includes('leak')));
});

test('checkProject: help — ok, missing, notFile, big и skip без настройки', () => {
  const base = tempDir();
  const ok = makeProject(base, { dir: 'help-ok', config: { help: 'HELP.md' }, git: true });
  writeFileSync(join(ok, 'HELP.md'), '# Help\n\nText\n', 'utf8');
  const rOk = checkProject(ok, opts(base));
  assert.equal(rOk.checks.find((c) => c.id === 'help').status, 'ok');
  assert.equal(rOk.checks.find((c) => c.id === 'help').code, 'help.ok');

  const missing = makeProject(base, { dir: 'help-missing', config: { help: 'HELP.md' }, git: true });
  const rMissing = checkProject(missing, opts(base));
  assert.equal(rMissing.checks.find((c) => c.id === 'help').code, 'help.missing');
  assert.equal(rMissing.checks.find((c) => c.id === 'help').status, 'warn');

  const notFile = makeProject(base, { dir: 'help-not-file', config: { help: 'HELP.md' }, git: true });
  mkdirSync(join(notFile, 'HELP.md'));
  assert.equal(checkProject(notFile, opts(base)).checks.find((c) => c.id === 'help').code, 'help.notFile');

  const big = makeProject(base, { dir: 'help-big', config: { help: 'HELP.md' }, git: true });
  writeFileSync(join(big, 'HELP.md'), 'x'.repeat(17 * 1024), 'utf8');
  assert.equal(checkProject(big, opts(base)).checks.find((c) => c.id === 'help').code, 'help.big');
});

test('checkProject: состояния git — none, parent, unavailable, no commits, dirty, worktree', () => {
  const base = tempDir();
  const p = makeProject(base, {});
  assert.equal(checkProject(p, opts(base)).checks.find((c) => c.id === 'git').code, 'git.none');

  const parent = checkProject(p, opts(base, { spawn: fakeGit({ toplevel: base }) }));
  assert.equal(parent.checks.find((c) => c.id === 'git').code, 'git.parent');

  const unavailable = checkProject(p, opts(base, { spawn: fakeGit({ missing: true }) }));
  assert.equal(unavailable.checks.find((c) => c.id === 'git').code, 'git.unavailable');

  const repo = makeProject(base, { dir: 'repo', git: true });
  const noCommits = checkProject(repo, opts(base, { spawn: fakeGit({ hasCommits: false }) }));
  assert.equal(noCommits.checks.find((c) => c.id === 'git').code, 'git.noCommits');

  const dirty = checkProject(repo, opts(base, { spawn: fakeGit({ dirty: ' M AGENTS.md\n' }) }));
  const dirtyCheck = dirty.checks.find((c) => c.id === 'git');
  assert.equal(dirtyCheck.code, 'git.dirty');
  assert.equal(dirtyCheck.status, 'warn');
  assert.equal(dirtyCheck.vars.head, 'abc1234');

  const worktree = makeProject(base, { dir: 'worktree', gitFile: true });
  const wtCheck = checkProject(worktree, opts(base, { spawn: fakeGit() })).checks.find((c) => c.id === 'git');
  assert.equal(wtCheck.code, 'git.worktree');
  assert.equal(wtCheck.status, 'warn');
});

test('checkProject: замок проекта — free, own, other, stale, dead', () => {
  const base = tempDir();
  const now = Date.now();
  const home = join(base, 'home');
  const writeOwner = (project, rec) => writeFileSync(join(project, '.git', 'acpgram-owner.json'), JSON.stringify(rec), 'utf8');
  const check = (project, extra = {}) => checkProject(project, { ...opts(base, { now, ...extra }), homeDir: home }).checks.find((c) => c.id === 'lock');

  const free = makeProject(base, { dir: 'free', git: true });
  assert.equal(check(free).code, 'lock.free');

  const own = makeProject(base, { dir: 'own', git: true });
  writeOwner(own, { home, instance: 'sales', pid: process.pid, at: now });
  assert.equal(check(own).code, 'lock.own');

  const other = makeProject(base, { dir: 'other', git: true });
  writeOwner(other, { home: join(base, 'other-home'), instance: 'sales', pid: process.pid, at: now });
  const otherCheck = check(other);
  assert.equal(otherCheck.status, 'fail');
  assert.equal(otherCheck.code, 'lock.other');
  assert.equal(otherCheck.vars.instance, 'sales');

  const stale = makeProject(base, { dir: 'stale', git: true });
  writeOwner(stale, { home: join(base, 'other-home'), instance: 'sales', pid: process.pid, at: now - 11 * 60_000 });
  assert.equal(check(stale).code, 'lock.stale');

  const dead = makeProject(base, { dir: 'dead', git: true });
  writeOwner(dead, { home: join(base, 'other-home'), instance: null, pid: 999999, at: now });
  const deadCheck = check(dead, { isAlive: () => false });
  assert.equal(deadCheck.code, 'lock.dead');
  assert.equal(deadCheck.vars.instance, 'default');
});

test('runAppCheck: без папки читает APP_PROJECT из .env, без APP_PROJECT — код 2', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  mkdirSync(home);
  const project = makeProject(base, { git: true });
  writeFileSync(join(home, '.env'), `APP_PROJECT=${project}\n`, 'utf8');
  const io = collect();
  const code = await runAppCheck([], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, spawn: fakeGit(), parentRoot: base });
  assert.equal(code, 0, io.err.join('\n'));
  assert.ok(io.out.some((l) => l.includes(project)));

  const home2 = join(base, 'home2');
  mkdirSync(home2);
  const io2 = collect();
  const code2 = await runAppCheck([], { cwd: base, homeDir: home2, engineIds: ENGINE_IDS, log: io2.log, error: io2.error });
  assert.equal(code2, 2);
  assert.ok(io2.err.join('\n').includes('APP_PROJECT'));
});

test('runAppCheck: --json отдаёт один валидный JSON без vars, --strict меняет код выхода', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const project = makeProject(base, { dir: 'warn-app', agents: false, git: true });
  const io = collect();
  const code = await runAppCheck([project, '--json'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error, spawn: fakeGit(), parentRoot: base });
  assert.equal(code, 0, io.err.join('\n'));
  assert.equal(io.out.length, 1);
  const json = JSON.parse(io.out[0]);
  assert.equal(json.ok, true);
  assert.equal(json.strict, false);
  assert.equal(json.summary.warn, 1);
  assert.ok(Array.isArray(json.checks));
  assert.ok(json.checks.every((c) => !Object.hasOwn(c, 'vars')));
  assert.ok(json.checks.some((c) => c.id === 'agents' && c.status === 'warn'));
  assert.deepEqual(Object.keys(json).sort(), ['checks', 'config', 'ok', 'project', 'strict', 'summary']);

  const io2 = collect();
  const code2 = await runAppCheck([project, '--json', '--strict'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io2.log, error: io2.error, spawn: fakeGit(), parentRoot: base });
  assert.equal(code2, 1);
  const json2 = JSON.parse(io2.out[0]);
  assert.equal(json2.ok, false);
  assert.equal(json2.strict, true);
  assert.equal(json2.summary.warn, 1);
});

test('runAppCheck: отсутствующая папка — fail 1 с path.notFound; опасные пути — код 2', async () => {
  const base = tempDir();
  const home = join(base, 'home');
  const missing = join(base, 'missing-app');
  const io = collect();
  const code = await runAppCheck([missing, '--json'], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: io.log, error: io.error });
  assert.equal(code, 1);
  const json = JSON.parse(io.out[0]);
  assert.equal(json.ok, false);
  assert.equal(json.checks[0].code, 'path.notFound');

  for (const [target, codeKey] of [
    [home, 'botData'],
    [parsePath(resolve(base)).root, 'root'],
  ]) {
    const ioErr = collect();
    const c = await runAppCheck([target], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: ioErr.log, error: ioErr.error });
    assert.equal(c, 2, codeKey);
    assert.ok(ioErr.err.join('\n').includes('Refusing') || ioErr.err.join('\n').includes('Нельзя'), ioErr.err.join('\n'));
  }
  const file = join(base, 'plain.txt');
  writeFileSync(file, 'x');
  const ioFile = collect();
  const cFile = await runAppCheck([file], { cwd: base, homeDir: home, engineIds: ENGINE_IDS, log: ioFile.log, error: ioFile.error });
  assert.equal(cFile, 2);
});

test('runAppCheck: --help и ошибки аргументов', async () => {
  const io = collect();
  const code = await runAppCheck(['--help'], { log: io.log, error: io.error });
  assert.equal(code, 0);
  assert.ok(io.out.join('\n').includes('acpgram app check'));
  const io2 = collect();
  const code2 = await runAppCheck(['--bogus'], { log: io2.log, error: io2.error });
  assert.equal(code2, 2);
  assert.ok(io2.err.join('\n').includes('--bogus'));
});

test('cli.mjs: app check --json работает через CLI, app bogus показывает обе команды', () => {
  const base = tempDir();
  const home = join(base, 'home');
  const project = makeProject(base, { git: true });
  const res = spawnSync(process.execPath, [CLI, 'app', 'check', project, '--json'], {
    cwd: base, encoding: 'utf8', env: { ...process.env, ACPGRAM_HOME: home, ACPGRAM_LANG: 'en' },
  });
  assert.equal(res.status, 0, `${res.stderr}\n${res.stdout}`);
  const json = JSON.parse(res.stdout);
  assert.equal(json.project, project);
  assert.equal(json.ok, true);
  const help = spawnSync(process.execPath, [CLI, 'app', 'check', '--help'], { encoding: 'utf8', env: { ...process.env, ACPGRAM_LANG: 'en' } });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: acpgram app check/);
  const bad = spawnSync(process.execPath, [CLI, 'app'], { encoding: 'utf8', env: { ...process.env, ACPGRAM_LANG: 'en' } });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /acpgram app init/);
  assert.match(bad.stderr, /acpgram app check/);
  assert.equal(existsSync(join(project, 'AGENTS.md')), true);
});

test('i18n: usage app check содержит команду на всех языках', () => {
  for (const lang of ['en', 'ru', 'uk']) assert.ok(tc('appCheck.usage', {}, lang).includes('acpgram app check'));
});

test('app check: предупреждает о навыке разработчика внутри приложения', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-devskill-'));
  try {
    const has = () => collectProjectChecks(dir, { engineIds: ['opencode'], homeDir: dir }).checks.some((c) => c.id === 'devskill' && c.status === 'warn');
    assert.equal(has(), false);
    mkdirSync(join(dir, '.agents', 'skills', 'acpgram-app'), { recursive: true });
    writeFileSync(join(dir, '.agents', 'skills', 'acpgram-app', 'SKILL.md'), 'x');
    assert.equal(has(), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
