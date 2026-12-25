// Папка проектов у каждого сотрудника своя: весь корень, папка по ID или любая папка внутри корня (scripts/ice, scripts/team/anna).
// Общий режим USER_WORKSPACES здесь выключен: настройка сотрудника важнее него.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-ur-')));
const root = join(home, 'scripts');
mkdirSync(join(root, 'ice', 'site'), { recursive: true });
mkdirSync(join(root, 'team', 'anna', 'app'), { recursive: true });
mkdirSync(join(root, 'bot', 'data'), { recursive: true });
writeFileSync(join(root, 'bot', '.env'), 'X=1');
mkdirSync(join(home, 'outside'));
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = root;
delete process.env.USER_WORKSPACES;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';

const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ json: async () => ({ ok: true, result: { message_id: 1 } }) });

const ctx = await import('../src/ctx.mjs');
const S = await import('../src/state.mjs');
const R = await import('../src/userRoots.mjs');
const P = await import('../src/projects.mjs');

const ADMIN = ctx.ADMIN_ID;
const [IVAN, TEAM, WIDE, PLAIN] = [3001, 3002, 3003, 3004].map((id) => (id === ADMIN ? id + 100 : id));
for (const [id, name] of [[IVAN, 'ivan'], [TEAM, 'team'], [WIDE, 'wide'], [PLAIN, 'plain']]) {
  ctx.db.upsertUser({ user_id: id, username: name, first_name: name, level: 'normal', added_by: ADMIN });
  ctx.setLang(id, 'ru');
}

after(() => {
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true });
});

test('без настройки — как раньше: общий корень', () => {
  assert.equal(P.USER_WORKSPACES, false);
  assert.equal(S.rootOf(PLAIN), root);
  assert.equal(S.isRestricted(PLAIN), false);
  assert.equal(S.errorRootOf(PLAIN), null);
});

test('assignRoot: у каждого сотрудника свой корень на любом уровне, у кого-то — весь', () => {
  assert.deepEqual(R.assignRoot(IVAN, 'custom', 'ice'), { ok: true });
  assert.deepEqual(R.assignRoot(TEAM, 'custom', 'team\\anna'), { ok: true });
  assert.deepEqual(R.assignRoot(WIDE, 'shared'), { ok: true });
  assert.equal(S.rootOf(IVAN), join(root, 'ice'));
  assert.equal(S.rootOf(TEAM), join(root, 'team', 'anna'), 'обратные слеши тоже принимаются');
  assert.equal(ctx.db.getUser(TEAM).root_path, 'team/anna', 'путь хранится нормализованным, от корня');
  assert.equal(S.rootOf(WIDE), root);
  assert.equal(S.rootOf(PLAIN), root);
  assert.equal(S.rootOf(ADMIN), root);
  assert.equal(S.isRestricted(IVAN), true);
  assert.equal(S.isRestricted(WIDE), false);
  assert.equal(S.errorRootOf(IVAN), join(root, 'ice'), 'путь сервера в ошибках скрывается');
  assert.equal(S.errorRootOf(WIDE), null);
  assert.equal(S.getState(IVAN, IVAN).project, join(root, 'ice'), 'начинает в своей папке');
});

test('пути: от своей папки, подпись с понятным именем', () => {
  assert.equal(S.userPath(IVAN, join(root, 'ice'), 'ru'), 'Моё пространство (ice)');
  assert.equal(S.userPath(IVAN, join(root, 'ice', 'site'), 'ru'), 'site');
  assert.equal(S.userPath(TEAM, join(root, 'team', 'anna', 'app'), 'ru'), 'app');
  assert.equal(S.topicProject(TEAM, join(root, 'team', 'anna'), 'en'), 'My workspace (anna)');
  assert.equal(S.userPath(WIDE, join(root, 'ice'), 'ru'), 'ice', 'весь корень — путь от корня');
});

test('чужие папки недоступны, а вложенная — видна владельцу внешней', () => {
  assert.equal(P.insideRoot(join(root, 'team'), S.rootOf(IVAN)), null);
  assert.equal(P.insideRoot(join(root, 'team', 'anna'), S.rootOf(IVAN)), null);
  assert.equal(P.insideRoot(join(root, 'ice', 'site'), S.rootOf(IVAN)), join(root, 'ice', 'site'));
  assert.equal(P.insideRoot(join(root, 'ice'), S.rootOf(TEAM)), null);
  // назначим внешнюю папку: вложенная папка другого сотрудника ей видна — иерархия, как в планировщике
  assert.deepEqual(R.assignRoot(PLAIN, 'custom', 'team'), { ok: true });
  assert.equal(P.insideRoot(join(root, 'team', 'anna', 'app'), S.rootOf(PLAIN)), join(root, 'team', 'anna', 'app'));
  assert.equal(P.insideRoot(join(root, 'ice'), S.rootOf(PLAIN)), null);
  assert.deepEqual(R.assignRoot(PLAIN, null), { ok: true });
  assert.equal(S.rootOf(PLAIN), root, 'сброс — снова по общей настройке');
});

test('смена папки закрывает сессии и сбрасывает проект, оказавшийся вне нового корня', () => {
  const st = S.getState(IVAN, IVAN);
  S.saveProject(st, join(root, 'ice', 'site'));
  st.agent = null;
  assert.deepEqual(R.assignRoot(IVAN, 'custom', 'team/anna'), { ok: true });
  assert.equal(st.project, join(root, 'team', 'anna'), 'старый проект вне корня заменён корнем');
  assert.equal(st.resumeId, null);
  assert.deepEqual(S.recentProjects(st), [], 'недавние вне нового корня не показываются');
  assert.deepEqual(R.assignRoot(IVAN, 'custom', 'ice'), { ok: true });
});

test('assignRoot отказывает: нет папки, ссылка, плохой путь, чужой режим, нет сотрудника', () => {
  const bad = (mode, rel) => R.assignRoot(IVAN, mode, rel).code;
  assert.equal(bad('custom', 'нет-такой'), 'missing');
  assert.equal(bad('custom', '../outside'), 'path');
  assert.equal(bad('custom', 'C:\\Windows'), 'path');
  assert.equal(bad('custom', ''), 'path');
  assert.equal(bad('мусор', ''), 'mode');
  assert.equal(R.assignRoot(999999, 'shared').code, 'noUser');
  assert.equal(S.rootOf(IVAN), join(root, 'ice'), 'после отказов настройка не изменилась');
  try {
    symlinkSync(join(home, 'outside'), join(root, 'link'), 'junction');
    assert.equal(bad('custom', 'link'), 'link', 'junction наружу нельзя назначить');
  } catch {
    /* нет прав на ссылки */
  }
});

test('checkCustomRoot: секреты бота и данные', () => {
  const secret = join(root, 'ice', 'site', '.env');
  assert.equal(R.checkCustomRoot('ice', root, [secret]).code, 'secret', 'секрет в подпапке');
  assert.equal(R.checkCustomRoot('ice/site', root, [join(root, 'ice', 'other.env')]).ok, true);
  assert.equal(R.checkRootDir(join(root, 'ice')).ok, true);
  assert.equal(R.checkRootDir(root).ok, false, 'сам корень не «своя папка»');
  assert.equal(R.checkRootDir(join(home, 'outside')).ok, false);
});

test('битая настройка в базе закрывает доступ, а не открывает корень', () => {
  ctx.db.setUserRoot(TEAM, 'custom', '../outside');
  assert.notEqual(S.rootOf(TEAM), root);
  assert.equal(P.insideRoot(join(root, 'ice'), S.rootOf(TEAM)), null);
  assert.equal(P.insideRoot(S.rootOf(TEAM), S.rootOf(TEAM)), null);
  assert.equal(S.isRestricted(TEAM), true);
  // папку удалили: корень не существует — тоже закрыт
  ctx.db.setUserRoot(TEAM, 'custom', 'team/anna');
  rmSync(join(root, 'team', 'anna'), { recursive: true });
  assert.equal(P.insideRoot(S.rootOf(TEAM), S.rootOf(TEAM)), null);
});

test('режим «по ID» у одного сотрудника при общем shared у остальных', () => {
  assert.deepEqual(R.assignRoot(WIDE, 'id'), { ok: true });
  assert.equal(S.rootOf(WIDE), join(root, String(WIDE)));
  assert.equal(S.isRestricted(WIDE), true);
  assert.equal(S.rootOf(PLAIN), root);
});

test('ownsRoot: личная и единоличная своя папка — «своя»; общая с другим сотрудником — нет (права по уровню)', () => {
  const [ANNA, BOB] = [3011, 3012];
  for (const [id, name] of [[ANNA, 'anna'], [BOB, 'bob']]) {
    ctx.db.upsertUser({ user_id: id, username: name, first_name: name, level: id === BOB ? 'read' : 'normal', added_by: ADMIN });
    ctx.setLang(id, 'ru');
  }
  mkdirSync(join(root, 'shared-team'), { recursive: true });
  assert.deepEqual(R.assignRoot(ANNA, 'custom', 'shared-team'), { ok: true });
  assert.equal(S.ownsRoot(ANNA), true, 'пока папка только у Анны — её своя');
  assert.deepEqual(R.assignRoot(BOB, 'custom', 'shared-team'), { ok: true });
  assert.equal(S.ownsRoot(ANNA), false, 'папка общая — права по уровню доступа');
  assert.equal(S.ownsRoot(BOB), false, '«Чтение» не получает запись в файлы Анны');
  assert.deepEqual(R.assignRoot(BOB, 'id'), { ok: true });
  assert.equal(S.ownsRoot(BOB), true, 'личная папка по ID — своя');
  assert.equal(S.ownsRoot(ANNA), true);
  assert.equal(S.ownsRoot(PLAIN), false, 'общий корень — не своя');
  assert.equal(S.ownsRoot(ADMIN), false);
});

test('assignRoot: то же назначение повторно ничего не меняет и не закрывает сессии', () => {
  assert.equal(ctx.db.getUser(IVAN).root_path, 'ice', 'после прошлых тестов уже ice');
  const st = S.getState(IVAN, IVAN);
  st.resumeId = 'keep-me';
  assert.deepEqual(R.assignRoot(IVAN, 'custom', 'ice'), { ok: true, unchanged: true });
  assert.deepEqual(R.assignRoot(IVAN, 'custom', 'ice/'), { ok: true, unchanged: true }, 'путь нормализуется перед сравнением');
  assert.equal(st.resumeId, 'keep-me', 'состояние не тронуто');
  assert.deepEqual(R.assignRoot(WIDE, 'id'), { ok: true, unchanged: true });
  assert.deepEqual(R.assignRoot(PLAIN, null), { ok: true, unchanged: true });
});

test('overlaps: пересечения в обе стороны, личные папки по ID тоже', () => {
  const [OUT, IN] = [3021, 3022];
  for (const id of [OUT, IN]) ctx.db.upsertUser({ user_id: id, username: `u${id}`, first_name: `u${id}`, level: 'normal', added_by: ADMIN });
  mkdirSync(join(root, 'dept', 'anna'), { recursive: true });
  assert.deepEqual(R.assignRoot(IN, 'custom', 'dept/anna'), { ok: true });
  const names = (list) => list.map((u) => u.user_id).sort();
  assert.deepEqual(names(R.overlaps(OUT, 'dept').inner), [IN], 'назначаем dept — внутри окажется пространство IN');
  assert.deepEqual(names(R.overlaps(OUT, 'dept').outer), []);
  assert.deepEqual(names(R.overlaps(OUT, 'dept/anna/sub').outer), [IN], 'вложенная в чужую — чужая её содержит');
  assert.deepEqual(names(R.overlaps(OUT, 'dept/anna').outer), [IN], 'совпадение — тоже пересечение');
  assert.deepEqual(names(R.overlaps(OUT, 'other').outer.concat(R.overlaps(OUT, 'other').inner)), []);
  // личная папка по ID другого сотрудника
  assert.deepEqual(R.assignRoot(IN, 'id'), { ok: true });
  assert.deepEqual(names(R.overlaps(OUT, String(IN)).outer), [IN]);
  assert.deepEqual(R.overlaps(IN, String(IN)).outer, [], 'сам с собой не пересекается');
});

test('checkCustomRoot: каталог данных бота берётся из переданного списка секретов', () => {
  const fakeData = join(root, 'ice', 'site');
  assert.equal(R.checkCustomRoot('ice/site', root, [fakeData]).code, 'secret', 'папка внутри переданного каталога данных');
  assert.equal(R.checkCustomRoot('ice/site', root, []).ok, true);
});

test('каталог приложения: его подпапки (исходники бота) назначить нельзя', async () => {
  const { APP_DIR } = await import('../src/app.mjs');
  const { basename, dirname } = await import('node:path');
  assert.ok(R.BOT_PATHS.includes(APP_DIR));
  assert.equal(R.checkCustomRoot(`${basename(APP_DIR)}/src`, dirname(APP_DIR)).code, 'secret', 'папка внутри бота');
  assert.equal(R.checkCustomRoot(basename(APP_DIR), dirname(APP_DIR)).code, 'secret', 'сам бот');
});

test('права в /files и «Новый проект»: хозяин папки — при любом уровне, общая папка — по уровню', async () => {
  const { canModifyProject } = await import('../src/abilities.mjs');
  const { canCreateProject } = await import('../src/abilities.mjs');
  const [SOLO, R1, R2] = [3031, 3032, 3033];
  for (const id of [SOLO, R1, R2]) ctx.db.upsertUser({ user_id: id, username: `r${id}`, first_name: `r${id}`, level: 'read', added_by: ADMIN });
  mkdirSync(join(root, 'solo'), { recursive: true });
  mkdirSync(join(root, 'pair'), { recursive: true });
  R.assignRoot(SOLO, 'custom', 'solo');
  R.assignRoot(R1, 'custom', 'pair');
  R.assignRoot(R2, 'custom', 'pair');
  assert.equal(canModifyProject(SOLO), true, '«Чтение» в своей папке — может');
  assert.equal(canCreateProject(SOLO), true);
  assert.equal(canModifyProject(R1), false, '«Чтение» в общей папке — нет');
  assert.equal(canCreateProject(R2), false);
});

test('предупреждение «администратор без песочницы»: учитывает режим каждого сотрудника', async () => {
  const { allRestricted } = await import('../src/warnings.mjs');
  const u = (id, root_mode, root_path = null) => ({ user_id: id, status: 'active', root_mode, root_path });
  assert.equal(allRestricted([]), true);
  assert.equal(allRestricted([u(1, 'custom', 'ice'), u(2, 'id')]), true);
  assert.equal(allRestricted([u(1, 'custom', 'ice'), u(2, 'shared')]), false, 'у кого-то весь корень');
  assert.equal(allRestricted([u(1, null)]), false, 'без настройки при USER_WORKSPACES=0 — общий корень');
  assert.equal(allRestricted([{ ...u(1, 'shared'), status: 'revoked' }]), true, 'отозванные не считаются');
});
