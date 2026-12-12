import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENGINES, LOGIN_FALLBACK_MS, agentEnv, canAuthFallback, createAgent, isAuthError, isKeyAuthError, preferLoginAuth, setPreferLoginAuth } from '../src/engines.mjs';

test('auth fallback: Claude Code передаёт ANTHROPIC_API_KEY по умолчанию и скрывает его после отката на логин', () => {
  const env = { ANTHROPIC_API_KEY: 'sk-ant-test', GEMINI_API_KEY: 'g-key' };
  setPreferLoginAuth('claude', false);
  try {
    assert.equal(preferLoginAuth('claude'), false);
    assert.equal(agentEnv(ENGINES.claude, env).ANTHROPIC_API_KEY, 'sk-ant-test');

    setPreferLoginAuth('claude', true);
    assert.equal(preferLoginAuth('claude'), true);
    assert.equal(agentEnv(ENGINES.claude, env).ANTHROPIC_API_KEY, undefined);
  } finally {
    setPreferLoginAuth('claude', false);
  }
});

test('canAuthFallback: срабатывает только при наличии ключа, локального логина и выключенном API_KEY_PROXY', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'acpgram-claude-auth-'));
  const claudeDir = join(tmp, '.claude');
  mkdirSync(claudeDir, { recursive: true });
  setPreferLoginAuth('claude', false);
  try {
    const baseEnv = { USERPROFILE: tmp, ANTHROPIC_API_KEY: 'sk-ant-bad' };
    // без .credentials.json — отката нет
    assert.equal(canAuthFallback(ENGINES.claude, baseEnv), false);

    // пустой файл '{}' (size === 2) — отката нет
    writeFileSync(join(claudeDir, '.credentials.json'), '{}');
    assert.equal(canAuthFallback(ENGINES.claude, baseEnv), false);

    // заполненный файл OAuth — откат доступен
    writeFileSync(join(claudeDir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok' } }));
    assert.equal(canAuthFallback(ENGINES.claude, baseEnv), true);

    // без ANTHROPIC_API_KEY — откат не нужен
    assert.equal(canAuthFallback(ENGINES.claude, { USERPROFILE: tmp }), false);

    // с API_KEY_PROXY=1 — откат запрещён
    assert.equal(canAuthFallback(ENGINES.claude, { ...baseEnv, API_KEY_PROXY: '1' }), false);

    // если откат уже включён — повторный откат не нужен
    setPreferLoginAuth('claude', true);
    assert.equal(canAuthFallback(ENGINES.claude, baseEnv), false);

    // поддержка CLAUDE_CONFIG_DIR
    setPreferLoginAuth('claude', false);
    assert.equal(canAuthFallback(ENGINES.claude, { CLAUDE_CONFIG_DIR: claudeDir, ANTHROPIC_API_KEY: 'sk-ant-bad' }), true);
  } finally {
    setPreferLoginAuth('claude', false);
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('canAuthFallback: OpenCode переходит на сохранённый вход auth.json при отказе ключа', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'acpgram-opencode-auth-'));
  const data = join(tmp, 'opencode');
  mkdirSync(data, { recursive: true });
  const file = join(data, 'auth.json');
  const env = { XDG_DATA_HOME: tmp, FIREWORKS_API_KEY: 'k' };
  setPreferLoginAuth('opencode', false);
  try {
    assert.equal(canAuthFallback(ENGINES.opencode, env), false, 'без auth.json откатываться некуда');
    writeFileSync(file, '{}');
    assert.equal(canAuthFallback(ENGINES.opencode, env), false, 'пустой auth.json — не вход');
    writeFileSync(file, JSON.stringify({ anthropic: { type: 'oauth', access: 'tok' } }));
    assert.equal(canAuthFallback(ENGINES.opencode, env), true, 'любой ключ провайдера + сохранённый вход');
    assert.equal(canAuthFallback(ENGINES.opencode, { XDG_DATA_HOME: tmp }), false, 'без ключа откат не нужен');
    assert.equal(canAuthFallback(ENGINES.opencode, { ...env, API_KEY_PROXY: '1' }), false, 'при прокси ключей отката нет');
    setPreferLoginAuth('opencode', true);
    assert.equal(canAuthFallback(ENGINES.opencode, env), false, 'откат уже включён');
    const fallbackEnv = agentEnv(ENGINES.opencode, { ...env, OPENAI_API_KEY: 'sk-openai' });
    assert.equal(fallbackEnv.OPENAI_API_KEY, undefined, 'при откате OpenCode ключи провайдеров скрываются');
    assert.equal(fallbackEnv.FIREWORKS_API_KEY, undefined, 'при откате OpenCode секретные authEnv тоже скрываются');
  } finally {
    setPreferLoginAuth('opencode', false);
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('preferLoginAuth: откат действует ограниченное время, потом ключ снова передаётся', () => {
  const now = 1_000_000;
  try {
    setPreferLoginAuth('claude', true, { now });
    assert.equal(preferLoginAuth('claude', now + LOGIN_FALLBACK_MS - 1), true);
    assert.equal(preferLoginAuth('claude', now + LOGIN_FALLBACK_MS), false);
    assert.equal(preferLoginAuth('claude'), false, 'просроченная отметка удалена');
    setPreferLoginAuth('claude', true);
    assert.equal(preferLoginAuth('claude'), true);
  } finally {
    setPreferLoginAuth('claude', false);
  }
});

test('canAuthFallback: для процесса решает его собственный ключ, а не общая отметка движка', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'acpgram-claude-agent-'));
  writeFileSync(join(tmp, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok' } }));
  const env = { CLAUDE_CONFIG_DIR: tmp, ANTHROPIC_API_KEY: 'sk-ant-bad' };
  try {
    setPreferLoginAuth('claude', true);
    assert.equal(canAuthFallback(ENGINES.claude, env), false);
    assert.equal(canAuthFallback(ENGINES.claude, env, { keyAuth: true }), true, 'процесс, запущенный с ключом до отката');
    assert.equal(canAuthFallback(ENGINES.claude, env, { keyAuth: false }), false, 'процесс уже без ключа');
    assert.equal(canAuthFallback(ENGINES.claude, { ...env, API_KEY_PROXY: '1' }, { keyAuth: true }), false);
  } finally {
    setPreferLoginAuth('claude', false);
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('createAgent: движок со всеми ключами (OpenCode) помечается keyAuth по ключу из authEnv', () => {
  const saved = process.env.FIREWORKS_API_KEY;
  const opts = { cwd: tmpdir(), launch: /** @type {false} */ (false) };
  try {
    process.env.FIREWORKS_API_KEY = 'fw';
    assert.equal(createAgent(ENGINES.opencode, opts).keyAuth, true);
  } finally {
    if (saved === undefined) delete process.env.FIREWORKS_API_KEY;
    else process.env.FIREWORKS_API_KEY = saved;
  }
});

test('createAgent: keyAuth отмечает процесс, получивший собственный ключ движка', () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  const opts = { cwd: tmpdir(), launch: /** @type {false} */ (false) };
  try {
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    setPreferLoginAuth('claude', false);
    assert.equal(createAgent(ENGINES.claude, opts).keyAuth, true);
    setPreferLoginAuth('claude', true);
    assert.equal(createAgent(ENGINES.claude, opts).keyAuth, false, 'в режиме входа ключ не передаётся');
    setPreferLoginAuth('claude', false);
    delete process.env.ANTHROPIC_API_KEY;
    assert.equal(createAgent(ENGINES.claude, opts).keyAuth, false);
  } finally {
    setPreferLoginAuth('claude', false);
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
});

test('isKeyAuthError: отказ по ключу отличается от случайных слов auth и login', () => {
  for (const m of ['Invalid API key · Please run /login', 'ACP -32000: 401 Unauthorized', '{"type":"authentication_error"}', 'invalid x-api-key', 'API key expired', 'Authentication required']) {
    assert.equal(isKeyAuthError(new Error(m)), true, m);
  }
  for (const m of ['ENOENT: src/auth-service/login.ts', 'run /login to continue the tutorial', 'credential helper not found', 'author mismatch', 'code 14012', 'rate limit']) {
    assert.equal(isKeyAuthError(new Error(m)), false, m);
  }
  assert.equal(isAuthError(new Error('ENOENT: src/auth-service/login.ts')), true, 'широкая проверка каталога не изменилась');
});
