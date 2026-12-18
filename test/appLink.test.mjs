import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { setCliLang, tc } from '../src/cli-i18n.mjs';
import { parseEnv } from 'node:util';
import {
  parseLinkArgs,
  readEnvContext,
  runAppLink,
  sameProject,
  writeEnvChange,
} from '../src/appLink.mjs';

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

const tempDir = (prefix = 'acpgram-app-link-') => {
  const dir = mkdtempSync(join(tempRoot, prefix));
  tempDirs.push(dir);
  return dir;
};

const collect = () => {
  const out = [];
  const err = [];
  return { out, err, log: (...a) => out.push(a.join(' ')), error: (...a) => err.push(a.join(' ')) };
};

const fakeGit = () => (_cmd, args) => {
  const line = args.join(' ');
  if (line.includes('--verify')) return { status: 0, stdout: '', stderr: '' };
  if (line.includes('--show-toplevel')) return { status: 1, stdout: '', stderr: '' };
  if (line.includes('--short')) return { status: 0, stdout: 'abc1234\n', stderr: '' };
  if (args.includes('status')) return { status: 0, stdout: '', stderr: '' };
  return { status: 1, stdout: '', stderr: '' };
};

const opts = (base, extra = {}) => ({
  homeDir: join(base, 'home'),
  engineIds: ENGINE_IDS,
  spawn: fakeGit(),
  interactive: false,
  ...extra,
});

const makeHome = (base, text, name = 'home') => {
  const home = join(base, name);
  mkdirSync(home, { recursive: true });
  if (text !== undefined) writeFileSync(join(home, '.env'), text, 'utf8');
  return home;
};

function makeProject(base, { dir = 'app', valid = true, git = false } = {}) {
  const project = join(base, dir);
  mkdirSync(join(project, '.acpgram'), { recursive: true });
  mkdirSync(join(project, 'work'), { recursive: true });
  if (valid) {
    writeFileSync(join(project, '.acpgram', 'app.json'), JSON.stringify({
      name: 'Demo App',
      welcome: 'welcome.md',
      engines: { mode: 'fixed', default: 'opencode', allowed: { opencode: { auth: 'shared', models: { mode: 'any' } } } },
      ui: { showSteps: true, showTokens: false, showModel: false },
      writable: ['work/'],
    }, null, 2), 'utf8');
    writeFileSync(join(project, 'AGENTS.md'), '# AGENTS\n', 'utf8');
    writeFileSync(join(project, 'welcome.md'), '# Welcome\n', 'utf8');
  } else {
    writeFileSync(join(project, '.acpgram', 'app.json'), '{ broken', 'utf8');
  }
  if (git) mkdirSync(join(project, '.git'), { recursive: true });
  return project;
}

test('parseLinkArgs: флаги, папка, ошибки для link и unlink', () => {
  const r = parseLinkArgs(['my-app', '--yes', '--dry-run'], { kind: 'link' });
  assert.equal(r.ok, true);
  assert.equal(r.folder, 'my-app');
  assert.deepEqual(r.opts, { yes: true, dryRun: true, help: false });
  assert.equal(parseLinkArgs(['--bogus']).key, 'appLink.err.unknownFlag');
  assert.equal(parseLinkArgs(['a', 'b'], { kind: 'link' }).key, 'appLink.err.extraArg');
  assert.equal(parseLinkArgs(['a'], { kind: 'unlink' }).key, 'appLink.err.extraArg');
  assert.equal(parseLinkArgs(['--help']).opts.help, true);
  assert.equal(parseLinkArgs(['--', '-dash-app'], { kind: 'link' }).folder, '-dash-app');
  assert.equal(parseLinkArgs(['--', '-dash-app'], { kind: 'unlink' }).key, 'appLink.err.extraArg');
});

test('sameProject: сравнение путей без учёта регистра на Windows', () => {
  const base = tempDir();
  const p = join(base, 'App');
  mkdirSync(p);
  assert.equal(sameProject(p, join(base, 'App'), 'win32'), true);
  assert.equal(sameProject(p, join(base, 'app'), 'win32'), true);
  assert.equal(sameProject(p, join(base, 'app'), 'linux'), false);
  assert.equal(sameProject(p, join(base, 'App'), process.platform), true);
});

test('readEnvContext: отсутствие .env, имя экземпляра и команда перезапуска', () => {
  const base = tempDir();
  const missing = readEnvContext(join(base, 'missing.env'), {});
  assert.equal(missing.ok, false);
  assert.equal(missing.key, 'appLink.err.noEnv');
  const home = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\n');
  const ctx = readEnvContext(join(home, '.env'), {});
  assert.equal(ctx.ok, true);
  assert.equal(ctx.instance, 'default');
  assert.equal(ctx.restartCmd, 'acpgram service restart');
  writeFileSync(join(home, '.env'), 'TELEGRAM_BOT_TOKEN=t\nACPGRAM_INSTANCE=sales\n', 'utf8');
  const ctx2 = readEnvContext(join(home, '.env'), {});
  assert.equal(ctx2.instance, 'sales');
  assert.equal(ctx2.restartCmd, 'acpgram --instance sales service restart');
});

test('runAppLink link: пишет APP_PROJECT, сохраняет .env и делает бэкап; повтор идемпотентен', async () => {
  const base = tempDir();
  const home = makeHome(base, '# header\nTELEGRAM_BOT_TOKEN=t\nWIDGETS=1\n');
  const project = makeProject(base);
  const original = readFileSync(join(home, '.env'), 'utf8');
  const io = collect();
  const code = await runAppLink('link', [project, '--yes'], { ...opts(base, { homeDir: home }), log: io.log, error: io.error });
  assert.equal(code, 0, io.err.join('\n'));
  const text = readFileSync(join(home, '.env'), 'utf8');
  assert.ok(text.startsWith('# header\nTELEGRAM_BOT_TOKEN=t\nWIDGETS=1\n'));
  assert.equal(parseEnv(text).APP_PROJECT, project);
  assert.equal(parseEnv(text).WIDGETS, '1');
  const backup = join(home, 'data', '.env.app-link.bak');
  assert.equal(readFileSync(backup, 'utf8'), original);
  assert.ok(io.out.some((l) => l.includes('Project linked to instance default')));
  assert.ok(io.out.some((l) => l.includes(backup)));
  assert.ok(io.out.some((l) => l.includes('acpgram service restart')));
  assert.ok(io.out.some((l) => l.includes('Project check passed with warnings')), 'предупреждение об отсутствии git показано');

  const io2 = collect();
  const code2 = await runAppLink('link', [project, '--dry-run'], { ...opts(base, { homeDir: home }), log: io2.log, error: io2.error });
  assert.equal(code2, 0, io2.err.join('\n'));
  assert.equal(readFileSync(join(home, '.env'), 'utf8'), text, 'идемпотентный повтор не меняет .env');
  assert.ok(io2.out.some((l) => l.includes('already linked')));
});

test('runAppLink link: путь с пробелами и # кодируется и читается через parseEnv; CRLF сохраняется', async () => {
  const base = tempDir();
  const home = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\r\nIDLE_MINUTES=30\r\n');
  const project = makeProject(base, { dir: 'my app #1' });
  const io = collect();
  const code = await runAppLink('link', [project, '--yes'], { ...opts(base, { homeDir: home }), log: io.log, error: io.error });
  assert.equal(code, 0, io.err.join('\n'));
  const text = readFileSync(join(home, '.env'), 'utf8');
  assert.ok(text.includes('\r\n'));
  assert.equal(parseEnv(text).APP_PROJECT, project);
  assert.equal(parseEnv(text).IDLE_MINUTES, '30');
});

test('runAppLink link: замена другого APP_PROJECT требует подтверждения; --yes заменяет', async () => {
  const base = tempDir();
  const oldProject = join(base, 'old-project');
  const home = makeHome(base, `TELEGRAM_BOT_TOKEN=t\nAPP_PROJECT=${oldProject}\n`);
  const project = makeProject(base);
  const before = readFileSync(join(home, '.env'), 'utf8');
  const io = collect();
  const no = await runAppLink('link', [project], { ...opts(base, { homeDir: home }), log: io.log, error: io.error });
  assert.equal(no, 2);
  assert.ok(io.err.join('\n').includes('--yes'));
  assert.equal(readFileSync(join(home, '.env'), 'utf8'), before);
  assert.equal(existsSync(join(home, 'data', '.env.app-link.bak')), false);

  const io2 = collect();
  const yes = await runAppLink('link', [project, '--yes'], { ...opts(base, { homeDir: home }), log: io2.log, error: io2.error });
  assert.equal(yes, 0, io2.err.join('\n'));
  assert.equal(parseEnv(readFileSync(join(home, '.env'), 'utf8')).APP_PROJECT, project);
  assert.equal(readFileSync(join(home, 'data', '.env.app-link.bak'), 'utf8'), before);
});

test('runAppLink link: интерактивное подтверждение, отмена и вопрос папки', async () => {
  const base = tempDir();
  const home = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\n');
  const project = makeProject(base);
  const asked = [];
  const prompter = () => ({
    ask: async (q, def) => { asked.push(['ask', q, def]); return project; },
    yes: async (q, def) => { asked.push(['yes', q, def]); return true; },
    close: () => {},
  });
  const io = collect();
  const code = await runAppLink('link', [], { ...opts(base, { homeDir: home, interactive: true, makePrompter: prompter }), log: io.log, error: io.error });
  assert.equal(code, 0, io.err.join('\n'));
  assert.equal(parseEnv(readFileSync(join(home, '.env'), 'utf8')).APP_PROJECT, project);
  assert.ok(asked.some(([kind]) => kind === 'ask'));
  assert.ok(asked.some(([kind]) => kind === 'yes'));

  const homeCancel = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\n', 'home-cancel');
  const cancelPrompter = () => ({
    ask: async () => project,
    yes: async () => false,
    close: () => {},
  });
  const io2 = collect();
  const c2 = await runAppLink('link', [], { ...opts(base, { homeDir: homeCancel, interactive: true, makePrompter: cancelPrompter }), log: io2.log, error: io2.error });
  assert.equal(c2, 0);
  assert.ok(io2.out.some((l) => l.includes('Cancelled')));
  assert.equal(existsSync(join(homeCancel, 'data', '.env.app-link.bak')), false);
});

test('runAppLink link: dry-run ничего не пишет и не создаёт бэкап', async () => {
  const base = tempDir();
  const home = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\n');
  const project = makeProject(base);
  const io = collect();
  const code = await runAppLink('link', [project, '--dry-run'], { ...opts(base, { homeDir: home }), log: io.log, error: io.error });
  assert.equal(code, 0, io.err.join('\n'));
  assert.equal(readFileSync(join(home, '.env'), 'utf8'), 'TELEGRAM_BOT_TOKEN=t\n');
  assert.equal(existsSync(join(home, 'data', '.env.app-link.bak')), false);
  assert.ok(io.out.some((l) => l.includes('Dry run')));
  assert.ok(!io.out.some((l) => l.includes('linked to instance')));
});

test('runAppLink link: ошибки проверки, безопасности и отсутствия .env', async () => {
  const base = tempDir();
  const broken = makeProject(base, { dir: 'broken', valid: false });
  const home = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\n');
  const io = collect();
  const code = await runAppLink('link', [broken, '--yes'], { ...opts(base, { homeDir: home }), log: io.log, error: io.error });
  assert.equal(code, 1);
  assert.equal(readFileSync(join(home, '.env'), 'utf8'), 'TELEGRAM_BOT_TOKEN=t\n');
  assert.equal(existsSync(join(home, 'data', '.env.app-link.bak')), false);
  assert.ok(io.err.join('\n').includes('Project check failed'));
  assert.ok(io.out.join('\n').includes('app.json'));

  const home2 = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\n', 'home2');
  const badPath = collect();
  const c2 = await runAppLink('link', [home2, '--yes'], { ...opts(base, { homeDir: home2 }), log: badPath.log, error: badPath.error });
  assert.equal(c2, 2);
  assert.ok(badPath.err.length > 0);

  const home3 = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\n', 'home3');
  const noFolder = collect();
  const c3 = await runAppLink('link', ['--yes'], { ...opts(base, { homeDir: home3 }), log: noFolder.log, error: noFolder.error });
  assert.equal(c3, 2);
  assert.ok(noFolder.err.join('\n').includes('Project folder is required'));

  const noEnv = collect();
  const c4 = await runAppLink('link', [broken, '--yes'], { ...opts(base, { homeDir: join(base, 'no-home') }), log: noEnv.log, error: noEnv.error });
  assert.equal(c4, 2);
  assert.ok(noEnv.err.join('\n').includes('.env'));
});

test('runAppLink unlink: комментирует строку, делает бэкап, идемпотентен', async () => {
  const base = tempDir();
  const project = makeProject(base);
  const home = makeHome(base, `# header\nTELEGRAM_BOT_TOKEN=t\nAPP_PROJECT=${project}\nWIDGETS=1\n`);
  const before = readFileSync(join(home, '.env'), 'utf8');
  const io = collect();
  const code = await runAppLink('unlink', ['--yes'], { ...opts(base, { homeDir: home }), log: io.log, error: io.error });
  assert.equal(code, 0, io.err.join('\n'));
  const text = readFileSync(join(home, '.env'), 'utf8');
  assert.ok(text.includes(`# APP_PROJECT=${project}`));
  assert.equal(parseEnv(text).APP_PROJECT, undefined);
  assert.equal(parseEnv(text).TELEGRAM_BOT_TOKEN, 't');
  assert.equal(parseEnv(text).WIDGETS, '1');
  assert.equal(readFileSync(join(home, 'data', '.env.app-link.bak'), 'utf8'), before);
  assert.ok(io.out.some((l) => l.includes('APP_PROJECT removed')));

  const io2 = collect();
  const code2 = await runAppLink('unlink', ['--yes'], { ...opts(base, { homeDir: home }), log: io2.log, error: io2.error });
  assert.equal(code2, 0);
  assert.ok(io2.out.some((l) => l.includes('nothing to unlink')));
  assert.equal(readFileSync(join(home, '.env'), 'utf8'), text);
});

test('runAppLink unlink: dry-run, отказ без --yes, отсутствие .env', async () => {
  const base = tempDir();
  const project = makeProject(base);
  const home = makeHome(base, `TELEGRAM_BOT_TOKEN=t\nAPP_PROJECT=${project}\n`);
  const before = readFileSync(join(home, '.env'), 'utf8');
  const io = collect();
  const dry = await runAppLink('unlink', ['--dry-run'], { ...opts(base, { homeDir: home }), log: io.log, error: io.error });
  assert.equal(dry, 0);
  assert.equal(readFileSync(join(home, '.env'), 'utf8'), before);
  assert.equal(existsSync(join(home, 'data', '.env.app-link.bak')), false);

  const io2 = collect();
  const no = await runAppLink('unlink', [], { ...opts(base, { homeDir: home }), log: io2.log, error: io2.error });
  assert.equal(no, 2);
  assert.ok(io2.err.join('\n').includes('--yes'));
  assert.equal(readFileSync(join(home, '.env'), 'utf8'), before);

  const io3 = collect();
  const missing = await runAppLink('unlink', ['--yes'], { ...opts(base, { homeDir: join(base, 'no-home') }), log: io3.log, error: io3.error });
  assert.equal(missing, 2);
  assert.ok(io3.err.join('\n').includes('.env'));
});

test('runAppLink unlink: интерактивный отказ ничего не меняет', async () => {
  const base = tempDir();
  const project = makeProject(base);
  const home = makeHome(base, `TELEGRAM_BOT_TOKEN=t\nAPP_PROJECT=${project}\n`);
  const before = readFileSync(join(home, '.env'), 'utf8');
  const prompter = () => ({
    ask: async () => project,
    yes: async () => false,
    close: () => {},
  });
  const io = collect();
  const code = await runAppLink('unlink', [], { ...opts(base, { homeDir: home, interactive: true, makePrompter: prompter }), log: io.log, error: io.error });
  assert.equal(code, 0);
  assert.ok(io.out.some((l) => l.includes('Cancelled')));
  assert.equal(readFileSync(join(home, '.env'), 'utf8'), before);
  assert.equal(existsSync(join(home, 'data', '.env.app-link.bak')), false);
});

test('writeEnvChange: ошибки проверки значения не портят .env', () => {
  const base = tempDir();
  const home = makeHome(base, 'A=1\n');
  const envPath = join(home, '.env');
  const bad = writeEnvChange({ envPath, homeDir: home, currentText: 'A=1\n', next: 'A=2\n', expectedProject: 'C:/app' });
  assert.equal(bad.ok, false);
  assert.equal(bad.key, 'appLink.err.verify');
  assert.equal(readFileSync(envPath, 'utf8'), 'A=1\n');
  assert.equal(existsSync(join(home, 'data', '.env.app-link.bak')), false);
});

test('cli.mjs: app link и app unlink работают через CLI', () => {
  const base = tempDir();
  const home = makeHome(base, 'TELEGRAM_BOT_TOKEN=t\n');
  const project = makeProject(base);
  const link = spawnSync(process.execPath, [CLI, 'app', 'link', project, '--yes'], {
    cwd: base, encoding: 'utf8', env: { ...process.env, ACPGRAM_HOME: home, ACPGRAM_LANG: 'en' },
  });
  assert.equal(link.status, 0, `${link.stderr}\n${link.stdout}`);
  assert.equal(parseEnv(readFileSync(join(home, '.env'), 'utf8')).APP_PROJECT, project);
  const unlink = spawnSync(process.execPath, [CLI, 'app', 'unlink', '--yes'], {
    cwd: base, encoding: 'utf8', env: { ...process.env, ACPGRAM_HOME: home, ACPGRAM_LANG: 'en' },
  });
  assert.equal(unlink.status, 0, `${unlink.stderr}\n${unlink.stdout}`);
  assert.equal(parseEnv(readFileSync(join(home, '.env'), 'utf8')).APP_PROJECT, undefined);
  const help = spawnSync(process.execPath, [CLI, 'app', 'link', '--help'], { encoding: 'utf8', env: { ...process.env, ACPGRAM_LANG: 'en' } });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: acpgram app link/);
  const bad = spawnSync(process.execPath, [CLI, 'app', 'unlink', 'extra', '--yes'], { encoding: 'utf8', env: { ...process.env, ACPGRAM_LANG: 'en' } });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Unexpected argument/);
});

test('i18n: usage link/unlink содержат команды на всех языках', () => {
  for (const lang of ['en', 'ru', 'uk']) {
    assert.ok(tc('appLink.usage.link', {}, lang).includes('acpgram app link'));
    assert.ok(tc('appLink.usage.unlink', {}, lang).includes('acpgram app unlink'));
  }
});
