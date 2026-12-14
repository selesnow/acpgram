import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

// appFolders открывает базу бота (известные пользователи) — только во временной папке, не в рабочей
const home = mkdtempSync(join(tmpdir(), 'acpgram-fg-'));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
const { folderOf, foreignChanges, removeForeign, snapshotFolders, writableOf } = await import('../src/app/folderGuard.mjs');
const { cleanupUserFolders, isKnownUserFolder, isUserFolderName } = await import('../src/appFolders.mjs');
const { inOtherUserFolder } = await import('../src/app/config.mjs');
const { db } = await import('../src/ctx.mjs');
after(() => {
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const writable = ['work/', 'out/'];
const tmp = () => mkdtempSync(join(tmpdir(), 'acpfg-'));
const put = (dir, rel, data = 'x') => {
  const p = join(dir, ...rel.split('/'));
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, data);
  return p;
};
const users = (...ids) => (name) => ids.includes(name);

test('folderOf и writableOf: самая длинная папка writable, вложенные папки не путаются', () => {
  assert.equal(folderOf('work/5/a.csv', writable), '5');
  assert.equal(folderOf('work/a.csv', writable), null);
  assert.equal(folderOf('src/a.R', writable), null);
  const nested = ['out/', 'out/sub/'];
  assert.equal(writableOf('out/sub/42/r.csv', nested), 'out/sub/');
  assert.equal(folderOf('out/sub/42/r.csv', nested), '42');
  assert.equal(folderOf('out/42/r.csv', nested), '42');
  const cfg = { userFolders: true, writable: nested };
  const proj = tmp();
  try {
    assert.equal(inOtherUserFolder(join(proj, 'out', 'sub', '42', 'r.csv'), 42, cfg, proj), false, 'своя папка во вложенной writable');
    assert.equal(inOtherUserFolder(join(proj, 'out', 'sub', '43', 'r.csv'), 42, cfg, proj), true);
  } finally {
    rmSync(proj, { recursive: true, force: true });
  }
});

test('страж папок: удаляется только новое в папке другого пользователя, остальное — сообщается', async () => {
  const dir = tmp();
  try {
    put(dir, 'work/6/theirs.csv', 'old');
    put(dir, 'work/6/gone.csv');
    put(dir, 'work/templates/t.xlsx');
    const before = await snapshotFolders(dir, writable);
    put(dir, 'work/5/mine.csv'); // своё — не нарушение
    put(dir, 'work/6/planted.csv', 'evil');
    put(dir, 'work/6/theirs.csv', 'changed-content');
    rmSync(join(dir, 'work', '6', 'gone.csv'));
    put(dir, 'work/templates/new.txt'); // корень/папка данных: мог записать разработчик или плановый скрипт
    put(dir, 'work/2024/archive.csv'); // числовая папка данных, не пользователь
    const after = await snapshotFolders(dir, writable);
    const diff = foreignChanges(before, after, { writable, allowed: new Set(['5']), isUserDir: users('5', '6') });
    assert.deepEqual(diff.removable, ['work/6/planted.csv']);
    assert.deepEqual(diff.added.sort(), ['work/2024/archive.csv', 'work/templates/new.txt']);
    assert.deepEqual(diff.changed, ['work/6/theirs.csv']);
    assert.deepEqual(diff.deleted, ['work/6/gone.csv']);
    const q = join(dir, 'quarantine');
    const res = removeForeign(dir, diff.removable, q);
    assert.deepEqual(res.removed, ['work/6/planted.csv']);
    assert.equal(existsSync(join(dir, 'work', '6', 'planted.csv')), false);
    assert.equal(existsSync(join(q, 'work', '6', 'planted.csv')), true);
    assert.equal(existsSync(join(dir, 'work', 'templates', 'new.txt')), true, 'чужое вне личных папок не удаляется');
    // ход, шедший одновременно, не нарушает: его папка считается своей
    const peers = foreignChanges(before, after, { writable, allowed: new Set(['5', '6']), isUserDir: users('5', '6') });
    assert.deepEqual(peers.removable, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('removeForeign: без копии в карантин файл не удаляется', () => {
  const dir = tmp();
  try {
    put(dir, 'work/6/big.bin', Buffer.alloc(5 * 1024 * 1024 + 1));
    const res = removeForeign(dir, ['work/6/big.bin'], join(dir, 'q'));
    assert.deepEqual(res, { removed: [], skipped: ['work/6/big.bin'], quarantine: null });
    assert.equal(existsSync(join(dir, 'work', '6', 'big.bin')), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('страж папок: при неполном снимке ничего не сравнивается', async () => {
  const dir = tmp();
  try {
    for (let i = 0; i < 5; i++) put(dir, `work/6/f${i}.txt`);
    const before = await snapshotFolders(dir, writable, 3);
    assert.equal(before.truncated, true);
    put(dir, 'work/6/new.txt');
    const diff = foreignChanges(before, await snapshotFolders(dir, writable, 3), { writable, allowed: new Set(['5']), isUserDir: users('6') });
    assert.deepEqual([diff.truncated, diff.removable, diff.added, diff.deleted], [true, [], [], []]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('очистка: только папки известных пользователей; файлы приложения и числовые папки данных не трогаются', async () => {
  const dir = tmp();
  try {
    const old = new Date(Date.now() - 40 * 86400_000);
    const age = (p) => utimesSync(p, old, old);
    const tpl = put(dir, 'work/templates/report.xlsx');
    age(tpl);
    const archive = put(dir, 'work/2024/archive.csv');
    age(archive);
    const oldFile = put(dir, 'work/5/old.csv');
    age(oldFile);
    const fresh = put(dir, 'work/5/sub/fresh.csv');
    age(join(dir, 'work', '5', 'sub')); // каталог старый, файл в нём свежий
    const oldNested = put(dir, 'work/5/deep/a/old.txt');
    age(oldNested);
    const config = { userFolders: true, retentionDays: 30, writable };
    const n = await cleanupUserFolders(config, dir, Date.now(), users('5'));
    assert.equal(n, 2);
    assert.equal(existsSync(tpl), true, 'шаблон приложения цел');
    assert.equal(existsSync(archive), true, 'числовая папка данных цела');
    assert.equal(existsSync(oldFile), false);
    assert.equal(existsSync(fresh), true, 'свежий файл в старом каталоге цел');
    assert.equal(existsSync(join(dir, 'work', '5', 'deep')), false, 'опустевшие каталоги убраны');
    assert.equal(isUserFolderName('12345'), true);
    assert.equal(isUserFolderName('templates'), false);
    // по умолчанию личная папка — только у пользователя из базы
    db.upsertUser({ user_id: 777001, username: 'u', first_name: 'U', level: 'app', added_by: 1 });
    assert.equal(isKnownUserFolder('777001'), true);
    assert.equal(isKnownUserFolder('2024'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
