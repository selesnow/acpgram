import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ENGINES } from '../src/engines.mjs';
import { DatabaseSync } from 'node:sqlite';
import { opencodeAuthPath, opencodeClearDbAuth, opencodeDbHasAuth, opencodeDbPath, opencodeHasLogin, opencodeLoginMarker, opencodeLoginSig, opencodePersonalDirs, opencodePersonalHasLogin, opencodePersonalLogout, opencodePersonalMarker, opencodePersonalWipe } from '../src/engines/helpers/opencode.mjs';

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

/** База OpenCode 2.x с входом и сессией (схема таблиц как у OpenCode 2.4). */
function seedOpencodeDb(dataHome) {
  mkdirSync(join(dataHome, 'opencode'), { recursive: true });
  const db = new DatabaseSync(opencodeDbPath(dataHome));
  db.exec(`CREATE TABLE account (id text PRIMARY KEY, email text NOT NULL, url text NOT NULL, access_token text NOT NULL, refresh_token text NOT NULL, token_expiry integer, time_created integer NOT NULL, time_updated integer NOT NULL);
    CREATE TABLE account_state (id integer PRIMARY KEY, active_account_id text REFERENCES account(id) ON DELETE SET NULL, active_org_id text);
    CREATE TABLE credential (id text PRIMARY KEY, integration_id text, label text NOT NULL, value text NOT NULL, connector_id text, method_id text, active integer, time_created integer NOT NULL, time_updated integer NOT NULL);
    CREATE TABLE session_v2 (id text PRIMARY KEY, title text);`);
  db.prepare('INSERT INTO credential VALUES (?, ?, ?, ?, NULL, ?, 1, 1, 1)').run('cred1', 'github-copilot', 'GitHub', '{"type":"oauth"}', 'device');
  db.prepare('INSERT INTO account VALUES (?, ?, ?, ?, ?, NULL, 1, 1)').run('acc1', 'user@example.com', 'https://opencode.ai', 'a', 'r');
  db.prepare('INSERT INTO account_state VALUES (1, ?, NULL)').run('acc1');
  db.prepare('INSERT INTO session_v2 VALUES (?, ?)').run('s1', 'история');
  db.close();
}

test('OpenCode: личный вход своим сервером (--standalone), выход удаляет вход из opencode.db и сохраняет сессии', () => {
  const personal = ENGINES.opencode.personal;
  assert.ok(personal.login.command.includes('--standalone'), 'вход сотрудника не идёт через общую службу OpenCode');
  assert.equal(ENGINES.opencode.loginFromBot.command.includes('--standalone'), false, 'общий вход администратора — как раньше');

  const homes = mkdtempSync(join(tmpdir(), 'acpgram-opencode-personal-'));
  try {
    const user = 77;
    const dataHome = opencodePersonalDirs(user, homes).XDG_DATA_HOME;
    assert.equal(opencodePersonalHasLogin(user, homes), false);
    seedOpencodeDb(dataHome);
    writeFileSync(opencodePersonalMarker(user, homes), 'ok\n');
    assert.equal(opencodeDbHasAuth(dataHome), true);
    assert.equal(opencodePersonalHasLogin(user, homes), true);

    rmSync(opencodePersonalMarker(user, homes));
    assert.equal(opencodePersonalHasLogin(user, homes), true, 'вход в opencode.db виден и без отметки бота');

    opencodePersonalLogout(user, homes);
    assert.equal(opencodeDbHasAuth(dataHome), false, 'записи входа удалены');
    assert.equal(opencodePersonalHasLogin(user, homes), false);
    const db = new DatabaseSync(opencodeDbPath(dataHome), { readOnly: true });
    try {
      assert.equal(Number(db.prepare('SELECT COUNT(*) AS n FROM session_v2').get().n), 1, 'сессии остаются');
    } finally {
      db.close();
    }
    assert.equal(opencodeClearDbAuth(join(homes, 'нет')), 0, 'нет базы — нечего удалять');
  } finally {
    rmSync(homes, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('opencodePersonalWipe: убирает папку opencode во всех XDG-каталогах и не трогает чужие', () => {
  const homes = mkdtempSync(join(tmpdir(), 'acpgram-opencode-wipe-'));
  try {
    const user = 78;
    const dirs = Object.values(opencodePersonalDirs(user, homes));
    for (const dir of dirs) {
      mkdirSync(join(dir, 'opencode'), { recursive: true });
      writeFileSync(join(dir, 'opencode', 'file.txt'), 'x');
      mkdirSync(join(dir, 'other-engine'), { recursive: true });
      writeFileSync(join(dir, 'other-engine', 'keep.txt'), 'y');
    }
    opencodePersonalWipe(user, homes);
    for (const dir of dirs) {
      assert.equal(existsSync(join(dir, 'opencode')), false, `${dir}: папка opencode удалена`);
      assert.equal(existsSync(join(dir, 'other-engine', 'keep.txt')), true, `${dir}: чужая папка осталась`);
    }
    assert.doesNotThrow(() => opencodePersonalWipe(user, homes), 'повторный вызов безопасен');
  } finally {
    rmSync(homes, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
