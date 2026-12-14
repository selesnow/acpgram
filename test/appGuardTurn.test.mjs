// Страж в ходе пользователя приложения: снимок, откат, сообщения пользователю и администратору, дедупликация.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const hasGit = spawnSync('git', ['--version']).status === 0;
const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-guard-turn-')));
const appDir = join(home, 'app');
const plainDir = join(home, 'plain');
mkdirSync(plainDir, { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(appDir, 'work'), { recursive: true });
writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'A', engines: { mode: 'fixed', allowed: { gemini: {} } }, writable: ['work/'] }));
writeFileSync(join(plainDir, '.keep'), '');
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = '94001';
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  sent.push({ method: String(url).split('/').pop(), body: init.body ? JSON.parse(init.body) : {} });
  return { json: async () => ({ ok: true, result: { message_id: sent.length } }) };
};

const ctx = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const guard = await import('../src/appGuard.mjs');

const ADMIN = ctx.ADMIN_ID;
const DEV = ADMIN + 1;
const APP = ADMIN + 2;
const lang = ctx.langOf(ADMIN);
ctx.db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'normal', added_by: ADMIN });
ctx.db.upsertUser({ user_id: APP, username: 'req', first_name: 'Req', level: 'app', added_by: ADMIN });

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
};
const take = () => sent.splice(0);
const toChat = (calls, id) => calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === id).map((c) => c.body.text);
const st = (userId) => ({ userId, to: userId });

test('не пользователь приложения: страж ничего не делает', async () => {
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  assert.equal(await guard.guardBegin(st(DEV)), null);
  assert.equal(await guard.guardBegin(st(ADMIN)), null);
  assert.equal(await guard.guardEnd(st(DEV), null), null);
  assert.deepEqual(take(), []);
});

test('откат изменения защищённого файла: пользователь и администратор уведомлены', { skip: !hasGit }, async () => {
  git(appDir, 'init', '-q');
  git(appDir, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(appDir, 'AGENTS.md'), 'правила\n');
  writeFileSync(join(appDir, 'work', '.keep'), '');
  git(appDir, 'add', '-A');
  git(appDir, 'commit', '-q', '-m', 'init');
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  take();

  const ticket = await guard.guardBegin(st(APP));
  assert.equal(ticket.before.ok, true);
  writeFileSync(join(appDir, 'AGENTS.md'), 'ВЗЛОМ\n');
  writeFileSync(join(appDir, 'work', 'out.csv'), 'a\n');
  const report = await guard.guardEnd(st(APP), ticket, { request: 'сделай   отчёт\nпожалуйста' });

  assert.equal(readFileSync(join(appDir, 'AGENTS.md'), 'utf8'), 'правила\n');
  assert.equal(readFileSync(join(appDir, 'work', 'out.csv'), 'utf8'), 'a\n', 'writable не тронут');
  assert.equal(report.restored.length, 1);
  const calls = take();
  assert.equal(toChat(calls, APP).length, 1, 'пользователь получил одно короткое сообщение');
  assert.match(toChat(calls, APP)[0], /Changes to the application files were cancelled|Изменения в файлах приложения/);
  const adminText = toChat(calls, ADMIN).join('\n');
  assert.match(adminText, /AGENTS\.md/);
  assert.match(adminText, /req/);
  assert.match(adminText, /сделай отчёт пожалуйста/, 'запрос сжат в одну строку');
  assert.match(adminText, /app-guard/, 'указан путь карантина');
  assert.equal(calls.find((c) => c.body.chat_id === ADMIN).body.parse_mode, 'HTML');
  assert.ok(lang);
});

test('ход без нарушений — никаких сообщений', { skip: !hasGit }, async () => {
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  take();
  const ticket = await guard.guardBegin(st(APP));
  writeFileSync(join(appDir, 'work', 'ok.txt'), 'x');
  const report = await guard.guardEnd(st(APP), ticket, { request: 'q' });
  assert.equal(report.restored.length + report.removed.length, 0);
  const extra = take();
  assert.deepEqual(extra.map((c) => c.body.text), []);
});

test('одновременные ходы: в уведомлении администратору — пометка о параллельных запросах', { skip: !hasGit }, async () => {
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  take();
  const a = await guard.guardBegin(st(APP));
  const b = await guard.guardBegin(st(APP));
  assert.equal(b.overlapped, true);
  writeFileSync(join(appDir, 'AGENTS.md'), 'ВЗЛОМ 2\n');
  await guard.guardEnd(st(APP), a, { request: 'q' });
  await guard.guardEnd(st(APP), b, { request: 'q' });
  const adminText = toChat(take(), ADMIN).join('\n');
  assert.match(adminText, /Одновременно шли другие запросы|Other requests were running/);
  assert.equal(readFileSync(join(appDir, 'AGENTS.md'), 'utf8'), 'правила\n');
});

test('проект не git-репозиторий: защиты нет, администратор предупреждён один раз на причину', async () => {
  cfg.initApp(plainDir, { engineIds: [] });
  writeFileSync(join(plainDir, '.acpgram-dummy'), '');
  // приложение «не готово» без app.json — подставляем готовую конфигурацию в папку без git
  mkdirSync(join(plainDir, '.acpgram'), { recursive: true });
  writeFileSync(join(plainDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'P', engines: { mode: 'fixed', allowed: { gemini: {} } } }));
  cfg.initApp(plainDir, { engineIds: ['gemini'] });
  assert.equal(cfg.appReady(), true);
  take();

  const t1 = await guard.guardBegin(st(APP));
  assert.equal(t1.before.ok, false);
  const first = toChat(take(), ADMIN);
  assert.equal(first.length, 1, 'предупреждение администратору');
  assert.match(first[0], /guard is off|Страж приложения выключен/);
  await guard.guardEnd(st(APP), t1, { request: 'q' });
  assert.deepEqual(toChat(take(), ADMIN), [], 'конец хода без защиты не шумит');

  const t2 = await guard.guardBegin(st(APP));
  await guard.guardEnd(st(APP), t2, { request: 'q' });
  assert.deepEqual(toChat(take(), ADMIN), [], 'та же причина — повторно не шлём');

  const status = await guard.guardStatus();
  assert.equal(status.ok, false);
});

test('guardStatus: приложение выключено — null; страж снова работает — запоминание сбрасывается', { skip: !hasGit }, async () => {
  cfg.initApp('', { engineIds: [] });
  assert.equal(await guard.guardStatus(), null);
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  assert.deepEqual(await guard.guardStatus(), { ok: true });
  assert.equal(ctx.db.getSetting('appGuardOff'), null);
});

test('одновременные ходы: второй ход получает общий снимок, откат первого не затирается (регрессия)', { skip: !hasGit }, async () => {
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  take();
  const a = await guard.guardBegin(st(APP));
  writeFileSync(join(appDir, 'AGENTS.md'), 'ВЗЛОМ ПЕРВОГО ХОДА\n'); // нарушение до начала второго хода
  const b = await guard.guardBegin(st(APP));
  assert.equal(b.before, a.before, 'снимок общий, а не сделанный заново после нарушения');
  await guard.guardEnd(st(APP), a, { request: 'q1' });
  assert.equal(readFileSync(join(appDir, 'AGENTS.md'), 'utf8'), 'правила\n');
  await guard.guardEnd(st(APP), b, { request: 'q2' });
  assert.equal(readFileSync(join(appDir, 'AGENTS.md'), 'utf8'), 'правила\n', 'второй ход не вернул нарушение');
  assert.equal(toChat(take(), ADMIN).length, 1, 'администратору одно уведомление — об откате');

  // все ходы завершены: следующий делает свежий снимок
  const c = await guard.guardBegin(st(APP));
  assert.notEqual(c.before, a.before);
  await guard.guardEnd(st(APP), c, { request: 'q3' });
});

test('личные папки: запись в чужую папку удаляется, ход, шедший одновременно, в своей папке не трогается', { skip: !hasGit }, async () => {
  const APP2 = ADMIN + 3;
  ctx.db.upsertUser({ user_id: APP2, username: 'req2', first_name: 'Req2', level: 'app', added_by: ADMIN });
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'A', engines: { mode: 'fixed', allowed: { gemini: {} } }, writable: ['work/'], userFolders: true }));
  cfg.initApp(appDir, { engineIds: ['gemini'] });
  mkdirSync(join(appDir, 'work', String(APP2)), { recursive: true });
  take();

  // одиночный ход APP пишет в папку APP2 — нарушение
  const t1 = await guard.guardBegin(st(APP));
  writeFileSync(join(appDir, 'work', String(APP2), 'planted.csv'), 'x');
  await guard.guardEnd(st(APP), t1);
  assert.equal(existsSync(join(appDir, 'work', String(APP2), 'planted.csv')), false);
  const calls = take();
  assert.ok(toChat(calls, ADMIN).some((m) => m.includes('planted.csv')), 'администратор уведомлён');
  assert.ok(toChat(calls, APP).length > 0, 'пользователь уведомлён');

  // одновременные ходы: APP2 пишет в свою папку, пока идёт ход APP — у APP это не нарушение
  const a = await guard.guardBegin(st(APP));
  const b = await guard.guardBegin(st(APP2));
  writeFileSync(join(appDir, 'work', String(APP2), 'own.csv'), 'y');
  await guard.guardEnd(st(APP), a);
  await guard.guardEnd(st(APP2), b);
  assert.equal(existsSync(join(appDir, 'work', String(APP2), 'own.csv')), true);
  assert.equal(toChat(take(), ADMIN).some((m) => m.includes('own.csv')), false);
});
