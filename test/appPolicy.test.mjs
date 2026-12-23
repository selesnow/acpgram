import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_BASE_COMMANDS, appAuthMode, appCaps, appCommandAllowed, appDefaultEngine, appGrantedEngines, appModelRestriction } from '../src/app/policy.mjs';

const config = {
  name: 'A',
  engines: {
    mode: 'choice',
    default: 'opencode',
    allowed: {
      opencode: { auth: 'shared', models: { mode: 'fixed', values: ['m1'] } },
      claude: { auth: 'personal', models: { mode: 'any', values: [] } },
      gemini: { auth: 'both', models: { mode: 'list', values: ['a', 'b'] } },
    },
  },
  schedule: { enabled: true, maxPerUser: 5 },
};
const noCaps = { engineChoice: false, modelChoice: false, login: false, schedule: false, templates: false };

test('appGrantedEngines: движок приложения всегда, остальные — только из рамки и карточки', () => {
  assert.deepEqual(appGrantedEngines(config, []), ['opencode']);
  assert.deepEqual(appGrantedEngines(config, ['claude']), ['opencode', 'claude']);
  assert.deepEqual(appGrantedEngines(config, ['claude', 'codex']), ['opencode', 'claude'], 'вне рамки приложения не выдаётся');
  assert.deepEqual(appGrantedEngines(null, ['claude']), [], 'нет конфига — fail-closed');
  assert.equal(appDefaultEngine(config), 'opencode');
  assert.equal(appDefaultEngine(null), null);
});

test('appModelRestriction: рамка ∩ карточка, расширить карточкой нельзя', () => {
  assert.deepEqual(appModelRestriction(config, 'opencode', null), ['m1']);
  assert.deepEqual(appModelRestriction(config, 'opencode', ['m1', 'zzz']), ['m1'], 'лишнее из карточки не добавляется');
  assert.deepEqual(appModelRestriction(config, 'opencode', ['other']), [], 'пересечение пусто — моделей нет');
  assert.equal(appModelRestriction(config, 'claude', null), null, 'any — без ограничения');
  assert.deepEqual(appModelRestriction(config, 'claude', ['x']), ['x'], 'any: администратор может сузить');
  assert.deepEqual(appModelRestriction(config, 'gemini', ['b', 'c']), ['b']);
  assert.deepEqual(appModelRestriction(config, 'codex', null), [], 'движок вне рамки — ничего');
  assert.deepEqual(appModelRestriction(null, 'claude', null), []);
});

test('appAuthMode: shared и personal — жёстко, both — выбирает пользователь', () => {
  assert.equal(appAuthMode(config, 'opencode'), 'shared');
  assert.equal(appAuthMode(config, 'claude'), 'personal');
  assert.equal(appAuthMode(config, 'gemini'), null);
  assert.equal(appAuthMode(null, 'claude'), 'shared');
});

test('appCaps: команды зависят от политики и выданного', () => {
  assert.deepEqual(appCaps(config, ['opencode']), noCaps);
  assert.equal(appCaps(config, ['opencode', 'claude']).engineChoice, true);
  assert.equal(appCaps(config, ['opencode', 'claude']).login, true);
  assert.equal(appCaps(config, ['opencode', 'claude']).modelChoice, true);
  assert.equal(appCaps(config, ['opencode', 'gemini']).modelChoice, true, 'list из двух моделей — выбор есть');
  const fixedOne = { ...config, engines: { mode: 'fixed', default: 'opencode', allowed: { opencode: config.engines.allowed.opencode } } };
  assert.deepEqual(appCaps(fixedOne, ['opencode']), noCaps);
  assert.equal(appCaps(config, ['opencode'], { scheduleOpen: true }).schedule, true);
  assert.equal(appCaps({ ...config, schedule: { enabled: false } }, ['opencode'], { scheduleOpen: true }).schedule, false);
  assert.deepEqual(appCaps(null, ['opencode']), noCaps);
});

test('appCommandAllowed: белый список, project / files / git / админские команды закрыты', () => {
  for (const name of APP_BASE_COMMANDS) assert.equal(appCommandAllowed(name, noCaps), true, name);
  const all = { engineChoice: true, modelChoice: true, login: true, schedule: true, templates: true };
  for (const name of ['project', 'files', 'git', 'users', 'invite', 'settings', 'usage', 'active', 'unknown']) {
    assert.equal(appCommandAllowed(name, all), false, name);
  }
  assert.equal(appCommandAllowed('engine', { ...noCaps, engineChoice: true }), true);
  assert.equal(appCommandAllowed('engine', noCaps), false);
  assert.equal(appCommandAllowed('model', noCaps), false);
  assert.equal(appCommandAllowed('login', { ...noCaps, login: true }), true);
  assert.equal(appCommandAllowed('schedule', noCaps), false);
  assert.ok(APP_BASE_COMMANDS.includes('sessions') && APP_BASE_COMMANDS.includes('topics'));
});

test('appCommandAllowed: /skills доступна пользователю приложения', () => {
  assert.equal(appCommandAllowed('skills', noCaps), true);
});
