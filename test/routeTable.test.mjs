// Таблица маршрутов: фичи объявляют команды и кнопки, таблица не даёт объявить их неоднозначно или без права.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gitFeature } from '../src/features/git.mjs';
import { buildRoutes } from '../src/features/table.mjs';

const feature = (callbacks = {}, commands = []) => ({ name: 'x', commands, callbacks });
const cb = { command: null, run: () => {} };

test('кнопки ищутся по префиксу и по точному значению', () => {
  const routes = buildRoutes([feature({ ab: cb, 'wid:model': { command: 'model', run: () => 1 } })]);
  assert.equal(routes.find('ab:1:2').route, routes.find('ab:x').route);
  assert.equal(routes.find('wid:model').route.command, 'model');
  assert.equal(routes.find('wid:other').route, null);
  assert.equal(routes.find('ab').route, null, 'без двоеточия кнопка не исполняется');
  assert.equal(routes.find('ab').gate, routes.find('ab:1').route, 'но право префикса проверяется');
  assert.equal(routes.find('constructor:1').route, null);
});

test('кнопка без объявленного права, повтор префикса и неизвестная команда в порядке меню — ошибки', () => {
  assert.throws(() => buildRoutes([feature({ ab: { run: () => {} } })]), /ab/);
  assert.throws(() => buildRoutes([feature({ ab: cb }), feature({ ab: cb })]), /ab/);
  assert.throws(() => buildRoutes([feature({}, [{ name: 'a' }, { name: 'a' }])]), /a/);
  assert.throws(() => buildRoutes([feature({}, [{ name: 'a' }])], ['b']), /a|b/);
});

test('git объявляет команду, кнопки и право на них в одном месте и требует только свои зависимости', async () => {
  const calls = [];
  const git = gitFeature({ handleGit: (st) => calls.push(['handleGit', st]), onGitCallback: (st, c) => calls.push(['onGitCallback', st, c]) });
  const routes = buildRoutes([git]);
  assert.deepEqual(routes.commands.map((c) => [c.name, c.menu, c.button]), [['git', true, true]]);
  const { route } = routes.find('gt:v');
  assert.equal(route.command, 'git');
  await route.run('st', 'cb');
  await routes.commands[0].run('st');
  assert.deepEqual(calls, [['onGitCallback', 'st', 'cb'], ['handleGit', 'st']]);
});

test('проекты, файлы, темы и сессии объявляют свои маршруты и требуют только свои зависимости', async () => {
  const { projectFeature } = await import('../src/features/project.mjs');
  const { filesFeature } = await import('../src/features/files.mjs');
  const { topicsFeature } = await import('../src/features/topics.mjs');
  const { sessionsFeature } = await import('../src/features/sessions.mjs');
  const calls = [];
  const rec = (name) => () => calls.push(name);
  const routes = buildRoutes([
    projectFeature({ handleProject: rec('handleProject'), onNavCallback: rec('onNavCallback'), onTopicListCallback: rec('onTopicListCallback') }),
    filesFeature({ handleFiles: rec('handleFiles'), onFilesCallback: rec('onFilesCallback') }),
    topicsFeature({ topicsSupport: { enabled: false }, handleTopics: rec('handleTopics'), onTopicsCallback: rec('onTopicsCallback'), onTopicOfferCallback: rec('onTopicOfferCallback') }),
    sessionsFeature({ handleSessions: rec('handleSessions'), onSessionCallback: rec('onSessionCallback'), tg: async () => {} }),
  ]);
  for (const command of routes.commands) await command.run('st');
  for (const data of ['nav:/', 'tpl:x', 'fl:x', 'tpc:x', 'tpo:x', 'ses:x', 'wid:sessions']) await routes.find(data).route.run('st', { id: 'c' });
  assert.deepEqual(calls, ['handleProject', 'handleFiles', 'handleTopics', 'handleSessions', 'onNavCallback', 'onTopicListCallback', 'onFilesCallback', 'onTopicsCallback', 'onTopicOfferCallback', 'onSessionCallback', 'handleSessions']);
});

test('в группе работают только оценка ответа, [[ask:]] и очередь', async () => {
  const { GROUP_CALLBACKS } = await import('../src/features/index.mjs');
  assert.deepEqual([...GROUP_CALLBACKS].sort(), ['ask', 'fb', 'q']);
});

test('право кнопки с опечаткой или без значения — ошибка', () => {
  const commands = [{ name: 'model' }];
  assert.throws(() => buildRoutes([feature({ ab: { command: 'modle', run: () => {} } }, commands)], ['model']), /modle/);
  assert.throws(() => buildRoutes([feature({ ab: { command: undefined, run: () => {} } })]), /ab/);
});
