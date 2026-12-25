// Каждая фича поднимается только со своими зависимостями: команды, кнопки, ввод и право объявлены в ней.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filesFeature } from '../src/features/files.mjs';
import { gitFeature } from '../src/features/git.mjs';
import { projectFeature } from '../src/features/project.mjs';
import { sessionsFeature } from '../src/features/sessions.mjs';
import { buildInputs, buildRoutes } from '../src/features/table.mjs';
import { topicsFeature } from '../src/features/topics.mjs';
import { adminFeature } from '../src/features/admin.mjs';
import { engineFeature } from '../src/features/engine.mjs';
import { turnFeature } from '../src/features/turn.mjs';
import { userFeature } from '../src/features/user.mjs';

/** Зависимости фичи: каждая записывает вызов; всё, что не перечислено, отсутствует. */
function deps(...names) {
  const calls = [];
  return { calls, d: Object.fromEntries(names.map((name) => [name, async (...args) => void calls.push([name, ...args.slice(1)])])) };
}

/** Выполняет все кнопки и команды фичи и возвращает имена вызванных обработчиков. */
async function exercise(feature) {
  const routes = buildRoutes([feature]);
  for (const command of routes.commands) await command.run('st');
  for (const key of Object.keys(feature.callbacks)) await routes.find(key.includes(':') ? key : `${key}:1`).route.run('st', { id: 'cb' });
}

const rights = (feature) => Object.fromEntries(Object.entries(feature.callbacks).map(([key, route]) => [key, route.command]));
const names = (calls) => [...new Set(calls.map((call) => call[0]))].sort();

test('проект: команда, кнопки, право и ввод имени', async () => {
  const { calls, d } = deps('handleProject', 'onNavCallback', 'onTopicListCallback', 'onProjectNameInput');
  const feature = projectFeature(d);
  await exercise(feature);
  await buildInputs([feature]).newProject.text('st', 'имя');
  assert.deepEqual(names(calls), ['handleProject', 'onNavCallback', 'onProjectNameInput', 'onTopicListCallback']);
  assert.deepEqual(rights(feature), { nav: 'project', tpl: null });
  assert.equal(buildInputs([feature]).newProject.devOnly, true);
});

test('файлы: команда, кнопки, ввод и хвост секрета', async () => {
  const { calls, d } = deps('handleFiles', 'onFilesCallback', 'onFileInput', 'onFileUpload', 'swallowFileTail');
  let tail = false;
  const feature = filesFeature({ ...d, isFileTail: () => tail });
  await exercise(feature);
  const inputs = buildInputs([feature]);
  await inputs.fileName.text('st', 'a', { messageId: 1 });
  await inputs.fileContent.text('st', 'b', { messageId: 2 });
  await inputs.fileUpload.file('st', 'doc');
  assert.deepEqual(names(calls), ['handleFiles', 'onFileInput', 'onFileUpload', 'onFilesCallback']);
  assert.deepEqual(rights(feature), { fl: 'files' });
  assert.deepEqual(Object.values(inputs).map((i) => i.devOnly), [true, true, true]);
  assert.equal(feature.intercept('st', { messageId: 3, appUser: false }), null, 'хвоста нет — сообщение идёт дальше');
  tail = true;
  assert.equal(feature.intercept('st', { messageId: 3, appUser: true }), null, 'у пользователя приложения /files нет');
  await feature.intercept('st', { messageId: 3, appUser: false });
  assert.equal(calls.at(-1)[0], 'swallowFileTail');
});

test('темы и сессии: команды, кнопки и право на них', async () => {
  const topics = deps('handleTopics', 'onTopicsCallback', 'onTopicOfferCallback');
  await exercise(topicsFeature(topics.d));
  assert.deepEqual(names(topics.calls), ['handleTopics', 'onTopicOfferCallback', 'onTopicsCallback']);
  assert.deepEqual(rights(topicsFeature(topics.d)), { tpc: null, tpo: null });

  const sessions = deps('handleSessions', 'onSessionCallback', 'tg');
  await exercise(sessionsFeature(sessions.d));
  assert.deepEqual(names(sessions.calls), ['handleSessions', 'onSessionCallback', 'tg']);
  assert.deepEqual(rights(sessionsFeature(sessions.d)), { ses: null, 'wid:sessions': null });
});

test('git: ввод всех групп уходит в свой обработчик, секрет — только токен', async () => {
  const { calls, d } = deps('onGitInput');
  const inputs = buildInputs([gitFeature(d)]);
  for (const input of Object.values(inputs)) await input.text('st', 'x', { messageId: 1 });
  assert.equal(calls.length, Object.keys(inputs).length);
  assert.deepEqual(Object.keys(inputs).filter((kind) => inputs[kind].secret), ['gitToken']);
});

test('остальной ввод объявлен в своих фичах и уходит в свои обработчики', async () => {
  const cases = [
    [adminFeature, [], { userRootNew: 'viaSettings', userRootPath: 'viaSettings' }],
    [engineFeature, ['onSkillSearchInput', 'takeSkillTask'], { skillSearch: 'text', skillTask: 'request' }],
    [turnFeature, ['onFeedbackInput'], { feedbackComment: 'text' }],
    [userFeature, ['onQuickPromptInput', 'onTemplateInput', 'onProfileInput', 'onSupportInput'], {
      scheduleEdit: 'viaAgent', quickPrompt: 'text', templateLabel: 'text', templateText: 'text', templateRename: 'text', templateRun: 'text',
      profileEmail: 'text', profileTz: 'text', escalation: 'text',
    }],
  ];
  for (const [feature, handlers, expected] of cases) {
    const { calls, d } = deps(...handlers);
    const inputs = buildInputs([feature(d)]);
    assert.deepEqual(Object.keys(inputs).sort(), Object.keys(expected).sort());
    for (const [kind, role] of Object.entries(expected)) {
      assert.ok(inputs[kind][role], `${kind}: ${role}`);
      if (typeof inputs[kind][role] === 'function') await inputs[kind][role]('st', 'x', { messageId: 1 });
    }
    assert.deepEqual(names(calls), [...handlers].sort());
  }
});

test('повтор вида ввода и вид без получателя — ошибки', () => {
  const feature = (inputs) => ({ name: 'x', inputs });
  const ok = { text: () => {} };
  assert.throws(() => buildInputs([feature({ a: ok }), feature({ a: ok })]), /a/);
  assert.throws(() => buildInputs([feature({ b: {} })]), /b/);
});
