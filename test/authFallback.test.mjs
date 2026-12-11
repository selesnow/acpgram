import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENGINES, agentEnv, canAuthFallback, preferLoginAuth, setPreferLoginAuth } from '../src/engines.mjs';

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
