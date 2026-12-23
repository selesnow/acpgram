import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { availableCommandList } from '../src/acp.mjs';
import { matchSkills, scanSkills, searchSkills, shortDescription, skillHomes, skillPrompt, skillRoots } from '../src/skills/catalog.mjs';

const root = mkdtempSync(join(tmpdir(), 'skills-catalog-'));
after(() => rmSync(root, { recursive: true, force: true }));

const skill = (dir, frontmatter) => {
  const path = join(root, ...dir.split('/'));
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'SKILL.md'), `---\n${frontmatter}\n---\nтело\n`);
};
skill('project/.claude/skills/deploy', 'name: deploy\ndescription: "Выкатка проекта. Только по просьбе."');
skill('project/.acpgram/home/.claude/skills/report', 'name: report\ndescription: Отчёт за день.');
skill('home/.claude/skills/git-committer', 'name: git-committer\ndescription: >\n  Подпись коммита\n  именем агента.\nallowed-tools: Bash');
skill('home/.claude/skills/deploy', 'name: deploy\ndescription: Чужая выкатка.');
skill('home/.claude/plugins/cache/pack/1.0/skills/grill-me', 'description: Interview.');
skill('home/.claude/plugins/marketplaces/shop/skills/review', 'name: review\ndescription: Не установлен.');
skill('home/.config/opencode/skills/oc', 'name: oc\ndescription: |\n  Первый абзац.\n\n  Второй абзац.');
skill('repo/.claude/skills/from-root', 'name: from-root\ndescription: Из корня репозитория.');
mkdirSync(join(root, 'repo', '.git'), { recursive: true });
mkdirSync(join(root, 'repo', 'sub'), { recursive: true });
skill('home/.codex/skills/.system/imagegen', 'name: imagegen\ndescription: Built in.');

const project = join(root, 'project');
const home = join(root, 'home');

test('команды агента читаются вместе с описаниями', () => {
  assert.deepEqual(availableCommandList({ availableCommands: [{ name: '/compact', description: 'Compress' }, 'review', { name: '' }] }), [
    { name: 'compact', description: 'Compress' },
    { name: 'review', description: '' },
  ]);
  assert.equal(availableCommandList({}), null);
});

test('навыками считаются только команды агента, у которых есть SKILL.md; навык проекта важнее домашнего', () => {
  const found = scanSkills(skillRoots({ project, homes: [home], configDirs: ['.claude', '.codex'] }));
  const commands = [{ name: 'compact' }, { name: 'deploy' }, { name: '$git-committer' }, { name: '$pack:grill-me' }, { name: 'imagegen' }];
  assert.deepEqual(matchSkills(commands, found), [
    { name: 'deploy', title: 'deploy', description: 'Выкатка проекта. Только по просьбе.', project: true },
    { name: '$git-committer', title: 'git-committer', description: 'Подпись коммита именем агента.', project: false },
    { name: '$pack:grill-me', title: 'pack:grill-me', description: 'Interview.', project: false },
  ]);
});

test('в режиме приложения ищутся только навыки проекта приложения', () => {
  const found = scanSkills(skillRoots({ project, homes: [home], configDirs: ['.claude'], appOnly: true }));
  assert.deepEqual([...found.keys()].sort(), ['deploy', 'report']);
});

test('краткое описание — первое предложение не длиннее предела', () => {
  assert.equal(shortDescription('Подпись коммита. Дальше подробности.'), 'Подпись коммита.');
  assert.equal(shortDescription('Версия 1.5 без точки в конце'), 'Версия 1.5 без точки в конце');
  assert.equal(shortDescription('абвгд еёжзи', 8), 'абвгд е…');
  assert.equal(shortDescription(''), '');
});

test('поиск по имени и описанию без учёта регистра', () => {
  const list = [{ title: 'git-committer', description: 'Подпись' }, { title: 'deploy', description: 'Выкатка в GIT' }, { title: 'x', description: '' }];
  assert.deepEqual(searchSkills(list, 'git').map((s) => s.title), ['git-committer', 'deploy']);
  assert.deepEqual(searchSkills(list, 'ВЫКАТ').map((s) => s.title), ['deploy']);
});

test('запрос агенту: /имя, а у команд с $ — как объявил агент', () => {
  assert.equal(skillPrompt('deploy', 'на прод'), '/deploy на прод');
  assert.equal(skillPrompt('$deploy'), '$deploy');
});

test('не установленные плагины не считаются; каталоги движка берутся из адаптера; абзацы описания не теряются', () => {
  const found = scanSkills(skillRoots({ project, homes: [home], configDirs: ['.claude'], skillDirs: ['.config/opencode/skills'] }));
  assert.equal(found.has('review'), false);
  assert.equal(found.get('oc')?.description, 'Первый абзац. Второй абзац.');
});

test('в подпапке репозитория видны навыки из его корня', () => {
  const found = scanSkills(skillRoots({ project: join(root, 'repo', 'sub'), configDirs: ['.claude'] }));
  assert.equal(found.get('from-root')?.project, true);
});

test('в песочнице домашняя папка сервера не читается', () => {
  const opts = { userId: 7, dataDir: 'data', home: 'server', appHome: null };
  assert.deepEqual(skillHomes({ ...opts, sandboxed: true }), [join('data', 'homes', '7')]);
  assert.deepEqual(skillHomes({ ...opts, sandboxed: false }), [join('data', 'homes', '7'), 'server']);
});
