// Ошибки обращения к GitHub и GitLab: класс по ответу сервиса и короткое локализованное сообщение без токена.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.ACPGRAM_HOME = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-git-err-')));
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';

const H = await import('../src/gitHosts.mjs');
const { failText, hostErrorText } = await import('../src/gitCtx.mjs');

const TOKEN = 'ghp_test0123456789secretTOKEN';
const github = H.gitHosts({}).find((h) => h.id === 'github');

const answer = (status, headers = {}, body = { message: 'raw server text' }) => async () => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
  json: async () => body,
});
const codeOf = (status, headers) => H.api(github, TOKEN, '/x', { fetchImpl: answer(status, headers) }).then(() => null, (e) => e.code);

test('api: класс ошибки по ответу сервиса', async () => {
  assert.equal(await codeOf(401), 'auth');
  assert.equal(await codeOf(403), 'forbidden');
  assert.equal(await codeOf(403, { 'x-ratelimit-remaining': '0' }), 'rate');
  assert.equal(await codeOf(403, { 'retry-after': '60' }), 'rate');
  assert.equal(await codeOf(429), 'rate');
  assert.equal(await codeOf(404), 'notfound');
  assert.equal(await codeOf(500), 'server');
  assert.equal(await codeOf(503), 'server');
  assert.equal(await codeOf(422), 'http');
  const net = await H.api(github, TOKEN, '/x', { fetchImpl: async () => { throw new Error('fetch failed'); } }).catch((e) => e);
  assert.equal(net.code, 'network');
});

test('failText: локализованные сообщения на en, ru, uk без токена и сырого текста сервера', () => {
  for (const code of ['auth', 'network', 'rate', 'notfound', 'server', 'archived', 'sso']) {
    const e = new H.HostError(code, `GitHub: raw server text ${TOKEN}`, 500);
    const texts = ['en', 'ru', 'uk'].map((lang) => failText(e, lang, github));
    for (const text of texts) {
      assert.match(text, /GitHub/, code);
      assert.ok(!text.includes('raw server text'), code);
      assert.ok(!text.includes(TOKEN), code);
    }
    assert.equal(new Set(texts).size, 3, `${code}: тексты на трёх языках различаются`);
  }
});

test('failText: «нет прав» и обычная ошибка с пояснением сервиса ведут себя как раньше', () => {
  assert.match(failText(new H.HostError('forbidden', 'GitHub: Resource not accessible', 403), 'ru', github), /не хватает прав/);
  assert.match(failText(new H.HostError('http', 'GitHub: name already exists', 422), 'en', github), /name already exists/);
});

test('hostErrorText: для не-HostError и неизвестного класса — null', () => {
  assert.equal(hostErrorText(new Error('x'), 'ru'), null);
  assert.equal(hostErrorText(new H.HostError('http', 'x', 422), 'ru'), null);
  assert.equal(hostErrorText(new H.HostError('forbidden', 'x', 403), 'ru'), null);
});

test('api: 403 с текстом о вторичном лимите GitHub без заголовков — это лимит, а не нехватка прав (#18)', async () => {
  const withMessage = (message) => H.api(github, TOKEN, '/x', { fetchImpl: answer(403, {}, { message }) }).then(() => null, (e) => e.code);
  assert.equal(await withMessage('You have exceeded a secondary rate limit. Please wait a few minutes before you try again.'), 'rate');
  assert.equal(await withMessage('API rate limit exceeded for user ID 1.'), 'rate');
  assert.equal(await withMessage('Resource not accessible by personal access token'), 'forbidden');
});

test('failText: нет прав на запись — отдельные тексты для GitHub и GitLab без сырого текста и токена (#18)', () => {
  const gitlab = H.gitHosts({}).find((h) => h.id === 'gitlab');
  const e = new H.HostError('nowrite', `Host: raw server text ${TOKEN}`, 403);
  for (const lang of ['en', 'ru', 'uk']) {
    const onGithub = failText(e, lang, github);
    const onGitlab = failText(e, lang, gitlab);
    for (const text of [onGithub, onGitlab]) {
      assert.ok(!text.includes('raw server text') && !text.includes(TOKEN), lang);
    }
    assert.match(onGithub, /GitHub/);
    assert.match(onGitlab, /GitLab/);
    assert.notEqual(onGithub.replace('GitHub', ''), onGitlab.replace('GitLab', ''), `${lang}: тексты для сервисов различаются`);
  }
  assert.ok(!/право api|permission api|правом api/i.test(failText(e, 'ru', github)), 'для GitHub не просим «право api»');
});

test('api: сбой чтения тела успешного ответа — неопределённый исход (network/server), а не посторонняя ошибка (#27)', async () => {
  const broken = (error) => async () => ({ ok: true, status: 201, headers: { get: () => null }, json: async () => { throw error; } });
  const codeFor = (error) => H.api(github, TOKEN, '/x', { fetchImpl: broken(error), method: 'POST' }).then(() => null, (e) => ({ code: e.code, isHostError: e instanceof H.HostError }));
  assert.deepEqual(await codeFor(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), { code: 'network', isHostError: true });
  assert.deepEqual(await codeFor(new TypeError('terminated')), { code: 'network', isHostError: true });
  assert.deepEqual(await codeFor(new SyntaxError('Unexpected end of JSON input')), { code: 'server', isHostError: true });
  // 204 без тела читать не пытаемся
  const none = await H.api(github, TOKEN, '/x', { fetchImpl: async () => ({ ok: true, status: 204, headers: { get: () => null }, json: async () => { throw new Error('не читать'); } }) });
  assert.equal(none.data, null);
});

test('создание репозитория и запроса на слияние: 404 даёт общий локализованный текст без сырого сообщения сервиса (#33)', async () => {
  const { createRepo, openMergeRequest } = await import('../src/gitApi.mjs');
  const gitlab = H.gitHosts({}).find((h) => h.id === 'gitlab');
  for (const host of [github, gitlab]) {
    const fetchImpl = answer(404, {}, { message: 'raw server text' });
    const errors = [
      await createRepo(host, TOKEN, { name: 'demo', slug: 'demo' }, { fetchImpl }).then(() => null, (e) => e),
      await openMergeRequest(host, TOKEN, `${host.web}/o/r.git`, { branch: 'b', target: 'main', title: 't' }, { fetchImpl }).then(() => null, (e) => e),
    ];
    for (const e of errors) {
      assert.equal(e?.code, 'notfound', host.id);
      for (const lang of ['en', 'ru', 'uk']) {
        const text = failText(e, lang, host);
        assert.ok(!text.includes('raw server text') && !text.includes(TOKEN), `${host.id}/${lang}`);
        assert.ok(text.includes(host.label), `${host.id}/${lang}: назван сервис`);
      }
    }
  }
});

test('api: «rate limit» в посторонней фразе о правах — не лимит запросов (#24)', async () => {
  const withMessage = (message) => H.api(github, TOKEN, '/x', { fetchImpl: answer(403, {}, { message }) }).then(() => null, (e) => e.code);
  assert.equal(await withMessage('Token has no access; see rate limit policy docs'), 'forbidden');
  assert.equal(await withMessage('You have triggered an abuse detection mechanism. Please wait a few minutes.'), 'rate');
  assert.equal(await withMessage('You have exceeded a secondary rate limit'), 'rate');
});

test('failText: архивный репозиторий и SSO — отдельные тексты без сырого ответа и токена (#24)', () => {
  for (const code of ['archived', 'sso']) {
    const e = new H.HostError(code, `GitHub: raw server text ${TOKEN}`, 403);
    const seen = new Set();
    for (const lang of ['en', 'ru', 'uk']) {
      const text = failText(e, lang, github);
      assert.ok(!text.includes('raw server text') && !text.includes(TOKEN), `${code}/${lang}`);
      assert.match(text, /GitHub/);
      seen.add(text);
    }
    assert.equal(seen.size, 3, `${code}: три разных перевода`);
  }
});
