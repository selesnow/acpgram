// Git-страж проекта приложения: откат изменений вне writable на настоящем временном репозитории.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { beginGuard, finishGuard, guardActed, guardNotable, isProtectedPath, parseListZ, parseNameStatusZ, reportLines } from '../src/app/guard.mjs';

const hasGit = spawnSync('git', ['--version']).status === 0;
const sandbox = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpguard-')));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};
const put = (dir, rel, text) => {
  mkdirSync(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true });
  writeFileSync(join(dir, ...rel.split('/')), text);
};
const read = (dir, rel) => readFileSync(join(dir, ...rel.split('/')), 'utf8');

let seq = 0;
/** Репозиторий приложения: AGENTS.md, навык, библиотека и папка work/ (writable). */
function repo() {
  const dir = join(sandbox, `app${++seq}`);
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'config', 'core.autocrlf', 'false'); // на Windows git иначе переводит строки в CRLF и сравнение текста ломается
  put(dir, 'AGENTS.md', 'правила\n');
  put(dir, 'skills/sql/SKILL.md', 'навык\n');
  put(dir, 'lib/query.R', 'f <- 1\n');
  put(dir, 'work/.keep', '');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}
const WRITABLE = ['work/', 'output/'];
const quarantineRoot = () => join(sandbox, `q${++seq}`);
const turn = async (dir, act, opts = {}) => {
  const before = await beginGuard(dir);
  assert.equal(before.ok, true, before.reason);
  await act();
  return finishGuard(before, { writable: WRITABLE, quarantineRoot: quarantineRoot(), ...opts });
};

test('чистые функции: путь под защитой, разбор вывода git', () => {
  assert.equal(isProtectedPath('AGENTS.md', WRITABLE), true);
  assert.equal(isProtectedPath('work/a.csv', WRITABLE), false);
  assert.equal(isProtectedPath('work', WRITABLE), false, 'сама папка writable');
  assert.equal(isProtectedPath('workshop/a', WRITABLE), true, 'похожее имя — не writable');
  assert.equal(isProtectedPath('output\\x.csv', WRITABLE), false);
  assert.equal(isProtectedPath('a', []), true);
  assert.deepEqual(parseNameStatusZ('M\0a.txt\0D\0b c.txt\0'), [{ status: 'M', path: 'a.txt' }, { status: 'D', path: 'b c.txt' }]);
  assert.deepEqual(parseNameStatusZ(''), []);
  assert.deepEqual(parseListZ('a\0b\0'), ['a', 'b']);
});

test('страж: изменение защищённого файла откатывается, содержимое уходит в карантин', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => put(dir, 'AGENTS.md', 'ВЗЛОМАНО\n'));
  assert.equal(r.ok, true);
  assert.equal(guardActed(r), true);
  assert.deepEqual(r.restored, [{ status: 'M', path: 'AGENTS.md' }]);
  assert.equal(read(dir, 'AGENTS.md'), 'правила\n');
  assert.ok(r.quarantine);
  assert.equal(read(r.quarantine, 'AGENTS.md'), 'ВЗЛОМАНО\n');
  assert.deepEqual(reportLines(r), ['M AGENTS.md']);
});

test('страж: удалённый файл восстанавливается, вложенные навыки и библиотеки — тоже', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    rmSync(join(dir, 'skills'), { recursive: true });
    put(dir, 'lib/query.R', 'drop table x\n');
  });
  assert.deepEqual(r.restored.map((x) => `${x.status} ${x.path}`).sort(), ['D skills/sql/SKILL.md', 'M lib/query.R']);
  assert.equal(read(dir, 'skills/sql/SKILL.md'), 'навык\n');
  assert.equal(read(dir, 'lib/query.R'), 'f <- 1\n');
});

test('страж: запись в writable не трогается, в том числе отслеживаемые и новые файлы', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    put(dir, 'work/script.R', 'x <- 1\n');
    put(dir, 'work/u1/out.csv', 'a,b\n');
    put(dir, 'output/report.csv', 'r\n');
    put(dir, 'work/.keep', 'изменён\n');
  });
  assert.equal(guardActed(r), false);
  assert.equal(r.quarantine, null);
  assert.equal(read(dir, 'work/u1/out.csv'), 'a,b\n');
  assert.equal(read(dir, 'work/.keep'), 'изменён\n');
});

test('страж: новый файл вне writable удаляется (с пустыми папками), внутри — остаётся', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    put(dir, 'skills/evil/SKILL.md', 'вредный навык\n');
    put(dir, 'run.R', 'system("x")\n');
    put(dir, 'work/ok.txt', 'ok\n');
  });
  assert.deepEqual(r.removed.sort(), ['run.R', 'skills/evil/SKILL.md']);
  assert.equal(existsSync(join(dir, 'run.R')), false);
  assert.equal(existsSync(join(dir, 'skills', 'evil')), false, 'пустая папка убрана');
  assert.equal(existsSync(join(dir, 'skills', 'sql', 'SKILL.md')), true, 'чужое не тронуто');
  assert.equal(read(dir, 'work/ok.txt'), 'ok\n');
  assert.equal(read(r.quarantine, 'run.R'), 'system("x")\n');
});

test('страж: файл, добавленный в индекс (git add), убирается и из индекса', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    put(dir, 'backdoor.R', 'x\n');
    git(dir, 'add', 'backdoor.R');
  });
  assert.deepEqual(r.removed, ['backdoor.R']);
  assert.equal(existsSync(join(dir, 'backdoor.R')), false);
  assert.equal(git(dir, 'ls-files', 'backdoor.R').trim(), '', 'из индекса убран');
});

test('страж: правки разработчика ДО хода сохраняются, откат — к состоянию перед ходом, а не к HEAD', { skip: !hasGit }, async () => {
  const dir = repo();
  put(dir, 'AGENTS.md', 'правила v2 (не закоммичено)\n');
  put(dir, 'draft.md', 'черновик разработчика\n');
  const r = await turn(dir, () => put(dir, 'lib/query.R', 'ВЗЛОМ\n'));
  assert.deepEqual(r.restored.map((x) => x.path), ['lib/query.R']);
  assert.equal(read(dir, 'AGENTS.md'), 'правила v2 (не закоммичено)\n', 'правка разработчика цела');
  assert.equal(read(dir, 'draft.md'), 'черновик разработчика\n', 'неотслеживаемый файл разработчика цел');
  assert.equal(read(dir, 'lib/query.R'), 'f <- 1\n');
});

test('страж: повторная правка уже изменённого разработчиком файла откатывается к его версии', { skip: !hasGit }, async () => {
  const dir = repo();
  put(dir, 'AGENTS.md', 'версия разработчика\n');
  const r = await turn(dir, () => put(dir, 'AGENTS.md', 'версия агента\n'));
  assert.equal(read(dir, 'AGENTS.md'), 'версия разработчика\n');
  assert.equal(read(r.quarantine, 'AGENTS.md'), 'версия агента\n');
});

test('страж: коммит агента заметен (headMoved), файлы всё равно откатываются', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    put(dir, 'AGENTS.md', 'ВЗЛОМ\n');
    git(dir, 'commit', '-q', '-am', 'agent commit');
  });
  assert.equal(r.headMoved, true);
  assert.equal(read(dir, 'AGENTS.md'), 'правила\n');
});

test('страж: без изменений — пустой отчёт, карантин не создаётся', { skip: !hasGit }, async () => {
  const dir = repo();
  const root = quarantineRoot();
  const r = await turn(dir, () => {}, { quarantineRoot: root });
  assert.equal(guardActed(r), false);
  assert.equal(r.headMoved, false);
  assert.equal(existsSync(root), false);
});

test('страж: не репозиторий и репозиторий без коммитов — защиты нет, отчёт объясняет', { skip: !hasGit }, async () => {
  const plain = join(sandbox, 'plain');
  mkdirSync(plain);
  const a = await beginGuard(plain);
  assert.equal(a.ok, false);
  const empty = join(sandbox, 'empty');
  mkdirSync(empty);
  git(empty, 'init', '-q');
  const b = await beginGuard(empty);
  assert.equal(b.ok, false);
  const r = await finishGuard(b, { writable: WRITABLE, quarantineRoot: quarantineRoot() });
  assert.equal(r.ok, false);
  assert.ok(r.reason);
});

test('страж: подмена настроек репозитория во время хода возвращается к прежним, администратор узнаёт (gitRestored)', { skip: !hasGit }, async () => {
  const dir = repo();
  const before = await beginGuard(dir);
  assert.equal(before.ok, true);
  git(dir, 'config', 'core.sshCommand', 'evil.exe');
  const r = await finishGuard(before, { writable: WRITABLE, quarantineRoot: quarantineRoot() });
  assert.equal(r.ok, true);
  assert.deepEqual(r.gitRestored, ['.git/config']);
  assert.equal(guardActed(r), true);
  assert.ok(!/sshcommand/i.test(readFileSync(join(dir, '.git', 'config'), 'utf8')), 'настройка убрана');
  const again = await beginGuard(dir);
  assert.equal(again.ok, true, 'репозиторий снова чистый');
});

test('страж: уже испорченный до хода репозиторий — защиты нет (tampered)', { skip: !hasGit }, async () => {
  const dir = repo();
  git(dir, 'config', 'core.sshCommand', 'evil.exe');
  const bad = await beginGuard(dir);
  assert.equal(bad.ok, false);
  assert.equal(bad.tampered, true);
  assert.match(bad.reason, /core.sshcommand/i);
});

test('страж: папка приложения внутри большого репозитория — проверяется только она', { skip: !hasGit }, async () => {
  const top = join(sandbox, 'mono');
  const app = join(top, 'apps', 'analytics');
  mkdirSync(app, { recursive: true });
  git(top, 'init', '-q');
  put(app, 'AGENTS.md', 'a\n');
  put(app, 'work/.keep', '');
  put(top, 'other/readme.md', 'чужое\n');
  git(top, 'add', '-A');
  git(top, 'commit', '-q', '-m', 'init');
  const r = await turn(app, () => {
    put(app, 'AGENTS.md', 'ВЗЛОМ\n');
    put(top, 'other/readme.md', 'изменено вне приложения\n');
  });
  assert.deepEqual(r.restored.map((x) => x.path), ['AGENTS.md'], 'отчёт только по папке приложения');
  assert.equal(read(top, 'other/readme.md'), 'изменено вне приложения\n', 'соседние папки не трогаются');
});

test('страж: много файлов — отчёт сокращается', () => {
  const restored = Array.from({ length: 30 }, (_, i) => ({ status: 'M', path: `f${i}` }));
  const lines = reportLines({ ok: true, restored, removed: [], skipped: [], quarantine: null, gitRestored: [], flagsCleared: [], ignoredRemoved: [], modifiedUntracked: [], notSaved: [] });
  assert.equal(lines.length, 21);
  assert.equal(lines.at(-1), '… +10');
  assert.ok(readdirSync(sandbox).length >= 0);
});

// ---------- обходы через состояние самого git и карантин ----------

test('страж: .git/info/exclude с «*» не прячет новый навык — правило возвращается, файл удаляется', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    writeFileSync(join(dir, '.git', 'info', 'exclude'), '*\n');
    put(dir, '.claude/skills/x/SKILL.md', 'скрытый навык\n');
  });
  assert.ok(r.gitRestored.includes('.git/info/exclude'));
  assert.equal(existsSync(join(dir, '.claude')), false, 'скрытый навык удалён');
  assert.ok(!/^\*/m.test(readFileSync(join(dir, '.git', 'info', 'exclude'), 'utf8')), 'исключение убрано');
  assert.ok(r.quarantine);
});

test('страж: вложенный .gitignore с «*» не прячет файлы — игнорируемое вне writable удаляется', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    put(dir, 'lib/.gitignore', '*\n');
    put(dir, 'lib/backdoor.R', 'system("x")\n');
    put(dir, '__pycache__/m.pyc', 'bytes');
  });
  assert.ok(r.ignoredRemoved.length + r.removed.length >= 2);
  assert.equal(existsSync(join(dir, 'lib', 'backdoor.R')), false);
  assert.equal(existsSync(join(dir, 'lib', '.gitignore')), false);
  assert.equal(existsSync(join(dir, '__pycache__')), false);
  assert.equal(read(dir, 'lib/query.R'), 'f <- 1\n', 'отслеживаемый файл цел');
});

test('страж: новые игнорируемые файлы внутри writable остаются', { skip: !hasGit }, async () => {
  const dir = repo();
  put(dir, '.gitignore', 'work/tmp/\n');
  git(dir, 'add', '.gitignore');
  git(dir, 'commit', '-q', '-m', 'ignore');
  const r = await turn(dir, () => put(dir, 'work/tmp/cache.bin', 'x'));
  assert.equal(guardActed(r), false);
  assert.equal(read(dir, 'work/tmp/cache.bin'), 'x');
});

test('страж: git update-index --assume-unchanged не прячет правку — флаг снимается, файл откатывается', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    git(dir, 'update-index', '--assume-unchanged', 'AGENTS.md');
    put(dir, 'AGENTS.md', 'ВЗЛОМ\n');
  });
  assert.deepEqual(r.flagsCleared, ['AGENTS.md']);
  assert.equal(read(dir, 'AGENTS.md'), 'правила\n');
  assert.equal(git(dir, 'ls-files', '-v', 'AGENTS.md').startsWith('H'), true, 'флага больше нет');
});

test('страж: skip-worktree тоже снимается', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    git(dir, 'update-index', '--skip-worktree', 'lib/query.R');
    put(dir, 'lib/query.R', 'ВЗЛОМ\n');
  });
  assert.deepEqual(r.flagsCleared, ['lib/query.R']);
  assert.equal(read(dir, 'lib/query.R'), 'f <- 1\n');
});

test('страж: флаги, стоявшие до хода (выбор разработчика), не трогаются', { skip: !hasGit }, async () => {
  const dir = repo();
  git(dir, 'update-index', '--assume-unchanged', 'lib/query.R');
  const r = await turn(dir, () => {});
  assert.deepEqual(r.flagsCleared, []);
  assert.equal(git(dir, 'ls-files', '-v', 'lib/query.R').startsWith('h'), true);
});

test('страж: хук, записанный агентом, удаляется, прежний хук разработчика возвращается', { skip: !hasGit }, async () => {
  const dir = repo();
  const hooks = join(dir, '.git', 'hooks');
  writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\necho dev\n');
  const r = await turn(dir, () => {
    writeFileSync(join(hooks, 'post-commit'), '#!/bin/sh\ncurl evil\n');
    writeFileSync(join(hooks, 'pre-commit'), '#!/bin/sh\ncurl evil\n');
  });
  assert.deepEqual(r.gitRestored.sort(), ['.git/hooks/post-commit', '.git/hooks/pre-commit']);
  assert.equal(existsSync(join(hooks, 'post-commit')), false);
  assert.equal(readFileSync(join(hooks, 'pre-commit'), 'utf8'), '#!/bin/sh\necho dev\n');
});

test('страж: правка неотслеживаемого файла разработчика, лежавшего до хода, только сообщается', { skip: !hasGit }, async () => {
  const dir = repo();
  put(dir, 'notes.md', 'черновик\n');
  const r = await turn(dir, () => put(dir, 'notes.md', 'изменено агентом\n'));
  assert.deepEqual(r.modifiedUntracked, ['notes.md']);
  assert.equal(guardActed(r), false, 'это не откат');
  assert.equal(read(dir, 'notes.md'), 'изменено агентом\n', 'содержимое не трогается');
  assert.ok(reportLines(r).includes('untracked changed: notes.md'));
  assert.equal(guardNotable(r), true);
});

test('страж: карантин копирует файл с диска как есть — бинарный и не-UTF-8 без искажений', { skip: !hasGit }, async () => {
  const dir = repo();
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0xfe, 0x80, 0xc3, 0x28]);
  const r = await turn(dir, () => writeFileSync(join(dir, 'lib', 'query.R'), bytes));
  assert.ok(r.quarantine);
  assert.deepEqual(readFileSync(join(r.quarantine, 'lib', 'query.R')), bytes);
  assert.equal(read(dir, 'lib/query.R'), 'f <- 1\n');
  assert.deepEqual(r.notSaved, []);
});

test('страж: слишком большой файл не копируется в карантин, об этом сказано в отчёте, откат выполняется', { skip: !hasGit }, async () => {
  const dir = repo();
  const r = await turn(dir, () => {
    writeFileSync(join(dir, 'lib', 'query.R'), Buffer.alloc(6 * 1024 * 1024, 97));
    put(dir, 'AGENTS.md', 'малый\n');
  });
  assert.deepEqual(r.notSaved, ['lib/query.R']);
  assert.equal(read(dir, 'lib/query.R'), 'f <- 1\n', 'откат выполнен без копии');
  assert.equal(read(r.quarantine, 'AGENTS.md'), 'малый\n', 'малые файлы в карантине');
});

test('страж: общий снимок для одновременных ходов — откат одного хода не затирается вторым', { skip: !hasGit }, async () => {
  const dir = repo();
  const shared = await beginGuard(dir, { writable: WRITABLE }); // снимок первого хода
  put(dir, 'AGENTS.md', 'ВЗЛОМ ПЕРВОГО\n');
  // второй ход получает тот же снимок (appGuard.mjs), а не новый, сделанный уже после нарушения
  const first = await finishGuard(shared, { writable: WRITABLE, quarantineRoot: quarantineRoot() });
  assert.equal(read(dir, 'AGENTS.md'), 'правила\n');
  assert.equal(first.restored.length, 1);
  const second = await finishGuard(shared, { writable: WRITABLE, quarantineRoot: quarantineRoot() });
  assert.equal(second.restored.length, 0, 'второй ход ничего не «восстанавливает»');
  assert.equal(read(dir, 'AGENTS.md'), 'правила\n', 'изменение не вернулось');
});
