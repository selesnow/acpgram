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
