import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loginCode, parseLoginNotice, runCommandLogin } from '../src/engineLogin.mjs';

const FIXTURE = fileURLToPath(new URL('./fixtures/login-cli.mjs', import.meta.url));

/** Движок без настоящего CLI: команда входа, режим поведения процесса и дополнительные поля loginFromBot. */
const fake = (mode, login = {}) => ({
  id: 'fake',
  envVar: 'FAKE_LOGIN_COMMAND',
  defaultCommand: 'fake-login',
  apiKeys: ['FAKE_API_KEY'],
  authEnv: ['FAKE_TOKEN'],
  processEnv: () => ({ FAKE_LOGIN_MODE: mode }),
  loginFromBot: { command: ['login', '--device-auth'], ...login },
});

const run = (mode, { login = {}, ...opts } = {}) => runCommandLogin(fake(mode, login), {
  who: { userId: 7 },
  spawn: (_command, _args, spawnOpts) => spawn(process.execPath, [FIXTURE], spawnOpts),
  timeoutMs: 5_000,
  ...opts,
});

async function waitFor(fn, ms = 3_000) {
  const startedAt = Date.now();
  for (;;) {
    if (fn()) return;
    if (Date.now() - startedAt > ms) throw new Error('условие не выполнено');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('loginCode: код из ссылки, из текста Grok, Copilot и ChatGPT', () => {
  assert.equal(loginCode('https://accounts.x.ai/oauth2/device?user_code=DN35-BVPB'), 'DN35-BVPB');
  assert.equal(loginCode('Confirm this code in your browser:\n\n  DN35-BVPB'), 'DN35-BVPB');
  assert.equal(loginCode('To authenticate, visit https://github.com/login/device and enter code 4B94-E918'), '4B94-E918');
  assert.equal(loginCode('Sign in to ChatGPT and enter this code: ABCD-EFGH'), 'ABCD-EFGH');
  assert.equal(loginCode('Open the link and sign in'), null);
  assert.equal(loginCode(null), null);
  // Antigravity: в ссылке нет user_code, слова code/scope из URL не должны приниматься за код
  const google = 'Open this link: https://accounts.google.com/o/oauth2/auth?access_type=offline&response_type=code&scope=openid&state=tDWVgrKEV';
  assert.equal(loginCode(google), null);
});

test('parseLoginNotice: ссылка и код из вывода CLI, без ссылки — null', () => {
  assert.deepEqual(parseLoginNotice('open https://example.test/device and enter code ABCD-EFGH'), { url: 'https://example.test/device', code: 'ABCD-EFGH' });
  assert.equal(parseLoginNotice('Waiting for authorization...'), null);
});

test('runCommandLogin: ссылка и код из вывода, код возврата 0 — успех', async () => {
  const notices = [];
  const { done } = run('ok', { onNotice: (p) => notices.push(p) });
  await done;
  assert.equal(notices.length, 1);
  assert.equal(notices[0].url, 'https://example.test/device');
  assert.equal(notices[0].code, 'ABCD-EFGH');
});

test('runCommandLogin: ошибка CLI приходит с кодом failed', async () => {
  await assert.rejects(run('fail').done, (e) => e.code === 'failed' && /boom/.test(e.message));
});

test('runCommandLogin: отмена завершает процесс с кодом cancelled', async () => {
  const notices = [];
  const { cancel, done } = run('wait', { onNotice: (p) => notices.push(p) });
  await waitFor(() => notices.length > 0);
  cancel();
  await assert.rejects(done, (e) => e.code === 'cancelled');
});

test('runCommandLogin: тайм-аут завершает процесс с кодом timeout', async () => {
  await assert.rejects(run('wait', { timeoutMs: 300 }).done, (e) => e.code === 'timeout');
});

test('runCommandLogin: ключи движка и authEnv в процесс входа не передаются', async () => {
  const saved = process.env.FAKE_API_KEY;
  const savedToken = process.env.FAKE_TOKEN;
  process.env.FAKE_API_KEY = 'secret-key';
  process.env.FAKE_TOKEN = 'secret-token';
  try {
    await run('env').done;
  } finally {
    if (saved === undefined) delete process.env.FAKE_API_KEY;
    else process.env.FAKE_API_KEY = saved;
    if (savedToken === undefined) delete process.env.FAKE_TOKEN;
    else process.env.FAKE_TOKEN = savedToken;
  }
});

test('runCommandLogin: prompt принимает код в stdin и завершает вход', async () => {
  const notices = [];
  const handle = run('stdin', { login: { prompt: true }, onNotice: (p) => notices.push(p) });
  await waitFor(() => notices.length > 0);
  assert.equal(notices[0].code, null, 'в ссылке код не напечатан — его присылает пользователь');
  assert.equal(handle.send('4/0GOOD-CODE-1234'), true);
  assert.equal(await handle.done, true);
  assert.equal(handle.send('ещё раз'), false, 'после завершения ввод не принимается');
});

test('runCommandLogin: неверный код — ошибка', async () => {
  const notices = [];
  const handle = run('stdin', { login: { prompt: true }, onNotice: (p) => notices.push(p) });
  await waitFor(() => notices.length > 0);
  handle.send('плохой-код');
  await assert.rejects(handle.done, (e) => e.code === 'failed' && /bad code/.test(e.message));
});

test('runCommandLogin: токен из вывода отдаётся в onToken, без токена вход не считается успешным', async () => {
  const notices = [];
  const login = { prompt: true, capture: 'token', tokenPattern: /CLAUDE_CODE_OAUTH_TOKEN=(\S+)/, tokenEnv: 'CLAUDE_CODE_OAUTH_TOKEN' };
  let token = null;
  const handle = run('token', { login, onNotice: (p) => notices.push(p), onToken: (value) => { token = value; } });
  await waitFor(() => notices.length > 0);
  handle.send('4/0GOOD-CODE-1234');
  await handle.done;
  assert.equal(token, 'sk-ant-oat01-TEST-TOKEN');

  const missing = run('token-missing', { login, onNotice: (p) => notices.push(p) });
  await waitFor(() => notices.length > 1);
  missing.send('4/0GOOD-CODE-1234');
  await assert.rejects(missing.done, (e) => e.code === 'failed' && /токен/.test(e.message));
});

test('runCommandLogin: после успешного входа пишется отметка входа', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-login-marker-'));
  const marker = join(dir, 'nested', '.acpgram-login');
  try {
    await run('ok', { login: { marker: () => marker } }).done;
    assert.equal(existsSync(marker), true);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('parseLoginNotice: ANSI escape-коды не попадают в URL и код', () => {
  const ansi = '\x1b[1mOpen \x1b[4mhttps://github.com/login/device\x1b[0m and enter code \x1b[32mABCD-1234\x1b[0m';
  assert.deepEqual(parseLoginNotice(ansi), { url: 'https://github.com/login/device', code: 'ABCD-1234' });
});
