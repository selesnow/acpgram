// Расширенные возможности /git: меню, выборочный коммит и цепочки кнопок на настоящем репозитории.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const hasGit = spawnSync('git', ['--version']).status === 0;
const needGit = { skip: hasGit ? false : 'git не установлен' };

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-git-adv-')));
const root = join(home, 'projects');
const bare = join(home, 'remote', 'app.git').replace(/\\/g, '/');
const REPO_URL = 'https://github.com/acme/app.git';
const TOKEN = 'ghp_test0123456789secretTOKEN';
mkdirSync(root);
mkdirSync(join(home, 'remote'));
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = root;
process.env.USER_WORKSPACES = '1';
delete process.env.GIT_AGENT_AUTH;
delete process.env.AGENT_SANDBOX;
delete process.env.GIT_COMMAND;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
Object.assign(process.env, {
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: `url.${bare}.insteadOf`,
  GIT_CONFIG_VALUE_0: REPO_URL,
  GIT_CONFIG_KEY_1: 'protocol.file.allow',
  GIT_CONFIG_VALUE_1: 'always',
});

const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) });

const ctx = await import('../src/ctx.mjs');
const G = await import('../src/git.mjs');
const S = await import('../src/state.mjs');
const { onAdvancedCallback, ADV_ACTIONS, ADV_INPUTS } = await import('../src/gitAdvancedUi.mjs');
G.setGitAvailable(hasGit);

const USER = 6101;
const ADMIN = ctx.ADMIN_ID;
ctx.setLang(USER, 'ru');
ctx.db.upsertUser({ user_id: USER, username: 'adv', level: 'normal', added_by: ADMIN });
ctx.db.saveGitAccount(USER, { host: 'github', login: 'adv-dev', name: 'Adv Dev', email: 'adv@example.com', token: TOKEN });
S.topicsSupport.enabled = false;

const env = G.gitEnv({ identity: { name: 'Adv Dev', email: 'adv@example.com' } });
const git = (cwd, ...args) => G.runGit(args, { cwd, env });
const userRoot = S.rootOf(USER);
mkdirSync(userRoot, { recursive: true });

if (hasGit) {
  const bareDir = join(home, 'remote', 'app.git');
  const seed = join(home, 'seed');
  await git(home, 'init', '-q', '--bare', bareDir);
  await git(home, 'init', '-q', 'seed');
  writeFileSync(join(seed, 'README.md'), 'start\n');
  await git(seed, 'add', 'README.md');
  await git(seed, '-c', 'user.name=Adv Dev', '-c', 'user.email=adv@example.com', 'commit', '-qm', 'init');
  await git(seed, 'remote', 'add', 'origin', REPO_URL);
  await git(seed, 'push', '-q', 'origin', 'HEAD');
  await git(userRoot, 'clone', '-q', REPO_URL, 'app');
}
const project = join(userRoot, 'app');
const st = S.getState(USER, USER);
st.project = project;

const press = async (action, arg = '', pageStr = '0') => {
  const edits = [];
  const acks = [];
  await onAdvancedCallback(st, {
    action,
    arg,
    pageStr,
    lang: 'ru',
    ack: async (text) => { if (text) acks.push(text); },
    edit: async (payload) => { edits.push(payload); return payload; },
    project,
    view: async () => ({ text: 'экран', markup: { inline_keyboard: [] } }),
  });
  const view = edits.at(-1);
  for (const row of view?.markup?.inline_keyboard ?? []) {
    assert.ok(Array.isArray(row));
    for (const button of row) {
      assert.equal(typeof button, 'object');
      assert.ok(!Array.isArray(button));
    }
  }
  return { view, edits, acks };
};
const cbs = (view) => view?.markup?.inline_keyboard?.flat().map((b) => b.callback_data) ?? [];

after(() => {
  globalThis.fetch = realFetch;
  ctx.db.close();
  try {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    /* Windows не всегда сразу отпускает папку с репозиторием */
  }
});

test('ADV_ACTIONS и ADV_INPUTS перечисляют новые кнопки и ожидания ввода', () => {
  assert.ok(ADV_ACTIONS.includes('adv'));
  assert.ok(ADV_ACTIONS.includes('advm'));
  assert.ok(ADV_ACTIONS.includes('advmr'));
  assert.deepEqual([...ADV_INPUTS].sort(), [
    'gitCommitMessage', 'gitRemoteName', 'gitRemoteUrl', 'gitStashMessage', 'gitTagName', 'gitTagMessage',
  ].sort());
});

test('gt:adv: показывает меню, а gt:adv:c — выбор файлов без отправки на сервер', needGit, async () => {
  const menu = await press('adv');
  assert.match(menu.view.text, /Дополнительные возможности Git/);
  for (const cb of ['gt:adv:c', 'gt:adv:h', 'gt:adv:s', 'gt:adv:b', 'gt:adv:m', 'gt:adv:t', 'gt:adv:r', 'gt:adv:x']) assert.ok(cbs(menu.view).includes(cb), cb);

  writeFileSync(join(project, 'feature.txt'), 'line 1\nline 2\n');
  const commit = await press('adv', 'c');
  assert.match(commit.view.text, /Выбрано файлов/);
  assert.ok(cbs(commit.view).some((cb) => cb.startsWith('gt:advm:x:')));
  assert.ok(cbs(commit.view).includes('gt:advm:m'));
  assert.ok(cbs(commit.view).includes('gt:advm:u'));
});

test('gt:advm:u создаёт коммит без push', needGit, async () => {
  writeFileSync(join(project, 'commit-all.txt'), 'commit without push\n');
  const result = await press('advm', 'u');
  assert.match(result.view.text, /Коммит создан/);
  const log = await git(project, 'log', '-1', '--pretty=%s');
  assert.match(log, /Изменения из AcpGram|Автоматический коммит|commit|Коммит/);
  assert.equal((await git(project, 'status', '--porcelain')).trim(), '');
});

test('gt:advh открывает коммит без предварительно открытого экрана коммита', needGit, async () => {
  delete st.gitAdv;
  const history = await press('adv', 'h');
  const cb = cbs(history.view).find((data) => data.startsWith('gt:advh:'));
  assert.ok(cb);
  const item = await press('advh', cb.slice('gt:advh:'.length));
  assert.match(item.view.text, /Коммит/);
  assert.equal(st.gitAdv.hash.length, 40);
});

test('backRow не вкладывается массивом в строку кнопок', () => {
  const source = readFileSync(new URL('../src/gitAdvancedUi.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /,[ \t]*backRow\(/);
});

test('gt:advhr показывает подтверждение с валидной клавиатурой', needGit, async () => {
  const history = await press('adv', 'h');
  const cb = cbs(history.view).find((data) => data.startsWith('gt:advh:'));
  assert.ok(cb);
  await press('advh', cb.slice('gt:advh:'.length));
  const ask = await press('advhr', '0');
  assert.ok(cbs(ask.view).includes('gt:advhR:0'));
});

test('gt:advs:d и gt:advs:D:0 удаляют stash после подтверждения', needGit, async () => {
  writeFileSync(join(project, 'drop-me.txt'), 'temp\n');
  await git(project, 'stash', 'push', '-u', '-m', 'drop test');
  const list = await press('adv', 's');
  const dropCb = cbs(list.view).find((data) => data.startsWith('gt:advs:d:'));
  assert.ok(dropCb);
  const ask = await press('advs', 'd', dropCb.slice('gt:advs:d:'.length));
  assert.ok(cbs(ask.view).includes('gt:advs:D:0'));
  const done = await press('advs', 'D', '0');
  assert.match(done.view.text, /удалён|dropped/i);
  assert.equal((await git(project, 'stash', 'list')).trim(), '');
});

test('gt:advt:d и gt:advt:D:0 удаляют тег после подтверждения', needGit, async () => {
  await git(project, 'tag', 'v0.0.1-test');
  const list = await press('adv', 't');
  const delCb = cbs(list.view).find((data) => data.startsWith('gt:advt:d:'));
  assert.ok(delCb);
  const ask = await press('advt', 'd', delCb.slice('gt:advt:d:'.length));
  assert.ok(cbs(ask.view).includes('gt:advt:D:0'));
  const done = await press('advt', 'D', '0');
  assert.match(done.view.text, /удалён|deleted/i);
  assert.equal((await git(project, 'tag', '-l', 'v0.0.1-test')).trim(), '');
});
