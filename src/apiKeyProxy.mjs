import { randomBytes } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { ENGINES } from './engines.mjs';

const ENABLED = new Set(['1', 'true', 'yes', 'on']);
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'host']);
const CREDENTIAL_HEADERS = new Set(['authorization', 'proxy-authorization', 'x-api-key', 'x-goog-api-key', 'x-auth-token', 'api-key', 'cookie']);
const PROVIDER_CREDENTIAL_HEADERS = Object.freeze({
  google: ['x-goog-api-key', 'authorization', 'x-api-key', 'api-key'],
  anthropic: ['x-api-key', 'authorization', 'api-key'],
  openai: ['authorization', 'x-api-key', 'api-key'],
  openrouter: ['authorization', 'x-api-key', 'api-key'],
});

export const API_KEY_PROXY_PATH = '/api-key-proxy';
export const API_KEY_PROXY_TTL_MS = 12 * 3600_000;
/** Движки, которые умеют работать через прокси ключей: объявили proxyProvider. */
export const PROXY_SUPPORTED_ENGINES = Object.freeze(
  Object.values(ENGINES).filter((engine) => typeof engine.proxyProvider === 'function').map((engine) => engine.id),
);

/** Движки, которые вообще не умеют работать через прокси ключей API: не объявили proxyProvider. */
export const proxyUnsupportedEngineIds = () =>
  Object.values(ENGINES).filter((engine) => typeof engine.proxyProvider !== 'function').map((engine) => engine.id);

const GOOGLE_KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'];

export const PROVIDERS = Object.freeze({
  google: { upstream: 'https://generativelanguage.googleapis.com', keys: GOOGLE_KEYS, header: 'x-goog-api-key', baseEnv: 'GOOGLE_GEMINI_BASE_URL', suffix: '' },
  anthropic: { upstream: 'https://api.anthropic.com', keys: ['ANTHROPIC_API_KEY'], header: 'x-api-key', baseEnv: 'ANTHROPIC_BASE_URL', suffix: '/v1' },
  openai: { upstream: 'https://api.openai.com', keys: ['OPENAI_API_KEY'], header: 'authorization', bearer: true, baseEnv: 'OPENAI_BASE_URL', suffix: '/v1' },
  openrouter: { upstream: 'https://openrouter.ai/api', keys: ['OPENROUTER_API_KEY'], header: 'authorization', bearer: true, baseEnv: 'OPENAI_BASE_URL', suffix: '/v1' },
});

export const proxyEnabled = (env = process.env) => ENABLED.has(String(env.API_KEY_PROXY ?? '').trim().toLowerCase());

const specOf = (engine) => engine?.proxyProvider ? engine : ENGINES[engine?.id] ?? engine;
const providerOf = (engine, env) => {
  const provider = specOf(engine)?.proxyProvider?.(env) ?? null;
  return provider && Object.hasOwn(PROVIDERS, provider) ? provider : null;
};

const keyOf = (provider, env) => provider.keys.map((name) => env[name]).find(Boolean) ?? null;

export function proxySupported(engineId, env = process.env) {
  const engine = ENGINES[engineId];
  if (!engine || typeof engine.proxyProvider !== 'function') return false;
  const provider = providerOf(engine, env);
  return Boolean(provider && keyOf(PROVIDERS[provider], env));
}

export function proxyBlockedEngineIds(env = process.env) {
  if (!proxyEnabled(env)) return [];
  return Object.values(ENGINES).map((engine) => engine.id).filter((id) => !proxySupported(id, env));
}

const credentialCandidates = (req, provider, providerName, url) => {
  const out = [];
  const add = (value) => {
    const token = String(value ?? '').trim().replace(/^Bearer\s+/i, '');
    if (token && !out.includes(token)) out.push(token);
  };
  for (const name of PROVIDER_CREDENTIAL_HEADERS[providerName] ?? [provider.header]) add(req.headers[name]);
  for (const name of ['key', 'api_key']) add(url.searchParams.get(name));
  return out;
};

const requestHeaders = (req, provider, key) => {
  const out = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (HOP_BY_HOP.has(name) || CREDENTIAL_HEADERS.has(name) || value === undefined) continue;
    out[name] = value;
  }
  return { ...out, [provider.header]: provider.bearer ? `Bearer ${key}` : key };
};

const responseHeaders = (headers) => {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    if (HOP_BY_HOP.has(name) || value === undefined) continue;
    out[name] = value;
  }
  return out;
};

const sendJson = (res, status, error) => {
  const body = JSON.stringify({ error: { message: error, type: 'api_key_proxy_error' } });
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
};

const buildProviders = (overrides) => {
  const out = {};
  for (const [name, base] of Object.entries(PROVIDERS)) out[name] = { ...base };
  for (const [name, override] of Object.entries(overrides ?? {})) out[name] = { ...out[name], ...override };
  return out;
};

export function createApiKeyProxy({ env = process.env, hostname = '127.0.0.1', port = 0, ttlMs = API_KEY_PROXY_TTL_MS, providers: providerOverrides = null, log = () => {}, now = Date.now, tokenFactory = () => randomBytes(32).toString('base64url') } = {}) {
  const providers = buildProviders(providerOverrides);
  const tokens = new Map();
  let server;
  let baseUrl = '';

  const validate = (req, providerName, provider, url) => {
    const match = new RegExp(`^${API_KEY_PROXY_PATH}/([a-z]+)(/.*)?$`).exec(url.pathname);
    if (!match || match[1] !== providerName) return { status: 404, error: 'unknown proxy route' };
    const candidates = credentialCandidates(req, provider, providerName, url);
    let entry = null;
    for (const candidate of candidates) {
      const found = tokens.get(candidate);
      if (found) {
        entry = found;
        break;
      }
    }
    if (!entry || entry.expiresAt <= now() || entry.provider !== providerName) return { status: 401, error: 'invalid proxy token' };
    const key = keyOf(provider, env);
    if (!key) return { status: 503, error: `no API key for ${providerName}` };
    const target = new URL(`${provider.upstream.replace(/\/$/, '')}${match[2] ?? ''}${url.search}`);
    target.searchParams.delete('key');
    target.searchParams.delete('api_key');
    return { target, key };
  };

  const handler = (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const match = new RegExp(`^${API_KEY_PROXY_PATH}/([a-z]+)(/.*)?$`).exec(url.pathname);
    const providerName = match?.[1];
    const provider = providerName ? providers[providerName] : null;
    if (!provider) {
      sendJson(res, 404, 'unknown proxy route');
      return;
    }
    const checked = validate(req, providerName, provider, url);
    if (checked.error) {
      sendJson(res, checked.status, checked.error);
      return;
    }
    const transport = checked.target.protocol === 'http:' ? httpRequest : httpsRequest;
    const upstream = transport(checked.target, { method: req.method, headers: requestHeaders(req, provider, checked.key) }, (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, responseHeaders(upstreamRes.headers));
      upstreamRes.pipe(res);
    });
    upstream.setTimeout(120_000, () => upstream.destroy(new Error('upstream timeout')));
    upstream.on('error', (error) => {
      log('api key proxy:', providerName, error.message);
      if (!res.headersSent) sendJson(res, 502, 'upstream request failed');
      else res.destroy();
    });
    req.on('error', (error) => {
      log('api key proxy:', providerName, error.message);
      upstream.destroy();
    });
    req.pipe(upstream);
  };

  const issue = ({ engine, ttl = ttlMs, who } = {}) => {
    const spec = specOf(engine);
    const providerName = providerOf(spec, env);
    if (!providerName) throw new Error(`API_KEY_PROXY: движок ${engine?.id ?? '?'} не поддерживается`);
    const provider = providers[providerName];
    const key = keyOf(provider, env);
    if (!key) throw new Error(`API_KEY_PROXY: нет ключа для ${providerName}`);
    const token = tokenFactory();
    tokens.set(token, { provider: providerName, expiresAt: now() + ttl, who: who ?? null });
    log('api key proxy: токен выдан', providerName, who?.userId ?? 'catalog');
    const base = `${baseUrl}${API_KEY_PROXY_PATH}/${providerName}${provider.suffix}`;
    const proxyEnv = { [provider.baseEnv]: base };
    for (const name of provider.keys) proxyEnv[name] = token;
    const result = { token, provider: providerName, baseUrl: base, env: proxyEnv };
    if (spec?.proxyEnv) Object.assign(result.env, spec.proxyEnv(result));
    return result;
  };

  const revoke = (token) => {
    const entry = token ? tokens.get(token) : null;
    if (entry) log('api key proxy: токен отозван', entry.provider, entry.who?.userId ?? 'catalog');
    if (token) tokens.delete(token);
  };

  const close = () => new Promise((resolve, reject) => {
    tokens.clear();
    if (!server?.listening) {
      resolve();
      return;
    }
    server.close((error) => (error ? reject(error) : resolve()));
  });

  const start = async () => {
    server = createServer(handler);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, hostname, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('API_KEY_PROXY: не удалось получить порт');
    baseUrl = `http://${hostname.includes(':') ? `[${hostname}]` : hostname}:${address.port}`;
    log(`прокси ключей API запущен на ${baseUrl} (только loopback)`);
    return api;
  };

  const api = { url: '', issue, revoke, close, get tokens() { return tokens.size; } };
  return start().then(() => {
    api.url = baseUrl;
    return api;
  });
}

let active = null;

export const getApiKeyProxy = () => active;

export function setApiKeyProxy(instance) {
  active = instance;
}

export async function startApiKeyProxy(options) {
  if (!proxyEnabled(options?.env ?? process.env)) return null;
  const instance = await createApiKeyProxy(options);
  setApiKeyProxy(instance);
  return instance;
}

export async function closeApiKeyProxy() {
  const instance = active;
  active = null;
  if (instance) await instance.close();
}

export function proxySession(engine, { env = process.env, who = null, ttlMs } = {}) {
  if (!proxyEnabled(env)) return null;
  if (!active) throw new Error('API_KEY_PROXY=1: прокси ключей API не запущен');
  return active.issue({ engine, who, ...(ttlMs === undefined ? {} : { ttl: ttlMs }) });
}

export function revokeProxyToken(token) {
  active?.revoke(token);
}

export function invalidateProxyCatalog(env = process.env) {
  return proxyEnabled(env) ? 'proxy' : 'direct';
}
