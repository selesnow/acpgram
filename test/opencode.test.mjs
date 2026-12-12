import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ENGINES } from '../src/engines.mjs';
import { opencodeAuthPath, opencodeHasLogin, opencodeLoginMarker, opencodeLoginSig } from '../src/engines/helpers/opencode.mjs';

const base = mkdtempSync(join(tmpdir(), 'acpgram-opencode-login-'));
const data = mkdtempSync(join(tmpdir(), 'acpgram-opencode-data-'));

after(() => {
  for (const dir of [base, data]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('opencodeHasLogin: auth.json старой версии или отметка входа бота', () => {
  const env = { XDG_DATA_HOME: data };
  assert.equal(opencodeHasLogin(env, base), false);
  mkdirSync(join(data, 'opencode'), { recursive: true });
  writeFileSync(opencodeAuthPath(env), JSON.stringify({ anthropic: { type: 'oauth', access: 'tok' } }));
  assert.equal(opencodeHasLogin(env, base), true, 'auth.json старой версии');
  rmSync(opencodeAuthPath(env));
  assert.equal(opencodeHasLogin(env, base), false);
  mkdirSync(join(base, 'opencode'), { recursive: true });
  writeFileSync(opencodeLoginMarker(base), 'ok\n');
  assert.equal(opencodeHasLogin(env, base), true, 'отметка /login');
});

test('opencodeLoginSig: none без отметки и меняется после входа', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-opencode-sig-'));
  try {
    assert.equal(opencodeLoginSig(dir), 'none');
    mkdirSync(join(dir, 'opencode'), { recursive: true });
    writeFileSync(opencodeLoginMarker(dir), 'ok\n');
    assert.match(opencodeLoginSig(dir), /^\d+$/);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('ENGINES.opencode: вход из бота — device-flow GitHub Copilot, общий для сервера', () => {
  const login = ENGINES.opencode.loginFromBot;
  assert.deepEqual(login.command, ['auth', 'login', 'github-copilot', '--method', 'device', '--answer', 'deploymentType=github.com']);
  assert.equal(login.admin, true);
  assert.equal(login.marker(), opencodeLoginMarker());
});
