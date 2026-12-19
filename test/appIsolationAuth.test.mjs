// Режим приложения: изолированная среда включается по умолчанию и отключается полем isolated:false.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-app-iso-auth-')));
const project = join(home, 'apps', 'analytics');
mkdirSync(join(project, '.acpgram'), { recursive: true });
mkdirSync(join(project, 'work'), { recursive: true });
const writeConfig = (extra = {}) => {
  const cfg = {
    name: 'Аналитика',
    engines: { mode: 'choice', default: 'claude', allowed: { claude: { auth: 'shared', models: { mode: 'any' } }, codex: { auth: 'personal', models: { mode: 'any' } } } },
    writable: ['work/'],
    ...extra,
  };
  writeFileSync(join(project, '.acpgram', 'app.json'), JSON.stringify(cfg), 'utf8');
};
writeConfig();
process.env.ACPGRAM_HOME = home;
process.env.ALLOWED_USER_ID = '95001';
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.PROJECTS_ROOT;
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;

const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ json: async () => ({ ok: true, result: { message_id: 1 } }) });

const { appEnvHome } = await import('../src/app/environment.mjs');
const ctx = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const state = await import('../src/state.mjs');
const auth = await import('../src/engineAuth.mjs');
const { ENGINES, createAgent } = await import('../src/engines.mjs');

const ADMIN = ctx.ADMIN_ID;
const APP = ADMIN + 10;
ctx.db.upsertUser({ user_id: APP, username: 'appuser', first_name: 'App', level: 'app', added_by: ADMIN });

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  ctx.db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('изоляция по умолчанию: appEnvHomeOf, authWho и whoOf дают изолированный HOME и каталоги движков', () => {
  cfg.initApp(project, { engineIds: Object.keys(ENGINES) });
  assert.equal(cfg.appReady(), true);
  assert.equal(cfg.appConfig().isolated, true);
  const envHome = appEnvHome(APP);
  assert.equal(auth.appEnvHomeOf(APP), envHome);
  const authInfo = auth.authWho(APP, ENGINES.claude);
  assert.equal(authInfo.envHome, envHome);
  const who = state.whoOf(APP, authInfo);
  assert.equal(who.envHome, envHome);
  const agent = createAgent(ENGINES.claude, { cwd: project, who, launch: false });
  assert.equal(agent.env.HOME, envHome);
  assert.equal(agent.env.CLAUDE_CONFIG_DIR, join(envHome, '.claude'));
  // личный вход тоже использует изолированный каталог
  const personalWho = { ...who, auth: { mode: 'personal' } };
  const personal = createAgent(ENGINES.codex, { cwd: project, who: personalWho, launch: false });
  assert.equal(personal.env.CODEX_HOME, join(envHome, '.codex'));
  assert.equal(personal.env.HOME, envHome);
});

test('персональный статус входа смотрит в изолированный каталог', () => {
  cfg.initApp(project, { engineIds: Object.keys(ENGINES) });
  const envHome = appEnvHome(APP);
  mkdirSync(join(envHome, '.codex'), { recursive: true });
  writeFileSync(join(envHome, '.codex', 'auth.json'), JSON.stringify({ tokens: { access: 'x' } }));
  assert.equal(auth.personalStatus(APP, ENGINES.codex), 'login');
  // тот же вход в личном каталоге разработчика не считается: изоляция держит их раздельно
  const devHome = join(home, 'data', 'homes', String(APP), '.codex');
  mkdirSync(devHome, { recursive: true });
  writeFileSync(join(devHome, 'auth.json'), '{}');
  assert.equal(auth.personalStatus(APP, ENGINES.codex), 'login');
  writeFileSync(join(envHome, '.codex', 'auth.json'), '{}');
  assert.equal(auth.personalStatus(APP, ENGINES.codex), 'unknown');
});

test('isolated:false выключает изоляцию и возвращает прежнее окружение', () => {
  writeConfig({ isolated: false });
  cfg.reloadApp({ engineIds: Object.keys(ENGINES) });
  assert.equal(cfg.appReady(), true);
  assert.equal(cfg.appConfig().isolated, false);
  assert.equal(auth.appEnvHomeOf(APP), null);
  const authInfo = auth.authWho(APP, ENGINES.claude);
  assert.equal('envHome' in authInfo, false);
  const who = state.whoOf(APP, authInfo);
  assert.equal('envHome' in who, false);
  const agent = createAgent(ENGINES.claude, { cwd: project, who, launch: false });
  assert.notEqual(agent.env.HOME, appEnvHome(APP));
  assert.equal(agent.env.CLAUDE_CONFIG_DIR, undefined);
  writeConfig();
});
