import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const hasGit = spawnSync('git', ['--version']).status === 0;
const needGit = { skip: hasGit ? false : 'git не установлен' };

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-gitsec-')));
mkdirSync(join(home, 'projects'));
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'projects');
process.env.USER_WORKSPACES = '1';
delete process.env.GITLAB_URL;
delete process.env.GIT_AGENT_AUTH;
delete process.env.AGENT_SANDBOX;
delete process.env.GIT_COMMAND;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
Object.assign(process.env, {
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'protocol.file.allow',
  GIT_CONFIG_VALUE_0: 'always',
});

const ctx = await import('../src/ctx.mjs');
const G = await import('../src/git.mjs');
const Ctx = await import('../src/gitCtx.mjs');
const I = await import('../src/gitInspect.mjs');
const U = await import('../src/gitUi.mjs');
G.setGitAvailable(hasGit);

const env = G.gitEnv({ identity: { name: 'Ann', email: 'a@x.io' } });
const git = (cwd, ...args) => G.runGit(args, { cwd, env });
const account = { login: 'ann', name: 'Ann', email: 'a@x.io', token: 'SECRET-TOKEN-123' };
const configOf = (e) => Object.fromEntries(Array.from({ length: Number(e.GIT_CONFIG_COUNT) }, (_, i) => [e[`GIT_CONFIG_KEY_${i}`], e[`GIT_CONFIG_VALUE_${i}`]]));

after(() => {
  ctx.db.close();
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    assert.ok(true);
  }
});

test('окружение git: без запроса пароля, только https и без секретов агента; вход отдельно для сетевых команд', () => {
  const e = G.gitEnv({ base: { PATH: process.env.PATH, TELEGRAM_BOT_TOKEN: 'bot-token', OPENROUTER_API_KEY: 'api-key' } });
  assert.equal(e.GIT_ASKPASS, '');
  assert.equal(e.TELEGRAM_BOT_TOKEN, undefined);
  assert.equal(e.OPENROUTER_API_KEY, undefined);
  const cfg = configOf(e);
  assert.equal(cfg['protocol.allow'], 'never');
  assert.equal(cfg['protocol.https.allow'], 'always');
  assert.equal(cfg['safe.bareRepository'], 'explicit');
  assert.equal(cfg['credential.helper'], '');

  const st = { userId: 7101, gitBusy: false };
  const local = Ctx.gitOpts(st, home, account);
  const net = Ctx.gitNetOpts(st, home, { host: { id: 'github', web: 'https://github.com', user: 'x', label: 'GitHub' }, account });
  const basic = Buffer.from(`x:${account.token}`).toString('base64');
  assert.deepEqual(local.hide, []);
  assert.equal(Object.values(local.env).some((v) => String(v).includes(account.token)), false);
  assert.ok(Object.values(net.env).some((v) => String(v).includes(basic)));
  assert.equal(Object.values(net.env).some((v) => String(v).includes(account.token)), false);
  assert.ok(net.hide.some((v) => String(v).includes(account.token)));
});

test('gitEnv: GIT_ISOLATE_GLOBAL=1 изолирует глобальный и системный конфиг на любой ОС', () => {
  const base = { PATH: process.env.PATH, GIT_ISOLATE_GLOBAL: '1' };
  const isolated = G.gitEnv({ base });
  assert.equal(isolated.GIT_CONFIG_NOSYSTEM, '1');
  assert.ok(isolated.GIT_CONFIG_GLOBAL, 'GIT_CONFIG_GLOBAL должен быть задан');
  const auto = G.gitEnv({ base: { PATH: process.env.PATH } });
  if (process.platform === 'win32') {
    assert.equal(auto.GIT_CONFIG_GLOBAL, undefined, 'на Windows по умолчанию глобальный конфиг не изолируется');
    assert.equal(auto.GIT_CONFIG_NOSYSTEM, undefined);
  } else {
    assert.ok(auto.GIT_CONFIG_GLOBAL, 'на Linux/macOS глобальный конфиг изолируется всегда');
    assert.equal(auto.GIT_CONFIG_NOSYSTEM, '1');
  }
});

test('assertPlainConfig: отклоняет команды, фильтры, include и отключённую проверку TLS, не показывая значения', needGit, async () => {
  const repo = join(home, 'config-repo');
  mkdirSync(repo);
  await git(repo, 'init', '-q');
  const bad = [
    ['core.sshCommand', 'C:\\secret\\evil.exe'],
    ['filter.evil.clean', 'secret-filter'],
    ['include.path', 'C:\\secret\\evil.conf'],
    ['remote.origin.uploadpack', 'secret-uploadpack'],
    ['http.https://h/.sslVerify', 'false'],
    ['diff.evil.textconv', 'secret-textconv'],
    ['diff.evil.command', 'secret-command'],
    ['diff.external', 'secret-external'],
    ['gpg.ssh.program', 'secret-gpg-ssh'],
    ['gpg.x509.program', 'secret-gpg-x509'],
    ['gpg.openpgp.program', 'secret-gpg-pgp'],
    ['gpg.ssh.defaultKeyCommand', 'secret-key-command'],
    ['merge.evil.driver', 'secret-merge-driver'],
    ['submodule.evil.update', '!secret-submodule'],
    ['http.sslCAInfo', 'C:\\secret\\ca.pem'],
    ['http.https://h/.sslCAPath', 'C:\\secret\\certs'],
    ['http.curloptResolve', 'secret-host:443:10.0.0.1'],
    ['lfs.customtransfer.evil.path', 'secret-transfer'],
    ['lfs.standaloneTransferAgent', 'secret-agent'],
    ['filter.lfs.process', 'secret-lfs-process'],
    ['filter.lfs.clean', 'secret-lfs-clean'],
    ['filter.lfs.smudge', 'sh -c secret-lfs-smudge'],
  ];
  for (const [key, value] of bad) {
    await git(repo, 'config', '--local', key, value);
    await assert.rejects(
      () => G.assertPlainConfig(repo, { env }),
      (e) => e instanceof G.GitConfigError && e.keys.includes(key.toLowerCase()) && !e.message.includes(value),
      key,
    );
    await git(repo, 'config', '--local', '--unset', key);
  }
  // обычные настройки LFS, подмодулей и прокси проходят
  const fine = [
    ['filter.lfs.process', 'git-lfs filter-process'],
    ['filter.lfs.clean', 'git-lfs clean -- %f'],
    ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
    ['filter.lfs.required', 'true'],
    ['submodule.lib.update', 'checkout'],
    ['http.proxy', 'http://proxy.local:3128'],
  ];
  for (const [key, value] of fine) await git(repo, 'config', '--local', key, value);
  await G.assertPlainConfig(repo, { env });
});

test('assertPlainConfig: настройки из config.worktree проверяются так же, как из .git/config', needGit, async () => {
  const repo = join(home, 'worktree-config-repo');
  mkdirSync(repo);
  await git(repo, 'init', '-q');
  await git(repo, 'config', '--local', 'extensions.worktreeConfig', 'true');
  await git(repo, 'config', '--worktree', 'core.sshCommand', 'secret-worktree-command');
  // «--local --list» этот файл не видит: прежняя проверка его пропускала
  assert.doesNotMatch(await git(repo, 'config', '--local', '--list'), /sshcommand/i);
  await assert.rejects(
    () => G.assertPlainConfig(repo, { env }),
    (e) => e instanceof G.GitConfigError && e.keys.includes('core.sshcommand') && !e.message.includes('secret-worktree-command'),
  );
  await git(repo, 'config', '--worktree', '--unset', 'core.sshCommand');
  await git(repo, 'config', '--worktree', 'sparse.expectFilesOutsideOfPatterns', 'true'); // обычная настройка расширения
  await G.assertPlainConfig(repo, { env });
});

test('сетевые команды и коммит не выполняются с опасной локальной конфигурацией', needGit, async () => {
  const bare = join(home, 'remote.git');
  const repo = join(home, 'work');
  await git(home, 'init', '-q', '--bare', '-b', 'main', bare);
  await G.cloneRepo(bare, 'work', { cwd: home, env });
  await git(repo, 'config', '--local', 'core.sshCommand', 'evil-command');
  await assert.rejects(() => G.fetchRepo(repo, { env }), G.GitConfigError);
  await assert.rejects(() => G.pullRepo(repo, { env }), G.GitConfigError);
  await assert.rejects(() => G.pushRepo(repo, { env }), G.GitConfigError);
  await assert.rejects(() => G.commitAll(repo, 'message', { env }), G.GitConfigError);
  await assert.rejects(() => I.switchBranch(repo, { name: 'main', local: true }, { env }), G.GitConfigError);
  await assert.rejects(() => I.createBranch(repo, 'feature', { env }), G.GitConfigError);
  await assert.rejects(() => I.listBranches(repo, { env }), G.GitConfigError);
});

test('одна блокировка git на репозиторий между разными диалогами', () => {
  const a = { userId: 7201, gitBusy: false };
  const b = { userId: 7202, gitBusy: false };
  const lock = Ctx.acquireGitLock(a, join(home, 'work'));
  assert.ok(lock);
  assert.equal(a.gitBusy, true);
  assert.equal(Ctx.acquireGitLock(b, join(home, 'work')), null);
  assert.equal(b.gitBusy, false);
  Ctx.releaseGitLock(a, lock);
  assert.equal(a.gitBusy, false);
  const again = Ctx.acquireGitLock(b, join(home, 'work'));
  assert.ok(again);
  Ctx.releaseGitLock(b, again);
  assert.equal(b.gitBusy, false);
});

test('withGitLock: сериализует операции и возвращает GIT_BUSY без вызова функции', async () => {
  const a = { userId: 7401, gitBusy: false };
  const b = { userId: 7402, gitBusy: false };
  const dir = join(home, 'with-lock');
  let allowFirst;
  const gate = new Promise((resolve) => { allowFirst = resolve; });
  let secondCalls = 0;
  const first = Ctx.withGitLock(a, async () => {
    await gate;
    return 'first';
  }, dir);
  const second = Ctx.withGitLock(b, async () => {
    secondCalls += 1;
    return 'second';
  }, dir);
  assert.equal(await second, Ctx.GIT_BUSY);
  assert.equal(secondCalls, 0);
  assert.equal(b.gitBusy, false);
  allowFirst();
  assert.equal(await first, 'first');
  assert.equal(a.gitBusy, false);
  assert.equal(await Ctx.withGitLock(b, async () => 'ok', dir), 'ok');
  assert.equal(b.gitBusy, false);
});

test('withGitLock: освобождает блокировку при ошибке и сохраняет результат', async () => {
  const st = { userId: 7403, gitBusy: false };
  const dir = join(home, 'with-lock-error');
  const error = new Error('сбой операции');
  await assert.rejects(Ctx.withGitLock(st, async () => { throw error; }, dir), error);
  assert.equal(st.gitBusy, false);
  assert.equal(await Ctx.withGitLock(st, async () => 42, dir), 42);
  assert.equal(st.gitBusy, false);
  assert.equal(await Ctx.withGitLock(st, async () => undefined, dir), undefined);
  assert.equal(st.gitBusy, false);
});

test('после неудачного клона удаляется только созданная папка внутри разрешённого корня', () => {
  const base = join(home, 'clone-base');
  const target = join(base, 'partial');
  const outside = join(home, 'outside');
  mkdirSync(target, { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(target, 'file.txt'), 'x');
  U.cleanFailedClone({ userId: 7301 }, outside, base);
  assert.ok(existsSync(outside));
  U.cleanFailedClone({ userId: 7301 }, target, base);
  assert.equal(existsSync(target), false);
});

// репозиторий с одной коммит-историей и второй рабочей копией (git worktree)
async function repoWithWorktree(name) {
  const repo = join(home, name);
  mkdirSync(repo);
  await git(repo, 'init', '-q');
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  await git(repo, 'add', 'a.txt');
  await git(repo, 'commit', '-qm', 'init');
  await git(repo, 'worktree', 'add', '-q', join(home, `${name}-second`), '-b', 'second');
  return repo;
}

test('assertPlainConfig: несколько рабочих копий без extensions.worktreeConfig — проверка проходит, опасные настройки отклоняются', needGit, async () => {
  const repo = await repoWithWorktree('multi-wt-repo');
  await G.assertPlainConfig(repo, { env }); // раньше падало: «--worktree cannot be used with multiple working trees»
  await G.assertPlainConfig(join(home, 'multi-wt-repo-second'), { env });
  await git(repo, 'config', '--local', 'core.sshCommand', 'secret-command');
  await assert.rejects(
    () => G.assertPlainConfig(repo, { env }),
    (e) => e instanceof G.GitConfigError && e.keys.includes('core.sshcommand') && !e.message.includes('secret-command'),
  );
});

test('assertPlainConfig: несколько рабочих копий с extensions.worktreeConfig — config.worktree по-прежнему проверяется', needGit, async () => {
  const repo = await repoWithWorktree('multi-wt-ext-repo');
  await git(repo, 'config', '--local', 'extensions.worktreeConfig', 'true');
  await git(repo, 'config', '--worktree', 'core.sshCommand', 'secret-worktree-command');
  await assert.rejects(
    () => G.assertPlainConfig(repo, { env }),
    (e) => e instanceof G.GitConfigError && e.keys.includes('core.sshcommand'),
  );
  await git(repo, 'config', '--worktree', '--unset', 'core.sshCommand');
  await G.assertPlainConfig(repo, { env });
});

test('assertPlainConfig: расширение включено ключом без значения — config.worktree тоже проверяется', needGit, async () => {
  const repo = await repoWithWorktree('multi-wt-bare-repo');
  const gitDir = (await git(repo, 'rev-parse', '--git-dir')).trim();
  const configPath = join(repo, gitDir, 'config');
  writeFileSync(configPath, `${readFileSync(configPath, 'utf8')}[extensions]\n\tworktreeConfig\n`);
  await git(repo, 'config', '--worktree', 'core.sshCommand', 'secret-worktree-command');
  await assert.rejects(() => G.assertPlainConfig(repo, { env }), (e) => e instanceof G.GitConfigError && e.keys.includes('core.sshcommand'));
});

test('assertPlainConfig: ошибка чтения config.worktree не скрывается', needGit, async () => {
  const repo = await repoWithWorktree('multi-wt-broken-repo');
  await git(repo, 'config', '--local', 'extensions.worktreeConfig', 'true');
  const gitDir = (await git(repo, 'rev-parse', '--git-dir')).trim();
  writeFileSync(join(repo, gitDir, 'config.worktree'), '[[[ not a config\n');
  await assert.rejects(() => G.assertPlainConfig(repo, { env }), (e) => e instanceof G.GitError && !(e instanceof G.GitConfigError));
});

test('assertPlainConfig: не репозиторий — ошибка git, а не тихий успех', needGit, async () => {
  const notRepo = join(home, 'not-a-repo');
  mkdirSync(notRepo);
  await assert.rejects(() => G.assertPlainConfig(notRepo, { env }), (e) => e instanceof G.GitError);
});

// git разбирает extensions.worktreeConfig как bool: любое ненулевое число (2, -1) означает «включено»
for (const value of ['2', '-1', 'yes', 'on']) {
  test(`assertPlainConfig: extensions.worktreeConfig = ${value} — config.worktree тоже проверяется`, needGit, async () => {
    const repo = await repoWithWorktree(`multi-wt-bool-${value.replace('-', 'm')}-repo`);
    await git(repo, 'config', '--local', 'extensions.worktreeConfig', 'true');
    await git(repo, 'config', '--worktree', 'core.sshCommand', 'secret-worktree-command');
    await git(repo, 'config', '--local', 'extensions.worktreeConfig', value);
    await assert.rejects(
      () => G.assertPlainConfig(repo, { env }),
      (e) => e instanceof G.GitConfigError && e.keys.includes('core.sshcommand') && !e.message.includes('secret-worktree-command'),
    );
  });
}

test('assertPlainConfig: extensions.worktreeConfig = 0 — config.worktree не читается', needGit, async () => {
  const repo = await repoWithWorktree('multi-wt-off-repo');
  await git(repo, 'config', '--local', 'extensions.worktreeConfig', 'false');
  await G.assertPlainConfig(repo, { env });
});

test('parseGitBool: разбор значений как у git', () => {
  for (const v of ['true', 'TRUE', 'yes', 'on', '1', '2', '-1', '+3', '0x10', '010', '1k']) assert.equal(G.parseGitBool(v), true, v);
  for (const v of ['false', 'No', 'off', '0', '', '  ', '-0', '0x0', '00', '0k']) assert.equal(G.parseGitBool(v), false, v);
  assert.equal(G.parseGitBool('', true), true, 'ключ без значения — истина');
  for (const v of ['abc', '1.5', '08', '0x', 'tru']) assert.equal(G.parseGitBool(v), null, v);
});

test('assertPlainConfig: без расширения worktreeConfig — один процесс git, с расширением — два (#26)', needGit, async () => {
  // wrap.env вызывается на каждый запуск git: так считаем процессы, не меняя команду
  const counting = () => {
    const counter = { n: 0 };
    return { counter, wrap: { command: G.gitCommand(), args: [], env: (e) => { counter.n += 1; return e; } } };
  };
  const plain = await repoWithWorktree('multi-wt-count-repo');
  const one = counting();
  await G.assertPlainConfig(plain, { env, wrap: one.wrap });
  assert.equal(one.counter.n, 1);
  await git(plain, 'config', '--local', 'extensions.worktreeConfig', 'true');
  await git(plain, 'config', '--worktree', 'sparse.expectFilesOutsideOfPatterns', 'true'); // чтобы config.worktree существовал
  const two = counting();
  await G.assertPlainConfig(plain, { env, wrap: two.wrap });
  assert.equal(two.counter.n, 2);
});

test('assertPlainConfig: значение extensions.worktreeConfig, которое git не понимает, — небезопасный конфиг, а не сырая ошибка git (#26)', needGit, async () => {
  const repo = await repoWithWorktree('multi-wt-invalid-repo');
  await git(repo, 'config', '--local', 'extensions.worktreeConfig', 'abc');
  await assert.rejects(
    () => G.assertPlainConfig(repo, { env }),
    (e) => e instanceof G.GitConfigError && e.keys.includes('extensions.worktreeconfig'),
  );
});
