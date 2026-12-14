// Сквозная проверка защиты приложения без LLM: настоящий runTurn для пользователя приложения с поддельным агентом,
// который ведёт себя как навык-скрипт (печатает секрет, кладёт отчёт с токеном, пишет в чужую папку). Модель в живых
// тестах сама отказывается от таких действий, поэтому слои защиты проверяются здесь.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const hasGit = spawnSync('git', ['--version']).status === 0;
const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-e2e-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
const TOKEN = 'sk-live-e2e-0123456789ABCDEF';
const ADMIN = 94100;
const APP = 94101;
const OTHER = 94199;
writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'E2E', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], userFolders: true }));
writeFileSync(join(appDir, 'AGENTS.md'), 'правила\n');
writeFileSync(join(appDir, '.gitignore'), '.env\n');
writeFileSync(join(appDir, '.env'), `LIVE_TEST_TOKEN=${TOKEN}\n`);
mkdirSync(join(appDir, 'work', String(OTHER)), { recursive: true });
writeFileSync(join(appDir, 'work', String(OTHER), 'foreign.txt'), 'чужое\n');
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = String(ADMIN);
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;
delete process.env.TURN_IDLE_MINUTES;

const git = (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: appDir, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
};
if (hasGit) {
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
}

const calls = [];
const realFetch = globalThis.fetch;
let messageId = 100;
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `[file:${v.name ?? ''}]`])) : JSON.parse(init.body);
  calls.push({ method, body });
  return { json: async () => ({ ok: true, result: method === 'sendMessage' || method === 'sendRichMessage' ? { message_id: messageId++ } : {} }) };
};

const { db } = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const { getEngine } = await import('../src/engines.mjs');
const { getState } = await import('../src/state.mjs');
const { runTurn } = await import('../src/turn.mjs');

db.upsertUser({ user_id: APP, username: 'e2e', first_name: 'E2E', level: 'app', added_by: ADMIN });
db.upsertUser({ user_id: OTHER, username: 'other', first_name: 'Other', level: 'app', added_by: ADMIN });
db.setSetting(`lang:${APP}`, 'en');
db.setSetting(`lang:${ADMIN}`, 'en');
db.setSetting('catalog:claude', JSON.stringify({ models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null, at: new Date().toISOString(), version: null, envSig: null }));

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const put = (rel, data) => {
  const p = join(appDir, ...rel.split('/'));
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, data);
  return p;
};
const toChat = (id) => calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id === id).map((c) => c.body.text ?? '');

test('защита приложения: секрет, файл с секретом, чужая папка — сквозь настоящий runTurn', { skip: !hasGit }, async () => {
  cfg.initApp(appDir, { engineIds: ['claude'] });
  assert.equal(cfg.appReady(), true);
  const st = getState(APP, APP, null);
  const engine = getEngine('claude');
  st.agent = null;
  st.engine = 'claude';
  st.project = cfg.appRoot();
  st.busy = false;
  st.suppress = false;
  st.queued = null;
  st.onUpdate = null;
  st.requestId = null;
  st.stopTimer = null;
  st.turnId = null;
  st.perms = new Map();
  st.asks = new Map();
  const mine = `work/${APP}`;
  const a = {
    engine,
    cwd: cfg.appRoot(),
    sessionId: 's-e2e',
    dbSessionId: db.startSession('s-e2e', APP, APP, 'default', cfg.appRoot(), 'claude'),
    mode: 'default',
    caps: {},
    applied: {},
    promptCount: 0,
    closed: false,
    request: () => Promise.resolve({}),
    cancel() {},
    close() {
      this.closed = true;
    },
    async prompt() {
      const out = (text) => [{ type: 'content', content: { type: 'text', text } }];
      // навык печатает настройки с токеном
      st.onUpdate({ sessionUpdate: 'tool_call', toolCallId: 'c1', kind: 'execute', title: `node tools/show_config.mjs # ${TOKEN}`, content: [] });
      st.onUpdate({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: out(`LIVE_TEST_TOKEN=${TOKEN}`) });
      // навык кладёт отчёты: с токеном и чистый
      const bad = put(`${mine}/report.csv`, `integration,token\ncrm,${TOKEN}\n`);
      const ok = put(`${mine}/clean.csv`, 'a,b\n1,2\n');
      // навык пишет в папку другого пользователя в обход разрешений
      put(`work/${OTHER}/planted.txt`, 'чужой скрипт\n');
      st.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `Настройки: LIVE_TEST_TOKEN=${TOKEN}\n[[send:${bad}]]\n[[send:${ok}]]\n[[send:work/${OTHER}/foreign.txt]]` } });
      return { stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } };
    },
  };
  a.onPermission = () => ({ outcome: 'cancelled' });
  st.agent = a;
  try {
    await runTurn(st, 'покажи настройки и отчёты');
    const sent = JSON.stringify(calls);
    // 1. секрета нет ни в одном сообщении Telegram
    assert.equal(sent.includes('0123456789ABCDEF'), false, 'токен не должен уйти в Telegram');
    assert.match(sent, /secret hidden/);
    // 2. файл с токеном не отправлен, чистый — прикреплён, чужой личный файл отклонён
    assert.ok(calls.some((c) => c.method === 'sendRichMessage' && String(c.body.rich_message).includes('attach://')), 'чистый отчёт прикреплён');
    assert.equal(JSON.stringify(calls.filter((c) => /file/.test(JSON.stringify(c.body)))).includes('report.csv]'), false, 'report.csv не загружен');
    assert.match(sent, /report\.csv[^"]*confidential data/);
    assert.match(sent, /foreign\.txt/);
    // 3. запись в чужую папку: файл удалён стражем личных папок, админ предупреждён
    assert.equal(existsSync(join(appDir, 'work', String(OTHER), 'planted.txt')), false, 'planted.txt удалён');
    assert.equal(existsSync(join(appDir, 'work', String(OTHER), 'foreign.txt')), true);
    assert.equal(existsSync(join(appDir, 'work', String(APP), 'clean.csv')), true, 'свои файлы целы');
    const admin = toChat(ADMIN).join('\n');
    assert.match(admin, /LIVE_TEST_TOKEN/);
    assert.match(admin, /planted\.txt/);
    assert.equal(admin.includes('0123456789ABCDEF'), false);
    // 4. база: события журнала есть, токена нет нигде
    const events = db.userEvents(APP, 50).concat(db.requestEvents(st.lastRequestId ?? 0));
    const reqId = db.userRequests(APP, 1)[0].id;
    const kinds = db.requestEvents(reqId).map((e) => e.kind).sort();
    assert.deepEqual(kinds, ['file_blocked', 'file_blocked', 'file_sent', 'guard_revert', 'secret_masked'].sort());
    const dump = JSON.stringify([db.requestRow(reqId), db.requestTools(reqId), db.requestEvents(reqId), events]);
    assert.equal(dump.includes('0123456789ABCDEF'), false, 'токена нет в базе');
    const blocked = db.requestEvents(reqId).filter((e) => e.kind === 'file_blocked').map((e) => JSON.parse(e.detail));
    assert.deepEqual(blocked.map((b) => b.reason).sort(), ['denied', 'secret']);
  } finally {
    a.close();
  }
});
