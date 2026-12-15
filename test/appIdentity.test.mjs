import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDENTITY_ENV_KEYS, identityEnv } from '../src/app/identity.mjs';
import { sandboxEnv } from '../src/sandbox.mjs';

test('identityEnv: роли admin / developer / app и значения', () => {
  const app = identityEnv({ userId: 5, username: 'ivan', firstName: 'Иван', level: 'app', lang: 'ru' });
  assert.deepEqual(app, { ACPGRAM_USER_ID: '5', ACPGRAM_USERNAME: 'ivan', ACPGRAM_FIRST_NAME: 'Иван', ACPGRAM_LEVEL: 'app', ACPGRAM_ROLE: 'app', ACPGRAM_LANG: 'ru', ACPGRAM_WORKDIR: '', ACPGRAM_EMAIL: '', ACPGRAM_TZ: '' });
  const withProfile = identityEnv({ userId: 5, level: 'app', email: 'ivan@company.com', tz: 'Europe/Kyiv' });
  assert.equal(withProfile.ACPGRAM_EMAIL, 'ivan@company.com');
  assert.equal(withProfile.ACPGRAM_TZ, 'Europe/Kyiv');
  assert.equal(identityEnv({ userId: 6, level: 'normal' }).ACPGRAM_ROLE, 'developer');
  const admin = identityEnv({ userId: 7, level: 'full', admin: true });
  assert.equal(admin.ACPGRAM_ROLE, 'admin');
  assert.equal(admin.ACPGRAM_LEVEL, 'admin');
  assert.deepEqual(Object.keys(app), IDENTITY_ENV_KEYS);
});

test('identityEnv: пустые значения — пустые строки, управляющие символы и длина ограничены', () => {
  const e = identityEnv({ userId: 1, username: null, firstName: 'a\nb\u0000c', level: 'read' });
  assert.equal(e.ACPGRAM_USERNAME, '');
  assert.equal(e.ACPGRAM_FIRST_NAME, 'a b c');
  assert.equal(identityEnv({ userId: 1, firstName: 'x'.repeat(500) }).ACPGRAM_FIRST_NAME.length, 200);
});

test('песочница: личность проходит, чужие ACPGRAM_* и секреты — нет', () => {
  const env = sandboxEnv(
    { PATH: '/usr/bin', ...identityEnv({ userId: 5, username: 'ivan', level: 'app' }), ACPGRAM_DEBUG: '1', ACPGRAM_SECRET: 'x', TELEGRAM_BOT_TOKEN: 'tok' },
    { home: '/h', nodeDir: '/n' },
  );
  assert.equal(env.ACPGRAM_USER_ID, '5');
  assert.equal(env.ACPGRAM_ROLE, 'app');
  assert.equal(env.ACPGRAM_USERNAME, 'ivan');
  const withProfile = sandboxEnv({ PATH: '/usr/bin', ...identityEnv({ userId: 5, level: 'app', email: 'a@b.co', tz: 'UTC' }) }, { home: '/h', nodeDir: '/n' });
  assert.equal(withProfile.ACPGRAM_EMAIL, 'a@b.co', 'email и пояс проходят в песочницу как переменные личности');
  assert.equal(withProfile.ACPGRAM_TZ, 'UTC');
  assert.equal(env.ACPGRAM_DEBUG, undefined);
  assert.equal(env.ACPGRAM_SECRET, undefined);
  assert.equal(env.TELEGRAM_BOT_TOKEN, undefined);
});
