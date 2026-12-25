// Матрица маршрутизации «что нажали или набрали × кто» — снимок прав и получателей. Меняется только вместе с
// намеренным изменением поведения: переделка маршрутизации обязана оставить его как есть.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBotRouting } from '../src/botRouting.mjs';

const ADMIN = 1;
const USER = 2;
/** Кто нажимает: администратор, сотрудник, сотрудник с закрытыми командами (маска приложения). */
const WHO = ['admin', 'user', 'masked'];

// всё, что маршрутизатор берёт у окружения и что не является получателем
const QUIET = new Set(['noteTgLang', 'getState', 'isAdmin', 'commandAllowed', 'langOf', 't', 'log', 'isAppUser', 'replyCommandOf', 'engineOf', 'topicsOn', 'quoteOf', 'isAutoTopicCommand', 'createQueue', 'createAlbumBuffer', 'nearCommand', 'looksLikeSecret']);

function harness(who) {
  const calls = [];
  const known = {
    ADMIN_ID: ADMIN,
    LANGS: { en: 'English', ru: 'Русский' },
    LANG_CODES: ['en', 'ru'],
    topicsSupport: { enabled: false },
    db: { getUser: () => ({ status: 'active', level: 'normal' }), touchUser() {}, getSetting: () => null, setSetting() {}, getTopic: () => null, listUsers: () => [] },
    isAdmin: (id) => id === ADMIN,
    commandAllowed: () => who !== 'masked',
    langOf: () => 'en',
    t: (key) => key,
    replyCommandOf: () => null,
    engineOf: () => ({ label: 'Gemini' }),
    topicsOn: () => false,
    createQueue: () => ({ add: async (fn) => fn() }),
    createAlbumBuffer: () => ({ add: async () => {} }),
    looksLikeSecret: () => false,
    getState: (userId, chatId) => ({ userId, chatId, to: chatId, busy: false, topic: 0 }),
    tg: async (method, body) => {
      if (method === 'answerCallbackQuery') calls.push(body.text ? `answer:${body.text}` : 'answer');
      return {};
    },
  };
  const deps = new Proxy(known, {
    get(target, name) {
      if (typeof name !== 'string') return undefined;
      const value = name in target ? target[name] : async () => false;
      if (typeof value !== 'function') return value;
      return (...args) => {
        const result = value(...args);
        if (!QUIET.has(name) && name !== 'tg') calls.push(name === 'say' ? `say:${args[1]}` : name);
        return result;
      };
    },
  });
  return { deps, calls };
}

async function press(who, data) {
  const { deps, calls } = harness(who);
  const from = { id: who === 'admin' ? ADMIN : USER, language_code: 'en' };
  await createBotRouting(deps).handleUpdate({ callback_query: { id: 'c', data, from, message: { chat: { id: from.id, type: 'private' }, message_id: 5 } } });
  return calls.join(' ');
}

async function type(who, text) {
  const { deps, calls } = harness(who);
  await createBotRouting(deps).handleText(deps.getState(who === 'admin' ? ADMIN : USER, 10), text);
  return calls.filter((c) => !['clearPendingInput', 'cancelSettingsInput', 'cancelLoginWait'].includes(c)).join(' ');
}

const same = (x) => [x, x, x];
const adminOnly = (handler) => [handler, 'answer', 'answer'];
const gated = (handler) => [handler, handler, 'answer:cmd.unavailable'];

const BUTTONS = {
  'adm:x': adminOnly('onAdminCallback'),
  'grp:x': adminOnly('onGroupsCallback'),
  'cfg:x': adminOnly('onSettingsCallback'),
  'tpc:x': same('onTopicsCallback'),
  'tpl:x': same('onTopicListCallback'),
  'nav:x': gated('onNavCallback'),
  'fl:x': gated('onFilesCallback'),
  'gt:x': gated('onGitCallback'),
  'perm:x': same('onPermissionCallback'),
  'xq:x': same('onGrokRequestCallback'),
  'xp:x': same('onGrokRequestCallback'),
  'ask:x': same('onAskCallback'),
  'sch:x': gated('onScheduleCallback'),
  'qp:x': same('onQuickPromptCallback'),
  'tm:x': gated('onTemplateCallback'),
  'tp:x': gated('onTemplateCallback'),
  'sk:x': gated('onSkillsCallback'),
  'pf:x': same('onProfileCallback'),
  'fb:x': same('onFeedbackCallback'),
  'sp:x': same('onSupportCallback'),
  'hy:x': same('onHygieneCallback'),
  'tpo:x': same('onTopicOfferCallback'),
  'q:x': same('onQueueCallback'),
  'cmd:raw': same('answer:cmd.stale'),
  'cmd:x': same(''),
  'wid:model': gated('answer handleModel'),
  'wid:sessions': same('answer handleSessions'),
  'wid:x': same(''),
  'ses:x': same('onSessionCallback'),
  'eng:x': gated('onEngineCallback'),
  'lg:x': gated('onLoginCallback'),
  'mdl:x': gated('onModelCallback'),
  'ui:nothing': same('answer'),
  'lang:xx': same('answer'),
  'zzz:1': same(''),
  gt: gated(''),
};

test('кнопки: получатель и права', async () => {
  const actual = {};
  for (const data of Object.keys(BUTTONS)) {
    actual[data] = [];
    for (const who of WHO) actual[data].push((await press(who, data)).replace(/^(db\.)?touchUser ?/, ''));
  }
  assert.deepEqual(actual, BUTTONS);
});

const DENIED = 'say:cmd.unavailable';
const forAdmin = (handler) => [handler, 'say:admin.only', 'say:admin.only'];
const masked = (handler) => [handler, handler, DENIED];

const COMMANDS = {
  '/active': forAdmin('adminCommand'),
  '/users': forAdmin('adminCommand'),
  '/groups': forAdmin('handleGroups'),
  '/invite': forAdmin('adminCommand'),
  '/usage': forAdmin('adminCommand'),
  '/settings': forAdmin('handleSettings'),
  '/login': masked('handleLogin'),
  '/project x': masked('handleProject'),
  '/files': masked('handleFiles'),
  '/git': masked('handleGit'),
  '/engine': masked('handleEngine'),
  '/model': masked('handleModel'),
  '/skills': masked('handleSkills'),
  '/sessions': masked('handleSessions'),
  '/topics': masked('handleTopics'),
  '/schedule': masked('handleSchedule'),
  '/profile': masked('handleProfile'),
  '/templates': masked('handleTemplates'),
  '/support': masked('handleSupport'),
};

test('команды: получатель и права', async () => {
  const actual = {};
  for (const text of Object.keys(COMMANDS)) {
    actual[text] = [];
    for (const who of WHO) actual[text].push(await type(who, text));
  }
  assert.deepEqual(actual, COMMANDS);
});

test('меню команд: состав и порядок', async () => {
  const { deps } = harness('admin');
  const routing = createBotRouting({ ...deps, scheduleDevOpen: () => false });
  assert.deepEqual(routing.menuFor('en', true).map((c) => c.command), ['active', 'users', 'groups', 'invite', 'usage', 'settings', 'login', 'project', 'files', 'git', 'engine', 'model', 'skills', 'new', 'sessions', 'stop', 'close', 'topics', 'schedule', 'profile', 'language', 'keyboard', 'help', 'start']);
  assert.deepEqual(routing.menuFor('en', false).map((c) => c.command), ['login', 'project', 'files', 'git', 'engine', 'model', 'skills', 'new', 'sessions', 'stop', 'close', 'profile', 'language', 'keyboard', 'help', 'start']);
});
