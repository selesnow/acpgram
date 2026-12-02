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
const I = await import('../src/gitInspect.mjs');
const env = G.configEnv([['protocol.file.allow', 'always']], G.gitEnv({ identity: { name: 'Adv Test', email: 'adv@example.com' } }));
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

test('stash: diff, pop и ветка из stash', needGit, async () => {
  const repo = await freshRepo('stash-more');
  writeFileSync(join(repo, 'README.md'), 'base\nchange\n');
  const saved = await A.stashSave(repo, 'черновик', { env });
  assert.match(await A.stashDiff(repo, saved.id, { env }), /\+change/);
  assert.deepEqual(await A.stashPop(repo, saved.id, { env }), { id: saved.id, applied: true, dropped: true });
  assert.equal(readFileSync(join(repo, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'base\nchange\n');
  assert.deepEqual(await A.stashList(repo, { env }), []);

  const second = await A.stashSave(repo, 'ветка из stash', { env });
  assert.equal(await A.stashBranch(repo, 'from-stash', second.id, { env }), 'from-stash');
  assert.equal(trim(await git(repo, 'branch', '--show-current')), 'from-stash');
  assert.equal(readFileSync(join(repo, 'README.md'), 'utf8').replace(/\r\n/g, '\n'), 'base\nchange\n');
  assert.deepEqual(await A.stashList(repo, { env }), []);
  await reject(A.stashPop(repo, 'bad', { env }));
  await reject(A.stashBranch(repo, 'bad name', second.id, { env }));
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
  assert.equal(await A.createLightweightTag(repo, 'v1.2.0', { env }), 'v1.2.0');
  assert.equal(trim(await git(repo, 'cat-file', '-t', 'v1.2.0')), 'commit');
  await A.deleteTag(repo, 'v1.0.0', { env });
  assert.deepEqual((await A.listTags(repo, { env })).sort(), ['v1.1.0', 'v1.2.0']);
  await reject(A.createTag(repo, '-bad', 'msg', { env }));
  await reject(A.createLightweightTag(repo, '-bad', { env }));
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

test('ветки: переименование, upstream, отправка и force-with-lease', needGit, async () => {
  const repo = await freshRepo('branch-ops');
  const bare = join(home, 'branch-ops.git').replace(/\\/g, '/');
  await git(home, 'init', '-q', '--bare', bare);
  await git(repo, 'remote', 'add', 'origin', bare);
  await git(repo, 'push', '-q', 'origin', 'main');
  await git(repo, 'fetch', '-q', 'origin');
  assert.equal(await A.setUpstream(repo, 'main', { env }), 'origin/main');
  await git(repo, 'switch', '-q', '-c', 'feature');
  writeFileSync(join(repo, 'feature.txt'), 'feature\n');
  await git(repo, 'add', '--', 'feature.txt');
  await git(repo, 'commit', '-q', '-m', 'feature');
  await A.renameBranch(repo, 'feature', 'feature-2', { env });
  assert.equal(trim(await git(repo, 'branch', '--show-current')), 'feature-2');
  await A.pushBranch(repo, 'feature-2', { env });
  await git(repo, 'fetch', '-q', 'origin');
  assert.match(trim(await git(home, '--git-dir', bare, 'rev-parse', 'refs/heads/feature-2')), /^[0-9a-f]{40}$/);

  writeFileSync(join(repo, 'feature.txt'), 'feature rewritten\n');
  await git(repo, 'add', '--', 'feature.txt');
  await git(repo, 'commit', '-q', '--amend', '-m', 'feature rewritten');
  await reject(A.pushBranch(repo, 'feature-2', { env }));
  await A.pushBranch(repo, 'feature-2', { env }, { force: true });
  assert.equal(trim(await git(home, '--git-dir', bare, 'rev-parse', 'refs/heads/feature-2')), trim(await git(repo, 'rev-parse', 'HEAD')));
  await reject(A.renameBranch(repo, '-bad', 'ok', { env }));
  await reject(A.setUpstream(repo, '-bad', { env }));
});

test('теги: отправка всех и удаление на сервере', needGit, async () => {
  const repo = await freshRepo('tags-remote');
  const bare = join(home, 'tags-remote.git').replace(/\\/g, '/');
  await git(home, 'init', '-q', '--bare', bare);
  await git(repo, 'remote', 'add', 'origin', bare);
  await git(repo, 'push', '-q', 'origin', 'main');
  await git(repo, 'tag', 'v1.0.0');
  await git(repo, 'tag', 'v1.1.0');
  await A.pushAllTags(repo, { env });
  assert.deepEqual(trim(await git(home, '--git-dir', bare, 'tag', '-l')).split(/\r?\n/).sort(), ['v1.0.0', 'v1.1.0']);
  await A.deleteRemoteTag(repo, 'v1.0.0', { env });
  assert.equal(trim(await git(home, '--git-dir', bare, 'tag', '-l')), 'v1.1.0');
  await reject(A.deleteRemoteTag(repo, '-bad', { env }));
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

test('remote: переименование, отдельный push URL и fetch выбранного remote', needGit, async () => {
  const repo = await freshRepo('remote-ops');
  const bare = join(home, 'remote-ops.git').replace(/\\/g, '/');
  await git(home, 'init', '-q', '--bare', bare);
  await git(repo, 'remote', 'add', 'origin', bare);
  await git(repo, 'push', '-q', 'origin', 'main');
  await A.renameRemote(repo, 'origin', 'upstream', { env });
  assert.equal((await A.listRemotes(repo, { env }))[0].name, 'upstream');
  await A.setRemotePushUrl(repo, 'upstream', 'https://example.com/acme/push.git', { env });
  const remote = (await A.listRemotes(repo, { env }))[0];
  assert.equal(remote.url, '(non-https)');
  assert.equal(remote.pushUrl, 'https://example.com/acme/push.git');
  await A.fetchRemote(repo, 'upstream', { env });
  assert.match(trim(await git(repo, 'rev-parse', 'refs/remotes/upstream/main')), /^[0-9a-f]{40}$/);
  await reject(A.fetchRemote(repo, 'missing', { env }));
  await reject(A.renameRemote(repo, 'upstream', '-bad', { env }));
  await reject(A.setRemotePushUrl(repo, 'upstream', 'http://example.com/x.git', { env }));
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
  const diff = await A.compareDiff(repo, 'left', 'right', { env });
  assert.match(diff, /right\.txt/);
  assert.doesNotMatch(diff, /left\.txt/);
  for (const ref of ['-bad', 'bad ref', 'bad\\ref', 'a..b']) {
    await reject(A.compareBranches(repo, ref, 'right', { env }));
    await reject(A.compareDiff(repo, ref, 'right', { env }));
  }
});

test('submodule и LFS: проверка адресов, путей и шаблонов', needGit, async () => {
  const repo = await freshRepo('extras-ops');
  await A.syncSubmodules(repo, { env });
  for (const url of ['http://example.com/a.git', 'git@example.com:a.git', 'https://user:pass@example.com/a.git']) {
    await reject(A.addSubmodule(repo, url, 'libs/a', { env }));
  }
  for (const path of ['../a', '/abs/a', '-bad', 'a/../b', 'a\\b', '.git', 'a/.git/b']) {
    await reject(A.addSubmodule(repo, 'https://example.com/a.git', path, { env }));
  }
  for (const pattern of ['', '  ', '-x', 'a\u0000b', 'a\nb']) await reject(A.lfsTrack(repo, pattern, { env }));
});

test('submodule, LFS и настройки безопасности репозитория', needGit, async () => {
  const repo = await freshRepo('extras');
  assert.deepEqual(await A.submoduleStatus(repo, { env }), []);
  assert.deepEqual(await A.repoSecurityInfo(repo, { env }), { signingKey: null, gpgSign: null, sshCommand: false });
  await git(repo, 'config', '--local', 'user.signingkey', 'ABC123');
  await git(repo, 'config', '--local', 'commit.gpgsign', 'true');
  await git(repo, 'config', '--local', 'core.sshCommand', 'ssh -i key');
  const info = await A.repoSecurityInfo(repo, { env });
  assert.deepEqual(info, { signingKey: 'ABC123', gpgSign: 'true', sshCommand: true });
  assert.ok(!JSON.stringify(info).includes('-i key'), 'текст SSH-команды не раскрывается');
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

test('revert: конфликт, прерывание и продолжение без ручного git add', needGit, async () => {
  const repo = await freshRepo('revert-conflict');
  writeFileSync(join(repo, 'file.txt'), 'base\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'файл base');
  writeFileSync(join(repo, 'file.txt'), 'one\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'файл one');
  const first = trim(await git(repo, 'rev-parse', 'HEAD'));
  writeFileSync(join(repo, 'file.txt'), 'two\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'файл two');

  await reject(A.revertCommit(repo, first, { env }));
  assert.deepEqual(await A.conflictFiles(repo, { env }), ['file.txt']);
  await A.abortHistory(repo, 'revert', { env });
  assert.equal(trim(await git(repo, 'status', '--porcelain')), '');

  await reject(A.revertCommit(repo, first, { env }));
  writeFileSync(join(repo, 'file.txt'), 'resolved\n');
  await A.continueHistory(repo, 'revert', { env });
  assert.equal(trim(await git(repo, 'status', '--porcelain')), '');
  assert.equal(readFileSync(join(repo, 'file.txt'), 'utf8').replace(/\r\n/g, '\n'), 'resolved\n');
  await reject(A.continueHistory(repo, 'bad', { env }));
  await reject(A.abortHistory(repo, 'bad', { env }));
});

test('cherry-pick: конфликт и прерывание', needGit, async () => {
  const repo = await freshRepo('cherry-conflict');
  writeFileSync(join(repo, 'file.txt'), 'base\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'общий файл');
  await git(repo, 'switch', '-q', '-c', 'feature');
  writeFileSync(join(repo, 'file.txt'), 'feature\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'правка ветки');
  const feat = trim(await git(repo, 'rev-parse', 'HEAD'));
  await git(repo, 'switch', '-q', 'main');
  writeFileSync(join(repo, 'file.txt'), 'main\n');
  await git(repo, 'add', '--', 'file.txt');
  await git(repo, 'commit', '-q', '-m', 'правка главной');

  await reject(A.cherryPickCommit(repo, feat, { env }));
  assert.deepEqual(await A.conflictFiles(repo, { env }), ['file.txt']);
  await A.abortHistory(repo, 'cherry-pick', { env });
  assert.equal(trim(await git(repo, 'status', '--porcelain')), '');
});

test('continueMerge сам добавляет разрешённые файлы в индекс', needGit, async () => {
  const repo = await freshRepo('continue-stages');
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
  const conflict = await A.mergeChanges(repo, 'feature', 'merge', { env });
  assert.deepEqual(conflict.conflicts, ['file.txt']);
  writeFileSync(join(repo, 'file.txt'), 'resolved\n');
  await A.continueMerge(repo, 'merge', { env });
  assert.equal(trim(await git(repo, 'status', '--porcelain')), '');
  assert.match(trim(await git(repo, 'log', '-1', '--format=%s')), /Merge branch/);
});

test('markResolved: разрешённые файлы попадают в индекс, конфликтные остаются', needGit, async () => {
  const repo = await freshRepo('mark-resolved');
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
  await A.mergeChanges(repo, 'feature', 'merge', { env });
  writeFileSync(join(repo, 'file.txt'), 'resolved\n');
  const marked = await A.markResolved(repo, { env });
  assert.deepEqual(marked.files, ['file.txt']);
  assert.deepEqual(marked.remaining, []);
  assert.equal(trim(await git(repo, 'diff', '--cached', '--name-only')), 'file.txt');
  await A.abortMerge(repo, 'merge', { env });
});

test('commitSelection не сбрасывает чужие подготовленные файлы', needGit, async () => {
  const repo = await freshRepo('keep-index');
  writeFileSync(join(repo, 'pick.txt'), 'pick\n');
  writeFileSync(join(repo, 'other.txt'), 'other\n');
  await git(repo, 'add', '--', 'other.txt');
  const r = await A.commitSelection(repo, ['pick.txt'], 'только выбранный', { env });
  assert.equal(r.committed, true);
  assert.deepEqual(trim(await git(repo, 'show', '--name-only', '--format=', 'HEAD')).split('\n'), ['pick.txt']);
  assert.equal(trim(await git(repo, 'diff', '--cached', '--name-only')), 'other.txt');
});

test('ошибки валидации несут i18n-ключи', needGit, async () => {
  const repo = await freshRepo('localized');
  await assert.rejects(A.commitSelection(repo, ['pick.txt'], '', { env }), (e) => e.i18n?.key === 'err.gitNeedMessage');
  await assert.rejects(A.commitHistory(repo, { env }, { limit: 0 }), (e) => e.i18n?.key === 'err.gitBadLimit');
  await assert.rejects(A.stashApply(repo, 'bad', { env }), (e) => e.i18n?.key === 'err.gitBadStash');
});

test('read-операции не запускаются с опасным textconv/command в конфиге', needGit, async () => {
  const repo = await freshRepo('read-config');
  const head = trim(await git(repo, 'rev-parse', 'HEAD'));
  await git(repo, 'tag', 'v-read');
  await git(repo, 'branch', 'left');
  writeFileSync(join(repo, 'README.md'), 'changed\n');
  await git(repo, 'stash', 'push', '-q', '-m', 'read stash');
  const saved = (await A.stashList(repo, { env }))[0];
  assert.ok(saved, 'нужен stash для проверки stashList/stashDiff');
  const file = { path: 'README.md', kind: 'modified' };
  const calls = [
    ['commitHistory', () => A.commitHistory(repo, { env })],
    ['commitShow', () => A.commitShow(repo, head, { env })],
    ['listTags', () => A.listTags(repo, { env })],
    ['stashList', () => A.stashList(repo, { env })],
    ['stashDiff', () => A.stashDiff(repo, saved.id, { env })],
    ['compareDiff', () => A.compareDiff(repo, 'main', 'left', { env })],
    ['compareBranches', () => A.compareBranches(repo, 'main', 'left', { env })],
    ['submoduleStatus', () => A.submoduleStatus(repo, { env })],
    ['lfsStatus', () => A.lfsStatus(repo, { env })],
    ['changedFiles', () => I.changedFiles(repo, { env })],
    ['fileDiff', () => I.fileDiff(repo, file, { env })],
    ['commitList', () => I.commitList(repo, 'out', { env })],
    ['listBranches', () => I.listBranches(repo, { env })],
  ];
  const bad = [
    ['diff.evil.textconv', 'secret-textconv'],
    ['diff.evil.command', 'secret-command'],
    ['diff.external', 'secret-external'],
  ];
  for (const [key, value] of bad) {
    await git(repo, 'config', '--local', key, value);
    for (const [name, call] of calls) {
      await assert.rejects(call, (e) => e instanceof G.GitConfigError, `${name}: ${key}`);
    }
    await git(repo, 'config', '--local', '--unset', key);
  }
  assert.ok((await A.commitHistory(repo, { env })).length > 0);
  await git(repo, 'config', '--local', 'core.sshCommand', 'secret-command');
  assert.equal((await A.repoSecurityInfo(repo, { env })).sshCommand, true, 'repoSecurityInfo остаётся диагностическим исключением');
});

test('undoCommit: soft и mixed оставляют изменения, первый коммит не отменяется', needGit, async () => {
  const repo = await freshRepo('undo');
  writeFileSync(join(repo, 'undo.txt'), 'change\n');
  await git(repo, 'add', '--', 'undo.txt');
  await git(repo, 'commit', '-q', '-m', 'второй');
  const soft = await A.undoCommit(repo, 'soft', { env });
  assert.equal(soft.hash, trim(await git(repo, 'rev-parse', 'HEAD')));
  assert.equal(trim(await git(repo, 'log', '-1', '--format=%s')), 'base');
  assert.equal(trim(await git(repo, 'status', '--porcelain')), 'A  undo.txt');

  await git(repo, 'commit', '-q', '-m', 'третий');
  await A.undoCommit(repo, 'mixed', { env });
  assert.equal(trim(await git(repo, 'status', '--porcelain')), '?? undo.txt');

  await reject(A.undoCommit(repo, 'hard', { env }), (e) => e.i18n?.key === 'err.gitBadUndo');
  const single = await freshRepo('undo-root');
  await reject(A.undoCommit(single, 'mixed', { env }), (e) => e.i18n?.key === 'err.gitUndoRoot');
});

test('remote берётся из настроек ветки и pushDefault, а не только origin', needGit, async () => {
  const repo = await freshRepo('remote-choice');
  await git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/app.git');
  await git(repo, 'remote', 'add', 'mirror', 'https://github.com/acme/mirror.git');
  await git(repo, 'branch', 'tmp');
  await git(repo, 'config', 'branch.tmp.remote', 'mirror');
  assert.equal(await A.branchRemote(repo, 'tmp', { env }), 'mirror');
  await git(repo, 'config', '--unset', 'branch.tmp.remote');
  assert.equal(await A.branchRemote(repo, 'tmp', { env }), 'origin');

  await git(repo, 'config', 'remote.pushDefault', 'mirror');
  assert.equal(await A.pushRemote(repo, { env }), 'mirror');
  await git(repo, 'config', '--unset', 'remote.pushDefault');
  assert.equal(await A.pushRemote(repo, { env }), 'origin');
});

test('ветки и операции учитывают выбранный non-origin remote', needGit, async () => {
  const repo = await freshRepo('remote-any');
  const originBare = join(home, 'remote-any-origin.git').replace(/\\/g, '/');
  const mirrorBare = join(home, 'remote-any-mirror.git').replace(/\\/g, '/');
  await git(home, 'init', '-q', '--bare', originBare);
  await git(home, 'init', '-q', '--bare', mirrorBare);
  await git(repo, 'remote', 'add', 'origin', originBare);
  await git(repo, 'remote', 'add', 'mirror', mirrorBare);
  await git(repo, 'branch', 'mirror-only');
  await A.pushBranch(repo, 'mirror-only', { env }, { remote: 'mirror' });
  await A.fetchRemote(repo, 'mirror', { env });

  const remoteBranch = (await I.listBranches(repo, { env })).branches.find((b) => b.name === 'mirror-only' && b.remoteName === 'mirror');
  assert.ok(remoteBranch, 'ветка remote должна быть видна в списке');
  assert.equal(remoteBranch.local, false);
  assert.equal(remoteBranch.remote, true);

  assert.equal(await A.setUpstream(repo, 'mirror-only', { env }, { remote: 'mirror' }), 'mirror/mirror-only');
  assert.equal(trim(await git(repo, 'rev-parse', '--abbrev-ref', 'mirror-only@{u}')), 'mirror/mirror-only');
  await A.deleteRemoteBranch(repo, 'mirror-only', { env }, { remote: 'mirror' });
  assert.equal(trim(await git(home, '--git-dir', mirrorBare, 'branch', '--list', 'mirror-only')), '');

  await git(repo, 'config', 'branch.main.remote', 'mirror');
  await git(repo, 'tag', 'v-mirror');
  await A.pushTag(repo, 'v-mirror', { env });
  assert.equal(trim(await git(home, '--git-dir', mirrorBare, 'tag', '--list', 'v-mirror')), 'v-mirror');
  assert.equal(trim(await git(home, '--git-dir', originBare, 'tag', '--list', 'v-mirror')), '');
  await A.deleteRemoteTag(repo, 'v-mirror', { env });
  assert.equal(trim(await git(home, '--git-dir', mirrorBare, 'tag', '--list', 'v-mirror')), '');
  await git(repo, 'tag', 'v-all');
  await A.pushAllTags(repo, { env });
  assert.equal(trim(await git(home, '--git-dir', mirrorBare, 'tag', '--list', 'v-all')), 'v-all');
  assert.equal(trim(await git(home, '--git-dir', originBare, 'tag', '--list', 'v-all')), '');
});

test('protectedBranches: стандартный список и GIT_PROTECTED_BRANCHES', () => {
  const saved = process.env.GIT_PROTECTED_BRANCHES;
  try {
    delete process.env.GIT_PROTECTED_BRANCHES;
    const defaults = A.protectedBranches();
    for (const name of ['main', 'master', 'develop', 'release', 'HEAD']) assert.ok(defaults.has(name), name);
    process.env.GIT_PROTECTED_BRANCHES = 'prod, staging , ';
    const custom = A.protectedBranches();
    assert.ok(custom.has('prod'));
    assert.ok(custom.has('staging'));
    assert.ok(custom.has('main'));
  } finally {
    if (saved === undefined) delete process.env.GIT_PROTECTED_BRANCHES;
    else process.env.GIT_PROTECTED_BRANCHES = saved;
  }
});
