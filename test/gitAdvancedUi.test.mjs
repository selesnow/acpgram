// Расширенные возможности /git: меню, выборочный коммит и цепочки кнопок на настоящем репозитории.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const mrCalls = [];
const apiHeaders = { get: (name) => (String(name).toLowerCase() === 'x-oauth-scopes' ? 'repo, workflow' : null) };
globalThis.fetch = async (url) => {
  const u = String(url);
  if (new URL(u).hostname === 'api.github.com') {
    mrCalls.push(u);
    if (/\/pulls\?/.test(u)) {
      return {
        ok: true,
        status: 200,
        headers: apiHeaders,
        json: async () => [{
          number: 7,
          title: 'UI merge request',
          state: 'open',
          user: { login: 'adv-dev' },
          head: { ref: 'feature', sha: 'abc123' },
          base: { ref: 'main' },
          html_url: 'https://github.com/acme/app/pull/7',
        }],
      };
    }
    if (/\/pulls\/7$/.test(u)) {
      return { ok: true, status: 200, headers: apiHeaders, json: async () => ({ number: 7, state: 'open', merged: false, head: { sha: 'abc123' } }) };
    }
    if (/\/commits\/abc123\/status$/.test(u)) {
      return { ok: true, status: 200, headers: apiHeaders, json: async () => ({ state: 'success' }) };
    }
    return { ok: true, status: 200, headers: apiHeaders, json: async () => ({}) };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
};

const ctx = await import('../src/ctx.mjs');
const G = await import('../src/git.mjs');
const S = await import('../src/state.mjs');
const { onAdvancedCallback, onAdvancedInput, ADV_ACTIONS, ADV_INPUTS } = await import('../src/gitAdvancedUi.mjs');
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
const buttons = (view) => view?.markup?.inline_keyboard?.flat() ?? [];

// Повторяет путь onGitInput: ожидание ввода снимается до обработки, ответы бота собираются в sent.
const submit = async (text) => {
  const wait = st.pendingInput;
  st.pendingInput = null;
  const sent = [];
  const handled = await onAdvancedInput(st, text, {
    wait,
    lang: 'ru',
    project,
    now: Date.now(),
    send: async (payload) => { sent.push(payload); return payload; },
    view: async () => ({ text: 'экран', markup: { inline_keyboard: [] } }),
  });
  return { handled, sent, view: sent.at(-1) };
};

const branchKey = async (name) => {
  let list = await press('adv', 'b');
  for (let page = 0; ; page++) {
    const key = buttons(list.view)
      .find((b) => b.callback_data?.startsWith('gt:advb:c:') && b.text.includes(name))?.callback_data;
    if (key) return key.slice('gt:advb:c:'.length);
    if (!cbs(list.view).includes(`gt:advb:p:${page + 1}`)) break;
    list = await press('advb', 'p', String(page + 1));
  }
  assert.fail(`в списке должна быть ветка ${name}`);
};

const remoteKey = async (name) => {
  const list = await press('adv', 'r');
  const key = buttons(list.view)
    .find((b) => b.callback_data?.startsWith('gt:advr:o:') && b.text.startsWith(name))?.callback_data;
  assert.ok(key, `в списке должен быть remote ${name}`);
  return key.slice('gt:advr:o:'.length);
};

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
    'gitBranchNew', 'gitBranchRename', 'gitCommitMessage', 'gitRemoteName', 'gitRemoteUrl',
    'gitStashBranch', 'gitStashMessage', 'gitTagName', 'gitTagMessage',
    'gitSubmoduleUrl', 'gitSubmodulePath', 'gitLfsPattern',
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

test('gt:advm:m коммитит выбранный файл с сообщением из ввода', needGit, async () => {
  writeFileSync(join(project, 'ui-commit.txt'), 'ui commit\n');
  const list = await press('adv', 'c');
  const fileCb = cbs(list.view).find((data) => data.startsWith('gt:advm:x:'));
  assert.ok(fileCb, 'должен быть файл для выбора');
  await press('advm', 'x', fileCb.slice('gt:advm:x:'.length));
  await press('advm', 'm');
  assert.equal(st.pendingInput.kind, 'gitCommitMessage');
  const result = await submit('Сообщение из UI\nвторая строка');
  assert.equal(result.handled, true);
  assert.equal((await git(project, 'log', '-1', '--format=%s')).trim(), 'Сообщение из UI');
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
  const uiDir = new URL('../src/git/advanced/ui/', import.meta.url);
  const files = readdirSync(uiDir, { recursive: true }).filter((name) => String(name).endsWith('.mjs'));
  const source = files.map((name) => readFileSync(new URL(name, uiDir), 'utf8')).join('\n');
  assert.ok(files.length > 0);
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
  assert.ok(cbs(list.view).some((data) => data.startsWith('gt:advs:p:')));
  assert.ok(cbs(list.view).some((data) => data.startsWith('gt:advs:s:')));
  assert.ok(cbs(list.view).some((data) => data.startsWith('gt:advs:b:')));
  const dropCb = cbs(list.view).find((data) => data.startsWith('gt:advs:d:'));
  assert.ok(dropCb);
  const ask = await press('advs', 'd', dropCb.slice('gt:advs:d:'.length));
  assert.ok(cbs(ask.view).includes('gt:advs:D:0'));
  const done = await press('advs', 'D', '0');
  assert.match(done.view.text, /удалён|dropped/i);
  assert.equal((await git(project, 'stash', 'list')).trim(), '');
});

test('gt:advs:p и gt:advs:P:0 применяют и удаляют stash', needGit, async () => {
  writeFileSync(join(project, 'pop-me.txt'), 'pop\n');
  await git(project, 'stash', 'push', '-u', '-m', 'pop test');
  const list = await press('adv', 's');
  const popCb = cbs(list.view).find((data) => data.startsWith('gt:advs:p:'));
  assert.ok(popCb);
  const ask = await press('advs', 'p', popCb.slice('gt:advs:p:'.length));
  assert.ok(cbs(ask.view).includes('gt:advs:P:0'));
  const done = await press('advs', 'P', '0');
  assert.match(done.view.text, /применён и удалён|applied and deleted/i);
  assert.equal(readFileSync(join(project, 'pop-me.txt'), 'utf8').replace(/\r\n/g, '\n'), 'pop\n');
  assert.equal((await git(project, 'stash', 'list')).trim(), '');
  await git(project, 'clean', '-fd');
});

test('gt:advt показывает кнопку лёгкого тега', needGit, async () => {
  const list = await press('adv', 't');
  assert.ok(cbs(list.view).includes('gt:advt:l'));
});

test('gt:advt:n создаёт аннотированный тег из имени и сообщения', needGit, async () => {
  await press('adv', 't');
  await press('advt', 'n');
  assert.equal(st.pendingInput.kind, 'gitTagName');
  const bad = await submit('плохое имя');
  assert.equal(bad.handled, true);
  assert.match(bad.view.text, /тег|tag/i);
  assert.equal(st.pendingInput.kind, 'gitTagName', 'после плохого имени ожидание остаётся');

  const named = await submit('ui-tag');
  assert.equal(named.handled, true);
  assert.equal(st.pendingInput.kind, 'gitTagMessage');
  assert.equal(st.pendingInput.tag, 'ui-tag');
  const done = await submit('Сообщение тега UI');
  assert.equal(done.handled, true);
  assert.match(done.view.text, /ui-tag/);
  assert.match((await git(project, 'tag', '-n1', '-l', 'ui-tag')).trim(), /Сообщение тега UI/);
});

test('gt:advt:d и gt:advt:D:0 удаляют тег после подтверждения', needGit, async () => {
  await git(project, 'tag', 'v0.0.1-test');
  const list = await press('adv', 't');
  const row = list.view.markup.inline_keyboard.find((r) => r.some((b) => b.text?.includes('v0.0.1-test')));
  const delCb = row?.find((b) => b.callback_data?.startsWith('gt:advt:d:'))?.callback_data;
  assert.ok(delCb);
  const ask = await press('advt', 'd', delCb.slice('gt:advt:d:'.length));
  assert.ok(cbs(ask.view).includes('gt:advt:D:0'));
  const done = await press('advt', 'D', '0');
  assert.match(done.view.text, /удалён|deleted/i);
  assert.equal((await git(project, 'tag', '-l', 'v0.0.1-test')).trim(), '');
});

test('gt:adv:mc открывает фильтр закрытых MR, а не экран коммита', needGit, async () => {
  const closed = await press('adv', 'mc');
  assert.match(closed.view.text, /Запросы на слияние|Merge requests/i);
  assert.doesNotMatch(closed.view.text, /Выбрано файлов/);
  assert.ok(cbs(closed.view).includes('gt:adv:mc'));
  assert.ok(cbs(closed.view).includes('gt:adv:mo'));
  assert.ok(cbs(closed.view).includes('gt:adv:ma'));
});

test('gt:adv:mo/mc/ma меняют фильтр MR, а gt:advmr открывает карточку', needGit, async () => {
  mrCalls.length = 0;
  const open = await press('adv', 'mo');
  assert.ok(mrCalls.some((u) => /\/pulls\?/.test(u) && u.includes('state=open')), 'открытые: state=open');
  assert.ok(cbs(open.view).includes('gt:adv:mo'));
  const cardCb = cbs(open.view).find((data) => data.startsWith('gt:advmr:'));
  assert.ok(cardCb, 'в списке должен быть MR');
  const card = await press('advmr', cardCb.slice('gt:advmr:'.length));
  assert.match(card.view.text, /#?7/);
  assert.match(card.view.text, /open|success/i);

  const closed = await press('adv', 'mc');
  assert.ok(mrCalls.some((u) => /\/pulls\?/.test(u) && u.includes('state=closed')), 'закрытые: state=closed');
  assert.match(closed.view.text, /Запросы на слияние|Merge requests/i);

  const all = await press('adv', 'ma');
  assert.ok(mrCalls.some((u) => /\/pulls\?/.test(u) && u.includes('state=all')), 'все: state=all');
  assert.match(all.view.text, /Запросы на слияние|Merge requests/i);
});

test('gt:advhd: большой diff идёт rich-сообщением и обрезается под RICH_LIMIT', needGit, async () => {
  writeFileSync(join(project, 'big.txt'), `${'x'.repeat(80)}\n`.repeat(500));
  await git(project, 'add', '--', 'big.txt');
  await git(project, 'commit', '-qm', 'большой файл');
  assert.equal((await git(project, 'log', '-1', '--format=%s')).trim(), 'большой файл');
  const history = await press('adv', 'h');
  const cb = cbs(history.view).find((data) => data.startsWith('gt:advh:'));
  await press('advh', cb.slice('gt:advh:'.length));
  const diff = await press('advhd', '0');
  assert.ok(diff.view.richHtml, 'длинный diff должен уходить rich-сообщением');
  assert.ok(diff.view.richHtml.length > 8000, `rich ${diff.view.richHtml.length}`);
  assert.ok(diff.view.richHtml.length <= 30000, `rich ${diff.view.richHtml.length}`);
  assert.match(diff.view.richHtml, /language-diff/);
  assert.match(diff.view.richHtml, /обрезан|truncated/i);
  assert.equal(typeof diff.view.onRichError, 'function');
});

test('gt:advb: список веток разбит на страницы', needGit, async () => {
  for (let i = 1; i <= 9; i++) await git(project, 'branch', `p${i}`);
  const first = await press('adv', 'b');
  assert.ok(cbs(first.view).includes('gt:advb:p:1'), 'должна быть кнопка следующей страницы');
  const second = await press('advb', 'p', '1');
  assert.ok(cbs(second.view).includes('gt:advb:p:0'), 'должна быть кнопка предыдущей страницы');
});

test('gt:advb:o открывает действия ветки, gt:advb:n — новую ветку', needGit, async () => {
  const list = await press('adv', 'b');
  assert.ok(cbs(list.view).includes('gt:advb:n'));
  const keys = cbs(list.view).filter((cb) => cb.startsWith('gt:advb:o:'));
  assert.ok(keys.length);
  let actions;
  let key;
  for (const cb of keys) {
    key = cb.slice('gt:advb:o:'.length);
    const view = await press('advb', 'o', key);
    if (cbs(view.view).includes(`gt:advb:s:${key}`)) {
      actions = view;
      break;
    }
  }
  assert.ok(actions, 'должна найтись не текущая ветка');
  assert.ok(cbs(actions.view).includes(`gt:advb:m:${key}`));
  assert.ok(cbs(actions.view).includes(`gt:advb:P:${key}`));
  assert.ok(cbs(actions.view).includes(`gt:advb:f:${key}`));
});

test('gt:advb:G/E/D выполняют merge, rebase и удаление ветки', needGit, async () => {
  const base = (await git(project, 'rev-parse', '--abbrev-ref', 'HEAD')).trim();
  await git(project, 'checkout', '-q', '-b', 'ui-merge');
  writeFileSync(join(project, 'ui-merge.txt'), 'merge\n');
  await git(project, 'add', '--', 'ui-merge.txt');
  await git(project, 'commit', '-qm', 'ui merge');
  await git(project, 'checkout', '-q', base);

  let key = await branchKey('ui-merge');
  const mergeAsk = await press('advb', 'g', key);
  assert.ok(cbs(mergeAsk.view).includes('gt:advb:G:0'));
  const merged = await press('advb', 'G', '0');
  assert.match(merged.view.text, /конфликт|слияние|merge/i);
  assert.match(await git(project, 'branch', '--merged', base), /ui-merge/);

  await git(project, 'checkout', '-q', '-b', 'ui-rebase');
  writeFileSync(join(project, 'ui-rebase.txt'), 'rebase\n');
  await git(project, 'add', '--', 'ui-rebase.txt');
  await git(project, 'commit', '-qm', 'ui rebase');
  await git(project, 'checkout', '-q', base);

  key = await branchKey('ui-rebase');
  const rebaseAsk = await press('advb', 'e', key);
  assert.ok(cbs(rebaseAsk.view).includes('gt:advb:E:0'));
  const rebased = await press('advb', 'E', '0');
  assert.match(rebased.view.text, /конфликт|rebase|ребейз|перебаз/i);
  assert.match(await git(project, 'branch', '--contains', 'HEAD'), /ui-rebase/);

  key = await branchKey('ui-merge');
  const delAsk = await press('advb', 'd', key);
  assert.ok(cbs(delAsk.view).includes('gt:advb:D:0'));
  await press('advb', 'D', '0');
  assert.equal((await git(project, 'branch', '--list', 'ui-merge')).trim(), '');

  key = await branchKey('ui-rebase');
  await press('advb', 'd', key);
  await press('advb', 'D', '0');
  assert.equal((await git(project, 'branch', '--list', 'ui-rebase')).trim(), '');
});

test('gt:advt: у тега есть отправка всех и удаление на сервере', needGit, async () => {
  await git(project, 'tag', 'v0.0.2-ui');
  const list = await press('adv', 't');
  assert.ok(cbs(list.view).includes('gt:advt:P'));
  const remoteCb = cbs(list.view).find((cb) => cb.startsWith('gt:advt:e:'));
  assert.ok(remoteCb);
  const ask = await press('advt', 'e', remoteCb.slice('gt:advt:e:'.length));
  assert.ok(cbs(ask.view).includes('gt:advt:E:0'));
});

test('gt:advx: update, sync, add submodule и LFS-кнопки', needGit, async () => {
  const extras = await press('adv', 'x');
  for (const cb of ['gt:advx:u', 'gt:advx:s', 'gt:advx:a']) assert.ok(cbs(extras.view).includes(cb), cb);
  const updated = await press('advx', 'u');
  assert.match(updated.view.text, /обновлены|updated/i);
  const synced = await press('advx', 's');
  assert.match(synced.view.text, /синхронизированы/);
  const add = await press('advx', 'a');
  assert.equal(add.view, undefined);
});

test('gt:advx:a просит HTTPS-адрес субмодуля и не принимает мусор', needGit, async () => {
  await press('adv', 'x');
  await press('advx', 'a');
  assert.equal(st.pendingInput.kind, 'gitSubmoduleUrl');
  const bad = await submit('ftp://example.com/sub.git');
  assert.equal(st.pendingInput.kind, 'gitSubmoduleUrl');
  assert.match(bad.view.text, /HTTPS/);
  st.pendingInput = null;
});

test('gt:advb:C показывает diff выбранных веток', needGit, async () => {
  await git(project, 'branch', 'compare-left');
  await git(project, 'branch', 'compare-right');
  const list = await press('adv', 'b');
  const branchCbs = cbs(list.view).filter((cb) => cb.startsWith('gt:advb:c:'));
  assert.ok(branchCbs.length >= 2);
  await press('advb', 'c', branchCbs[0].slice('gt:advb:c:'.length));
  const picked = await press('advb', 'c', branchCbs[1].slice('gt:advb:c:'.length));
  assert.ok(cbs(picked.view).includes('gt:advb:C'));
  const compare = await press('advb', 'C');
  assert.ok(cbs(compare.view).includes('gt:advb:Y'));
  const diff = await press('advb', 'Y');
  assert.match(diff.view.text, /Diff/);
});

test('gt:advr: у remote есть действия, fetch и удаление', needGit, async () => {
  const list = await press('adv', 'r');
  assert.ok(cbs(list.view).includes('gt:advr:n'));
  const actionCb = cbs(list.view).find((cb) => cb.startsWith('gt:advr:o:'));
  assert.ok(actionCb);
  const actions = await press('advr', 'o', actionCb.slice('gt:advr:o:'.length));
  for (const action of ['u', 'p', 'm', 'f', 'd']) assert.ok(cbs(actions.view).some((cb) => cb.startsWith(`gt:advr:${action}:`)), action);
});

test('gt:advr:n/u/p/f/d проводят remote через ввод и действия', needGit, async () => {
  const fetchUrl = 'https://example.com/mirror.git';
  const pushUrl = 'https://example.com/mirror-push.git';
  await press('adv', 'r');
  await press('advr', 'n');
  assert.equal(st.pendingInput.kind, 'gitRemoteName');
  await submit('mirror');
  assert.equal(st.pendingInput.kind, 'gitRemoteUrl');
  assert.equal(st.pendingInput.action, 'add');
  const added = await submit(fetchUrl);
  assert.match(added.view.text, /mirror/);
  assert.equal((await git(project, 'remote', 'get-url', 'mirror')).trim(), fetchUrl);

  let key = await remoteKey('mirror');
  const actions = await press('advr', 'o', key);
  for (const action of ['u', 'p', 'm', 'f', 'd']) assert.ok(cbs(actions.view).some((cb) => cb.startsWith(`gt:advr:${action}:`)), action);

  await press('advr', 'u', key);
  assert.equal(st.pendingInput.kind, 'gitRemoteUrl');
  assert.equal(st.pendingInput.action, 'set');
  await submit(pushUrl);
  assert.equal((await git(project, 'remote', 'get-url', 'mirror')).trim(), pushUrl);

  key = await remoteKey('mirror');
  await press('advr', 'p', key);
  assert.equal(st.pendingInput.action, 'push');
  await submit(fetchUrl);
  assert.equal((await git(project, 'remote', 'get-url', '--push', 'mirror')).trim(), fetchUrl);

  key = await remoteKey('origin');
  const fetched = await press('advr', 'f', key);
  assert.match(fetched.view.text, /origin/);

  key = await remoteKey('mirror');
  const delAsk = await press('advr', 'd', key);
  assert.ok(cbs(delAsk.view).includes('gt:advr:D:0'));
  await press('advr', 'D', '0');
  assert.doesNotMatch(await git(project, 'remote'), /mirror/);
});

test('gt:advm:u коммитит больше 300 файлов (без лимита changedFiles)', needGit, async () => {
  for (let i = 0; i < 305; i++) writeFileSync(join(project, `many-${i}.txt`), `${i}\n`);
  await press('advm', 'u');
  const names = (await git(project, 'show', '--name-only', '--format=', 'HEAD')).split(/\r?\n/).filter(Boolean);
  assert.ok(names.length >= 305, `в коммите ${names.length} файлов`);
});

test('gt:advhu отменяет последний коммит и оставляет изменения', needGit, async () => {
  writeFileSync(join(project, 'undo-me.txt'), 'undo\n');
  await git(project, 'add', '--', 'undo-me.txt');
  await git(project, 'commit', '-qm', 'undo me');
  const prev = (await git(project, 'rev-parse', 'HEAD~1')).trim();
  const history = await press('adv', 'h');
  const cb = cbs(history.view).find((data) => data.startsWith('gt:advh:'));
  await press('advh', cb.slice('gt:advh:'.length));
  const item = await press('advh', cb.slice('gt:advh:'.length));
  assert.ok(cbs(item.view).includes('gt:advhu:0'), 'у HEAD должна быть кнопка отмены');
  const ask = await press('advhu', '0');
  assert.ok(cbs(ask.view).includes('gt:advhU:s'));
  assert.ok(cbs(ask.view).includes('gt:advhU:m'));
  const done = await press('advhU', 'm');
  assert.match(done.view.text, /отменён|undone/i);
  assert.equal((await git(project, 'rev-parse', 'HEAD')).trim(), prev);
  assert.match(await git(project, 'status', '--porcelain'), /undo-me\.txt/);
});
