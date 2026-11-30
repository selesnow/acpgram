import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const hasGit = spawnSync('git', ['--version']).status === 0;
const needGit = { skip: hasGit ? false : 'git не установлен' };
const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-gitadv-')));
process.env.ACPGRAM_HOME = home;
mkdirSync(join(home, 'projects'), { recursive: true });
process.env.PROJECTS_ROOT = join(home, 'projects');
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
delete process.env.AGENT_SANDBOX;
delete process.env.GIT_COMMAND;
delete process.env.GIT_CONFIG_COUNT;
for (const key of Object.keys(process.env)) {
  if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(key)) delete process.env[key];
}

const G = await import('../src/git.mjs');
const A = await import('../src/gitAdvanced.mjs');
const env = G.gitEnv({ identity: { name: 'Adv Test', email: 'adv@example.com' } });
const trim = (text) => String(text ?? '').trim();
const git = (cwd, ...args) => G.runGit(args, { cwd, env });
const reject = async (promise, check = (e) => e instanceof G.GitError) => assert.rejects(promise, check);

async function freshRepo(name) {
  const dir = join(home, name);
  mkdirSync(dir, { recursive: true });
  await git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), 'base\n');
  await git(dir, 'add', '--', 'README.md');
  await git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

after(() => {
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    void 0;
  }
});

test('commitSelection: только выбранные файлы, секреты пропущены', needGit, async () => {
  const repo = await freshRepo('selection');
  writeFileSync(join(repo, '.env.production'), 'SECRET=old\n');
  await git(repo, 'add', '--', '.env.production');
  await git(repo, 'commit', '-q', '-m', 'tracked secret');
  writeFileSync(join(repo, 'app.js'), 'console.log(1)\n');
  writeFileSync(join(repo, '.env'), 'SECRET=new\n');
  writeFileSync(join(repo, '.env.production'), 'SECRET=new\n');
  writeFileSync(join(repo, 'other.txt'), 'other\n');
  await git(repo, 'add', '--', 'other.txt');
  const result = await A.commitSelection(repo, ['app.js', '.env', '.env.production'], 'выборка', { env });
  assert.equal(result.committed, true);
  assert.match(result.hash, /^[0-9a-f]{40}$/);
  assert.deepEqual(result.skipped, ['.env']);
  assert.deepEqual(result.tracked, ['.env.production']);
  assert.equal(result.ignoreWarning, false);
  assert.deepEqual(trim(await git(repo, 'show', '--name-only', '--format=', 'HEAD')).split('\n').sort(), ['app.js']);
  assert.equal(existsSync(join(repo, '.gitignore')), false);
  for (const bad of [[], ['a', 1], ['../a.txt'], ['/a.txt'], ['C:\\a.txt'], ['\\\\srv\\share\\a'], ['a\0b']]) {
    await reject(A.commitSelection(repo, bad, 'msg', { env }));
  }
  await reject(A.commitSelection(repo, ['app.js'], '', { env }));
});

test('commitHistory, commitShow, amendCommit, revertCommit, cherryPickCommit', needGit, async () => {
  const empty = join(home, 'empty-history');
  mkdirSync(empty, { recursive: true });
  await git(empty, 'init', '-q', '-b', 'main');
  assert.deepEqual(await A.commitHistory(empty, { env }), []);
  const repo = await freshRepo('history');
  writeFileSync(join(repo, 'one.txt'), 'one\n');
  await git(repo, 'add', '--', 'one.txt');
  await git(repo, 'commit', '-q', '-m', 'первый');
  writeFileSync(join(repo, 'two.txt'), 'two\n');
  await git(repo, 'add', '--', 'two.txt');
  await git(repo, 'commit', '-q', '-m', 'второй');
  const second = trim(await git(repo, 'rev-parse', 'HEAD'));
  const history = await A.commitHistory(repo, { env }, { limit: 2, range: 'HEAD' });
  assert.equal(history.length, 2);
  assert.deepEqual(history.map((c) => c.subject), ['второй', 'первый']);
  assert.equal(history[0].hash, second);
  assert.equal(history[0].author, 'Adv Test');
  assert.equal(history[0].email, 'adv@example.com');
  assert.match(history[0].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(history[0].short, /^[0-9a-f]{7,40}$/);
  assert.match(await A.commitShow(repo, second, { env }), /\+two/);
  await reject(A.commitHistory(repo, { env }, { limit: 0 }));
  await reject(A.commitHistory(repo, { env }, { limit: 201 }));
  await reject(A.commitHistory(repo, { env }, { range: '-x' }));
  await reject(A.commitHistory(repo, { env }, { range: 'a b' }));
  await reject(A.commitShow(repo, 'xyz', { env }));
  const amended = await A.amendCommit(repo, 'исправленный', { env });
  assert.notEqual(amended, second);
  assert.equal(trim(await git(repo, 'log', '-1', '--format=%s')), 'исправленный');
  await reject(A.amendCommit(repo, '', { env }));
  const reverted = await A.revertCommit(repo, amended, { env });
  assert.match(reverted.hash, /^[0-9a-f]{40}$/);
  assert.equal(existsSync(join(repo, 'two.txt')), false);
  const picked = await A.cherryPickCommit(repo, amended, { env });
  assert.match(picked.hash, /^[0-9a-f]{40}$/);
  assert.equal(existsSync(join(repo, 'two.txt')), true);
  await reject(A.revertCommit(repo, '-bad', { env }));
  await reject(A.cherryPickCommit(repo, 'zzzzzzz', { env }));
});

test('stash: сохранение, список, применение и удаление', needGit, async () => {
  const repo = await freshRepo('stash');
  writeFileSync(join(repo, 'README.md'), 'base\nchange\n');
  writeFileSync(join(repo, 'draft.txt'), 'новый\n');
  const saved = await A.stashSave(repo, 'черновик', { env });
  assert.equal(saved.id, 'stash@{0}');
  assert.equal(saved.message, 'черновик');
  assert.equal(readFileSync(join(repo, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'base\n');
  assert.throws(() => readFileSync(join(repo, 'draft.txt'), 'utf8'));
  const list = await A.stashList(repo, { env });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'stash@{0}');
  assert.equal(list[0].message, 'On main: черновик');
  await A.stashApply(repo, 'stash@{0}', { env });
  assert.equal(readFileSync(join(repo, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'base\nchange\n');
  assert.equal(readFileSync(join(repo, 'draft.txt'), 'utf8').replace(/\r\n/g, '\n'), 'новый\n');
  await A.stashDrop(repo, 'stash@{0}', { env });
  assert.deepEqual(await A.stashList(repo, { env }), []);
  await reject(A.stashApply(repo, 'bad', { env }));
  await reject(A.stashSave(repo, ' ', { env }));
});

test('теги: создание, список, удаление и проверка имён', needGit, async () => {
  const repo = await freshRepo('tags');
  assert.equal(await A.tagName('  v1.0.0  ', { cwd: repo, env }), 'v1.0.0');
  assert.equal(await A.tagName('-bad', { cwd: repo, env }), null);
  assert.equal(await A.tagName('x'.repeat(101), { cwd: repo, env }), null);
  assert.equal(await A.tagName('a b', { cwd: repo, env }), null);
  assert.equal(await A.createTag(repo, 'v1.0.0', 'первый релиз', { env }), 'v1.0.0');
  assert.equal(await A.createTag(repo, 'v1.1.0', 'второй релиз', { env }), 'v1.1.0');
  assert.deepEqual((await A.listTags(repo, { env })).sort(), ['v1.0.0', 'v1.1.0']);
  await A.deleteTag(repo, 'v1.0.0', { env });
  assert.deepEqual(await A.listTags(repo, { env }), ['v1.1.0']);
  await reject(A.createTag(repo, '-bad', 'msg', { env }));
  await reject(A.createTag(repo, 'v2.0.0', '', { env }));
  await reject(A.deleteTag(repo, 'bad tag', { env }));
  await reject(A.pushTag(repo, '-bad', { env }));
});

test('ветки: удаление локальной ветки и защита от плохих имён', needGit, async () => {
  const repo = await freshRepo('branches');
  await git(repo, 'branch', 'feature/x');
  assert.match(await A.deleteBranch(repo, 'feature/x', { env }), /Deleted branch/);
  assert.equal(trim(await git(repo, 'branch', '--list', 'feature/x')), '');
  await reject(A.deleteBranch(repo, '-evil', { env }));
  await reject(A.deleteBranch(repo, 'main', { env }));
  await reject(A.deleteRemoteBranch(repo, '-evil', { env }));
});

test('remote: только HTTPS без учётных данных и маскировка адресов', needGit, async () => {
  const repo = await freshRepo('remotes');
  assert.equal(await A.addRemote(repo, 'origin', 'https://example.com/acme/app.git', { env }), '');
  assert.deepEqual(await A.listRemotes(repo, { env }), [{ name: 'origin', url: 'https://example.com/acme/app.git', fetch: true }]);
  await A.setRemoteUrl(repo, 'origin', 'https://example.com/acme/other.git', { env });
  assert.equal((await A.listRemotes(repo, { env }))[0].url, 'https://example.com/acme/other.git');
  await A.removeRemote(repo, 'origin', { env });
  assert.deepEqual(await A.listRemotes(repo, { env }), []);
  for (const name of ['-bad', 'bad/name', 'bad name', 'bad@x']) {
    await reject(A.addRemote(repo, name, 'https://example.com/x.git', { env }));
  }
  for (const url of ['http://example.com/x.git', 'ssh://example.com/x.git', 'git@example.com:x.git', 'https://user:sekret@example.com/x.git', 'https://user@example.com/x.git', '/local/path']) {
    await reject(A.addRemote(repo, 'origin', url, { env }));
  }
  await git(repo, 'remote', 'add', 'leaky', 'https://user:sekret@example.com/x.git');
  await git(repo, 'remote', 'add', 'odd', 'ssh://example.com/y.git');
  const remotes = await A.listRemotes(repo, { env });
  assert.equal(remotes.find((r) => r.name === 'leaky').url, 'https://***@example.com/x.git');
  assert.equal(remotes.find((r) => r.name === 'leaky').fetch, true);
  assert.deepEqual(remotes.find((r) => r.name === 'odd'), { name: 'odd', url: '(non-https)', fetch: false });
  assert.ok(!JSON.stringify(remotes).includes('sekret'));
});

test('compareBranches: расхождение веток и стороны коммитов', needGit, async () => {
  const repo = await freshRepo('compare');
  await git(repo, 'switch', '-q', '-c', 'left');
  writeFileSync(join(repo, 'left.txt'), 'left\n');
  await git(repo, 'add', '--', 'left.txt');
  await git(repo, 'commit', '-q', '-m', 'left-only');
  await git(repo, 'switch', '-q', 'main');
  await git(repo, 'switch', '-q', '-c', 'right');
  writeFileSync(join(repo, 'right.txt'), 'right\n');
  await git(repo, 'add', '--', 'right.txt');
  await git(repo, 'commit', '-q', '-m', 'right-only');
  await git(repo, 'switch', '-q', 'main');
  const result = await A.compareBranches(repo, 'left', 'right', { env });
  assert.equal(result.left, 'left');
  assert.equal(result.right, 'right');
  assert.equal(result.ahead, 1);
  assert.equal(result.behind, 1);
  assert.deepEqual(result.commits.map((c) => [c.subject, c.side]).sort(), [['left-only', 'ahead'], ['right-only', 'behind']]);
  for (const ref of ['-bad', 'bad ref', 'bad\\ref', 'a..b']) {
    await reject(A.compareBranches(repo, ref, 'right', { env }));
  }
});

test('submodule, LFS и настройки безопасности репозитория', needGit, async () => {
  const repo = await freshRepo('extras');
  assert.deepEqual(await A.submoduleStatus(repo, { env }), []);
  assert.deepEqual(await A.repoSecurityInfo(repo, { env }), { signingKey: null, gpgSign: null, sshCommand: null });
  await git(repo, 'config', '--local', 'user.signingkey', 'ABC123');
  await git(repo, 'config', '--local', 'commit.gpgsign', 'true');
  await git(repo, 'config', '--local', 'core.sshCommand', 'ssh -i key');
  assert.deepEqual(await A.repoSecurityInfo(repo, { env }), { signingKey: 'ABC123', gpgSign: 'true', sshCommand: 'ssh -i key' });
  await git(repo, 'config', '--local', '--unset', 'core.sshCommand');
  await git(repo, 'config', '--local', '--unset', 'user.signingkey');
  await git(repo, 'config', '--local', '--unset', 'commit.gpgsign');
  const lfs = await A.lfsStatus(repo, { env });
  assert.equal(typeof lfs.available, 'boolean');
  assert.ok(Array.isArray(lfs.files));
  for (const file of lfs.files) assert.deepEqual(Object.keys(file).sort(), ['file', 'size']);
  const fileEnv = G.configEnv([['protocol.file.allow', 'always']], env);
  const subSource = await freshRepo('sub-source');
  await G.runGit(['submodule', 'add', '-q', subSource.replace(/\\/g, '/'), 'vendor/lib'], { cwd: repo, env: fileEnv });
  await git(repo, 'commit', '-q', '-m', 'submodule');
  const submodules = await A.submoduleStatus(repo, { env });
  assert.equal(submodules.length, 1);
  assert.equal(submodules[0].path, 'vendor/lib');
  assert.match(submodules[0].hash, /^[0-9a-f]{40}$/);
  rmSync(join(repo, 'vendor', 'lib'), { recursive: true, force: true });
  await A.submoduleUpdate(repo, { env: fileEnv });
  assert.equal(existsSync(join(repo, 'vendor', 'lib', 'README.md')), true);
});

test('mergeChanges: грязная папка, конфликт, прерывание и продолжение', needGit, async () => {
  const repo = await freshRepo('merge');
  writeFileSync(join(repo, 'file.txt'), 'base\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'общий файл');
  await git(repo, 'switch', '-q', '-c', 'feature');
  writeFileSync(join(repo, 'file.txt'), 'branch\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'правка ветки');
  await git(repo, 'switch', '-q', 'main');
  writeFileSync(join(repo, 'file.txt'), 'main\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'правка главной');
  writeFileSync(join(repo, 'dirty.txt'), 'x');
  await reject(A.mergeChanges(repo, 'feature', 'merge', { env }), (e) => e instanceof G.GitError && e.i18n?.key === 'err.gitDirty');
  rmSync(join(repo, 'dirty.txt'));
  const conflict = await A.mergeChanges(repo, 'feature', 'merge', { env });
  assert.deepEqual(conflict.conflicts, ['file.txt']);
  assert.match(conflict.status, /UU file.txt/);
  assert.deepEqual(await A.conflictFiles(repo, { env }), ['file.txt']);
  await A.abortMerge(repo, 'merge', { env });
  assert.equal(trim(await git(repo, 'status', '--porcelain')), '');
  await A.mergeChanges(repo, 'feature', 'merge', { env });
  writeFileSync(join(repo, 'file.txt'), 'resolved\n');
  await git(repo, 'add', '--', 'file.txt');
  await A.continueMerge(repo, 'merge', { env });
  assert.equal(trim(await git(repo, 'status', '--porcelain')), '');
  assert.match(trim(await git(repo, 'log', '-1', '--format=%s')), /Merge branch/);
  await reject(A.mergeChanges(repo, 'feature', 'bad', { env }));
  await reject(A.continueMerge(repo, 'bad', { env }));
  await reject(A.abortMerge(repo, 'bad', { env }));
});

test('mergeChanges: чистое слияние без конфликтов сразу завершается коммитом', needGit, async () => {
  const repo = await freshRepo('merge-clean');
  await git(repo, 'switch', '-q', '-c', 'feature-clean');
  writeFileSync(join(repo, 'clean.txt'), 'ok\n');
  await git(repo, 'add', '--', 'clean.txt');
  await git(repo, 'commit', '-q', '-m', 'чистая ветка');
  await git(repo, 'switch', '-q', 'main');
  assert.deepEqual(await A.mergeChanges(repo, 'feature-clean', 'merge', { env }), { conflicts: [], status: '' });
  assert.equal(existsSync(join(repo, 'clean.txt')), true);
  assert.match(trim(await git(repo, 'log', '-1', '--format=%s')), /Merge branch/);
  await A.deleteBranch(repo, 'feature-clean', { env });
});

test('mergeChanges: rebase без конфликтов', needGit, async () => {
  const repo = await freshRepo('rebase');
  await git(repo, 'switch', '-q', '-c', 'basework');
  writeFileSync(join(repo, 'from-branch.txt'), 'b\n');
  await git(repo, 'add', '--', 'from-branch.txt');
  await git(repo, 'commit', '-q', '-m', 'из ветки');
  await git(repo, 'switch', '-q', 'main');
  writeFileSync(join(repo, 'from-main.txt'), 'm\n');
  await git(repo, 'add', '--', 'from-main.txt');
  await git(repo, 'commit', '-q', '-m', 'из главной');
  assert.deepEqual(await A.mergeChanges(repo, 'basework', 'rebase', { env }), { conflicts: [], status: '' });
  assert.equal(existsSync(join(repo, 'from-branch.txt')), true);
});
