import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { API_KEY_PROXY_PATH, PROVIDERS, createApiKeyProxy, proxyBlockedEngineIds, proxyEnabled, proxySession, proxyUnsupportedEngineIds, revokeProxyToken, setApiKeyProxy } from '../src/apiKeyProxy.mjs';

const calls = [];
let upstream;
let upstreamBase;
const env = {
  API_KEY_PROXY: '1',
  GEMINI_API_KEY: 'real-google',
  ANTHROPIC_API_KEY: 'real-anthropic',
  OPENAI_API_KEY: 'real-openai',
  OPENROUTER_API_KEY: 'real-openrouter',
};
let proxy;

before(async () => {
  upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
    if (req.url === '/sse') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: one\n\n');
      res.end('data: two\n\n');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  upstreamBase = `http://127.0.0.1:${upstream.address().port}`;
  proxy = await createApiKeyProxy({
    env,
    providers: {
      google: { upstream: upstreamBase },
      anthropic: { upstream: upstreamBase },
      openai: { upstream: upstreamBase },
      openrouter: { upstream: `${upstreamBase}/api` },
    },
  });
});

after(async () => {
  await proxy.close();
  await new Promise((resolve, reject) => upstream.close((e) => (e ? reject(e) : resolve())));
});

test('proxyEnabled и список заблокированных движков', () => {
  assert.equal(proxyEnabled(env), true);
  assert.equal(proxyEnabled({ API_KEY_PROXY: '0' }), false);
  assert.deepEqual(proxyBlockedEngineIds({ ...env, XAI_API_KEY: 'real-xai' }), ['grok', 'opencode', 'copilot']);
  assert.deepEqual(proxyBlockedEngineIds({ API_KEY_PROXY: '1', ANTHROPIC_API_KEY: 'real-anthropic', OPENAI_API_KEY: 'real-openai', OPENROUTER_API_KEY: 'real-openrouter' }), ['gemini', 'agy', 'grok', 'opencode', 'copilot']);
  assert.deepEqual(proxyBlockedEngineIds({ API_KEY_PROXY: '0' }), []);
  // движки, которые не умеют работать через прокси в принципе (не объявили proxyProvider)
  assert.deepEqual(proxyUnsupportedEngineIds(), ['grok', 'opencode', 'copilot']);
});

test('Gemini: токен в окружении, реальный ключ только в upstream', async () => {
  const issued = proxy.issue({ engine: { id: 'gemini' }, who: { userId: 7 } });
  assert.equal(issued.provider, 'google');
  assert.equal(issued.env.GOOGLE_GEMINI_BASE_URL, `${proxy.url}${API_KEY_PROXY_PATH}/google`);
  assert.equal(issued.env.GEMINI_API_KEY, issued.token);
  const res = await fetch(`${issued.baseUrl}/v1beta/models?x=1`, { headers: { 'x-goog-api-key': issued.token } });
  assert.equal(res.status, 200);
  const call = calls.at(-1);
  assert.equal(call.url, '/v1beta/models?x=1');
  assert.equal(call.headers['x-goog-api-key'], 'real-google');
  assert.notEqual(call.headers['x-goog-api-key'], issued.token);
});

test('Gemini: токен принимается в Bearer-заголовке', async () => {
  const issued = proxy.issue({ engine: { id: 'gemini' }, who: { userId: 7 } });
  const res = await fetch(`${issued.baseUrl}/v1beta/models`, { headers: { authorization: `Bearer ${issued.token}` } });
  assert.equal(res.status, 200);
  assert.equal(calls.at(-1).headers['x-goog-api-key'], 'real-google');
  assert.equal(calls.at(-1).headers.authorization, undefined);
});

test('Gemini: токен принимается в query-параметре key и не уходит в upstream', async () => {
  const issued = proxy.issue({ engine: { id: 'gemini' }, who: { userId: 7 } });
  const res = await fetch(`${issued.baseUrl}/v1beta/models?key=${encodeURIComponent(issued.token)}&x=1`);
  assert.equal(res.status, 200);
  assert.equal(calls.at(-1).url, '/v1beta/models?x=1');
  assert.equal(calls.at(-1).headers['x-goog-api-key'], 'real-google');
});

test('Antigravity: тот же Google-прокси, что и Gemini CLI', async () => {
  const issued = proxy.issue({ engine: { id: 'agy' }, who: { userId: 7 } });
  assert.equal(issued.provider, 'google');
  assert.equal(issued.env.GOOGLE_GEMINI_BASE_URL, `${proxy.url}${API_KEY_PROXY_PATH}/google`);
  assert.equal(issued.env.GEMINI_API_KEY, issued.token);
  const res = await fetch(`${issued.baseUrl}/v1beta/models`, { headers: { 'x-goog-api-key': issued.token } });
  assert.equal(res.status, 200);
  assert.equal(calls.at(-1).headers['x-goog-api-key'], 'real-google');
});

test('Claude: заголовок x-api-key подменяется на реальный ключ', async () => {
  const issued = proxy.issue({ engine: { id: 'claude' } });
  const res = await fetch(`${issued.baseUrl}/messages`, { headers: { 'x-api-key': issued.token } });
  assert.equal(res.status, 200);
  assert.equal(calls.at(-1).url, '/v1/messages');
  assert.equal(calls.at(-1).headers['x-api-key'], 'real-anthropic');
});

test('Codex: Bearer-токен заменяется на реальный ключ OpenAI', async () => {
  const issued = proxy.issue({ engine: { id: 'codex' } });
  const res = await fetch(`${issued.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${issued.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'gpt-test' }),
  });
  assert.equal(res.status, 200);
  assert.equal(calls.at(-1).url, '/v1/chat/completions');
  assert.equal(calls.at(-1).headers.authorization, 'Bearer real-openai');
  assert.equal(calls.at(-1).body, '{"model":"gpt-test"}');
});

test('Qwen: provider OpenRouter, база дублируется в QWEN_BASE_URL', async () => {
  const issued = proxy.issue({ engine: { id: 'qwen' } });
  assert.equal(issued.provider, 'openrouter');
  assert.equal(PROVIDERS.openrouter.upstream, 'https://openrouter.ai/api');
  assert.equal(issued.env.QWEN_BASE_URL, issued.baseUrl);
  assert.equal(issued.env.OPENAI_API_KEY, issued.token);
  const res = await fetch(`${issued.baseUrl}/chat/completions`, { headers: { authorization: `Bearer ${issued.token}` } });
  assert.equal(res.status, 200);
  assert.equal(calls.at(-1).url, '/api/v1/chat/completions');
  assert.equal(calls.at(-1).headers.authorization, 'Bearer real-openrouter');
});

test('прокси передаёт потоковый ответ без буферизации', async () => {
  const issued = proxy.issue({ engine: { id: 'gemini' } });
  const res = await fetch(`${proxy.url}${API_KEY_PROXY_PATH}/google/sse`, { headers: { 'x-goog-api-key': issued.token } });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  assert.equal(await res.text(), 'data: one\n\ndata: two\n\n');
});

test('неизвестный путь, чужой токен и отозванный токен отклоняются', async () => {
  const issued = proxy.issue({ engine: { id: 'gemini' } });
  const unknown = await fetch(`${proxy.url}${API_KEY_PROXY_PATH}/unknown`, { headers: { 'x-goog-api-key': issued.token } });
  assert.equal(unknown.status, 404);
  const wrong = await fetch(`${issued.baseUrl}/v1beta/models`, { headers: { 'x-goog-api-key': 'bad' } });
  assert.equal(wrong.status, 401);
  const otherProvider = await fetch(`${proxy.url}${API_KEY_PROXY_PATH}/anthropic/v1/messages`, { headers: { 'x-api-key': issued.token } });
  assert.equal(otherProvider.status, 401);
  proxy.revoke(issued.token);
  const revoked = await fetch(`${issued.baseUrl}/v1beta/models`, { headers: { 'x-goog-api-key': issued.token } });
  assert.equal(revoked.status, 401);
});

test('proxySession использует запущенный прокси и токен можно отозвать', () => {
  const before = proxy.tokens;
  setApiKeyProxy(proxy);
  const issued = proxySession({ id: 'codex' }, { env });
  assert.equal(issued.provider, 'openai');
  assert.equal(proxy.tokens, before + 1);
  revokeProxyToken(issued.token);
  assert.equal(proxy.tokens, before);
  setApiKeyProxy(null);
});
