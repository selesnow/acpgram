import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const G = await import('../src/gitApi.mjs');
const H = await import('../src/gitHosts.mjs');

const TOKEN = 'test-token-0123456789';
const GH_REMOTE = 'https://github.com/acme/app.git';
const GL_REMOTE = 'https://gitlab.com/acme/app.git';
const hosts = H.gitHosts({});
const github = hosts.find((h) => h.id === 'github');
const gitlab = hosts.find((h) => h.id === 'gitlab');

const realFetch = globalThis.fetch;
const calls = [];
let handler = async () => json([]);

function json(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data, headers: { get: () => null } };
}

globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), headers: init.headers ?? {} });
  return handler(String(url), init);
};

after(() => {
  globalThis.fetch = realFetch;
});

test('listMergeRequests: нормализация состояния и ограничение размера страницы', async () => {
  for (const [input, expected] of [['all', 'all'], ['open', 'opened'], ['opened', 'opened'], ['closed', 'closed'], ['merged', 'closed']]) {
    calls.length = 0;
    handler = async () => json([]);
    await G.listMergeRequests(gitlab, TOKEN, GL_REMOTE, { state: input, limit: 3 });
    assert.match(calls[0].url, new RegExp(`[?&]state=${expected}(&|$)`), input);
    assert.match(calls[0].url, /per_page=3/);
  }
  for (const [input, expected] of [['all', 'all'], ['open', 'open'], ['opened', 'open'], ['closed', 'closed'], ['merged', 'closed']]) {
    calls.length = 0;
    handler = async () => json([]);
    await G.listMergeRequests(github, TOKEN, GH_REMOTE, { state: input, limit: 3 });
    assert.match(calls[0].url, new RegExp(`[?&]state=${expected}(&|$)`), input);
    assert.match(calls[0].url, /per_page=3/);
  }
  for (const [input, expected] of [[0, 1], [-5, 1], [999, 50], [2.8, 2], ['abc', 20]]) {
    calls.length = 0;
    handler = async () => json([]);
    await G.listMergeRequests(github, TOKEN, GH_REMOTE, { limit: input });
    assert.match(calls[0].url, new RegExp(`per_page=${expected}(&|$)`), String(input));
  }
});

test('listMergeRequests GitLab: адрес запроса, авторизация и разбор ответа', async () => {
  calls.length = 0;
  handler = async () => json([{ iid: 7, title: 'Правка', state: 'opened', draft: true, author: { username: 'dev' }, source_branch: 'feature', target_branch: 'main', web_url: 'https://gitlab.com/acme/app/-/merge_requests/7', merged_at: null, head_pipeline: { status: 'success' } }]);
  const rows = await G.listMergeRequests(gitlab, TOKEN, GL_REMOTE);
  assert.equal(calls[0].url, 'https://gitlab.com/api/v4/projects/acme%2Fapp/merge_requests?state=all&per_page=20&order_by=updated_at&sort=desc');
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(rows, [{ number: 7, title: 'Правка', state: 'opened', draft: true, author: 'dev', branch: 'feature', target: 'main', url: 'https://gitlab.com/acme/app/-/merge_requests/7', mergedAt: null, checks: 'success' }]);
});

test('listMergeRequests GitHub: адрес запроса, авторизация и разбор ответа', async () => {
  calls.length = 0;
  handler = async () => json([
    { number: 12, title: 'PR', state: 'closed', draft: false, user: { login: 'dev' }, head: { ref: 'feature' }, base: { ref: 'main' }, html_url: 'https://github.com/acme/app/pull/12', merged_at: '2026-01-02T03:04:05Z' },
    { number: 13, title: 'WIP', state: 'open', draft: true, user: { login: 'other' }, head: { ref: 'wip' }, base: { ref: 'main' }, html_url: 'https://github.com/acme/app/pull/13', merged_at: null },
  ]);
  const rows = await G.listMergeRequests(github, TOKEN, GH_REMOTE, { state: 'merged' });
  assert.equal(calls[0].url, 'https://api.github.com/repos/acme/app/pulls?state=closed&per_page=20&sort=updated&direction=desc');
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.deepEqual(rows, [
    { number: 12, title: 'PR', state: 'merged', draft: false, author: 'dev', branch: 'feature', target: 'main', url: 'https://github.com/acme/app/pull/12', mergedAt: '2026-01-02T03:04:05Z', checks: null },
    { number: 13, title: 'WIP', state: 'open', draft: true, author: 'other', branch: 'wip', target: 'main', url: 'https://github.com/acme/app/pull/13', mergedAt: null, checks: null },
  ]);
});

test('listMergeRequests: не-массив в ответе даёт пустой список', async () => {
  for (const [host, remote] of [[github, GH_REMOTE], [gitlab, GL_REMOTE]]) {
    calls.length = 0;
    handler = async () => json({ message: 'unexpected' });
    assert.deepEqual(await G.listMergeRequests(host, TOKEN, remote), []);
    assert.equal(calls.length, 1);
  }
});

test('mergeRequestStatus GitLab: состояние слияния и проверки', async () => {
  calls.length = 0;
  handler = async () => json({ iid: 7, state: 'merged', head_pipeline: { status: 'failed' } });
  assert.deepEqual(await G.mergeRequestStatus(gitlab, TOKEN, GL_REMOTE, 7), { number: 7, state: 'merged', merged: true, checks: 'failed' });
  assert.equal(calls[0].url, 'https://gitlab.com/api/v4/projects/acme%2Fapp/merge_requests/7');
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
});

test('mergeRequestStatus GitHub: слитый и закрытый без слияния запрос, статус коммита', async () => {
  calls.length = 0;
  handler = (url) => {
    if (url.includes('/pulls/11')) return json({ number: 11, state: 'closed', merged: false, merged_at: '2026-01-02T03:04:05Z', head: { sha: 'sha with space' } });
    if (url.includes('/commits/sha%20with%20space/status')) return json({ state: 'success' });
    throw new Error(`unexpected URL: ${url}`);
  };
  assert.deepEqual(await G.mergeRequestStatus(github, TOKEN, GH_REMOTE, 11), { number: 11, state: 'merged', merged: true, checks: 'success' });
  assert.equal(calls[0].url, 'https://api.github.com/repos/acme/app/pulls/11');
  assert.equal(calls[1].url, 'https://api.github.com/repos/acme/app/commits/sha%20with%20space/status');
  assert.equal(calls[1].headers.authorization, `Bearer ${TOKEN}`);

  calls.length = 0;
  handler = (url) => (url.includes('/pulls/11') ? json({ number: 11, state: 'closed', merged: false, merged_at: null, head: { sha: 'deadbeef' } }) : json({ state: 'failure' }));
  assert.deepEqual(await G.mergeRequestStatus(github, TOKEN, GH_REMOTE, 11), { number: 11, state: 'closed', merged: false, checks: 'failure' });

  calls.length = 0;
  handler = (url) => (url.includes('/pulls/11') ? json({ number: 11, state: 'open', merged: true, merged_at: null, head: { sha: 'deadbeef' } }) : json({ state: 'pending' }));
  assert.deepEqual(await G.mergeRequestStatus(github, TOKEN, GH_REMOTE, 11), { number: 11, state: 'merged', merged: true, checks: 'pending' });
});

test('mergeRequestStatus GitHub: ошибка статуса коммита не ломает результат', async () => {
  calls.length = 0;
  handler = (url) => {
    if (url.includes('/pulls/3')) return json({ number: 3, state: 'open', merged: false, merged_at: null, head: { sha: 'abc123' } });
    return { ok: false, status: 403, json: async () => ({ message: 'forbidden' }), headers: { get: () => null } };
  };
  assert.deepEqual(await G.mergeRequestStatus(github, TOKEN, GH_REMOTE, 3), { number: 3, state: 'open', merged: false, checks: null });
  assert.equal(calls.length, 2);
});

test('mergeRequestStatus: неверный номер отклоняется без запроса', async () => {
  calls.length = 0;
  handler = async () => json({});
  for (const bad of [0, -1, 1.5, NaN, Infinity, '1', null, undefined]) {
    await assert.rejects(G.mergeRequestStatus(github, TOKEN, GH_REMOTE, bad), TypeError);
  }
  assert.equal(calls.length, 0);
});

const withHeaders = (data, headers = {}, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data, headers: { get: (name) => headers[String(name).toLowerCase()] ?? null } });

test('listIssues GitLab: адрес, авторизация, разбор ответа и признак следующей страницы', async () => {
  calls.length = 0;
  handler = async () => withHeaders([{ iid: 5, title: 'Баг', state: 'opened', author: { username: 'dev' }, labels: ['bug'], updated_at: '2026-01-02T03:04:05Z', web_url: 'https://gitlab.com/acme/app/-/issues/5', user_notes_count: 3 }], { 'x-next-page': '3' });
  const res = await G.listIssues(gitlab, TOKEN, GL_REMOTE, { state: 'open', page: 2, perPage: 10 });
  assert.equal(calls[0].url, 'https://gitlab.com/api/v4/projects/acme%2Fapp/issues?state=opened&per_page=10&page=2&order_by=updated_at&sort=desc');
  assert.equal(calls[0].headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(res.hasNext, true);
  assert.deepEqual(res.items, [{ number: 5, title: 'Баг', state: 'open', author: 'dev', labels: ['bug'], updatedAt: '2026-01-02T03:04:05Z', url: 'https://gitlab.com/acme/app/-/issues/5', comments: 3 }]);
});

test('listIssues GitHub: pull request исключён, метки и признак следующей страницы по Link', async () => {
  calls.length = 0;
  handler = async () => withHeaders([
    { number: 8, title: 'Issue', state: 'closed', user: { login: 'dev' }, labels: [{ name: 'bug' }, 'help'], updated_at: '2026-01-02T03:04:05Z', html_url: 'https://github.com/acme/app/issues/8', comments: 2 },
    { number: 9, title: 'PR', state: 'open', user: { login: 'dev' }, pull_request: { url: 'x' }, labels: [] },
  ], { link: '<https://api.github.com/x?page=3>; rel="next"' });
  const res = await G.listIssues(github, TOKEN, GH_REMOTE, { state: 'closed' });
  assert.equal(calls[0].url, 'https://api.github.com/repos/acme/app/issues?state=closed&per_page=10&page=1&sort=updated&direction=desc');
  assert.equal(res.hasNext, true);
  assert.deepEqual(res.items, [{ number: 8, title: 'Issue', state: 'closed', author: 'dev', labels: ['bug', 'help'], updatedAt: '2026-01-02T03:04:05Z', url: 'https://github.com/acme/app/issues/8', comments: 2 }]);
});

test('listIssues: нормализация фильтра, страницы и размера страницы', async () => {
  for (const [state, gl, gh] of [['open', 'opened', 'open'], ['closed', 'closed', 'closed'], ['all', 'all', 'all'], ['что-то', 'opened', 'open'], [undefined, 'opened', 'open']]) {
    calls.length = 0;
    handler = async () => withHeaders([]);
    await G.listIssues(gitlab, TOKEN, GL_REMOTE, { state });
    await G.listIssues(github, TOKEN, GH_REMOTE, { state });
    assert.match(calls[0].url, new RegExp(`state=${gl}&`));
    assert.match(calls[1].url, new RegExp(`state=${gh}&`));
  }
  calls.length = 0;
  handler = async () => withHeaders([]);
  await G.listIssues(github, TOKEN, GH_REMOTE, { page: -3, perPage: 1000 });
  assert.match(calls[0].url, /per_page=50&page=1&/);
  await G.listIssues(github, TOKEN, GH_REMOTE, { page: 'x', perPage: 0 });
  assert.match(calls[1].url, /per_page=1&page=1&/);
});

test('listIssues: без заголовка следующей страницы hasNext=false, не-массив — пустой список', async () => {
  handler = async () => withHeaders([{ number: 1, title: 'a', state: 'open', user: { login: 'u' }, labels: [] }]);
  assert.equal((await G.listIssues(github, TOKEN, GH_REMOTE)).hasNext, false);
  handler = async () => withHeaders({ message: 'unexpected' });
  assert.deepEqual(await G.listIssues(gitlab, TOKEN, GL_REMOTE), { items: [], hasNext: false, hasPrev: false, page: 1 });
});

test('listIssues: отключённые issues — HostError disabled (GitHub 410, GitLab 403 + issues_enabled=false)', async () => {
  handler = async () => withHeaders({ message: 'Issues are disabled for this repo' }, {}, 410);
  await assert.rejects(G.listIssues(github, TOKEN, GH_REMOTE), (e) => e instanceof H.HostError && e.code === 'disabled');
  handler = async (url) => (url.includes('/issues?') ? withHeaders({ message: '403 Forbidden' }, {}, 403) : withHeaders({ issues_enabled: false }));
  await assert.rejects(G.listIssues(gitlab, TOKEN, GL_REMOTE), (e) => e instanceof H.HostError && e.code === 'disabled');
  // issues включены, но токену не хватает прав — остаётся обычная ошибка forbidden
  handler = async (url) => (url.includes('/issues?') ? withHeaders({ message: '403 Forbidden' }, {}, 403) : withHeaders({ issues_enabled: true }));
  await assert.rejects(G.listIssues(gitlab, TOKEN, GL_REMOTE), (e) => e instanceof H.HostError && e.code === 'forbidden');
});

test('listIssues: ошибки доступа и сети не раскрывают токен', async () => {
  handler = async () => withHeaders({ message: 'Bad credentials' }, {}, 401);
  await assert.rejects(G.listIssues(github, TOKEN, GH_REMOTE), (e) => e.code === 'auth' && !e.message.includes(TOKEN));
  handler = async () => { throw new Error('socket hang up'); };
  await assert.rejects(G.listIssues(github, TOKEN, GH_REMOTE), (e) => e.code === 'network' && !e.message.includes(TOKEN));
});

test('listIssues GitHub: страница из одних pull request пропускается, возвращается показанная страница', async () => {
  calls.length = 0;
  const pr = { number: 3, title: 'PR', state: 'open', user: { login: 'u' }, pull_request: {}, labels: [] };
  handler = async (url) => (/page=1&/.test(url)
    ? withHeaders([pr], { link: '<https://api.github.com/x?page=2>; rel="next"' })
    : withHeaders([{ number: 4, title: 'Issue', state: 'open', user: { login: 'u' }, labels: [] }]));
  const res = await G.listIssues(github, TOKEN, GH_REMOTE, { page: 1 });
  assert.equal(res.page, 2);
  assert.deepEqual(res.items.map((i) => i.number), [4]);
  assert.equal(res.hasNext, false);
  assert.equal(calls.length, 2);
  // если одни pull request бесконечно, пропуски ограничены
  calls.length = 0;
  handler = async () => withHeaders([pr], { link: '<https://api.github.com/x>; rel="next"' });
  const stuck = await G.listIssues(github, TOKEN, GH_REMOTE, { page: 1 });
  assert.deepEqual(stuck.items, []);
  assert.equal(calls.length, 4);
});

test('getIssue: GitHub и GitLab приводятся к одной форме', async () => {
  calls.length = 0;
  handler = async () => withHeaders({ number: 8, title: 'T', state: 'closed', user: { login: 'dev' }, labels: [{ name: 'bug' }], body: null, html_url: 'https://github.com/acme/app/issues/8', created_at: 'c', updated_at: 'u', comments: 4 });
  assert.deepEqual(await G.getIssue(github, TOKEN, GH_REMOTE, 8), { number: 8, title: 'T', state: 'closed', author: 'dev', labels: ['bug'], body: '', url: 'https://github.com/acme/app/issues/8', createdAt: 'c', updatedAt: 'u', comments: 4 });
  assert.equal(calls[0].url, 'https://api.github.com/repos/acme/app/issues/8');
  handler = async () => withHeaders({ iid: 5, title: 'Баг', state: 'opened', author: { username: 'dev' }, labels: ['bug'], description: 'Текст', web_url: 'https://gitlab.com/acme/app/-/issues/5', created_at: 'c', updated_at: 'u', user_notes_count: 2 });
  assert.deepEqual(await G.getIssue(gitlab, TOKEN, GL_REMOTE, 5), { number: 5, title: 'Баг', state: 'open', author: 'dev', labels: ['bug'], body: 'Текст', url: 'https://gitlab.com/acme/app/-/issues/5', createdAt: 'c', updatedAt: 'u', comments: 2 });
  assert.equal(calls[1].url, 'https://gitlab.com/api/v4/projects/acme%2Fapp/issues/5');
});

test('getIssue: номер pull request на GitHub — notfound, неверный номер отклоняется без запроса', async () => {
  handler = async () => withHeaders({ number: 9, title: 'PR', pull_request: { url: 'x' } });
  await assert.rejects(G.getIssue(github, TOKEN, GH_REMOTE, 9), (e) => e instanceof H.HostError && e.code === 'notfound');
  calls.length = 0;
  for (const bad of [0, -1, 1.5, '1', null, undefined, NaN]) await assert.rejects(G.getIssue(github, TOKEN, GH_REMOTE, bad), TypeError);
  assert.equal(calls.length, 0);
});

test('listIssueComments GitLab: новые первыми с сервера, служебные записи отброшены, порядок хронологический', async () => {
  calls.length = 0;
  handler = async () => withHeaders([
    { author: { username: 'b' }, body: 'позже', created_at: 'd3', system: false },
    { author: { username: 'bot' }, body: 'changed label', created_at: 'd2', system: true },
    { author: { username: 'a' }, body: 'раньше', created_at: 'd1', system: false },
  ], { 'x-next-page': '2' });
  const res = await G.listIssueComments(gitlab, TOKEN, GL_REMOTE, 5, { page: 0, perPage: 5 });
  assert.equal(calls[0].url, 'https://gitlab.com/api/v4/projects/acme%2Fapp/issues/5/notes?sort=desc&order_by=created_at&per_page=5&page=1');
  assert.deepEqual(res, { items: [{ author: 'a', body: 'раньше', createdAt: 'd1' }, { author: 'b', body: 'позже', createdAt: 'd3' }], hasOlder: true, page: 0 });
  await G.listIssueComments(gitlab, TOKEN, GL_REMOTE, 5, { page: 2, perPage: 5 });
  assert.match(calls[1].url, /page=3$/);
});

test('listIssueComments GitLab: страница из одних служебных записей пропускается, возвращается показанная страница', async () => {
  calls.length = 0;
  const sys = { author: { username: 'bot' }, body: 'changed label', created_at: 'd', system: true };
  handler = async (url) => (/page=1$/.test(url)
    ? withHeaders([sys, sys], { 'x-next-page': '2' })
    : withHeaders([{ author: { username: 'a' }, body: 'живой', created_at: 'd1', system: false }]));
  const res = await G.listIssueComments(gitlab, TOKEN, GL_REMOTE, 5, { page: 0, perPage: 5 });
  assert.equal(res.page, 1);
  assert.deepEqual(res.items.map((c) => c.body), ['живой']);
  assert.equal(res.hasOlder, false);
  assert.equal(calls.length, 2);
  calls.length = 0;
  handler = async () => withHeaders([sys], { 'x-next-page': '9' });
  const stuck = await G.listIssueComments(gitlab, TOKEN, GL_REMOTE, 5, { page: 0, perPage: 5 });
  assert.deepEqual(stuck.items, []);
  assert.equal(calls.length, 4, 'пропуски ограничены');
});

test('createIssue: тело запроса и разбор ответа для GitHub и GitLab, проверка заголовка', async () => {
  calls.length = 0;
  let sent = null;
  handler = async (url, init) => { sent = { url, method: init.method, body: JSON.parse(init.body) }; return withHeaders({ number: 31, html_url: 'https://github.com/acme/app/issues/31' }, {}, 201); };
  assert.deepEqual(await G.createIssue(github, TOKEN, GH_REMOTE, { title: '  Заголовок ', body: 'Текст' }), { number: 31, url: 'https://github.com/acme/app/issues/31' });
  assert.deepEqual(sent, { url: 'https://api.github.com/repos/acme/app/issues', method: 'POST', body: { title: 'Заголовок', body: 'Текст' } });
  handler = async (url, init) => { sent = { url, method: init.method, body: JSON.parse(init.body) }; return withHeaders({ iid: 6, web_url: 'https://gitlab.com/acme/app/-/issues/6' }, {}, 201); };
  assert.deepEqual(await G.createIssue(gitlab, TOKEN, GL_REMOTE, { title: 'Баг', body: 'Текст' }), { number: 6, url: 'https://gitlab.com/acme/app/-/issues/6' });
  assert.deepEqual(sent, { url: 'https://gitlab.com/api/v4/projects/acme%2Fapp/issues', method: 'POST', body: { title: 'Баг', description: 'Текст' } });
  calls.length = 0;
  for (const bad of ['', '   ', null, undefined, 'я'.repeat(256)]) await assert.rejects(G.createIssue(github, TOKEN, GH_REMOTE, { title: bad }), TypeError);
  assert.equal(calls.length, 0, 'неверный заголовок отклоняется без запроса');
});

test('createIssue: отключённые issues и нехватка прав', async () => {
  handler = async () => withHeaders({ message: 'Issues are disabled for this repo' }, {}, 410);
  await assert.rejects(G.createIssue(github, TOKEN, GH_REMOTE, { title: 'x' }), (e) => e.code === 'disabled');
  handler = async (url) => (url.includes('/issues') ? withHeaders({ message: '403 Forbidden' }, {}, 403) : withHeaders({ issues_enabled: false }));
  await assert.rejects(G.createIssue(gitlab, TOKEN, GL_REMOTE, { title: 'x' }), (e) => e.code === 'disabled');
  handler = async () => withHeaders({ message: 'Resource not accessible' }, {}, 403);
  await assert.rejects(G.createIssue(github, TOKEN, GH_REMOTE, { title: 'x' }), (e) => e.code === 'nowrite' && !e.message.includes(TOKEN));
  // GitLab: 403 без прав на запись при включённых issues — тоже нехватка прав записи
  handler = async (url) => (url.includes('/issues') ? withHeaders({ message: '403 Forbidden' }, {}, 403) : withHeaders({ issues_enabled: true, issues_access_level: 'enabled' }));
  await assert.rejects(G.createIssue(gitlab, TOKEN, GL_REMOTE, { title: 'x' }), (e) => e.code === 'nowrite');
});

test('issues отключены в новом поле GitLab issues_access_level (#18)', async () => {
  handler = async (url) => (url.includes('/issues') ? withHeaders({ message: '403 Forbidden' }, {}, 403) : withHeaders({ issues_access_level: 'disabled' }));
  await assert.rejects(G.createIssue(gitlab, TOKEN, GL_REMOTE, { title: 'x' }), (e) => e.code === 'disabled');
  await assert.rejects(G.listIssues(gitlab, TOKEN, GL_REMOTE), (e) => e.code === 'disabled');
});

test('listIssues GitHub: листание назад пропускает пустую страницу вниз, а не возвращается вперёд (#15)', async () => {
  calls.length = 0;
  const pr = { number: 3, title: 'PR', state: 'open', user: { login: 'u' }, pull_request: {}, labels: [] };
  const issue = (n) => ({ number: n, title: `Issue ${n}`, state: 'open', user: { login: 'u' }, labels: [] });
  const next = { link: '<https://api.github.com/x>; rel="next"' };
  // стр.1 — issue, стр.2 — одни pull request, стр.3 — issue
  handler = async (url) => {
    if (/page=1&/.test(url)) return withHeaders([issue(1)], next);
    if (/page=2&/.test(url)) return withHeaders([pr], next);
    return withHeaders([issue(5)]);
  };
  const back = await G.listIssues(github, TOKEN, GH_REMOTE, { page: 2, direction: -1 });
  assert.equal(back.page, 1);
  assert.deepEqual(back.items.map((i) => i.number), [1]);
  // вперёд по-прежнему пропускает пустую страницу вверх
  const forward = await G.listIssues(github, TOKEN, GH_REMOTE, { page: 2 });
  assert.equal(forward.page, 3);
  // если до первой страницы всё пусто, возвращается пустая первая страница, а не зацикливание
  calls.length = 0;
  handler = async () => withHeaders([pr], next);
  const empty = await G.listIssues(github, TOKEN, GH_REMOTE, { page: 3, direction: -1 });
  assert.equal(empty.page, 1);
  assert.deepEqual(empty.items, []);
  assert.equal(calls.length, 3);
});

test('listIssueComments GitLab: листание к новым пропускает пустую страницу вниз (#15)', async () => {
  calls.length = 0;
  const sys = { author: { username: 'bot' }, body: 'changed label', created_at: 'd', system: true };
  const live = (body) => ({ author: { username: 'a' }, body, created_at: 'd1', system: false });
  // стр.0 — живые, стр.1 — одни служебные, стр.2 — живые
  handler = async (url) => {
    if (/page=1$/.test(url)) return withHeaders([live('новый')], { 'x-next-page': '2' });
    if (/page=2$/.test(url)) return withHeaders([sys], { 'x-next-page': '3' });
    return withHeaders([live('старый')]);
  };
  const newer = await G.listIssueComments(gitlab, TOKEN, GL_REMOTE, 5, { page: 1, perPage: 5, direction: -1 });
  assert.equal(newer.page, 0);
  assert.deepEqual(newer.items.map((c) => c.body), ['новый']);
  const older = await G.listIssueComments(gitlab, TOKEN, GL_REMOTE, 5, { page: 1, perPage: 5 });
  assert.equal(older.page, 2);
});

test('listIssueComments GitHub: страницы считаются с конца, первый экран — последние perPage комментариев на двух страницах сервера, порядок хронологический (#16)', async () => {
  const all = Array.from({ length: 7 }, (_, i) => ({ user: { login: `u${i + 1}` }, body: `к${i + 1}`, created_at: `d${i + 1}` }));
  const serverPage = (url) => {
    const page = Number(/[?&]page=(\d+)/.exec(url)[1]);
    const size = Number(/[?&]per_page=(\d+)/.exec(url)[1]);
    return withHeaders(all.slice((page - 1) * size, page * size));
  };
  handler = async (url) => serverPage(url);
  const bodies = (res) => res.items.map((c) => c.body);
  // 7 комментариев, по 5 на экран: свежий экран — 3..7 (две страницы сервера), старый — 1..2
  const latest = await G.listIssueComments(github, TOKEN, GH_REMOTE, 8, { page: 0, perPage: 5, total: 7 });
  assert.deepEqual(bodies(latest), ['к3', 'к4', 'к5', 'к6', 'к7']);
  assert.equal(latest.hasOlder, true);
  assert.equal(latest.page, 0);
  const older = await G.listIssueComments(github, TOKEN, GH_REMOTE, 8, { page: 1, perPage: 5, total: 7 });
  assert.deepEqual(bodies(older), ['к1', 'к2']);
  assert.equal(older.hasOlder, false);
  // за пределами — пусто, без запросов
  calls.length = 0;
  assert.deepEqual(await G.listIssueComments(github, TOKEN, GH_REMOTE, 8, { page: 2, perPage: 5, total: 7 }), { items: [], hasOlder: false, page: 2 });
  assert.equal(calls.length, 0);
  // кратное число комментариев — одна страница сервера
  handler = async (url) => serverPage(url);
  calls.length = 0;
  const exact = await G.listIssueComments(github, TOKEN, GH_REMOTE, 8, { page: 0, perPage: 7, total: 7 });
  assert.deepEqual(bodies(exact), ['к1', 'к2', 'к3', 'к4', 'к5', 'к6', 'к7']);
  assert.equal(calls.length, 1);
  assert.equal(exact.hasOlder, false);
});

test('listIssues GitHub: «назад» не предлагается, если все страницы ниже одни pull request (#23)', async () => {
  const pr = { number: 3, title: 'PR', state: 'open', user: { login: 'u' }, pull_request: {}, labels: [] };
  const issue = (n) => ({ number: n, title: `Issue ${n}`, state: 'open', user: { login: 'u' }, labels: [] });
  const next = { link: '<https://api.github.com/x>; rel="next"' };
  // стр.1 — одни pull request, стр.2 — issue
  handler = async (url) => (/page=1&/.test(url) ? withHeaders([pr], next) : withHeaders([issue(7)]));
  const first = await G.listIssues(github, TOKEN, GH_REMOTE, { page: 1 });
  assert.equal(first.page, 2);
  assert.equal(first.hasPrev, false, 'ниже показанной страницы issues нет');
  // пропуск вперёд не с первой страницы: ниже есть страница, откуда пришёл пользователь
  handler = async (url) => (/page=2&/.test(url) ? withHeaders([pr], next) : /page=1&/.test(url) ? withHeaders([issue(1)], next) : withHeaders([issue(9)]));
  const skipped = await G.listIssues(github, TOKEN, GH_REMOTE, { page: 2 });
  assert.equal(skipped.page, 3);
  assert.equal(skipped.hasPrev, true);
  const plain = await G.listIssues(github, TOKEN, GH_REMOTE, { page: 1 });
  assert.equal(plain.hasPrev, false, 'на первой странице назад некуда');
});

test('createIssue: 403 для архивного репозитория и SSO — свои коды, иначе nowrite (#24)', async () => {
  const codeFor = async (message) => {
    handler = async () => withHeaders({ message }, {}, 403);
    return G.createIssue(github, TOKEN, GH_REMOTE, { title: 'x' }).then(() => null, (e) => e.code);
  };
  assert.equal(await codeFor('Repository was archived so is read-only.'), 'archived');
  assert.equal(await codeFor('Resource protected by organization SAML enforcement. You must grant your Personal Access token access to this organization.'), 'sso');
  assert.equal(await codeFor('Resource not accessible by personal access token'), 'nowrite');
});

test('createIssueComment: запрос и ссылка для GitHub и GitLab, команды без комментария, проверка текста', async () => {
  let sent = null;
  const reply = (data, status = 201) => { handler = async (url, init) => { sent = { url, method: init.method, body: JSON.parse(init.body) }; return withHeaders(data, {}, status); }; };
  reply({ html_url: 'https://github.com/acme/app/issues/3#issuecomment-9' });
  assert.deepEqual(await G.createIssueComment(github, TOKEN, GH_REMOTE, 3, { body: ' Привет ' }), { url: 'https://github.com/acme/app/issues/3#issuecomment-9', commandsOnly: false });
  assert.deepEqual(sent, { url: 'https://api.github.com/repos/acme/app/issues/3/comments', method: 'POST', body: { body: 'Привет' } });
  const issueUrl = 'https://gitlab.com/acme/app/-/issues/3';
  reply({ id: 77 });
  assert.deepEqual(await G.createIssueComment(gitlab, TOKEN, GL_REMOTE, 3, { body: 'Привет', issueUrl }), { url: `${issueUrl}#note_77`, commandsOnly: false });
  assert.deepEqual(sent, { url: 'https://gitlab.com/api/v4/projects/acme%2Fapp/issues/3/notes', method: 'POST', body: { body: 'Привет' } });
  reply({ commands_changes: { state_event: 'close' } }, 202);
  assert.deepEqual(await G.createIssueComment(gitlab, TOKEN, GL_REMOTE, 3, { body: '/close', issueUrl }), { url: issueUrl, commandsOnly: true });
  calls.length = 0;
  for (const bad of ['', '  ', null, 'я'.repeat(G.ISSUE_BODY_MAX + 1)]) await assert.rejects(G.createIssueComment(github, TOKEN, GH_REMOTE, 3, { body: bad }), TypeError);
  assert.equal(calls.length, 0, 'неверный текст отклоняется без запроса');
});

test('createIssueComment: нет прав, блокировка, отключённые issues', async () => {
  const codeFor = async (host, remote, message, project = {}) => {
    handler = async (url) => (url.includes('/issues') ? withHeaders({ message }, {}, 403) : withHeaders(project));
    return G.createIssueComment(host, TOKEN, remote, 3, { body: 'x' }).then(() => null, (e) => e.code);
  };
  assert.equal(await codeFor(github, GH_REMOTE, 'Resource not accessible'), 'nocomment');
  assert.equal(await codeFor(github, GH_REMOTE, 'Unable to create comment because issue is locked.'), 'locked');
  assert.equal(await codeFor(github, GH_REMOTE, 'Repository was archived so is read-only.'), 'archived');
  assert.equal(await codeFor(gitlab, GL_REMOTE, '403 Forbidden', { issues_enabled: true }), 'nocomment');
  assert.equal(await codeFor(gitlab, GL_REMOTE, '403 Forbidden', { issues_enabled: false }), 'disabled');
});

test('setIssueState: запросы GitHub и GitLab, отказ по правам и молча не изменённое состояние', async () => {
  let sent = null;
  const reply = (data, status = 200) => { handler = async (url, init) => { sent = { url, method: init.method, body: init.body && JSON.parse(init.body) }; return withHeaders(data, {}, status); }; };
  reply({ state: 'closed' });
  await G.setIssueState(github, TOKEN, GH_REMOTE, 3, 'closed');
  assert.deepEqual(sent, { url: 'https://api.github.com/repos/acme/app/issues/3', method: 'PATCH', body: { state: 'closed' } });
  await G.setIssueState(gitlab, TOKEN, GL_REMOTE, 3, 'closed');
  assert.deepEqual(sent, { url: 'https://gitlab.com/api/v4/projects/acme%2Fapp/issues/3', method: 'PUT', body: { state_event: 'close' } });
  reply({ state: 'opened' });
  await G.setIssueState(gitlab, TOKEN, GL_REMOTE, 3, 'open');
  assert.deepEqual(sent.body, { state_event: 'reopen' });
  await assert.rejects(G.setIssueState(gitlab, TOKEN, GL_REMOTE, 3, 'closed'), (e) => e.code === 'nostate');
  reply({ message: 'Resource not accessible' }, 403);
  await assert.rejects(G.setIssueState(github, TOKEN, GH_REMOTE, 3, 'closed'), (e) => e.code === 'nostate');
  await assert.rejects(G.setIssueState(github, TOKEN, GH_REMOTE, 3, 'merged'), TypeError);
});
