// Изоляция настроек пользователей приложения: свой HOME и каталоги движков, шаблон .acpgram/home.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { appEnvHome, appIsolationEnv, inspectAppHomeTemplate, prepareAppEnv, stripIsolationEnv, syncAppHome } from '../src/app/environment.mjs';
import { validateAppConfig } from '../src/app/config.mjs';
import { createAgent, ENGINES } from '../src/engines.mjs';

const TEMP = mkdtempSync(join(tmpdir(), 'acpgram-app-env-'));
const ENGINE_IDS = ['gemini', 'claude', 'agy', 'codex', 'qwen', 'grok', 'opencode', 'copilot'];

after(() => {
  rmSync(TEMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const config = (overrides = {}) => ({
  name: 'Iso',
  engines: { mode: 'fixed', default: 'claude', allowed: { claude: { auth: 'shared', models: { mode: 'any' } } } },
  writable: ['work/'],
  ...overrides,
});

test('app.json: isolated включён по умолчанию, false выключает, не boolean — ошибка', () => {
  const project = join(TEMP, 'proj-config');
  mkdirSync(project, { recursive: true });
  const def = validateAppConfig(config(), { engineIds: ENGINE_IDS, projectDir: project });
  assert.equal(def.ok, true);
  assert.equal(def.config.isolated, true);
  const off = validateAppConfig(config({ isolated: false }), { engineIds: ENGINE_IDS, projectDir: project });
  assert.equal(off.ok, true);
  assert.equal(off.config.isolated, false);
  const bad = validateAppConfig(config({ isolated: 'no' }), { engineIds: ENGINE_IDS, projectDir: project });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.field === 'isolated' && e.code === 'notBoolean'));
});

test('appIsolationEnv: HOME, профиль Windows и XDG указывают в изолированный каталог', () => {
  const base = join(TEMP, 'env');
  const home = appEnvHome(42, base);
  const env = appIsolationEnv(home);
  assert.equal(env.HOME, home);
  assert.equal(env.USERPROFILE, home);
  assert.equal(env.APPDATA, join(home, 'AppData', 'Roaming'));
  assert.equal(env.LOCALAPPDATA, join(home, 'AppData', 'Local'));
  assert.equal(env.XDG_CONFIG_HOME, join(home, '.config'));
  assert.equal(env.XDG_DATA_HOME, join(home, '.local', 'share'));
  assert.equal(env.XDG_CACHE_HOME, join(home, '.cache'));
  assert.equal(env.XDG_STATE_HOME, join(home, '.local', 'state'));
  for (const rel of ['AppData/Roaming', 'AppData/Local', '.config', '.cache', '.local/share', '.local/state']) {
    assert.ok(existsSync(join(home, ...rel.split('/'))), `создан ${rel}`);
  }
});

test('createAgent: изолированный HOME и каталоги движков у пользователя приложения для всех движков', () => {
  for (const id of ENGINE_IDS) {
    const envHome = join(TEMP, 'agent-home', id);
    const who = { userId: 77, level: 'full', envHome, auth: { mode: 'shared' } };
    const engine = createAgent(ENGINES[id], { cwd: TEMP, who, launch: false });
    const e = engine.env;
    assert.equal(e.HOME, envHome, `${id}: HOME`);
    assert.equal(e.USERPROFILE, envHome, `${id}: USERPROFILE`);
    assert.equal(e.XDG_CONFIG_HOME, join(envHome, '.config'), `${id}: XDG_CONFIG_HOME`);
  }
});

test('createAgent: конкретные каталоги настроек движков указывают внутрь изолированного HOME', () => {
  const envHome = join(TEMP, 'agent', 'dirs');
  const who = { userId: 78, level: 'full', envHome, auth: { mode: 'shared' } };
  const envOf = (id) => createAgent(ENGINES[id], { cwd: TEMP, who, launch: false });
  const claude = envOf('claude').env;
  assert.equal(claude.CLAUDE_CONFIG_DIR, join(envHome, '.claude'));
  const codex = envOf('codex').env;
  assert.equal(codex.CODEX_HOME, join(envHome, '.codex'));
  const gemini = envOf('gemini').env;
  assert.equal(gemini.GEMINI_CLI_HOME, envHome);
  assert.equal(gemini.GEMINI_CLI_SYSTEM_SETTINGS_PATH, join(envHome, '.gemini-system-settings.json'));
  assert.equal(readFileSync(gemini.GEMINI_CLI_SYSTEM_SETTINGS_PATH, 'utf8').trim(), '{}');
  const opencode = envOf('opencode').env;
  assert.equal(opencode.XDG_CONFIG_HOME, join(envHome, '.config'));
  assert.equal(opencode.XDG_DATA_HOME, join(envHome, '.local', 'share'));
  const grok = envOf('grok').env;
  assert.equal(grok.GROK_HOME, join(envHome, '.grok'));
  const qwen = envOf('qwen').env;
  assert.equal(qwen.QWEN_HOME, join(envHome, '.qwen'));
  const copilot = envOf('copilot').env;
  assert.equal(copilot.COPILOT_HOME, join(envHome, '.copilot'));
  const agy = createAgent(ENGINES.agy, { cwd: TEMP, who, launch: false });
  const at = agy.args.indexOf('--gemini-dir');
  assert.ok(at >= 0, 'Antigravity получает --gemini-dir');
  assert.equal(agy.args[at + 1], join(envHome, '.gemini'));
});

test('app check template: .acpgram/home синхронизируется в HOME пользователя, шаблон важнее и сохраняет вход', () => {
  const project = join(TEMP, 'template-proj');
  mkdirSync(join(project, '.acpgram', 'home', '.claude', 'skills', 'report'), { recursive: true });
  mkdirSync(join(project, '.acpgram', 'home', '.config', 'opencode'), { recursive: true });
  writeFileSync(join(project, '.acpgram', 'home', '.claude', 'CLAUDE.md'), '# App prompt\n', 'utf8');
  writeFileSync(join(project, '.acpgram', 'home', '.claude', 'skills', 'report', 'SKILL.md'), '# Skill\n', 'utf8');
  writeFileSync(join(project, '.acpgram', 'home', '.config', 'opencode', 'opencode.json'), '{"mcp":{"app":{}}}\n', 'utf8');

  const base = join(TEMP, 'template-data');
  const home = appEnvHome(91, base);
  mkdirSync(join(home, '.claude'), { recursive: true });
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), 'old user text', 'utf8');
  writeFileSync(join(home, '.claude', '.credentials.json'), '{"secret":"login"}\n', 'utf8');
  writeFileSync(join(home, '.claude', 'user-only.txt'), 'keep me', 'utf8');

  const r = syncAppHome({ project, userId: 91, base });
  assert.equal(r.issues.length, 0, JSON.stringify(r.issues));
  assert.equal(r.files, 3);
  assert.equal(readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8'), '# App prompt\n', 'общий промпт приложения перезаписал пользовательский');
  assert.equal(readFileSync(join(home, '.claude', 'skills', 'report', 'SKILL.md'), 'utf8'), '# Skill\n');
  assert.equal(readFileSync(join(home, '.config', 'opencode', 'opencode.json'), 'utf8'), '{"mcp":{"app":{}}}\n');
  assert.equal(readFileSync(join(home, '.claude', '.credentials.json'), 'utf8'), '{"secret":"login"}\n', 'вход пользователя сохраняется');
  assert.equal(readFileSync(join(home, '.claude', 'user-only.txt'), 'utf8'), 'keep me', 'личные файлы вне шаблона сохраняются');

  // повторный запуск идемпотентен
  assert.equal(syncAppHome({ project, userId: 91, base }).files, 3);
});

test('syncAppHome: ссылки и выход за HOME в шаблоне пропускаются и не открывают содержимое', (t) => {
  const project = join(TEMP, 'template-links');
  const outside = join(TEMP, 'outside-secret.txt');
  writeFileSync(outside, 'SECRET', 'utf8');
  mkdirSync(join(project, '.acpgram', 'home'), { recursive: true });
  try {
    symlinkSync(outside, join(project, '.acpgram', 'home', 'leak.txt'));
  } catch {
    t.skip('ссылки недоступны');
    return;
  }
  const base = join(TEMP, 'template-links-data');
  const info = inspectAppHomeTemplate(project);
  assert.ok(info.issues.some((i) => i.code === 'link'));
  const r = syncAppHome({ project, userId: 92, base });
  assert.ok(r.issues.some((i) => i.code === 'link'));
  assert.equal(existsSync(join(appEnvHome(92, base), 'leak.txt')), false);
});

test('stripIsolationEnv: унаследованные пути глобальных настроек движков убираются (без учёта регистра)', () => {
  const env = {
    home: '/old/home',
    USERPROFILE: '/old/home',
    CLAUDE_CONFIG_DIR: '/old/.claude',
    OPENCODE_CONFIG: '/old/opencode.json',
    OPENCODE_CONFIG_CONTENT: '{}',
    QWEN_SETTINGS_FILE: '/old/settings.json',
    PATH: '/usr/bin',
    ANTHROPIC_API_KEY: 'key',
  };
  stripIsolationEnv(env);
  assert.deepEqual(env, { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'key' });
});

test('createAgent: унаследованный OPENCODE_CONFIG не пробивает изоляцию приложения', () => {
  const prev = process.env.OPENCODE_CONFIG;
  process.env.OPENCODE_CONFIG = '/server/global/opencode.json';
  try {
    const envHome = join(TEMP, 'agent-inherit');
    const who = { userId: 79, level: 'full', envHome, auth: { mode: 'shared' } };
    const agent = createAgent(ENGINES.opencode, { cwd: TEMP, who, launch: false });
    assert.equal(agent.env.OPENCODE_CONFIG, undefined);
    assert.equal(agent.env.HOME, envHome);
  } finally {
    if (prev === undefined) delete process.env.OPENCODE_CONFIG;
    else process.env.OPENCODE_CONFIG = prev;
  }
});

test('prepareAppEnv: создаёт изолированный HOME и переносит общий шаблон', () => {
  const project = join(TEMP, 'prepare-proj');
  mkdirSync(join(project, '.acpgram', 'home', '.codex'), { recursive: true });
  writeFileSync(join(project, '.acpgram', 'home', '.codex', 'config.toml'), 'model = "app"\n', 'utf8');
  const base = join(TEMP, 'prepare-data');
  const res = prepareAppEnv({ project, userId: 93, base });
  assert.equal(res.files, 1);
  assert.equal(res.home, appEnvHome(93, base));
  assert.equal(readFileSync(join(res.home, '.codex', 'config.toml'), 'utf8'), 'model = "app"\n');
});
