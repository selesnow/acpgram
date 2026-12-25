// Режимы входа в движки: личный вход сотрудника и общий вход администратора.
import { release } from '../src/dialogTurn.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-eauth-')));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN = 'test';
process.env.ALLOWED_USER_ID = '1';
process.env.DEFAULT_ENGINE = 'gemini';
delete process.env.PROJECTS_ROOT;
delete process.env.USER_WORKSPACES;
delete process.env.API_KEY_PROXY;
// вход и ключи администратора в окружении бота: личный вход не должен их получать
const ADMIN_SECRETS = {
  ANTHROPIC_API_KEY: 'sk-ant-admin',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-admin',
  ANTHROPIC_BASE_URL: 'https://gateway.example',
  OPENAI_API_KEY: 'sk-openai-admin',
  GEMINI_API_KEY: 'gem-admin',
  XAI_API_KEY: 'xai-admin',
  AWS_REGION: 'eu-west-1',
  COPILOT_GITHUB_TOKEN: 'cp-admin',
};
Object.assign(process.env, ADMIN_SECRETS);
// окружение сервера не должно влиять на проверки: прямые переменные Google в обход GEMINI_API_KEY убираем
delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
delete process.env.GOOGLE_API_KEY;
// Gemini «есть на сервере» независимо от машины, а настоящий CLI не запускается: node сразу выходит на чужих аргументах
process.env.GEMINI_COMMAND = process.execPath;

const realFetch = globalThis.fetch;
const sent = [];
globalThis.fetch = async (url, init = {}) => {
  sent.push({ method: String(url).split('/').pop().split('?')[0], body: init.body ? JSON.parse(init.body) : {} });
  return { json: async () => ({ ok: true, result: { message_id: sent.length } }) };
};

const ctx = await import('../src/ctx.mjs');
const access = await import('../src/access.mjs');
const auth = await import('../src/engineAuth.mjs');
const admin = await import('../src/admin.mjs');
const { getState, stopAllUserSessions } = await import('../src/state.mjs');
const { startLogin, startLogout } = await import('../src/loginUi.mjs');
const { ENGINES, agentEnv, createAgent, sharedKind } = await import('../src/engines.mjs');
const { DASHSCOPE_BASE_URL, OPENROUTER_BASE_URL } = await import('../src/qwen.mjs');
const { ensurePersonalDir, personalDir } = await import('../src/engines/helpers/personal.mjs');
const { validateEngine } = await import('../src/engines/contract.mjs');
const { loginSlot } = await import('../src/loginState.mjs');

const ADMIN = ctx.ADMIN_ID;
const take = () => sent.splice(0);
const press = (data) => ({ id: 'cb', data, message: { chat: { id: ADMIN }, message_id: 9 } });
const member = 5101;
const newcomer = 5102;
ctx.db.upsertUser({ user_id: member, username: 'member', first_name: 'Member', level: 'normal', added_by: ADMIN });
ctx.db.setUserEngines(member, ['claude', 'opencode']);

after(() => {
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const PERSONAL = ['claude', 'codex', 'opencode', 'grok', 'agy']; // личный вход в учётную запись
const KEYED = ['gemini', 'qwen', 'copilot']; // личный ключ API

test('контракт: личный вход в учётную запись у Claude, Codex, OpenCode, Grok и Antigravity; у Gemini, Qwen и Copilot — личный ключ API', () => {
  for (const id of Object.keys(ENGINES)) assert.equal(auth.supportsPersonal(ENGINES[id]), PERSONAL.includes(id) || KEYED.includes(id), id);
  for (const id of KEYED) {
    assert.equal(ENGINES[id].personal.login, undefined, `${id}: входа в учётную запись из бота нет`);
    assert.ok(ENGINES[id].personal.keys.length, `${id}: личные ключи`);
    assert.equal(ENGINES[id].personal.defaultMode, 'shared', `${id}: по умолчанию общий`);
  }
  assert.throws(() => validateEngine({ ...ENGINES.gemini, personal: { ...ENGINES.gemini.personal, keys: [{ name: 'не имя' }] } }), /personal.keys/);
  for (const id of PERSONAL) {
    const personal = ENGINES[id].personal;
    assert.ok(personal.login.acp || personal.login.command, `${id}: способ входа`);
    assert.ok(!personal.login.admin, `${id}: личный вход доступен каждому`);
    assert.equal(personal.login.capture, undefined, `${id}: бот токены личного входа не перехватывает`);
  }
  // Claude: вход выполняет сам Claude Code, а не перехват токена setup-token
  assert.deepEqual(ENGINES.claude.personal.login.command, ['--cli', 'auth', 'login', '--claudeai']);
  assert.throws(() => validateEngine({ ...ENGINES.claude, personal: { ...ENGINES.claude.personal, login: { command: ['x'], admin: true } } }), /personal\.login\.admin/);
  assert.throws(() => validateEngine({ ...ENGINES.claude, personal: { ...ENGINES.claude.personal, login: { command: ['x'], capture: 'token', tokenPattern: /a/, tokenEnv: 'A' } } }), /personal\.login\.capture/);
  assert.throws(() => validateEngine({ ...ENGINES.claude, personal: { env: () => ({}) } }), /personal\./);
});

test('режим: по умолчанию личный там, где он есть; сотрудник и движок переопределяют; администратор всегда общий', () => {
  assert.equal(auth.authDefault('claude'), 'personal');
  assert.equal(auth.authDefault('gemini'), 'shared', 'движок с личным ключом по умолчанию общий: ключ сотрудник задаёт сам');
  assert.equal(auth.authMode(member, ENGINES.claude), 'personal');
  assert.equal(auth.authMode(member, ENGINES.gemini), 'shared');
  assert.equal(auth.authMode(ADMIN, ENGINES.claude), 'shared');

  auth.setAuthDefault('claude', 'shared');
  assert.equal(auth.authMode(member, ENGINES.claude), 'shared', 'настройка движка');
  auth.setUserAuthMode(member, 'claude', 'personal');
  assert.equal(auth.authMode(member, ENGINES.claude), 'personal', 'настройка сотрудника важнее');
  auth.setUserAuthMode(member, 'claude', null);
  assert.equal(auth.authMode(member, ENGINES.claude), 'shared', 'сброс — снова по настройке движка');
  auth.setAuthDefault('claude', null);
  assert.equal(auth.authMode(member, ENGINES.claude), 'personal');

  assert.equal(auth.setUserAuthMode(member, 'gemini', 'personal'), 'personal');
  auth.setUserAuthMode(member, 'gemini', null);
  assert.equal(auth.authMode(member, ENGINES.gemini), 'shared');
  const noPersonal = { ...ENGINES.gemini, id: 'nopersonal', personal: undefined };
  assert.equal(auth.authMode(member, noPersonal), 'shared', 'движок без личного режима — только общий');
});

test('agentEnv: личный вход не получает ключей, токенов и облачных настроек администратора', () => {
  for (const id of PERSONAL) {
    const personal = agentEnv(ENGINES[id], process.env, { personal: true });
    // секреты администратора (ключи API, токен подписки) — у любого движка; шлюз и облако Claude — у Claude
    // (у прочих движков это обычные несекретные переменные, как и в общем режиме)
    const names = id === 'claude' ? Object.keys(ADMIN_SECRETS) : Object.keys(ADMIN_SECRETS).filter((name) => /_API_KEY$|OAUTH_TOKEN$/.test(name));
    for (const name of names) assert.equal(personal[name], undefined, `${id}: ${name} не передаётся`);
    assert.ok(personal.PATH || personal.Path, `${id}: остальное окружение сохраняется`);
  }
  // общий вход — как раньше: свой ключ движка передаётся
  assert.equal(agentEnv(ENGINES.claude).ANTHROPIC_API_KEY, 'sk-ant-admin');
  assert.equal(agentEnv(ENGINES.claude).CLAUDE_CODE_OAUTH_TOKEN, 'oauth-admin');
  assert.equal(agentEnv(ENGINES.claude).ANTHROPIC_BASE_URL, 'https://gateway.example');
});

test('createAgent: личный вход не получает настроек входа администратора — шлюзов, облачных учётных записей и чужих движков', () => {
  // не похожи на секрет по имени, но ведут к учётной записи или шлюзу администратора
  const ADMIN_SETTINGS = {
    OPENAI_BASE_URL: 'https://admin-gateway.example/openai',
    QWEN_BASE_URL: 'https://admin-gateway.example/qwen',
    GOOGLE_GEMINI_BASE_URL: 'https://admin-gateway.example/gemini',
    QWEN_MODELS: 'admin-model',
    GOOGLE_APPLICATION_CREDENTIALS: 'C:/admin/service-account.json',
    GOOGLE_CLOUD_PROJECT: 'admin-project',
    AWS_PROFILE: 'admin-profile',
    AWS_ACCESS_KEY_ID: 'admin-access-key-id',
    COPILOT_PROVIDERS_CONFIG: 'C:/admin/providers.json',
    GH_TOKEN: 'gh-admin',
    GITHUB_TOKEN: 'github-admin',
    CODEX_API_KEY: 'codex-admin',
    DASHSCOPE_API_KEY: 'dashscope-admin',
    OPENROUTER_API_KEY: 'or-admin',
  };
  const saved = Object.fromEntries(Object.keys(ADMIN_SETTINGS).map((name) => [name, process.env[name]]));
  Object.assign(process.env, ADMIN_SETTINGS);
  try {
    const adminValues = new Set([...Object.values(ADMIN_SETTINGS), ...Object.values(ADMIN_SECRETS)]);
    const keys = { gemini: { GEMINI_API_KEY: 'AIza-own' }, qwen: { DASHSCOPE_API_KEY: 'sk-own-dashscope' }, copilot: { COPILOT_GITHUB_TOKEN: 'github_pat_own' } };
    for (const id of [...PERSONAL, ...KEYED]) {
      const who = { userId: 5401, level: 'normal', auth: { mode: 'personal', keys: keys[id] ?? {} } };
      const { env } = createAgent(ENGINES[id], { cwd: process.cwd(), who, launch: false });
      const leaked = Object.entries(env).filter(([, value]) => adminValues.has(String(value))).map(([name]) => name);
      assert.deepEqual(leaked, [], `${id}: настройки администратора не передаются`);
    }
    // Qwen: личный ключ DashScope идёт на API DashScope, а не на OpenAI и не на шлюз администратора
    const qwen = createAgent(ENGINES.qwen, { cwd: process.cwd(), who: { userId: 5401, level: 'normal', auth: { mode: 'personal', keys: keys.qwen } }, launch: false });
    assert.equal(qwen.env.OPENAI_API_KEY, 'sk-own-dashscope');
    assert.equal(qwen.env.OPENAI_BASE_URL, DASHSCOPE_BASE_URL);
    // общий вход — как раньше: настройки администратора доходят до своего движка
    assert.equal(agentEnv(ENGINES.claude).ANTHROPIC_BASE_URL, 'https://gateway.example');
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('createAgent: личный вход — каталог сотрудника, без ключей, без прокси ключей; общий — как раньше', () => {
  const who = { userId: member, level: 'normal', auth: { mode: 'personal' } };
  const proxy = { token: 'proxy-token', env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1', ANTHROPIC_API_KEY: 'proxy-token' } };
  const personal = createAgent(ENGINES.claude, { cwd: process.cwd(), who, proxy, launch: false });
  assert.equal(personal.env.CLAUDE_CONFIG_DIR, personalDir(member, '.claude'));
  assert.ok(existsSync(personalDir(member, '.claude')), 'каталог создаётся');
  for (const name of Object.keys(ADMIN_SECRETS)) assert.equal(personal.env[name], undefined, name);
  assert.notEqual(personal.env.ANTHROPIC_API_KEY, 'proxy-token', 'прокси ключей личному входу не нужен');
  assert.equal(personal.keyAuth, false);
  assert.equal(personal.personalAuth, true);

  const codex = createAgent(ENGINES.codex, { cwd: process.cwd(), who, launch: false });
  assert.equal(codex.env.CODEX_HOME, personalDir(member, '.codex'));
  assert.equal(codex.env.OPENAI_API_KEY, undefined);

  const shared = createAgent(ENGINES.claude, { cwd: process.cwd(), who: { userId: member, level: 'normal', auth: { mode: 'shared' } }, launch: false });
  assert.equal(shared.env.ANTHROPIC_API_KEY, 'sk-ant-admin');
  assert.equal(shared.env.CLAUDE_CONFIG_DIR, undefined);
  assert.equal(shared.keyAuth, true);
  assert.equal(shared.personalAuth, false);

  // движок без личного режима: режим personal игнорируется, он работает как раньше
  const gemini = createAgent({ ...ENGINES.gemini, personal: undefined }, { cwd: process.cwd(), who, launch: false });
  assert.equal(gemini.env.GEMINI_API_KEY, 'gem-admin');
  assert.equal(gemini.personalAuth, false);
});

test('OpenCode: личные XDG-каталоги в папке сотрудника, ключ Google администратора не передаётся', () => {
  const who = { userId: member, level: 'normal', auth: { mode: 'personal' } };
  const personal = createAgent(ENGINES.opencode, { cwd: process.cwd(), who, launch: false });
  for (const name of ['XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_CONFIG_HOME']) assert.ok(personal.env[name].startsWith(join(home, 'data', 'homes', String(member))), name);
  assert.equal(personal.env.GOOGLE_GENERATIVE_AI_API_KEY, undefined);
  assert.equal(personal.env.GEMINI_API_KEY, undefined);
  assert.ok(personal.env.OPENCODE_CONFIG_CONTENT, 'права по уровню доступа сохраняются');
  const shared = createAgent(ENGINES.opencode, { cwd: process.cwd(), who: { ...who, auth: { mode: 'shared' } }, launch: false });
  assert.equal(shared.env.GOOGLE_GENERATIVE_AI_API_KEY, 'gem-admin');
});

test('личный вход: статус по файлам сотрудника; без входа движок не запускается, у OpenCode — запускается', () => {
  assert.equal(auth.personalStatus(member, ENGINES.claude), 'unknown');
  assert.equal(auth.personalNeedsLogin(member, ENGINES.claude), true);
  assert.equal(auth.personalNeedsLogin(member, ENGINES.opencode), false, 'бесплатные модели OpenCode работают без входа');
  assert.equal(auth.personalNeedsLogin(member, ENGINES.gemini), false, 'по умолчанию Gemini общий — личный ключ не нужен');
  assert.equal(auth.personalNeedsLogin(ADMIN, ENGINES.claude), false);

  writeFileSync(join(ensurePersonalDir(member, '.claude'), '.credentials.json'), '{"claudeAiOauth":{"accessToken":"x"}}');
  assert.equal(auth.personalStatus(member, ENGINES.claude), 'login');
  assert.equal(auth.personalNeedsLogin(member, ENGINES.claude), false);
  // вход одного сотрудника не виден другому
  assert.equal(auth.personalStatus(newcomer, ENGINES.claude), 'unknown');

  ENGINES.claude.personal.logout({ userId: member });
  assert.equal(auth.personalStatus(member, ENGINES.claude), 'unknown', 'выход удаляет вход');
});

test('вид общего входа: ключ и облако — можно, подписка — с предупреждением', () => {
  const empty = join(home, 'empty-profile');
  mkdirSync(empty, { recursive: true });
  assert.equal(sharedKind(ENGINES.claude, { USERPROFILE: empty, HOME: empty, ANTHROPIC_API_KEY: 'k' }), 'key');
  assert.equal(sharedKind(ENGINES.claude, { USERPROFILE: empty, HOME: empty, CLAUDE_CODE_USE_BEDROCK: '1' }), 'key');
  assert.equal(sharedKind(ENGINES.claude, { USERPROFILE: empty, HOME: empty, CLAUDE_CODE_OAUTH_TOKEN: 't' }), 'subscription');
  assert.equal(sharedKind(ENGINES.claude, { USERPROFILE: empty, HOME: empty }), null);
  assert.equal(sharedKind(ENGINES.codex, { USERPROFILE: empty, HOME: empty, OPENAI_API_KEY: 'k' }), 'key');
});

test('способ входа из бота: администратор — общий, сотрудник — личный; движки без личного входа — как раньше', () => {
  assert.deepEqual(auth.loginSpecFor(ADMIN, ENGINES.claude).command, ['--cli', 'setup-token']);
  assert.deepEqual(auth.loginSpecFor(member, ENGINES.claude).command, ['--cli', 'auth', 'login', '--claudeai']);
  assert.equal(auth.loginSpecFor(member, ENGINES.copilot), null, 'общий вход Copilot — только администратору');
  assert.ok(auth.loginSpecFor(ADMIN, ENGINES.copilot));
  assert.equal(auth.loginSpecFor(member, ENGINES.gemini), null);
});

test('каталог моделей: у личного входа свой, общий не затрагивается', () => {
  const res = { configOptions: [{ id: 'model', currentValue: 'opus', options: [{ value: 'opus', name: 'Opus' }, { value: 'haiku', name: 'Haiku' }] }] };
  const shared = { configOptions: [{ id: 'model', currentValue: 'sonnet', options: [{ value: 'sonnet', name: 'Sonnet' }] }] };
  access.saveCatalog(ENGINES.claude, shared, null, null);
  assert.deepEqual(access.getCatalog('claude').models.map((m) => m.id), ['sonnet']);
  assert.equal(access.getCatalog('claude', member), null, 'личного каталога ещё нет');
  assert.deepEqual(access.catalogOrShared('claude', member).models.map((m) => m.id), ['sonnet'], 'для ограничений — общий, пока личного нет');
  assert.equal(access.catalogKey('claude', member), `catalog:claude:u${member}`);
  assert.equal(access.catalogKey('claude', ADMIN), 'catalog:claude');
  assert.equal(access.catalogKey('gemini', member), 'catalog:gemini');

  access.saveCatalog(ENGINES.claude, res, null, member);
  assert.deepEqual(access.getCatalog('claude', member).models.map((m) => m.id), ['opus', 'haiku']);
  assert.deepEqual(access.getCatalog('claude').models.map((m) => m.id), ['sonnet'], 'общий каталог не изменился');
  assert.deepEqual(access.allowedModels(member, 'claude').map((m) => m.id), ['opus', 'haiku']);
  assert.equal(access.catalogSig(ENGINES.claude, member), 'personal');

  // ограничение администратора по общему каталогу не совпало с личным: список пуст, а не модели общего каталога
  ctx.db.setUserModels(member, { claude: ['sonnet'] });
  assert.deepEqual(access.allowedModels(member, 'claude').map((m) => m.id), [], 'модели общего каталога не подставляются');
  ctx.db.setUserModels(member, { claude: ['opus'] });
  assert.deepEqual(access.allowedModels(member, 'claude').map((m) => m.id), ['opus']);
  ctx.db.setUserModels(member, {});

  access.dropPersonalCatalog('claude', member);
  assert.equal(access.getCatalog('claude', member), null);
});

test('отзыв движка и доступа удаляет личный вход и личный каталог моделей', () => {
  writeFileSync(join(ensurePersonalDir(member, '.claude'), '.credentials.json'), '{"claudeAiOauth":{"accessToken":"x"}}');
  access.saveCatalog(ENGINES.claude, { configOptions: [{ id: 'model', currentValue: 'opus', options: [{ value: 'opus', name: 'Opus' }] }] }, null, member);
  assert.equal(auth.personalStatus(member, ENGINES.claude), 'login');
  auth.setUserAuthMode(member, 'claude', 'personal', { byKey: true });
  access.setEngineGrant(member, 'claude', false);
  assert.equal(auth.personalStatus(member, ENGINES.claude), 'unknown');
  assert.equal(access.getCatalog('claude', member), null);
  assert.equal(auth.userAuthOverride(member, 'claude'), null, 'режим и отметка «включил сам ключом» забываются');
  assert.equal(auth.modeSetByKey(member, 'claude'), false);
  access.setEngineGrant(member, 'claude', true);
});

test('запуск агента: личный режим без входа не запускает движок и не подставляет вход администратора', async () => {
  const { ensureAgent, ProjectError, saveEngine } = await import('../src/state.mjs');
  const st = getState(member, member, null);
  release(st);
  st.agent = null;
  saveEngine(st, 'claude');
  assert.equal(auth.authMode(member, ENGINES.claude), 'personal');
  await assert.rejects(ensureAgent(st), (e) => e instanceof ProjectError && /\/login/.test(e.message) && /Claude Code/.test(e.message));
  assert.equal(st.agent, null, 'процесс не запущен');
  saveEngine(st, null);
});

test('/login сотрудника: личный вход под его учётной записью, токен не перехватывается; выход удаляет вход', async () => {
  const st = getState(member, member, null);
  st.engine = 'gemini';
  release(st);
  loginSlot.set(st, null);
  let opts = null;
  const runCommand = (_engine, o) => {
    opts = o;
    return { cancel() {}, send: () => true, done: new Promise(() => {}) };
  };
  await startLogin(st, 'claude', { runCommand });
  assert.ok(opts, 'вход запущен');
  assert.equal(opts.who.auth.mode, 'personal');
  assert.deepEqual(opts.spec.command, ['--cli', 'auth', 'login', '--claudeai']);
  const before = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  opts.onToken('sk-ant-oat01-EMPLOYEE');
  assert.equal(process.env.CLAUDE_CODE_OAUTH_TOKEN, before, 'токен сотрудника не попадает в .env и окружение бота');
  loginSlot.get(st).cancel?.();
  loginSlot.set(st, null);

  // общий вход администратора (Copilot) сотруднику недоступен; личный ключ — только в выданном ему движке
  take();
  await startLogin(st, 'copilot');
  assert.match(take().map((c) => c.body.text ?? '').join('\n'), /No engine can sign in/);
  assert.equal(loginSlot.get(st), null);

  writeFileSync(join(ensurePersonalDir(member, '.claude'), '.credentials.json'), '{"claudeAiOauth":{"accessToken":"x"}}');
  await startLogout(st, 'claude');
  assert.equal(auth.personalStatus(member, ENGINES.claude), 'unknown');
  assert.match(take().map((c) => c.body.text ?? '').join('\n'), /Signed out|Вы вышли|Ви вийшли/);
});

test('общий вход, закреплённый администратором, действует и для учётной записи: в меню /login движка нет', async () => {
  const { handleLogin } = await import('../src/loginUi.mjs');
  const st = getState(member, member, null);
  st.engine = 'gemini';
  release(st);
  loginSlot.set(st, null);
  auth.setUserAuthMode(member, 'claude', 'shared');
  take();
  await startLogin(st, 'claude', { runCommand: () => { throw new Error('вход не должен запускаться'); } });
  assert.equal(loginSlot.get(st), null, 'личный вход не начат');
  assert.match(take().map((c) => c.body.text ?? '').join('\n'), /shared sign-in/);

  take();
  await handleLogin(st);
  const buttons = take().flatMap((c) => c.body.reply_markup?.inline_keyboard?.flat() ?? []).map((b) => b.callback_data);
  assert.ok(!buttons.includes('lg:claude'), 'закреплённый движок не предлагается для входа');
  assert.ok(buttons.includes('lg:opencode') || buttons.includes('lg:gemini'), 'остальные движки на месте');
  auth.setUserAuthMode(member, 'claude', null);
});

test('карточка сотрудника и экраны администратора: переключение режима по кругу, уведомление сотруднику, настройка движка', async () => {
  ctx.setLang(ADMIN, 'en');
  ctx.setLang(member, 'en');
  take();
  await admin.onAdminCallback(press(`adm:u:${member}`));
  const card = take().find((c) => c.method === 'editMessageText');
  assert.match(card.body.text, /Sign-in: .*Claude Code|Sign-in: .*Claude/i);
  assert.ok(card.body.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `adm:ea:${member}`));

  // по настройке движка → личный → общий → по настройке движка
  assert.equal(auth.userAuthOverride(member, 'claude'), null);
  await admin.onAdminCallback(press(`adm:ea:${member}:claude`));
  assert.equal(auth.userAuthOverride(member, 'claude'), 'personal');
  take();
  await admin.onAdminCallback(press(`adm:ea:${member}:claude`));
  assert.equal(auth.userAuthOverride(member, 'claude'), 'shared');
  const toUser = take().filter((c) => c.method === 'sendMessage' && c.body.chat_id === member).map((c) => c.body.text).join('\n');
  assert.match(toUser, /Claude Code/, 'сотрудник получает уведомление о смене режима');
  await admin.onAdminCallback(press(`adm:ea:${member}:claude`));
  assert.equal(auth.userAuthOverride(member, 'claude'), null);
  // движок, которого у сотрудника нет, и движок без личного входа не переключаются
  await admin.onAdminCallback(press(`adm:ea:${member}:codex`));
  await admin.onAdminCallback(press(`adm:ea:${member}:qwen`)); // не выдан сотруднику
  assert.equal(auth.userAuthOverride(member, 'codex'), null);
  assert.equal(auth.userAuthOverride(member, 'qwen'), null);

  // настройка движка по умолчанию
  take();
  await admin.onAdminCallback(press('adm:ed'));
  const defaults = take().find((c) => c.method === 'editMessageText');
  assert.ok(defaults.body.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === 'adm:ed:claude'));
  await admin.onAdminCallback(press('adm:ed:claude'));
  assert.equal(auth.authDefault('claude'), 'shared');
  assert.equal(auth.authMode(member, ENGINES.claude), 'shared');
  await admin.onAdminCallback(press('adm:ed:claude'));
  assert.equal(auth.authDefault('claude'), 'personal');
  await admin.onAdminCallback(press('adm:ed:gemini'));
  assert.equal(auth.authDefault('gemini'), 'personal', 'умолчание Gemini переключается и на личный ключ');
  await admin.onAdminCallback(press('adm:ed:gemini'));
  assert.equal(auth.authDefault('gemini'), 'shared');
});

test('личные ключи: Gemini, Copilot и Qwen получают только ключ сотрудника и свои каталоги, без ключей администратора', () => {
  const user = 5301;
  ctx.db.upsertUser({ user_id: user, username: 'keyed', first_name: 'Keyed', level: 'normal', added_by: ADMIN });
  ctx.db.setUserEngines(user, ['qwen', 'copilot']);
  // сравниваем с известными ключами и токенами администратора, а не с подстрокой: на CI имя учётной записи (runneradmin) попадает в пути
  const adminValues = new Set(Object.entries(ADMIN_SECRETS).filter(([name]) => /KEY|TOKEN/.test(name)).map(([, value]) => value));
  const secrets = (env) => Object.values(env).filter((v) => adminValues.has(String(v)));

  ctx.db.saveEngineKey(user, 'gemini', 'GEMINI_API_KEY', 'AIza-personal-gemini-0001');
  ctx.db.saveEngineKey(user, 'gemini', 'EVIL_VAR', 'x');
  auth.setUserAuthMode(user, 'gemini', 'personal');
  const gemini = createAgent(ENGINES.gemini, { cwd: process.cwd(), who: { userId: user, level: 'normal', ...auth.authWho(user, ENGINES.gemini) }, launch: false });
  assert.equal(gemini.env.GEMINI_API_KEY, 'AIza-personal-gemini-0001');
  assert.equal(gemini.env.EVIL_VAR, undefined, 'в процесс попадают только имена, объявленные движком');
  assert.equal(gemini.env.GEMINI_CLI_HOME, personalDir(user, 'gemini-home'), 'вход Google и настройки администратора недоступны');
  assert.deepEqual(secrets(gemini.env), []);
  assert.equal(auth.personalStatus(user, ENGINES.gemini), 'apiKey');

  ctx.db.saveEngineKey(user, 'copilot', 'COPILOT_GITHUB_TOKEN', 'github_pat_personal_0001');
  auth.setUserAuthMode(user, 'copilot', 'personal');
  const copilot = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: { userId: user, level: 'normal', ...auth.authWho(user, ENGINES.copilot) }, launch: false });
  assert.equal(copilot.env.COPILOT_GITHUB_TOKEN, 'github_pat_personal_0001', 'свой токен, а не токен администратора');
  assert.equal(copilot.env.COPILOT_HOME, join(home, 'data', 'homes', String(user), '.copilot'));
  assert.deepEqual(secrets(copilot.env), []);
  assert.ok(copilot.args.includes('--secret-env-vars=COPILOT_GITHUB_TOKEN'));
  const sharedCopilot = createAgent(ENGINES.copilot, { cwd: process.cwd(), who: { userId: ADMIN, level: 'full', admin: true, auth: { mode: 'shared' } }, launch: false });
  assert.equal(sharedCopilot.env.COPILOT_GITHUB_TOKEN, 'cp-admin', 'общий режим — токен администратора, как раньше');

  ctx.db.saveEngineKey(user, 'qwen', 'OPENROUTER_API_KEY', 'sk-or-personal-0001');
  auth.setUserAuthMode(user, 'qwen', 'personal');
  const qwen = createAgent(ENGINES.qwen, { cwd: process.cwd(), who: { userId: user, level: 'normal', ...auth.authWho(user, ENGINES.qwen) }, launch: false });
  assert.equal(qwen.env.OPENAI_API_KEY, 'sk-or-personal-0001', 'ключ сотрудника, а не OPENAI_API_KEY администратора');
  assert.equal(qwen.env.QWEN_HOME, join(home, 'data', 'homes', String(user), '.qwen'));
  assert.deepEqual(secrets(qwen.env), []);
  assert.equal(qwen.args[qwen.args.indexOf('--auth-type') + 1], 'openai');

  // адрес API и модели администратора личному входу не достаются: ключ сотрудника не уходит на его шлюз
  process.env.QWEN_BASE_URL = 'https://gateway-admin.example/v1';
  process.env.QWEN_MODELS = 'admin/model|Admin Model';
  try {
    const env = ENGINES.qwen.personal.env({ userId: user, auth: { mode: 'personal', keys: { OPENROUTER_API_KEY: 'sk-or-personal-0001' } } });
    assert.equal(env.OPENAI_BASE_URL, OPENROUTER_BASE_URL, 'адрес администратора не используется');
    const settings = JSON.parse(readFileSync(join(env.QWEN_HOME, 'settings.json'), 'utf8'));
    assert.notEqual(settings.model?.name, 'admin/model', 'модели администратора не подставляются');
    assert.equal(settings.modelProviders.openai[0].baseUrl, OPENROUTER_BASE_URL);
  } finally {
    delete process.env.QWEN_BASE_URL;
    delete process.env.QWEN_MODELS;
  }
});

test('/login: личный ключ приходит сообщением, сообщение удаляется, ключ не попадает в чат; выход стирает ключ', async () => {
  const user = 5302;
  ctx.db.upsertUser({ user_id: user, username: 'keyed2', first_name: 'Keyed2', level: 'normal', added_by: ADMIN });
  ctx.db.setUserEngines(user, ['qwen']);
  const { onLoginInput, onLoginCallback } = await import('../src/loginUi.mjs');
  const st = getState(user, user, null);
  release(st);
  loginSlot.set(st, null);
  const key = 'AIza-personal-secret-KEY-123456';

  take();
  // открыт ввод git-токена: начало ввода ключа снимает его, иначе ключ ушёл бы в тот обработчик
  st.pendingInput = { kind: 'gitToken', at: Date.now() };
  await startLogin(st, 'gemini');
  assert.equal(st.pendingInput, null, 'ожидание другого ввода снято');
  assert.equal(loginSlot.get(st)?.keyEntry, true);
  assert.match(take().map((c) => c.body.text ?? '').join('\n'), /GEMINI_API_KEY/);

  // похоже на ключ, но не того вида: сообщение удаляется, ожидание продолжается, бот подсказывает начало ключа
  assert.equal(await onLoginInput(st, 'sk-not-a-gemini-key-000', { messageId: 70 }), true);
  assert.equal(ctx.db.getEngineKeys(user, 'gemini').GEMINI_API_KEY, undefined, 'не тот ключ — не сохраняется');
  assert.ok(loginSlot.get(st), 'ожидание продолжается');
  const prefixCalls = take();
  assert.ok(prefixCalls.some((c) => c.method === 'deleteMessage' && c.body.message_id === 70), 'сообщение удалено');
  assert.match(prefixCalls.map((c) => c.body.text ?? '').join('\n'), /AIza/);

  // ссылка или обычный текст — не ключ: ожидание снимается, сообщение не удаляется и идёт дальше как обычное
  assert.equal(await onLoginInput(st, 'https://github.com/org/repo', { messageId: 72 }), false);
  assert.equal(loginSlot.get(st), null, 'ожидание ключа снято');
  assert.equal(ctx.db.getEngineKeys(user, 'gemini').GEMINI_API_KEY, undefined, 'ссылка не сохраняется как ключ');
  assert.ok(!take().some((c) => c.method === 'deleteMessage' && c.body.message_id === 72), 'обычное сообщение не удаляется');

  await startLogin(st, 'gemini');
  take();

  await onLoginInput(st, key, { messageId: 71 });
  const calls = take();
  assert.ok(calls.some((c) => c.method === 'deleteMessage' && c.body.message_id === 71), 'сообщение с ключом удалено');
  assert.equal(ctx.db.getEngineKeys(user, 'gemini').GEMINI_API_KEY, key);
  assert.equal(loginSlot.get(st), null);
  assert.equal(auth.authMode(user, ENGINES.gemini), 'personal', 'свой ключ включает личный режим');
  assert.ok(!JSON.stringify(calls).includes(key), 'ключ в чат не попадает');

  // у Qwen несколько ключей: сначала выбор
  await startLogin(st, 'qwen');
  const pick = take().flatMap((c) => c.body.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
  assert.deepEqual(pick, ['lg:k:qwen:OPENROUTER_API_KEY', 'lg:k:qwen:OPENAI_API_KEY', 'lg:k:qwen:DASHSCOPE_API_KEY']);
  await onLoginCallback(st, { id: 'cb', data: 'lg:k:qwen:OPENROUTER_API_KEY', message: { chat: { id: user }, message_id: 3 } });
  assert.equal(loginSlot.get(st)?.keyEntry, true);
  loginSlot.get(st).cancel();
  loginSlot.set(st, null);
  take();

  // чужой движок и не выданный движок ключа не принимают
  await startLogin(st, 'copilot');
  assert.equal(loginSlot.get(st), null, 'Copilot не выдан сотруднику');
  ctx.db.saveEngineKey(user, 'gemini', 'EVIL_VAR', 'x');

  await startLogout(st, 'gemini');
  assert.deepEqual(ctx.db.getEngineKeys(user, 'gemini'), {}, 'выход стирает все личные ключи движка');
  assert.equal(auth.authMode(user, ENGINES.gemini), 'shared', 'без ключа — снова общий вход по настройке движка');

  // личный режим, заданный администратором, выход сотрудника не отменяет
  auth.setUserAuthMode(user, 'gemini', 'personal');
  ctx.db.saveEngineKey(user, 'gemini', 'GEMINI_API_KEY', 'AIza-another-key-0000000');
  take();
  await startLogout(st, 'gemini');
  assert.equal(auth.userAuthOverride(user, 'gemini'), 'personal', 'режим администратора остаётся');
  assert.equal(auth.personalNeedsLogin(user, ENGINES.gemini), true, 'без ключа — просьба задать ключ, а не ключ администратора');

  // общий вход, закреплённый администратором, свой ключ не отменяет
  auth.setUserAuthMode(user, 'gemini', 'shared');
  take();
  await startLogin(st, 'gemini');
  assert.equal(loginSlot.get(st), null);
  assert.match(take().map((c) => c.body.text ?? '').join('\n'), /shared sign-in/);
  auth.setUserAuthMode(user, 'gemini', null);

  // отзыв доступа стирает ключи всех движков
  ctx.db.saveEngineKey(user, 'qwen', 'OPENROUTER_API_KEY', 'sk-or-0000000001');
  ctx.db.revokeUser(user);
  assert.deepEqual(ctx.db.getEngineKeys(user, 'qwen'), {});
});

test('перенос: уже работающие сотрудники остаются на общем входе, новые получают личный; повтор ничего не меняет', () => {
  const veteran = 5201;
  const fresh = 5202;
  ctx.db.upsertUser({ user_id: veteran, username: 'veteran', first_name: 'Veteran', level: 'normal', added_by: ADMIN });
  ctx.db.setUserEngines(veteran, ['claude', 'gemini']);
  ctx.db.setSetting('engineAuthMigrated', null);
  ctx.db.deleteSetting('engineAuthMigrated');
  const changed = access.migrateEngineAuth();
  assert.ok(changed >= 1);
  assert.equal(auth.userAuthOverride(veteran, 'claude'), 'shared', 'выданный движок остаётся на общем входе');
  assert.equal(auth.userAuthOverride(veteran, 'codex'), null, 'не выданный — по умолчанию');
  assert.equal(auth.userAuthOverride(veteran, 'gemini'), null, 'общий по умолчанию движок не закрепляется: администратор сможет сделать личный ключ обязательным');

  ctx.db.upsertUser({ user_id: fresh, username: 'fresh', first_name: 'Fresh', level: 'normal', added_by: ADMIN });
  ctx.db.setUserEngines(fresh, ['claude']);
  assert.equal(access.migrateEngineAuth(), 0, 'перенос выполняется один раз');
  assert.equal(auth.authMode(fresh, ENGINES.claude), 'personal', 'новый сотрудник — личный вход');
  assert.equal(auth.authMode(veteran, ENGINES.claude), 'shared');
});

test('отзыв доступа: начатый вход отменяется, режимы входа забываются, личные каталоги удаляются целиком', () => {
  const user = 5501;
  ctx.db.upsertUser({ user_id: user, username: 'leaver', first_name: 'Leaver', level: 'normal', added_by: ADMIN });
  ctx.db.setUserEngines(user, ['claude', 'codex', 'grok']);
  auth.setUserAuthMode(user, 'claude', 'shared');
  for (const name of ['.claude', '.codex', '.grok']) {
    ensurePersonalDir(user, name);
    writeFileSync(join(personalDir(user, name), 'history.jsonl'), '{}\n');
  }
  // идёт вход в Codex: процесс CLI ждёт подтверждения кода в браузере
  const cancelled = [];
  const st = getState(user, user, null);
  loginSlot.set(st, { engineId: 'codex', timer: setTimeout(() => {}, 60_000), cancel: () => cancelled.push('codex'), agent: null, decide: null });

  stopAllUserSessions(user, 'revoked', { sync: true });
  access.forgetAllPersonalAuth(user);

  assert.equal(loginSlot.get(st), null, 'начатый вход отменён');
  assert.deepEqual(cancelled, ['codex'], 'процесс входа завершён: CLI не запишет вход обратно в удалённый каталог');
  assert.equal(auth.userAuthOverride(user, 'claude'), null, 'режимы входа забыты: при повторном приглашении — как новый');
  for (const name of ['.claude', '.codex', '.grok']) assert.equal(existsSync(personalDir(user, name)), false, `${name}: каталог удалён целиком`);
});
