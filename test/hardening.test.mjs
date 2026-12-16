import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dataDirModeOf, hardeningChecks, hardeningWarnIds, personalAccount } from '../src/hardening.mjs';

const base = { user: { username: 'bot', uid: 1000 }, inDocker: false, personal: () => false };
const by = (checks) => Object.fromEntries(checks.map((c) => [c.id, c.status]));

test('Linux: не root, bwrap, закрытая папка данных — всё ok', () => {
  const r = by(hardeningChecks({ ...base, platform: 'linux', sandbox: 'bwrap', dataDirMode: 0o700 }));
  assert.deepEqual(r, { admin: 'ok', account: 'ok', sandbox: 'ok', dataDir: 'ok' });
});

test('Linux: root, без песочницы, открытая папка — warn', () => {
  const r = by(hardeningChecks({ ...base, platform: 'linux', isAdmin: () => true, dataDirMode: 0o755 }));
  assert.deepEqual(r, { admin: 'warn', account: 'ok', sandbox: 'warn', dataDir: 'warn' });
});

test('Windows: песочницы нет — na (совет Docker), ACL определяет dataDir, личная учётная запись — warn', () => {
  const r = by(hardeningChecks({ ...base, platform: 'win32', personal: () => true, windowsProtected: true }));
  assert.deepEqual(r, { admin: 'ok', account: 'warn', sandbox: 'na', dataDir: 'ok' });
  assert.equal(by(hardeningChecks({ ...base, platform: 'win32', windowsProtected: false })).dataDir, 'warn');
  assert.equal(by(hardeningChecks({ ...base, platform: 'win32' })).dataDir, 'na');
});

test('Docker: песочница и учётная запись считаются обеспеченными контейнером', () => {
  const r = by(hardeningChecks({ ...base, platform: 'linux', inDocker: true, personal: () => true, dataDirMode: null }));
  assert.deepEqual(r, { admin: 'ok', account: 'ok', sandbox: 'ok', dataDir: 'na' });
});

test('исключение в проверке даёт na, а не падение', () => {
  const r = hardeningChecks({ ...base, platform: 'linux', isAdmin: () => { throw new Error('x'); }, personal: () => { throw new Error('y'); } });
  assert.equal(by(r).admin, 'na');
  assert.equal(by(r).account, 'na');
  assert.equal(r[0].key, 'hard.admin.na');
});

test('hardeningWarnIds: только admin и sandbox попадают в уведомление', () => {
  const checks = hardeningChecks({ ...base, platform: 'linux', isAdmin: () => true, dataDirMode: 0o777 });
  assert.deepEqual(hardeningWarnIds(checks), ['admin', 'sandbox']);
});

test('dataDirModeOf: Windows — null, ошибка stat — null', () => {
  assert.equal(dataDirModeOf('x', 'win32'), null);
  assert.equal(dataDirModeOf('x', 'linux', () => { throw new Error('no'); }), null);
  assert.equal(dataDirModeOf('x', 'linux', () => ({ mode: 0o40700 })), 0o700);
});

test('personalAccount: только надёжные признаки — Windows не гадает, Linux по uid и домашней папке, macOS — вошедший пользователь', () => {
  // Windows: у LocalSystem тоже есть Desktop, у доменной служебной учётной записи домен ≠ компьютер — по системе не отличить
  assert.equal(personalAccount({ platform: 'win32', user: { username: 'svc-acpgram', uid: -1 } }), null);
  assert.equal(personalAccount({ platform: 'win32', user: { username: 'SYSTEM', uid: -1 } }), false);
  assert.equal(personalAccount({ platform: 'linux', env: {}, user: { username: 'acpgram', uid: 998, homedir: '/var/lib/acpgram' } }), false);
  assert.equal(personalAccount({ platform: 'linux', env: {}, user: { username: 'anna', uid: 1001, homedir: '/home/anna' } }), true);
  assert.equal(personalAccount({ platform: 'linux', env: { SUDO_USER: 'anna' }, user: { username: 'bot', uid: 1002, homedir: '/srv/bot' } }), true);
  assert.equal(personalAccount({ platform: 'linux', env: {}, user: { username: 'bot', uid: 1002, homedir: '/srv/bot' } }), false);
  assert.equal(personalAccount({ platform: 'darwin', user: { username: 'anna', uid: 501 } }), true);
});

test('Windows: обычная учётная запись — na с подсказкой проверить вручную, а не ложное warn', () => {
  const [, account] = hardeningChecks({ platform: 'win32', user: { username: 'svc-acpgram', uid: -1 }, inDocker: false, windowsProtected: true });
  assert.equal(account.status, 'na');
  assert.deepEqual(account.vars, { user: 'svc-acpgram' });
});
