import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setCliLang } from '../src/cli-i18n.mjs';
import { route } from '../src/cli.mjs';
import { runSkillCli } from '../src/skillCli.mjs';

setCliLang('en');

const tempDirs = [];
after(() => tempDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'acpgram-skill-'));
  tempDirs.push(dir);
  return dir;
};

/** Изолированная среда: своя домашняя папка, проект, реестр и «поставка» навыка. */
function sandbox({ version = '1.0.0', body = 'v1' } = {}) {
  const root = tempDir();
  const home = join(root, 'home');
  const cwd = join(root, 'project');
  const source = join(root, 'source');
  mkdirSync(home);
  mkdirSync(cwd);
  mkdirSync(join(source, 'references'), { recursive: true });
  writeFileSync(join(source, 'SKILL.md'), `---\nname: acpgram-app\ndescription: test\n---\n${body}\n`);
  writeFileSync(join(source, 'references', 'create.md'), `create ${body}\n`);
  const out = [];
  const options = { env: {}, home, cwd, source, version, registry: join(root, 'skills.json'), interactive: false, isInstalled: (engine) => engine.id === 'claude', log: (line) => out.push(line), error: (line) => out.push(line) };
  const run = (argv, extra = {}) => runSkillCli(argv, { ...options, ...extra });
  const claude = join(home, '.claude', 'skills', 'acpgram-app');
  const shared = join(home, '.agents', 'skills', 'acpgram-app');
  return { root, home, cwd, source, out, options, run, claude, shared, text: () => out.join('\n') };
}

const read = (...parts) => readFileSync(join(...parts), 'utf8');

/** Диалог с заранее заданными ответами; пустой ответ — значение по умолчанию. */
function fakePrompter(answers) {
  const asked = [];
  const take = (question, def) => {
    asked.push({ question, def });
    assert.ok(answers.length, `лишний вопрос: ${question}`);
    const answer = answers.shift();
    return Promise.resolve(answer === '' ? def : answer);
  };
  return { asked, make: () => ({ ask: take, yes: take, close: () => {} }) };
}

test('route: acpgram skill и skills ведут в одну команду', () => {
  assert.deepEqual(route(['skill', 'install', '--yes']), { run: 'skillCli.mjs', args: ['install', '--yes'] });
  assert.deepEqual(route(['skills', 'list']), { run: 'skillCli.mjs', args: ['list'] });
});

test('install --yes: глобально, в установленные агенты', async () => {
  const s = sandbox();
  assert.equal(await s.run(['install', '--yes']), 0);
  assert.equal(read(s.claude, 'references', 'create.md'), 'create v1\n');
  assert.ok(!existsSync(s.shared), 'неустановленные агенты не трогаем');
});

test('install --agent: у движков, кроме Claude Code, папка общая', async () => {
  const s = sandbox();
  assert.equal(await s.run(['install', '--agent', 'codex,gemini', '-a', 'claude', '--yes']), 0);
  assert.ok(existsSync(join(s.shared, 'SKILL.md')));
  assert.ok(existsSync(join(s.claude, 'SKILL.md')));
});

test('CLAUDE_CONFIG_DIR задаёт глобальную папку Claude Code', async () => {
  const s = sandbox();
  const config = join(s.root, 'claude-config');
  assert.equal(await s.run(['install', '--yes'], { env: { CLAUDE_CONFIG_DIR: config } }), 0);
  assert.ok(existsSync(join(config, 'skills', 'acpgram-app', 'SKILL.md')));
});

test('install --project: в текущую папку', async () => {
  const s = sandbox();
  assert.equal(await s.run(['install', '--project', '--yes']), 0);
  assert.ok(existsSync(join(s.cwd, '.claude', 'skills', 'acpgram-app', 'SKILL.md')));
  assert.ok(!existsSync(s.claude));
});

test('в папку приложения локально не ставит без --allow-app-project', async () => {
  const s = sandbox();
  mkdirSync(join(s.cwd, '.acpgram'));
  writeFileSync(join(s.cwd, '.acpgram', 'app.json'), '{}');
  const local = join(s.cwd, '.claude', 'skills', 'acpgram-app');
  assert.equal(await s.run(['install', '--project', '--yes']), 2);
  assert.ok(!existsSync(local));
  assert.match(s.text(), /--allow-app-project/);
  assert.equal(await s.run(['install', '--project', '--yes', '--allow-app-project']), 0);
  assert.ok(existsSync(local));
});

test('диалог: агенты, затем «глобально или проект», затем подтверждение', async () => {
  const s = sandbox();
  const p = fakePrompter(['', '', true]);
  assert.equal(await s.run(['install'], { interactive: true, makePrompter: p.make }), 0);
  assert.equal(p.asked.length, 3);
  assert.ok(existsSync(s.claude), 'по умолчанию — установленные агенты, глобально');
  assert.ok(!existsSync(s.shared));
});

test('диалог: номера агентов и проект', async () => {
  const s = sandbox();
  const p = fakePrompter(['9', 'codex', '2', true]);
  assert.equal(await s.run(['install'], { interactive: true, makePrompter: p.make }), 0);
  assert.equal(p.asked.length, 4, 'неверный номер спрашивается заново');
  assert.ok(existsSync(join(s.cwd, '.agents', 'skills', 'acpgram-app', 'SKILL.md')));
});

test('диалог: отказ в подтверждении ничего не пишет', async () => {
  const s = sandbox();
  const p = fakePrompter(['', '', false]);
  assert.equal(await s.run(['install'], { interactive: true, makePrompter: p.make }), 0);
  assert.ok(!existsSync(s.claude));
});

test('диалог в папке приложения предлагает поставить глобально', async () => {
  const s = sandbox();
  mkdirSync(join(s.cwd, '.acpgram'));
  writeFileSync(join(s.cwd, '.acpgram', 'app.json'), '{}');
  const p = fakePrompter(['', '2', true, true]);
  assert.equal(await s.run(['install'], { interactive: true, makePrompter: p.make }), 0);
  assert.ok(existsSync(s.claude));
  assert.ok(!existsSync(join(s.cwd, '.claude')));
});

test('без терминала и без --yes — ошибка и подсказка', async () => {
  const s = sandbox();
  assert.equal(await s.run(['install']), 2);
  assert.match(s.text(), /--yes/);
  assert.ok(!existsSync(s.claude));
});

test('неизвестный агент или параметр — код 2', async () => {
  const s = sandbox();
  assert.equal(await s.run(['install', '--agent', 'cursor', '--yes']), 2);
  assert.equal(await s.run(['install', '--bogus']), 2);
  assert.equal(await s.run(['bogus']), 2);
});

test('повторная установка обновляет копию, а правленую вручную — только с --force', async () => {
  const s = sandbox();
  await s.run(['install', '--yes']);
  writeFileSync(join(s.source, 'SKILL.md'), 'v2\n');
  assert.equal(await s.run(['install', '--yes'], { version: '1.1.0' }), 0);
  assert.equal(read(s.claude, 'SKILL.md'), 'v2\n');

  writeFileSync(join(s.claude, 'SKILL.md'), 'мои правки\n');
  writeFileSync(join(s.source, 'SKILL.md'), 'v3\n');
  assert.equal(await s.run(['install', '--yes'], { version: '1.2.0' }), 1);
  assert.equal(read(s.claude, 'SKILL.md'), 'мои правки\n');
  assert.match(s.text(), /--force/);
  assert.equal(await s.run(['install', '--yes', '--force'], { version: '1.2.0' }), 0);
  assert.equal(read(s.claude, 'SKILL.md'), 'v3\n');
});

test('старая копия AcpGram не откатывает навык, поставленный более новой', async () => {
  const s = sandbox();
  await s.run(['install', '--yes'], { version: '2.0.0' });
  writeFileSync(join(s.source, 'SKILL.md'), 'старое\n');
  await s.run(['refresh'], { version: '1.9.0' });
  assert.match(read(s.claude, 'SKILL.md'), /v1/);
});

test('refresh обновляет только неизменённые копии во всех местах установки', async () => {
  const s = sandbox();
  await s.run(['install', '--agent', 'claude,codex', '--yes']);
  writeFileSync(join(s.shared, 'SKILL.md'), 'мои правки\n');
  writeFileSync(join(s.source, 'SKILL.md'), 'v2\n');
  rmSync(join(s.source, 'references'), { recursive: true });
  assert.equal(await s.run(['refresh'], { version: '1.1.0' }), 0);
  assert.equal(read(s.claude, 'SKILL.md'), 'v2\n');
  assert.ok(!existsSync(join(s.claude, 'references', 'create.md')), 'удалённый из поставки файл убирается');
  assert.equal(read(s.shared, 'SKILL.md'), 'мои правки\n');
});

test('чужую папку и ссылку не трогает', async () => {
  const s = sandbox();
  mkdirSync(s.claude, { recursive: true });
  writeFileSync(join(s.claude, 'SKILL.md'), 'чужое\n');
  assert.equal(await s.run(['install', '--yes']), 1);
  assert.equal(read(s.claude, 'SKILL.md'), 'чужое\n');

  rmSync(s.claude, { recursive: true });
  const elsewhere = tempDir();
  writeFileSync(join(elsewhere, 'SKILL.md'), 'по ссылке\n');
  symlinkSync(elsewhere, s.claude, 'junction');
  assert.equal(await s.run(['install', '--yes', '--force']), 1);
  assert.equal(read(elsewhere, 'SKILL.md'), 'по ссылке\n');
});

test('list показывает, где навык стоит', async () => {
  const s = sandbox();
  await s.run(['install', '--yes']);
  s.out.length = 0;
  assert.equal(await s.run(['list']), 0);
  assert.ok(s.text().includes(s.claude));
  assert.ok(!s.text().includes(s.shared));
});

test('uninstall: удаляет свою копию, правленую — только с --force', async () => {
  const s = sandbox();
  await s.run(['install', '--agent', 'claude,codex', '--yes']);
  writeFileSync(join(s.shared, 'SKILL.md'), 'мои правки\n');
  assert.equal(await s.run(['uninstall', '--yes']), 1);
  assert.ok(!existsSync(s.claude));
  assert.ok(existsSync(s.shared));
  assert.equal(await s.run(['uninstall', '--yes', '--force']), 0);
  assert.ok(!existsSync(s.shared));
});

test('навык из поставки AcpGram: заголовок и ссылки на файлы на месте', () => {
  const dir = fileURLToPath(new URL('../skills/acpgram-app/', import.meta.url));
  const text = read(dir, 'SKILL.md').replace(/\r\n/g, '\n');
  assert.match(text, /^---\nname: acpgram-app\ndescription: .{40,1000}\n---\n/);
  const links = [...text.matchAll(/\]\((references\/[^)]+)\)/g)].map((m) => m[1]);
  assert.ok(links.length >= 4);
  for (const link of links) assert.ok(existsSync(join(dir, link)), link);
});

test('ссылка на копию с тем же содержимым: не пишем в оригинал и не удаляем его', async () => {
  const s = sandbox();
  const original = tempDir();
  writeFileSync(join(original, 'SKILL.md'), read(s.source, 'SKILL.md'));
  mkdirSync(join(original, 'references'));
  writeFileSync(join(original, 'references', 'create.md'), 'create v1\n');
  mkdirSync(join(s.home, '.claude', 'skills'), { recursive: true });
  symlinkSync(original, s.claude, 'junction');
  assert.equal(await s.run(['install', '--yes']), 0);
  assert.ok(!existsSync(join(original, '.acpgram-skill.json')), 'маркер в оригинал не пишется');
  assert.equal(await s.run(['uninstall', '--yes', '--force']), 1);
  assert.equal(read(original, 'references', 'create.md'), 'create v1\n');
});

test('копию без маркера (npx skills, вручную) не присваивает и без --force не удаляет', async () => {
  const s = sandbox();
  mkdirSync(join(s.claude, 'references'), { recursive: true });
  writeFileSync(join(s.claude, 'SKILL.md'), read(s.source, 'SKILL.md'));
  writeFileSync(join(s.claude, 'references', 'create.md'), 'create v1\n');
  assert.equal(await s.run(['install', '--yes']), 0);
  assert.ok(!existsSync(join(s.claude, '.acpgram-skill.json')));
  assert.equal(await s.run(['uninstall', '--yes']), 1);
  assert.ok(existsSync(join(s.claude, 'SKILL.md')));
  assert.equal(await s.run(['uninstall', '--yes', '--force']), 0);
  assert.ok(!existsSync(s.claude));
});

test('файл пользователя с именем из новой версии не перезаписывается', async () => {
  const s = sandbox();
  await s.run(['install', '--yes']);
  writeFileSync(join(s.claude, 'references', 'mine.md'), 'моё\n');
  writeFileSync(join(s.source, 'references', 'mine.md'), 'из поставки\n');
  await s.run(['refresh'], { version: '1.1.0' });
  assert.equal(read(s.claude, 'references', 'mine.md'), 'моё\n');
  assert.equal(await s.run(['install', '--yes'], { version: '1.1.0' }), 1);
});

test('в .acpgram/home приложения тоже не ставит без флага', async () => {
  const s = sandbox();
  const appHome = join(s.cwd, '.acpgram', 'home');
  mkdirSync(appHome, { recursive: true });
  assert.equal(await s.run(['install', '--project', appHome, '--yes']), 2);
  assert.ok(!existsSync(join(appHome, '.claude')));
});

test('диалог: агенты выбираются галочками, установленные отмечены заранее', async () => {
  const s = sandbox();
  let shown;
  const p = fakePrompter(['', true]);
  const make = () => ({ ...p.make(), multiselect: async (question) => ((shown = question), [question.items.findIndex((item) => item.includes('Codex'))]) });
  assert.equal(await s.run(['install'], { interactive: true, makePrompter: make }), 0);
  assert.equal(shown.items.length, 8);
  assert.deepEqual(shown.checked.map((i) => shown.items[i].split(' ')[0]), ['Claude']);
  assert.ok(existsSync(join(s.shared, 'SKILL.md')));
  assert.ok(!existsSync(s.claude));
});
