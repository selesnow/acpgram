import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { after, test } from 'node:test';
import { envMatcher } from '../src/engines/contract.mjs';
import {
  anyKey,
  claudeCloud,
  envFlag,
  googleCloud,
  hasClaudeLogin,
  hasCodexLogin,
  hasEnv,
  hasGeminiLogin,
  homeOf,
  nonEmptyFile,
} from '../src/engines/helpers/auth.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'acpgram-auth-'));
const dir = (name) => {
  const path = join(tmp, name);
  mkdirSync(path, { recursive: true });
  return path;
};
const file = (name, text) => {
  const path = join(tmp, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};
const env = (vars) => ({ USERPROFILE: tmp, HOME: tmp, ...vars });

after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

test('envMatcher: точное имя, «ПРЕФИКС*» и «*СУФФИКС» без учёта регистра', () => {
  const match = envMatcher(['CLAUDE_CODE_OAUTH_TOKEN', 'AWS_*', '*_API_KEY']);
  assert.equal(match('CLAUDE_CODE_OAUTH_TOKEN'), true);
  assert.equal(match('claude_code_oauth_token'), true, 'Windows: регистр не важен');
  assert.equal(match('AWS_SECRET_ACCESS_KEY'), true);
  assert.equal(match('aws_session_token'), true);
  assert.equal(match('ANTHROPIC_FOUNDRY_API_KEY'), true);
  assert.equal(match('fireworks_api_key'), true);
  assert.equal(match('API_KEY_SUFFIX'), false, 'суффикс только в конце');
  assert.equal(match('AWS'), false);
  assert.equal(match('PATH'), false);
  assert.equal(envMatcher()('ANYTHING'), false, 'без списка не совпадает ничего');
  assert.equal(envMatcher([])('ANYTHING'), false);
});

test('homeOf, hasEnv и envFlag: домашняя папка и значения-флаги', () => {
  assert.equal(homeOf({ USERPROFILE: 'C:/u', HOME: '/h' }), 'C:/u', 'Windows важнее');
  assert.equal(homeOf({ HOME: '/h' }), '/h');
  assert.equal(homeOf({}), homedir(), 'без переменных — папка текущего пользователя');
  assert.equal(hasEnv({ A: ' x ' }, 'A'), true);
  assert.equal(hasEnv({ A: '   ' }, 'A'), false);
  assert.equal(hasEnv({}, 'A'), false);
  for (const value of ['1', 'true', 'YES', 'on']) assert.equal(envFlag({ A: value }, 'A'), true, value);
  for (const value of ['', '0', 'false', 'no', 'off']) assert.equal(envFlag({ A: value }, 'A'), false, value);
  assert.equal(envFlag({}, 'A'), false);
});

test('nonEmptyFile: пустой файл и «{}» не считаются содержимым', () => {
  assert.equal(nonEmptyFile(file('nonempty/empty', '')), false);
  assert.equal(nonEmptyFile(file('nonempty/braces', '{}')), false);
  assert.equal(nonEmptyFile(file('nonempty/data', '{"a":1}')), true);
  assert.equal(nonEmptyFile(join(tmp, 'nonempty', 'missing')), false);
});

test('hasClaudeLogin: токен подписки, CLAUDE_CONFIG_DIR и домашняя папка', () => {
  const config = dir('claude/config');
  assert.equal(hasClaudeLogin(env({ CLAUDE_CONFIG_DIR: config })), false);
  writeFileSync(join(config, '.credentials.json'), '{}');
  assert.equal(hasClaudeLogin(env({ CLAUDE_CONFIG_DIR: config })), false, 'пустой JSON — не вход');
  writeFileSync(join(config, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok' } }));
  assert.equal(hasClaudeLogin(env({ CLAUDE_CONFIG_DIR: config })), true);
  assert.equal(hasClaudeLogin(env({})), false, 'без CLAUDE_CONFIG_DIR и без ~/.claude');
  const home = dir('claude/home');
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'tok' } }));
  assert.equal(hasClaudeLogin({ USERPROFILE: home, HOME: home }), true);
  assert.equal(hasClaudeLogin(env({ CLAUDE_CODE_OAUTH_TOKEN: 't' })), true, 'токен подписки');
});

test('hasCodexLogin: только токены ChatGPT, обычный ключ входом не считается', () => {
  const home = dir('codex/home');
  mkdirSync(join(home, '.codex'), { recursive: true });
  const auth = join(home, '.codex', 'auth.json');
  assert.equal(hasCodexLogin({ USERPROFILE: home, HOME: home }), false);
  writeFileSync(auth, JSON.stringify({ OPENAI_API_KEY: 'sk-test' }));
  assert.equal(hasCodexLogin({ USERPROFILE: home, HOME: home }), false);
  writeFileSync(auth, JSON.stringify({ tokens: { access_token: 'tok' } }));
  assert.equal(hasCodexLogin({ USERPROFILE: home, HOME: home }), true);
  writeFileSync(auth, 'не JSON');
  assert.equal(hasCodexLogin({ USERPROFILE: home, HOME: home }), false);
  const config = dir('codex/config');
  writeFileSync(join(config, 'auth.json'), JSON.stringify({ tokens: {} }));
  assert.equal(hasCodexLogin({ CODEX_HOME: config }), true, 'CODEX_HOME важнее домашней папки');
});

test('hasGeminiLogin: GEMINI_CLI_HOME, его .gemini и домашняя папка', () => {
  const own = dir('gemini/own');
  assert.equal(hasGeminiLogin({ GEMINI_CLI_HOME: own }), false);
  writeFileSync(join(own, 'oauth_creds.json'), JSON.stringify({ access_token: 'tok' }));
  assert.equal(hasGeminiLogin({ GEMINI_CLI_HOME: own }), true);
  const ownNested = dir('gemini/nested');
  mkdirSync(join(ownNested, '.gemini'), { recursive: true });
  writeFileSync(join(ownNested, '.gemini', 'oauth_creds.json'), '{}');
  assert.equal(hasGeminiLogin({ GEMINI_CLI_HOME: ownNested }), false, 'пустой JSON — не вход');
  const home = dir('gemini/home');
  mkdirSync(join(home, '.gemini'), { recursive: true });
  writeFileSync(join(home, '.gemini', 'oauth_creds.json'), JSON.stringify({ access_token: 'tok' }));
  assert.equal(hasGeminiLogin({ USERPROFILE: home, HOME: home }), true);
});

test('облачные входы и anyKey: флаги Vertex AI, Bedrock, Foundry и ключи из списка', () => {
  assert.equal(googleCloud({ GOOGLE_GENAI_USE_VERTEXAI: 'true' }), true);
  assert.equal(googleCloud({ GOOGLE_GENAI_USE_VERTEXAI: '0' }), false);
  for (const name of ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']) {
    assert.equal(claudeCloud({ [name]: '1' }), true, name);
  }
  assert.equal(claudeCloud({}), false);
  assert.equal(anyKey({ B: 'x' }, ['A', 'B']), true);
  assert.equal(anyKey({ B: '  ' }, ['B']), false);
  assert.equal(anyKey({}, ['A']), false);
});
