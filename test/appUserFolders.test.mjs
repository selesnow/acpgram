import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

process.env.ACPGRAM_HOME = mkdtempSync(join(tmpdir(), 'acpgram-uf-'));
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
// Все модули бота загружаются после установки ACPGRAM_HOME: статические импорты выполняются до кода модуля
// и успевали зафиксировать DATA_DIR = <репозиторий>/data, из-за чего тест открывал общую data/bot.db.
const { ensureUserFolders, inOtherUserFolder, inUserWritable, initApp, userWorkdir, userWritable, validateAppConfig, appConfig } = await import('../src/app/config.mjs');
const { appPermissionDecision } = await import('../src/app/permit.mjs');
const { identityEnv } = await import('../src/app/identity.mjs');
const { appRoleNote } = await import('../src/app/notes.mjs');
const { opencodeAppPermissions } = await import('../src/engines/helpers/opencode.mjs');

const base = { name: 'A', engines: { mode: 'fixed', default: 'gemini', allowed: { gemini: {} } }, writable: ['work/', 'out'], userFolders: true };
function setup(extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'acpfold-'));
  mkdirSync(join(dir, '.acpgram'));
  writeFileSync(join(dir, '.acpgram', 'app.json'), JSON.stringify({ ...base, ...extra }));
  initApp(dir, { engineIds: ['gemini'] });
  return dir;
}

test('валидация: userFolders — boolean, нужен writable; retentionDays по умолчанию 30', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpfold-'));
  try {
    const ok = validateAppConfig(base, { engineIds: ['gemini'], projectDir: dir });
    assert.equal(ok.config.userFolders, true);
    assert.equal(ok.config.retentionDays, 30);
    assert.equal(validateAppConfig({ ...base, retentionDays: 7 }, { engineIds: ['gemini'], projectDir: dir }).config.retentionDays, 7);
    assert.equal(validateAppConfig({ ...base, writable: [] }, { engineIds: ['gemini'], projectDir: dir }).ok, false);
    assert.equal(validateAppConfig({ ...base, userFolders: 'yes' }, { engineIds: ['gemini'], projectDir: dir }).ok, false);
    assert.equal(validateAppConfig({ ...base, userFolders: undefined }, { engineIds: ['gemini'], projectDir: dir }).config.userFolders, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('своя папка — запись разрешена, чужая и общая — нет; без userFolders всё как раньше', () => {
  const dir = setup();
  try {
    assert.deepEqual(userWritable(5), ['work/5/', 'out/5/']);
    assert.equal(inUserWritable(join(dir, 'work', '5', 'a.csv'), 5), true);
    assert.equal(inUserWritable(join(dir, 'work', '6', 'a.csv'), 5), false);
    assert.equal(inUserWritable(join(dir, 'work', 'a.csv'), 5), false);
    assert.equal(inOtherUserFolder(join(dir, 'work', '6', 'a.csv'), 5), true);
    assert.equal(inOtherUserFolder(join(dir, 'work', '5', 'a.csv'), 5), false);
    assert.equal(inOtherUserFolder(join(dir, 'README.md'), 5), false);
    const d2 = setup({ userFolders: false });
    assert.deepEqual(userWritable(5), ['work/', 'out/']);
    assert.equal(inUserWritable(join(d2, 'work', 'x'), 5), true);
    assert.equal(inOtherUserFolder(join(d2, 'work', '6', 'a'), 5), false);
    rmSync(d2, { recursive: true, force: true });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('решение по разрешению: запись в чужую папку отклоняется', () => {
  const dir = setup();
  try {
    const options = [{ optionId: 'a', kind: 'allow_once' }, { optionId: 'r', kind: 'reject_once' }];
    const decide = (p) => appPermissionDecision({ options, kind: 'edit', paths: [p], isWritable: (x) => inUserWritable(x, 5) });
    assert.equal(decide(join(dir, 'work', '5', 'ok.txt')).outcome, 'allowed');
    assert.equal(decide(join(dir, 'work', '6', 'no.txt')).outcome, 'rejected');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('папки создаются перед ходом, ACPGRAM_WORKDIR и правила OpenCode — по личным папкам', () => {
  const dir = setup();
  try {
    const made = ensureUserFolders(5);
    assert.equal(made.length, 2);
    assert.equal(existsSync(join(dir, 'work', '5')), true);
    const wd = userWorkdir(5);
    // бот хранит реальный путь папки приложения (macOS: /private/var, Windows: без коротких имён 8.3)
    assert.equal(wd, join(realpathSync.native(dir), 'work', '5'));
    assert.equal(identityEnv({ userId: 5, level: 'app', workdir: wd }).ACPGRAM_WORKDIR, wd);
    assert.equal(identityEnv({ userId: 5, level: 'app' }).ACPGRAM_WORKDIR, '');
    assert.deepEqual(opencodeAppPermissions(userWritable(5)).edit, { '*': 'deny', 'work/5/**': 'allow', 'out/5/**': 'allow' });
    assert.match(appRoleNote({ writable: userWritable(5), personal: true }), /ACPGRAM_WORKDIR/);
    assert.doesNotMatch(appRoleNote({ writable: ['work/'] }), /ACPGRAM_WORKDIR/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('очистка по сроку: старые файлы в личных папках удаляются, свежие остаются', async () => {
  const dir = setup({ retentionDays: 5 });
  try {
    mkdirSync(join(dir, 'work', '5'), { recursive: true });
    const oldF = join(dir, 'work', '5', 'old.txt');
    const newF = join(dir, 'work', '5', 'new.txt');
    writeFileSync(oldF, 'x');
    writeFileSync(newF, 'y');
    const old = new Date(Date.now() - 10 * 86400_000);
    utimesSync(oldF, old, old);
    const { cleanupUserFolders } = await import('../src/appFolders.mjs');
    assert.equal(await cleanupUserFolders(appConfig(), dir, Date.now(), () => true), 1);
    assert.equal(existsSync(oldF), false);
    assert.equal(existsSync(newF), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('[[send:]]: чужой личный файл отклоняется, свой и общий файл проекта — нет', async () => {
  process.env.TELEGRAM_BOT_TOKEN ??= 'test';
  process.env.ALLOWED_USER_ID ??= '1';
  const { resolveSendable } = await import('../src/files.mjs');
  const dir = setup();
  try {
    mkdirSync(join(dir, 'work', '5'), { recursive: true });
    mkdirSync(join(dir, 'work', '6'), { recursive: true });
    writeFileSync(join(dir, 'work', '5', 'mine.txt'), 'a');
    writeFileSync(join(dir, 'work', '6', 'theirs.txt'), 'b');
    writeFileSync(join(dir, 'readme.txt'), 'c');
    const deny = (f) => inOtherUserFolder(f, 5);
    const o = { cwd: dir, outbox: join(dir, 'outbox'), deny };
    assert.equal(resolveSendable(join(dir, 'work', '5', 'mine.txt'), o).ok, true);
    assert.equal(resolveSendable(join(dir, 'readme.txt'), o).ok, true);
    const r = resolveSendable(join(dir, 'work', '6', 'theirs.txt'), o);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'denied');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
