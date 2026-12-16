import assert from 'node:assert/strict';
import test from 'node:test';
import { clearRemote } from '../.github/scripts/clear-release-notes.mjs';
import { notesTemplate } from '../.github/scripts/release-notes.mjs';

const response = (data) => ({ ok: true, json: async () => data });
const parseBody = (options) => (options.body ? JSON.parse(options.body) : null);

test('clearRemote: очищает заметки через PR, а не прямой коммит в main', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/contents/') && !options.method) {
      const match = String(url).match(/release-notes\/(\w+)\.md/);
      return response({ content: Buffer.from(`- [high] item ${match[1]}\n`).toString('base64'), sha: `${match[1]}-sha` });
    }
    if (String(url).includes('/git/ref/heads/')) return response({ object: { sha: 'base-sha' } });
    if (String(url).endsWith('/git/refs')) return response({ ref: 'refs/heads/release-notes-reset' });
    if (options.method === 'PUT' && String(url).includes('/contents/')) return response({ content: { sha: 'new-sha' } });
    if (String(url).endsWith('/pulls')) return response({ number: 42 });
    if (String(url).endsWith('/pulls/42/merge')) return response({ merged: true });
    throw new Error(`Unexpected request: ${url}`);
  };

  try {
    await clearRemote('token', 'owner/repo', 'main', 'v1.2.3');
  } finally {
    globalThis.fetch = originalFetch;
  }

  const branchCall = calls.find(({ url }) => url.endsWith('/git/refs'));
  assert.equal(branchCall.options.method, 'POST');
  const head = parseBody(branchCall.options).ref.replace('refs/heads/', '');
  assert.match(head, /^release-notes-reset-\d+$/);

  const updates = calls.filter(({ url, options }) => options.method === 'PUT' && url.includes('/contents/'));
  assert.equal(updates.length, 3);
  for (const call of updates) {
    const body = parseBody(call.options);
    assert.equal(body.branch, head);
    assert.match(body.sha, /^(en|ru|ua)-sha$/);
    assert.equal(body.content, Buffer.from(notesTemplate(), 'utf8').toString('base64'));
  }

  const prCall = calls.find(({ url, options }) => url.endsWith('/pulls') && options.method === 'POST');
  const pr = parseBody(prCall.options);
  assert.equal(pr.base, 'main');
  assert.equal(pr.head, head);
  assert.match(pr.title, /v1\.2\.3/);

  const mergeCall = calls.find(({ url }) => url.endsWith('/pulls/42/merge'));
  assert.equal(mergeCall.options.method, 'PUT');
  assert.equal(parseBody(mergeCall.options).merge_method, 'squash');
});

test('clearRemote: merge PR повторяется при 405 Base branch was modified', async () => {
  const sleeps = [];
  let merges = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (String(url).includes('/contents/') && !options.method) {
      return response({ content: Buffer.from('- [high] item\n').toString('base64'), sha: 'sha' });
    }
    if (String(url).includes('/git/ref/heads/')) return response({ object: { sha: 'base-sha' } });
    if (String(url).endsWith('/git/refs')) return response({ ref: 'refs/heads/release-notes-reset' });
    if (options.method === 'PUT' && String(url).includes('/contents/')) return response({ content: { sha: 'new-sha' } });
    if (String(url).endsWith('/pulls')) return response({ number: 7 });
    if (String(url).endsWith('/pulls/7/merge')) {
      merges++;
      if (merges <= 2) return { ok: false, status: 405, json: async () => ({ message: 'Base branch was modified. Review and try the merge again.' }) };
      return response({ merged: true });
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  try {
    await clearRemote('token', 'owner/repo', 'main', 'v1.2.3', { sleep: async (ms) => sleeps.push(ms) });
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(merges, 3);
  assert.deepEqual(sleeps, [1000, 2000]);
});

test('clearRemote: ничего не делает, если заметки уже пустые', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return response({ content: Buffer.from(notesTemplate(), 'utf8').toString('base64'), sha: 'clean-sha' });
  };

  try {
    await clearRemote('token', 'owner/repo', 'main', 'v1.2.3');
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(calls.length, 3);
  assert.ok(calls.every((url) => url.includes('/contents/')));
});
