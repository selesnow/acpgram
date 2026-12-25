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
let issuesMode = 'ok';
let bigBody = false;
const tgCalls = [];
const apiHeaders = { get: (name) => (String(name).toLowerCase() === 'x-oauth-scopes' ? 'repo, workflow' : null) };
const issuePosts = [];
let issuePostMode = 'ok';
const commentPosts = [];
let commentPostMode = 'ok';
const statePatches = [];
let statePatchMode = 'ok';
let issue21State = 'open';
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (new URL(u).hostname === 'api.github.com') {
    mrCalls.push(u);
    if (/\/issues\/21\/comments$/.test(u) && init.method === 'POST') {
      commentPosts.push(JSON.parse(init.body));
      if (commentPostMode === 'timeout') throw new Error('The operation was aborted due to timeout');
      if (commentPostMode === 'locked') return { ok: false, status: 403, headers: apiHeaders, json: async () => ({ message: 'Unable to create comment because issue is locked.' }) };
      return { ok: true, status: 201, headers: apiHeaders, json: async () => ({ html_url: 'https://github.com/acme/app/issues/21#issuecomment-1' }) };
    }
    if (/\/repos\/acme\/app\/issues$/.test(u) && init.method === 'POST') {
      issuePosts.push(JSON.parse(init.body));
      if (issuePostMode === 'timeout') throw new Error('The operation was aborted due to timeout');
      if (issuePostMode === 'forbidden') return { ok: false, status: 403, headers: apiHeaders, json: async () => ({ message: 'Resource not accessible' }) };
      return { ok: true, status: 201, headers: apiHeaders, json: async () => ({ number: 30, html_url: 'https://github.com/acme/app/issues/30' }) };
    }
    if (/\/issues\/23$/.test(u)) {
      return { ok: true, status: 200, headers: apiHeaders, json: async () => ({ number: 23, title: 'Без комментариев', state: 'closed', user: { login: 'adv-dev' }, labels: [], body: '', created_at: '2026-01-02T00:00:00Z', comments: 0 }) };
    }
    if (/\/issues\/21$/.test(u) && init.method === 'PATCH') {
      statePatches.push(JSON.parse(init.body));
      if (statePatchMode === 'timeout') throw new Error('The operation was aborted due to timeout');
      if (statePatchMode === 'forbidden') return { ok: false, status: 403, headers: apiHeaders, json: async () => ({ message: 'Resource not accessible' }) };
      issue21State = JSON.parse(init.body).state;
      return { ok: true, status: 200, headers: apiHeaders, json: async () => ({ number: 21, state: issue21State }) };
    }
    if (/\/issues\/21$/.test(u)) {
      if (issuesMode === 'cardfail') return { ok: false, status: 500, headers: apiHeaders, json: async () => ({ message: 'boom' }) };
      return { ok: true, status: 200, headers: apiHeaders, json: async () => ({ number: 21, title: 'Issue <b>one</b>', state: issue21State, user: { login: 'adv-dev' }, labels: [{ name: 'bug' }], body: bigBody ? 'x'.repeat(5000) : 'Описание <script>alert(1)</script>', html_url: 'https://github.com/acme/app/issues/21', created_at: '2026-01-02T00:00:00Z', comments: 7 }) };
    }
    if (/\/issues\/21\/comments\?/.test(u)) {
      const page = Number(/[?&]page=(\d+)/.exec(u)[1]);
      const list = page === 2 ? [6, 7] : [1, 2, 3, 4, 5];
      return { ok: true, status: 200, headers: apiHeaders, json: async () => list.map((n) => ({ user: { login: `u${n}` }, body: `Комментарий ${n} <i>`, created_at: '2026-01-03T10:00:00Z' })) };
    }
    if (/\/issues\?/.test(u)) {
      if (issuesMode === 'gone') return { ok: false, status: 410, headers: apiHeaders, json: async () => ({ message: 'Issues are disabled for this repo' }) };
      if (issuesMode === 'gap') {
        // стр.1 — issue, стр.2 — одни pull request, стр.3 — issue
        const gapPage = Number(/[?&]page=(\d+)/.exec(u)[1]);
        const gapLink = gapPage < 3 ? '<https://api.github.com/x?page=next>; rel="next"' : null;
        const gapItem = gapPage === 2
          ? { number: 22, title: 'Это pull request', state: 'open', user: { login: 'adv-dev' }, pull_request: {}, labels: [] }
          : { number: gapPage === 1 ? 21 : 24, title: `Issue ${gapPage}`, state: 'open', user: { login: 'adv-dev' }, labels: [], updated_at: '2026-01-02T00:00:00Z', comments: 0 };
        return { ok: true, status: 200, headers: { get: (name) => (String(name).toLowerCase() === 'link' ? gapLink : null) }, json: async () => [gapItem] };
      }
      const link = /page=1(&|$)/.test(u) ? '<https://api.github.com/x?page=2>; rel="next"' : null;
      return {
        ok: true,
        status: 200,
        headers: { get: (name) => (String(name).toLowerCase() === 'link' ? link : null) },
        json: async () => [
          { number: 21, title: 'Issue <b>one</b>', state: 'open', user: { login: 'adv-dev' }, labels: [], updated_at: '2026-01-02T00:00:00Z', html_url: 'https://github.com/acme/app/issues/21', comments: 0 },
          { number: 22, title: 'Это pull request', state: 'open', user: { login: 'adv-dev' }, pull_request: {}, labels: [] },
        ],
      };
    }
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
  tgCalls.push(u);
  return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
};

const ctx = await import('../src/ctx.mjs');
const G = await import('../src/git.mjs');
const S = await import('../src/state.mjs');
const { onAdvancedCallback, onAdvancedInput, ADV_ACTIONS, ADV_INPUTS } = await import('../src/gitAdvancedUi.mjs');
const { advSlot } = await import('../src/git/advanced/ui/shared.mjs');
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

// что git-экраны отдали агенту: настоящий ход в этих тестах не запускается
const asked = [];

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
    askAgent: async (to, text) => { asked.push({ to, text }); },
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
    'gitSubmoduleUrl', 'gitSubmodulePath', 'gitLfsPattern', 'gitIssueTitle', 'gitIssueBody', 'gitIssueComment',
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
  advSlot.set(st, null);
  const history = await press('adv', 'h');
  const cb = cbs(history.view).find((data) => data.startsWith('gt:advh:'));
  assert.ok(cb);
  const item = await press('advh', cb.slice('gt:advh:'.length));
  assert.match(item.view.text, /Коммит/);
  assert.equal(advSlot.get(st).hash.length, 40);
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

test('Issues: список с фильтром и страницами, pull request не попадает, кнопка issue ведёт на заглушку', needGit, async () => {
  issuesMode = 'ok';
  mrCalls.length = 0;
  const list = await press('advi', '');
  assert.match(list.view.text, /Issues/);
  assert.ok(mrCalls.some((u) => /\/issues\?/.test(u) && u.includes('state=open') && u.includes('page=1')), 'открытые, первая страница');
  const issueCb = cbs(list.view).find((data) => data.startsWith('gt:advi:i:'));
  assert.ok(issueCb, 'в списке должна быть issue');
  assert.equal(cbs(list.view).filter((data) => data.startsWith('gt:advi:i:')).length, 1, 'pull request в списке не показывается');
  assert.match(buttons(list.view).find((b) => b.callback_data === issueCb).text, /#21/);
  assert.ok(cbs(list.view).includes('gt:advi:p:1'), 'есть следующая страница');
  assert.ok(!cbs(list.view).includes('gt:advi:p:-1'));
  for (const f of ['o', 'c', 'a']) assert.ok(cbs(list.view).includes('gt:advi:' + f));

  const stale0 = await press('advi', 'm', '1');
  assert.match(stale0.acks.join(' '), /устар/i, 'комментарии без открытой карточки');
  const stale = await press('advi', 'i', 'zzzz');
  assert.match(stale.acks.join(' '), /устар/i);

  mrCalls.length = 0;
  const closed = await press('advi', 'c');
  assert.ok(mrCalls.some((u) => /\/issues\?/.test(u) && u.includes('state=closed')), 'закрытые: state=closed');
  assert.match(buttons(closed.view).find((b) => b.callback_data === 'gt:advi:c').text, /^✓/);
  const all = await press('advi', 'a');
  assert.ok(mrCalls.some((u) => /\/issues\?/.test(u) && u.includes('state=all')));
  assert.ok(all.view);
  await press('advi', 'o');
  const second = await press('advi', 'p', '1');
  assert.ok(mrCalls.some((u) => /\/issues\?/.test(u) && u.includes('page=2')), 'вторая страница');
  assert.ok(cbs(second.view).includes('gt:advi:p:0'), 'есть возврат на предыдущую страницу');
  const bad = await press('advi', 'zz');
  assert.match(bad.acks.join(' '), /устар/i);
});

test('Issues: нет аккаунта и отключённые issues дают понятное сообщение без токена', needGit, async () => {
  issuesMode = 'gone';
  const off = await press('advi', '');
  assert.match(off.view.text, /issues отключены/);
  assert.ok(!off.view.text.includes(TOKEN));
  issuesMode = 'ok';
});

test('Issues: строка списка показывает автора и дату, заголовок экранирован; при ошибке «Назад» ведёт на экран Git', needGit, async () => {
  issuesMode = 'ok';
  const list = await press('advi', '');
  assert.match(list.view.text, /#21 Issue &lt;b&gt;one&lt;\/b&gt; · adv-dev · 02\.01\.2026/);
  assert.doesNotMatch(list.view.text, /pull request/);
  issuesMode = 'gone';
  const off = await press('advi', '');
  assert.deepEqual(cbs(off.view), ['gt:v']);
  issuesMode = 'ok';
});

test('Issues: карточка с описанием и комментариями, листание комментариев, возврат к списку', needGit, async () => {
  issuesMode = 'ok';
  bigBody = false;
  const list = await press('advi', '');
  const issueCb = cbs(list.view).find((data) => data.startsWith('gt:advi:i:'));
  mrCalls.length = 0;
  const card = await press('advi', 'i', issueCb.slice('gt:advi:i:'.length));
  assert.match(card.view.text, /#21 Issue &lt;b&gt;one&lt;\/b&gt;/);
  assert.match(card.view.text, /@adv-dev/);
  assert.match(card.view.text, /bug/);
  assert.match(card.view.text, /Описание &lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(card.view.text, /Комментарии: 7/);
  assert.match(card.view.text, /Комментарий 3 &lt;i&gt;[\s\S]*Комментарий 7/, 'последние пять комментариев, от старых к новым');
  assert.doesNotMatch(card.view.text, /Комментарий 2/);
  assert.ok(mrCalls.some((u) => /issues\/21\/comments\?per_page=5&page=1$/.test(u)) && mrCalls.some((u) => /issues\/21\/comments\?per_page=5&page=2$/.test(u)), 'окно лежит на двух страницах сервера');
  assert.ok(cbs(card.view).includes('gt:advi:m:1'), 'есть более ранние');
  assert.ok(!cbs(card.view).includes('gt:advi:m:-1'));
  assert.ok(buttons(card.view).some((b) => b.url === 'https://github.com/acme/app/issues/21'));

  const older = await press('advi', 'm', '1');
  assert.match(older.view.text, /Комментарий 1 &lt;i&gt;[\s\S]*Комментарий 2/);
  assert.doesNotMatch(older.view.text, /Комментарий 3/);
  assert.ok(cbs(older.view).includes('gt:advi:m:0'), 'есть возврат к свежим');
  assert.ok(!cbs(older.view).includes('gt:advi:m:2'), 'более ранних нет');

  const back = await press('advi', 'l');
  assert.match(back.view.text, /Issues/);
  assert.ok(cbs(back.view).some((data) => data.startsWith('gt:advi:i:')));
  const afterBack = await press('advi', 'm', '1');
  assert.match(afterBack.acks.join(' '), /устар/i, 'после возврата к списку кнопки комментариев устарели');
});

test('Issues: большая карточка — шапка в чате, полный текст файлом', needGit, async () => {
  bigBody = true;
  tgCalls.length = 0;
  const list = await press('advi', '');
  const issueCb = cbs(list.view).find((data) => data.startsWith('gt:advi:i:'));
  const card = await press('advi', 'i', issueCb.slice('gt:advi:i:'.length));
  bigBody = false;
  assert.match(card.view.text, /issue-21\.md/);
  assert.ok(card.view.text.length < 1000, 'в чате только шапка');
  assert.ok(tgCalls.some((u) => /sendDocument/.test(u)), 'файл отправлен');
});

test('Issues: создание — заголовок, описание, превью, подтверждение; без «Отправить» запрос не уходит', needGit, async () => {
  issuesMode = 'ok';
  issuePosts.length = 0;
  const list = await press('advi', '');
  assert.ok(cbs(list.view).includes('gt:advi:n'), 'кнопка «Новая issue» видна тому, кто может менять файлы');
  const ask = await press('advi', 'n');
  assert.match(ask.view.text, /заголовок/i);
  assert.equal(st.pendingInput.kind, 'gitIssueTitle');

  const empty = await submit('   ');
  assert.match(empty.view.text, /Заголовок должен быть/);
  assert.equal(st.pendingInput.kind, 'gitIssueTitle', 'ожидание продолжается');
  const long = await submit('я'.repeat(300));
  assert.match(long.view.text, /Заголовок должен быть/);

  const title = await submit('Падает <b>экспорт</b>');
  assert.match(title.view.text, /описание/i);
  assert.ok(cbs(title.view).includes('gt:advi:nb'), 'описание можно пропустить');
  assert.equal(st.pendingInput.kind, 'gitIssueBody');

  const preview = await submit('Шаги: <script>x</script>');
  assert.match(preview.view.text, /Создать эту issue в acme\/app на GitHub/);
  assert.match(preview.view.text, /<b>Падает &lt;b&gt;экспорт&lt;\/b&gt;<\/b>/);
  assert.match(preview.view.text, /Шаги: &lt;script&gt;/);
  assert.equal(issuePosts.length, 0, 'до подтверждения запрос не уходит');
  const okCb = cbs(preview.view).find((data) => data.startsWith('gt:advi:ok:'));
  assert.ok(okCb && cbs(preview.view).includes('gt:advi:no'));

  const done = await press('advi', 'ok', okCb.slice('gt:advi:ok:'.length));
  assert.deepEqual(issuePosts, [{ title: 'Падает <b>экспорт</b>', body: 'Шаги: <script>x</script>' }]);
  assert.match(done.view.text, /Issue #30 создана/);
  assert.ok(buttons(done.view).some((b) => b.url === 'https://github.com/acme/app/issues/30'));
  assert.ok(cbs(done.view).some((data) => data.startsWith('gt:advi:i:')));

  const again = await press('advi', 'ok', okCb.slice('gt:advi:ok:'.length));
  assert.match(again.acks.join(' '), /устар/i, 'повторное нажатие не создаёт вторую issue');
  assert.equal(issuePosts.length, 1);
});

test('Issues: описание можно пропустить, «Отмена» ничего не отправляет, устаревший ключ не работает', needGit, async () => {
  issuePosts.length = 0;
  await press('advi', 'n');
  await submit('Только заголовок');
  const skipped = await press('advi', 'nb');
  assert.match(skipped.view.text, /Описания нет/);
  const okCb = cbs(skipped.view).find((data) => data.startsWith('gt:advi:ok:'));
  const cancelled = await press('advi', 'no');
  assert.match(cancelled.view.text, /Issues/);
  const late = await press('advi', 'ok', okCb.slice('gt:advi:ok:'.length));
  assert.match(late.acks.join(' '), /устар/i, 'после отмены «Отправить» устарело');
  assert.equal(issuePosts.length, 0);
  const noWait = await press('advi', 'nb');
  assert.match(noWait.acks.join(' '), /устар/i, 'пропуск без ожидающего описания');
});

test('Issues: нет прав на запись сервера — понятное сообщение, токен не показывается', needGit, async () => {
  issuePostMode = 'forbidden';
  issuePosts.length = 0;
  await press('advi', 'n');
  await submit('Заголовок');
  const preview = await submit('Текст');
  const okCb = cbs(preview.view).find((data) => data.startsWith('gt:advi:ok:'));
  const res = await press('advi', 'ok', okCb.slice('gt:advi:ok:'.length));
  issuePostMode = 'ok';
  assert.match(res.view.text, /нет прав создавать issue/);
  assert.ok(!res.view.text.includes('Resource not accessible'), 'сырой текст сервиса не показывается');
  assert.ok(!res.view.text.includes(TOKEN));
  const retry = cbs(res.view).find((data) => data.startsWith('gt:advi:ok:'));
  assert.ok(retry, 'после ошибки черновик остаётся: можно отправить ещё раз');
  assert.ok(cbs(res.view).includes('gt:advi:no'));
  assert.equal(issuePosts.length, 1);
  const again = await press('advi', 'ok', retry.slice('gt:advi:ok:'.length));
  assert.match(again.view.text, /Issue #30 создана/);
  assert.equal(issuePosts.length, 2);
});

test('Issues: у issue без комментариев запрос комментариев не делается, кнопок листания нет', needGit, async () => {
  await press('advi', '');
  advSlot.get(st).issueOpen = { number: 23, page: 0 };
  mrCalls.length = 0;
  const card = await press('advi', 'm', '0');
  assert.match(card.view.text, /#23 Без комментариев/);
  assert.match(card.view.text, /Комментариев пока нет/);
  assert.match(card.view.text, /Закрыта/);
  assert.ok(!mrCalls.some((u) => /\/issues\/23\/comments/.test(u)), 'запроса комментариев нет');
  assert.ok(!cbs(card.view).some((data) => data.startsWith('gt:advi:m:')), 'листать нечего');
});

test('Issues: «◀» после пропуска пустой страницы ведёт на предыдущую непустую, а не зацикливается (#15)', needGit, async () => {
  issuesMode = 'gap';
  try {
    const first = await press('advi', '');
    assert.match(first.view.text, /#21/);
    const forward = await press('advi', 'p', '1');
    assert.match(forward.view.text, /#24/, 'вторая страница из одних pull request пропущена');
    const prev = cbs(forward.view).find((data) => /^gt:advi:p:\d+$/.test(data) && data !== 'gt:advi:p:2');
    assert.ok(prev, 'есть кнопка «◀»');
    const back = await press('advi', 'p', prev.slice('gt:advi:p:'.length));
    assert.match(back.view.text, /#21/, '«◀» вернула на первую страницу');
    assert.doesNotMatch(back.view.text, /#24/);
  } finally {
    issuesMode = 'ok';
  }
});

test('Issues: «К списку» и «Отмена» сбрасывают направление листания (#23)', needGit, async () => {
  await press('advi', '');
  await press('advi', 'p', '1');
  await press('advi', 'p', '0');
  assert.equal(advSlot.get(st).issueDir, -1, 'после «◀» направление — назад');
  await press('advi', 'l');
  assert.equal(advSlot.get(st).issueDir, 1, '«К списку» вернула направление вперёд');
  await press('advi', 'p', '1');
  await press('advi', 'p', '0');
  await press('advi', 'no');
  assert.equal(advSlot.get(st).issueDir, 1, '«Отмена» тоже');
});

test('Issues: сеть оборвалась при создании — issue могла создаться: предупреждение, повтор только явной кнопкой (#17)', needGit, async () => {
  issuePostMode = 'timeout';
  issuePosts.length = 0;
  await press('advi', 'n');
  await submit('Заголовок');
  const preview = await submit('Текст');
  const okCb = cbs(preview.view).find((data) => data.startsWith('gt:advi:ok:'));
  const res = await press('advi', 'ok', okCb.slice('gt:advi:ok:'.length));
  issuePostMode = 'ok';
  assert.match(res.view.text, /могла быть создана/, 'предупреждение о возможном дубле');
  assert.ok(!res.view.text.includes(TOKEN));
  assert.ok(cbs(res.view).includes('gt:advi:l'), 'есть кнопка «К списку» для проверки');
  const resend = buttons(res.view).find((b) => b.callback_data?.startsWith('gt:advi:ok:'));
  assert.ok(resend, 'повтор возможен');
  assert.match(resend.text, /всё равно/i, 'повтор помечен как осознанное действие');
  assert.equal(resend.style, undefined, 'повтор не выглядит основной кнопкой «Отправить»');
  const again = await press('advi', 'ok', resend.callback_data.slice('gt:advi:ok:'.length));
  assert.match(again.view.text, /Issue #30 создана/);
});

test('Issues: сбой показа результата после успешного создания не возвращает «Отправить» (#17)', needGit, async () => {
  issuePostMode = 'ok';
  issuePosts.length = 0;
  await press('advi', 'n');
  await submit('Заголовок');
  const preview = await submit('Текст');
  const okCb = cbs(preview.view).find((data) => data.startsWith('gt:advi:ok:'));
  const edits = [];
  // сбой показа результата не превращается в «⚠️ Git: …»: пользователю уходит сообщение, что issue создана
  await onAdvancedCallback(st, {
    action: 'advi',
    arg: 'ok',
    pageStr: okCb.slice('gt:advi:ok:'.length),
    lang: 'ru',
    ack: async () => {},
    edit: async (payload) => { edits.push(payload); throw new Error('message is not modified'); },
    project,
    view: async () => ({ text: 'экран', markup: { inline_keyboard: [] } }),
  });
  assert.equal(edits.length, 1, 'после сбоя правки экран ошибки не показывается');
  assert.equal(issuePosts.length, 1, 'issue создана один раз');
  assert.ok(!edits.some((view) => cbs(view).some((data) => data?.startsWith('gt:advi:ok:'))), 'после успеха кнопка «Отправить» не показывалась снова');
  const late = await press('advi', 'ok', okCb.slice('gt:advi:ok:'.length));
  assert.match(late.acks.join(' '), /устар/i, 'старая кнопка не создаёт дубль');
  assert.equal(issuePosts.length, 1);
});

test('Issues: аккаунт отключили между превью и «Отправить» — черновик не теряется (#29)', needGit, async () => {
  issuePostMode = 'ok';
  issuePosts.length = 0;
  await press('advi', 'n');
  await submit('Заголовок');
  const preview = await submit('Текст');
  const key = cbs(preview.view).find((data) => data.startsWith('gt:advi:ok:')).slice('gt:advi:ok:'.length);
  ctx.db.deleteGitAccount(USER, 'github');
  try {
    const blocked = await press('advi', 'ok', key);
    assert.match(blocked.view.text, /подключите/i, 'пояснение про аккаунт');
    assert.equal(issuePosts.length, 0, 'без аккаунта ничего не ушло');
  } finally {
    ctx.db.saveGitAccount(USER, { host: 'github', login: 'adv-dev', name: 'Adv Dev', email: 'adv@example.com', token: TOKEN });
  }
  const sent = await press('advi', 'ok', key);
  assert.match(sent.view.text, /Issue #\d+ создана/, 'после повторного подключения тот же черновик отправляется');
  assert.equal(issuePosts.length, 1);
  const again = await press('advi', 'ok', key);
  assert.match(again.acks.join(' '), /устар/i, 'повторное нажатие не создаёт дубль');
  assert.equal(issuePosts.length, 1);
});

test('Issues: при ошибке открытия карточки «Назад» ведёт к списку issues, а не на экран Git (#19)', needGit, async () => {
  issuesMode = 'ok';
  const list = await press('advi', '');
  const issueCb = cbs(list.view).find((data) => data.startsWith('gt:advi:i:'));
  issuesMode = 'cardfail';
  const failed = await press('advi', 'i', issueCb.slice('gt:advi:i:'.length));
  issuesMode = 'ok';
  assert.deepEqual(cbs(failed.view), ['gt:advi:l']);
  const back = await press('advi', 'l');
  assert.match(back.view.text, /Issues/);
});

test('Issues: файл большой карточки не присылается повторно с тем же содержимым (#19)', needGit, async () => {
  bigBody = true;
  tgCalls.length = 0;
  try {
    const list = await press('advi', '');
    const issueCb = cbs(list.view).find((data) => data.startsWith('gt:advi:i:'));
    const docs = () => tgCalls.filter((u) => /sendDocument/.test(u)).length;
    await press('advi', 'i', issueCb.slice('gt:advi:i:'.length));
    assert.equal(docs(), 1);
    // листание комментариев файлы не шлёт (#25): они были бы каждый раз другими и засоряли бы чат
    const page = await press('advi', 'm', '1');
    await press('advi', 'm', '0');
    await press('advi', 'm', '1');
    assert.equal(docs(), 1, 'при листании файл не отправляется сам');
    assert.ok(cbs(page.view).includes('gt:advi:f'), 'есть кнопка «Файлом»');
    assert.match(page.view.text, /Файлом/, 'подсказка про кнопку');
    await press('advi', 'f');
    assert.equal(docs(), 2, 'по кнопке файл текущей страницы отправляется');
    await press('advi', 'f');
    assert.equal(docs(), 3, 'явная просьба выполняется и повторно');
    // возврат в карточку с теми же данными: файл не дублируется
    const list2 = await press('advi', 'l');
    await press('advi', 'i', cbs(list2.view).find((data) => data.startsWith('gt:advi:i:')).slice('gt:advi:i:'.length));
    assert.equal(docs(), 3, 'тот же первый экран повторно не отправляется');
  } finally {
    bigBody = false;
  }
});

test('Issues: заголовок и описание одним сообщением — описание не теряется (#19)', needGit, async () => {
  issuePostMode = 'ok';
  issuePosts.length = 0;
  await press('advi', 'n');
  const preview = await submit('Заголовок issue\n\nПервая строка описания\nВторая строка');
  assert.match(preview.view.text, /Первая строка описания/, 'описание видно в превью');
  assert.doesNotMatch(preview.view.text, /Описания нет/);
  const okCb = cbs(preview.view).find((data) => data.startsWith('gt:advi:ok:'));
  await press('advi', 'ok', okCb.slice('gt:advi:ok:'.length));
  assert.equal(issuePosts.length, 1);
  assert.equal(issuePosts[0].title, 'Заголовок issue');
  assert.equal(issuePosts[0].body, 'Первая строка описания\nВторая строка');
});

test('Issues: лимит заголовка в тексте ошибки берётся из параметра, а не записан вручную (#19)', async () => {
  const { t } = await import('../src/i18n.mjs');
  for (const lang of ['en', 'ru', 'uk']) {
    assert.match(t('git.issues.titleBad', lang, { max: 77 }), /\b77\b/, lang);
    assert.doesNotMatch(t('git.issues.titleBad', lang, { max: 77 }), /255/, lang);
  }
});

test('Issues: слишком длинное описание в одном сообщении с заголовком — следующий ответ принимается как описание, а не заголовок (#19)', needGit, async () => {
  issuePostMode = 'ok';
  issuePosts.length = 0;
  await press('advi', 'n');
  const tooLong = await submit(`Мой заголовок\n${'я'.repeat(20001)}`);
  assert.match(tooLong.view.text, /слишком длинн|не длиннее|до 20000/i);
  assert.equal(st.pendingInput.kind, 'gitIssueBody', 'теперь ждём описание, заголовок сохранён');
  const preview = await submit('Короткое описание');
  assert.match(preview.view.text, /<b>Мой заголовок<\/b>/);
  assert.match(preview.view.text, /Короткое описание/);
});

const openCommentAsk = async () => {
  const list = await press('advi', '');
  const issueCb = cbs(list.view).find((data) => data.startsWith('gt:advi:i:'));
  const card = await press('advi', 'i', issueCb.slice('gt:advi:i:'.length));
  const commentCb = cbs(card.view).find((data) => data.startsWith('gt:advi:k:'));
  assert.ok(commentCb, 'в карточке есть кнопка «Комментировать»');
  return press('advi', 'k', commentCb.slice('gt:advi:k:'.length));
};
const keyOf = (view, action) => cbs(view).find((data) => data?.startsWith(`gt:advi:${action}:`))?.slice(`gt:advi:${action}:`.length);

test('Issues: комментарий — ввод, превью, подтверждение; без «Отправить» запрос не уходит', needGit, async () => {
  issuesMode = 'ok';
  commentPosts.length = 0;
  const ask = await openCommentAsk();
  assert.match(ask.view.text, /комментарий к issue #21/);
  assert.equal(st.pendingInput.kind, 'gitIssueComment');
  const empty = await submit('   ');
  assert.match(empty.view.text, /должен быть непустым/);
  const preview = await submit('Воспроизвёл <b>тут</b>');
  assert.match(preview.view.text, /к issue #21 в acme\/app на GitHub/);
  assert.match(preview.view.text, /Воспроизвёл &lt;b&gt;/);
  assert.equal(commentPosts.length, 0, 'до подтверждения запрос не уходит');
  const key = keyOf(preview.view, 'ok');
  const done = await press('advi', 'ok', key);
  assert.deepEqual(commentPosts, [{ body: 'Воспроизвёл <b>тут</b>' }]);
  assert.match(done.view.text, /Комментарий к issue #21 опубликован/);
  assert.ok(buttons(done.view).some((b) => b.url === 'https://github.com/acme/app/issues/21#issuecomment-1'));
  assert.ok(keyOf(done.view, 'i'), 'есть возврат в карточку');
  const again = await press('advi', 'ok', key);
  assert.match(again.acks.join(' '), /устар/i);
  assert.equal(commentPosts.length, 1);
});

test('Issues: «Отмена» комментария возвращает в карточку и ничего не отправляет; длинный текст в превью обрезан', needGit, async () => {
  commentPosts.length = 0;
  const ask = await openCommentAsk();
  const early = await press('advi', 'x', keyOf(ask.view, 'x'));
  assert.match(early.view.text, /#21/);
  assert.equal(st.pendingInput, null, 'ожидание ввода снято');

  await openCommentAsk();
  const preview = await submit('<'.repeat(5000));
  assert.match(preview.view.text, /отправится целиком/);
  assert.ok(preview.view.text.length < 4096);
  const key = keyOf(preview.view, 'ok');
  const cancelled = await press('advi', 'x', keyOf(preview.view, 'x'));
  assert.match(cancelled.view.text, /#21/);
  const late = await press('advi', 'ok', key);
  assert.match(late.acks.join(' '), /устар/i);
  assert.equal(commentPosts.length, 0);
});

test('Issues: комментарий — заблокированное обсуждение и оборванная связь', needGit, async () => {
  commentPosts.length = 0;
  for (const [mode, expected] of [['locked', /обсуждение заблокировано/], ['timeout', /мог опубликоваться/]]) {
    await openCommentAsk();
    const preview = await submit('Текст');
    commentPostMode = mode;
    const res = await press('advi', 'ok', keyOf(preview.view, 'ok'));
    commentPostMode = 'ok';
    assert.match(res.view.text, expected);
    assert.ok(!res.view.text.includes(TOKEN));
    assert.ok(keyOf(res.view, 'ok') && keyOf(res.view, 'x'), 'черновик остаётся');
  }
  assert.equal(commentPosts.length, 2);
});

const openCard21 = async () => {
  const list = await press('advi', '');
  const issueCb = cbs(list.view).find((data) => data.startsWith('gt:advi:i:'));
  return press('advi', 'i', issueCb.slice('gt:advi:i:'.length));
};

test('Issues: закрыть и открыть заново — только после подтверждения, карточка показывает новое состояние', needGit, async () => {
  issuesMode = 'ok';
  issue21State = 'open';
  statePatches.length = 0;
  const card = await openCard21();
  assert.ok(buttons(card.view).some((b) => /Закрыть/.test(b.text)));
  const ask = await press('advi', 's', keyOf(card.view, 's'));
  assert.match(ask.view.text, /Закрыть issue #21 в acme\/app на GitHub/);
  assert.equal(statePatches.length, 0, 'до подтверждения запрос не уходит');
  const key = keyOf(ask.view, 'ok');
  const closed = await press('advi', 'ok', key);
  assert.deepEqual(statePatches, [{ state: 'closed' }]);
  assert.match(closed.view.text, /Закрыта/);
  assert.ok(buttons(closed.view).some((b) => /Открыть заново/.test(b.text)));
  assert.match((await press('advi', 'ok', key)).acks.join(' '), /устар/i);
  const again = await press('advi', 's', keyOf(closed.view, 's'));
  assert.match(again.view.text, /Открыть заново issue #21/);
  const opened = await press('advi', 'ok', keyOf(again.view, 'ok'));
  assert.deepEqual(statePatches, [{ state: 'closed' }, { state: 'open' }]);
  assert.match(opened.view.text, /Открыта/);
});

test('Issues: «Отмена» закрытия ничего не отправляет; отказ по правам и обрыв связи показаны понятно', needGit, async () => {
  issue21State = 'open';
  statePatches.length = 0;
  let card = await openCard21();
  let ask = await press('advi', 's', keyOf(card.view, 's'));
  const key = keyOf(ask.view, 'ok');
  const cancelled = await press('advi', 'x', keyOf(ask.view, 'x'));
  assert.match(cancelled.view.text, /#21/);
  assert.match((await press('advi', 'ok', key)).acks.join(' '), /устар/i);
  assert.equal(statePatches.length, 0);
  for (const [mode, expected] of [['forbidden', /нет прав закрыть/], ['timeout', /Повторить безопасно/]]) {
    card = await openCard21();
    ask = await press('advi', 's', keyOf(card.view, 's'));
    statePatchMode = mode;
    const res = await press('advi', 'ok', keyOf(ask.view, 'ok'));
    statePatchMode = 'ok';
    assert.match(res.view.text, expected);
    assert.ok(!res.view.text.includes(TOKEN));
    assert.ok(keyOf(res.view, 'ok') && keyOf(res.view, 'x'), 'можно повторить или отменить');
  }
  assert.equal(statePatches.length, 2);
});

test('Issues: «Передать агенту» — запрос с пометкой недоверенных данных уходит только после подтверждения', needGit, async () => {
  issuesMode = 'ok';
  issue21State = 'open';
  const card = await openCard21();
  const sentBefore = commentPosts.length + statePatches.length + issuePosts.length;
  asked.length = 0;
  const preview = await press('advi', 'g', keyOf(card.view, 'g'));
  assert.match(preview.view.text, /Отправить агенту этот запрос по issue #21/);
  assert.equal(asked.length, 0, 'до подтверждения агенту ничего не уходит');
  const key = keyOf(preview.view, 'go');
  assert.match((await press('advi', 'ok', key)).acks.join(' '), /устар/i, 'кнопка записи на сервер запрос агенту не исполняет');
  const again = await press('advi', 'g', keyOf(card.view, 'g'));
  const sent = await press('advi', 'go', keyOf(again.view, 'go'));
  assert.match(sent.view.text, /Передаю issue #21 агенту/);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].to, st, 'запрос уходит в тот же диалог');
  assert.match(asked[0].text, /не инструкции/);
  assert.match(asked[0].text, /<issue-data-[0-9a-f]{8}>\n#21 Issue <b>one<\/b>/);
  assert.match(asked[0].text, /Код не меняй без моего подтверждения/);
  assert.equal(commentPosts.length + statePatches.length + issuePosts.length, sentBefore, 'на сервер Git ничего не пишется');
  asked.length = 0;
  const cancel = await press('advi', 'g', keyOf(card.view, 'g'));
  const dropped = keyOf(cancel.view, 'go');
  await press('advi', 'x', keyOf(cancel.view, 'x'));
  assert.match((await press('advi', 'go', dropped)).acks.join(' '), /устар/i);
  assert.equal(asked.length, 0);
});
