import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDb, PROFILE_FIELDS, SCHEMA_VERSION } from '../src/db.mjs';

const EXPECTED_COLUMNS = {
  sessions: ['id', 'acp_session_id', 'user_id', 'chat_id', 'mode', 'cwd', 'engine', 'started_at', 'ended_at', 'end_reason'],
  settings: ['key', 'value'],
  requests: [
    'id', 'session_id', 'user_text', 'started_at', 'finished_at', 'duration_ms', 'stop_reason', 'answer', 'error',
    'model', 'effort', 'input_tokens', 'output_tokens', 'cached_tokens', 'thought_tokens', 'total_tokens', 'cost_usd',
  ],
  tool_calls: ['id', 'request_id', 'tool_call_id', 'tool', 'kind', 'title', 'description', 'status', 'output', 'started_at', 'finished_at'],
  permissions: ['id', 'request_id', 'tool_call_id', 'title', 'options', 'chosen_option', 'outcome', 'asked_at', 'answered_at'],
  users: ['user_id', 'username', 'first_name', 'level', 'added_by', 'added_at', 'status', 'revoked_at', 'engines', 'models', 'root_mode', 'root_path', 'auth_modes', 'limits', 'via_group'],
  invites: ['code', 'level', 'created_by', 'created_at', 'expires_at', 'used_by', 'used_at'],
  access_requests: ['user_id', 'username', 'first_name', 'requested_at', 'status', 'decided_at'],
  topics: ['user_id', 'thread_id', 'name', 'named', 'project', 'engine', 'acp_session_id', 'hidden', 'created_at', 'updated_at'],
  git_accounts: ['user_id', 'host', 'login', 'name', 'email', 'token', 'expires_at', 'added_at', 'refresh_token', 'access_until'],
  app_events: ['id', 'user_id', 'request_id', 'kind', 'detail', 'at'],
  schedules: [
    'id', 'user_id', 'chat_id', 'topic_id', 'title', 'cron', 'tz', 'prompt', 'engine', 'model', 'status', 'pause_reason',
    'created_at', 'next_run_at', 'last_run_at', 'last_status', 'fail_count', 'attempt', 'retry',
  ],
  schedule_runs: ['id', 'schedule_id', 'request_id', 'due_at', 'started_at', 'finished_at', 'status', 'reason'],
  schedule_drafts: ['id', 'user_id', 'chat_id', 'topic_id', 'title', 'cron', 'tz', 'prompt', 'edit_of', 'created_at'],
  profiles: ['user_id', 'email', 'tz', 'updated_at', 'updated_by'],
  templates: ['id', 'owner_id', 'label', 'text', 'source_request', 'created_at', 'created_by'],
  scripts: ['id', 'owner_kind', 'owner_id', 'runtime', 'entry', 'sha256', 'outputs', 'src_dir', 'pinned_at', 'pinned_by', 'failures'],
  feedback: ['id', 'user_id', 'request_id', 'rating', 'comment', 'kind', 'created_at', 'tg_chat', 'tg_message'],
  groups: ['chat_id', 'title', 'status', 'added_by', 'approved_by', 'created_at', 'updated_at'],
};

const columnNames = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

test('свежая база: все колонки сразу в CREATE TABLE и версия схемы', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-new-'));
  const path = join(dir, 'bot.db');
  try {
    const db = openDb(path);
    const raw = new DatabaseSync(path);
    for (const [table, columns] of Object.entries(EXPECTED_COLUMNS)) {
      assert.deepEqual(columnNames(raw, table), columns, table);
    }
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    raw.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('старая база: все недостающие колонки добавляются, данные и версия схемы сохраняются', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-old-'));
  const path = join(dir, 'bot.db');
  try {
    const old = new DatabaseSync(path);
    old.exec(`
      CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, acp_session_id TEXT, user_id INTEGER NOT NULL, chat_id INTEGER NOT NULL,
        mode TEXT, started_at TEXT NOT NULL, ended_at TEXT, end_reason TEXT);
      CREATE TABLE requests (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id INTEGER REFERENCES sessions(id), user_text TEXT NOT NULL,
        started_at TEXT NOT NULL, finished_at TEXT, duration_ms INTEGER, stop_reason TEXT, answer TEXT, error TEXT);
      CREATE TABLE users (user_id INTEGER PRIMARY KEY, username TEXT, first_name TEXT, level TEXT NOT NULL, added_by INTEGER,
        added_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', revoked_at TEXT);
      CREATE TABLE topics (user_id INTEGER NOT NULL, thread_id INTEGER NOT NULL, name TEXT, named INTEGER NOT NULL DEFAULT 0,
        project TEXT, engine TEXT, acp_session_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, thread_id));
      CREATE TABLE git_accounts (user_id INTEGER NOT NULL, host TEXT NOT NULL, login TEXT, name TEXT, email TEXT, token TEXT NOT NULL,
        expires_at TEXT, added_at TEXT NOT NULL, PRIMARY KEY (user_id, host));
      INSERT INTO sessions (acp_session_id, user_id, chat_id, started_at) VALUES ('old-1', 7, 7, '2026-11-01T10:00:00Z');
      INSERT INTO requests (session_id, user_text, started_at) VALUES (1, 'старый запрос', '2026-11-01T10:00:00Z');
      INSERT INTO users (user_id, username, level, added_at) VALUES (7, 'tester', 'admin', '2026-11-01T10:00:00Z');
      INSERT INTO topics (user_id, thread_id, name, created_at, updated_at) VALUES (7, 1, 'тема', '2026-11-01T10:00:00Z', '2026-11-01T10:00:00Z');
      INSERT INTO git_accounts (user_id, host, token, added_at) VALUES (7, 'github', 'old-token', '2026-11-01T10:00:00Z');
      PRAGMA user_version = 7;
    `);
    old.close();

    const db = openDb(path);
    const raw = new DatabaseSync(path);
    for (const [table, columns] of Object.entries(EXPECTED_COLUMNS)) {
      for (const name of columns) assert.ok(columnNames(raw, table).includes(name), `${table}.${name}`);
    }
    assert.equal(raw.prepare('SELECT engine FROM sessions WHERE id = 1').get().engine, 'gemini');
    assert.equal(raw.prepare('SELECT user_text FROM requests WHERE id = 1').get().user_text, 'старый запрос');
    assert.equal(raw.prepare('SELECT level FROM users WHERE user_id = 7').get().level, 'admin');
    assert.equal(raw.prepare('SELECT hidden FROM topics WHERE user_id = 7 AND thread_id = 1').get().hidden, 0);
    assert.equal(raw.prepare("SELECT token FROM git_accounts WHERE user_id = 7 AND host = 'github'").get().token, 'old-token');
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    raw.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('повторное открытие базы идемпотентно: схема и данные не меняются', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-repeat-'));
  const path = join(dir, 'bot.db');
  try {
    const first = openDb(path);
    const id = first.startSession('s-1', 1, 1, 'plan', '/p', 'claude');
    first.startRequest(id, 'запрос');
    first.close();

    const second = openDb(path);
    const raw = new DatabaseSync(path);
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 1);
    assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM requests').get().n, 1);
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    raw.close();
    second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('миграция: старые сессии без колонки engine становятся сессиями Gemini, новые хранят свой движок', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-'));
  const path = join(dir, 'bot.db');
  try {
    // база в формате до выбора движка
    const old = new DatabaseSync(path);
    old.exec(`CREATE TABLE sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, acp_session_id TEXT, user_id INTEGER NOT NULL, chat_id INTEGER NOT NULL,
                mode TEXT, cwd TEXT, started_at TEXT NOT NULL, ended_at TEXT, end_reason TEXT);
              INSERT INTO sessions (acp_session_id, user_id, chat_id, cwd, started_at) VALUES ('old-1', 7, 7, '/p', '2026-11-01T10:00:00Z');`);
    old.close();

    const db = openDb(path);
    const sNew = db.startSession('new-1', 7, 7, 'plan', '/p', 'claude');
    db.startRequest(1, 'старый запрос');
    db.startRequest(sNew, 'новый запрос');
    const list = db.listSessions(7, '/p');
    assert.deepEqual(Object.fromEntries(list.map((s) => [s.acp_id, s.engine])), { 'old-1': 'gemini', 'new-1': 'claude' });
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cleanupHistory: HISTORY_KEEP_DAYS удаляет старую историю, при 0 не трогает ничего', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-history-'));
  const path = join(dir, 'bot.db');
  const db = openDb(path);
  const old = new Date(Date.now() - 10 * 86400_000).toISOString();
  const raw = new DatabaseSync(path);
  raw.prepare(`INSERT INTO sessions (acp_session_id, user_id, chat_id, mode, cwd, started_at, ended_at)
               VALUES ('old', 1, 1, 'plan', '/p', ?, ?)`).run(old, old);
  raw.prepare("INSERT INTO requests (session_id, user_text, started_at) VALUES (1, 'old', ?)").run(old);
  raw.close();
  try {
    assert.equal(db.cleanupHistory(0), 0);
    assert.ok(db.cleanupHistory(7) >= 2);
    const left = new DatabaseSync(path);
    assert.equal(left.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
    assert.equal(left.prepare('SELECT COUNT(*) AS n FROM requests').get().n, 0);
    left.close();
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unfinishedRequests/interruptRequests: запросы после перезапуска помечаются один раз', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-interrupted-'));
  const path = join(dir, 'bot.db');
  const db = openDb(path);
  try {
    const s = db.startSession('restarted', 2, 2, 'plan', '/p', 'gemini');
    const first = db.startRequest(s, 'прерванный');
    const second = db.startRequest(s, 'завершённый');
    db.finishRequest(second, { stopReason: 'done', answer: 'ok', error: null, usage: {} });
    const rows = db.unfinishedRequests();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, 2);
    assert.equal(rows[0].chat_id, 2);
    assert.equal(db.interruptRequests('interrupted by bot restart'), 1);
    assert.equal(db.unfinishedRequests().length, 0);
    assert.equal(db.interruptRequests('again'), 0);
    const raw = new DatabaseSync(path);
    const saved = raw.prepare('SELECT stop_reason, error FROM requests WHERE id = ?').get(first);
    raw.close();
    assert.equal(saved.stop_reason, 'interrupted');
    assert.equal(saved.error, 'interrupted by bot restart');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('миграция 35 → 36: появляются таблицы расписания, старые данные и версия на месте', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-35-'));
  const path = join(dir, 'bot.db');
  try {
    const first = openDb(path);
    first.close();
    // база версии 35: таблиц расписания ещё нет
    const raw35 = new DatabaseSync(path);
    raw35.exec('DROP TABLE schedules; DROP TABLE schedule_runs; DROP TABLE schedule_drafts; PRAGMA user_version = 35;');
    raw35.exec("INSERT INTO settings (key, value) VALUES ('keep', 'me')");
    raw35.close();

    const db = openDb(path);
    const raw = new DatabaseSync(path);
    for (const table of ['schedules', 'schedule_runs', 'schedule_drafts']) assert.deepEqual(columnNames(raw, table), EXPECTED_COLUMNS[table], table);
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.equal(db.getSetting('keep'), 'me');
    raw.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('расписание: создание, захват срока одной операцией, запуски, лимит за сутки, удаление, очистка истории', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-sch-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    const next = '2026-12-15T09:00:00.000Z';
    const id = db.createSchedule({ userId: 7, chatId: 7, topicId: 11, title: 'Отчёт', cron: '0 9 * * *', tz: 'UTC', prompt: 'Сделай отчёт', engine: 'opencode', next });
    assert.ok(id > 0);
    assert.equal(db.countSchedules(7), 1);
    assert.equal(db.getSchedule(id).status, 'active');
    assert.equal(db.scheduleByTopic(7, 11).id, id);
    assert.equal(db.dueSchedules('2026-12-15T08:59:59.000Z').length, 0);
    assert.equal(db.dueSchedules('2026-12-15T09:00:00.000Z').length, 1);

    // двойной захват одного срока невозможен
    const later = '2026-12-16T09:00:00.000Z';
    assert.equal(db.claimSchedule(id, next, later), true);
    assert.equal(db.claimSchedule(id, next, later), false);
    assert.equal(db.dueSchedules('2026-12-15T09:00:00.000Z').length, 0);

    // пауза убирает подписку из очереди
    db.updateSchedule(id, { status: 'paused', pause_reason: 'x', bogus: 1 });
    assert.equal(db.getSchedule(id).pause_reason, 'x');
    assert.equal(db.dueSchedules('2030-01-01T00:00:00.000Z').length, 0);

    const run = db.addScheduleRun(id, next, 'ok');
    db.finishScheduleRun(run, { status: 'error', reason: 'boom', requestId: 5 });
    const [r] = db.scheduleRuns(id);
    assert.deepEqual([r.status, r.reason, r.request_id], ['error', 'boom', 5]);
    assert.equal(db.scheduleRunsSince('2000-01-01T00:00:00.000Z'), 1);
    db.addScheduleRun(id, next, 'limit');
    assert.equal(db.scheduleRunsSince('2000-01-01T00:00:00.000Z'), 1); // limit в сутки не считается

    db.saveScheduleDraft({ id: 'abc', userId: 7, chatId: 7, topicId: null, title: 'T', cron: '0 9 * * *', tz: 'UTC', prompt: 'P' });
    assert.equal(db.getScheduleDraft('abc').prompt, 'P');
    db.deleteScheduleDraft('abc');
    assert.equal(db.getScheduleDraft('abc'), null);

    assert.equal(db.deleteSchedule(id), true);
    assert.equal(db.scheduleRuns(id).length, 0);
    assert.equal(db.getSchedule(id), null);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('миграция 36 → 37: появляются profiles и feedback, старые данные на месте', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-36-'));
  const path = join(dir, 'bot.db');
  try {
    openDb(path).close();
    const raw36 = new DatabaseSync(path);
    raw36.exec('DROP TABLE profiles; DROP TABLE feedback; PRAGMA user_version = 36;');
    raw36.exec("INSERT INTO settings (key, value) VALUES ('keep', 'me')");
    raw36.close();

    const db = openDb(path);
    const raw = new DatabaseSync(path);
    for (const table of ['profiles', 'feedback']) assert.deepEqual(columnNames(raw, table), EXPECTED_COLUMNS[table], table);
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.equal(db.getSetting('keep'), 'me');
    raw.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('профиль: только поля из PROFILE_FIELDS, очистка, профиль без строки в users, выборка «у кого нет»', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-profile-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    assert.deepEqual([...PROFILE_FIELDS], ['email', 'tz']);
    assert.equal(db.getProfile(1), null);
    const p = db.setProfile(1, { email: 'a@b.co', tz: 'Europe/Kyiv', user_id: 99, updated_at: 'x', bogus: 1 }, 5);
    assert.deepEqual([p.user_id, p.email, p.tz, p.updated_by], [1, 'a@b.co', 'Europe/Kyiv', 5]);
    assert.ok(p.updated_at.startsWith('20'));
    // частичное изменение не трогает остальное; пустая строка и null очищают поле
    assert.equal(db.setProfile(1, { tz: null }).tz, null);
    assert.equal(db.getProfile(1).email, 'a@b.co');
    assert.equal(db.setProfile(1, { email: '' }).email, null);
    // без полей — только строка профиля
    assert.equal(db.setProfile(2, {}).email, null);
    db.setProfile(3, { email: 'c@d.co' });
    assert.deepEqual(db.profilesMissing('email', [1, 2, 3, 4]), [1, 2, 4]);
    assert.deepEqual(db.profilesMissing('nope', [1]), []);
    assert.equal(db.getUser(1), null, 'профиль не требует строки в users (администратор)');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('оценки и обращения: повторная оценка меняет запись, счётчики, лимит по времени обращения, очистка', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-feedback-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    const a = db.setRating(7, 100, -1);
    assert.equal(a.changed, true);
    db.setFeedbackComment(a.id, 'неточно');
    assert.equal(db.getFeedback(a.id).comment, 'неточно');
    const b = db.setRating(7, 100, 1);
    assert.deepEqual([b.id, b.changed], [a.id, true]);
    assert.equal(db.getFeedback(a.id).comment, null, 'комментарий прежней оценки не остаётся');
    assert.equal(db.setRating(7, 100, 1).changed, false);
    db.setRating(7, 101, -1);
    assert.deepEqual({ ...db.feedbackCounts(7, '2000-01-01') }, { up: 1, down: 1 });
    assert.deepEqual({ ...db.feedbackCounts(8, '2000-01-01') }, { up: 0, down: 0 });
    assert.equal(db.lastEscalationAt(7), null);
    db.addEscalation(7, 100, 'нужна помощь');
    assert.ok(db.lastEscalationAt(7));
    assert.equal(db.ratingOf(7, 100).rating, 1);
    assert.deepEqual({ ...db.feedbackCounts(7, '2000-01-01') }, { up: 1, down: 1 }, 'обращение не считается оценкой');
    db.cleanupHistory(1);
    assert.equal(db.getFeedback(a.id).id, a.id, 'свежие записи остаются');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('миграция 37 → 38: появляется таблица скриптов, старые данные на месте', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-37-'));
  const path = join(dir, 'bot.db');
  try {
    openDb(path).close();
    const raw37 = new DatabaseSync(path);
    raw37.exec('DROP TABLE scripts; PRAGMA user_version = 37;');
    raw37.exec("INSERT INTO settings (key, value) VALUES ('keep', 'me')");
    raw37.close();

    const db = openDb(path);
    const raw = new DatabaseSync(path);
    assert.deepEqual(columnNames(raw, 'scripts'), EXPECTED_COLUMNS.scripts);
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.equal(db.getSetting('keep'), 'me');
    raw.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('закреплённый скрипт: сохранение, замена сбрасывает сбои, счётчик сбоев, удаление подписки удаляет и скрипт', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-pin-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    assert.equal(db.getPinnedScript(1), null);
    db.savePinnedScript(1, { runtime: 'node', entry: 'run.mjs', sha256: 'aa', outputs: ['out.xlsx'], srcDir: '/x', pinnedBy: 5 });
    const p = db.getPinnedScript(1);
    assert.deepEqual([p.runtime, p.entry, p.sha256, p.outputs, p.src_dir, p.pinned_by, p.failures], ['node', 'run.mjs', 'aa', ['out.xlsx'], '/x', 5, 0]);
    db.setPinnedFailures(1, 2);
    assert.equal(db.getPinnedScript(1).failures, 2);
    db.savePinnedScript(1, { runtime: 'python', entry: 'run.py', sha256: 'bb', pinnedBy: 5 });
    assert.deepEqual([db.getPinnedScript(1).runtime, db.getPinnedScript(1).failures, db.getPinnedScript(1).outputs], ['python', 0, []]);
    assert.equal(db.deletePinnedScript(1), true);
    assert.equal(db.getPinnedScript(1), null);
    const id = db.createSchedule({ userId: 7, chatId: 7, topicId: null, title: 't', cron: '0 9 * * *', tz: 'UTC', prompt: 'p', engine: 'x', next: new Date().toISOString() });
    db.savePinnedScript(id, { runtime: 'node', entry: 'run.mjs', sha256: 'aa', pinnedBy: 7 });
    db.deleteSchedule(id);
    assert.equal(db.getPinnedScript(id), null);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('миграция 38 → 39: появляется templates, старые данные на месте', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-38-'));
  const path = join(dir, 'bot.db');
  try {
    openDb(path).close();
    const raw38 = new DatabaseSync(path);
    raw38.exec('DROP TABLE templates; PRAGMA user_version = 38;');
    raw38.exec("INSERT INTO settings (key, value) VALUES ('keep', 'me')");
    raw38.close();

    const db = openDb(path);
    const raw = new DatabaseSync(path);
    assert.deepEqual(columnNames(raw, 'templates'), EXPECTED_COLUMNS.templates);
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.equal(db.getSetting('keep'), 'me');
    raw.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('шаблоны: создание, списки (общие и личные), счётчики, переименование, удаление', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-tpl-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    const a = db.createTemplate({ ownerId: 5, label: 'Продажи', text: 'Продажи за {месяц}', sourceRequest: 3, createdBy: 5 });
    const b = db.createTemplate({ ownerId: 6, label: 'Чужой', text: 'x', createdBy: 6 });
    const c = db.createTemplate({ ownerId: null, label: 'Общий', text: 'y', createdBy: 1 });
    assert.deepEqual(db.listTemplates(5).map((x) => x.id), [a]);
    assert.deepEqual(db.listSharedTemplates().map((x) => x.id), [c]);
    assert.deepEqual(db.listAllTemplates().map((x) => x.id), [c, a, b], 'общие первыми, затем личные по владельцам');
    assert.deepEqual([db.countTemplates(5), db.countTemplates(null), db.countTemplates(99)], [1, 1, 0]);
    const row = db.getTemplate(a);
    assert.deepEqual([row.owner_id, row.label, row.text, row.source_request, row.created_by], [5, 'Продажи', 'Продажи за {месяц}', 3, 5]);
    assert.equal(db.renameTemplate(a, 'Новая'), true);
    assert.equal(db.getTemplate(a).label, 'Новая');
    assert.equal(db.deleteTemplate(a), true);
    assert.equal(db.getTemplate(a), null);
    assert.equal(db.deleteTemplate(a), false);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('миграция 39 → 40: groups, via_group у users и tg_chat/tg_message у feedback; старые данные на месте', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-39-'));
  const path = join(dir, 'bot.db');
  try {
    const first = openDb(path);
    first.upsertUser({ user_id: 5, username: 'u', first_name: 'U', level: 'app', added_by: 1 });
    first.close();
    // база версии 39: без таблицы groups и без новых колонок (пересоздаём users и feedback в прежнем виде)
    const raw39 = new DatabaseSync(path);
    raw39.exec('DROP TABLE groups; ALTER TABLE users DROP COLUMN via_group; ALTER TABLE feedback DROP COLUMN tg_chat; ALTER TABLE feedback DROP COLUMN tg_message; PRAGMA user_version = 39;');
    raw39.close();

    const db = openDb(path);
    const raw = new DatabaseSync(path);
    for (const table of ['groups', 'users', 'feedback']) assert.deepEqual(columnNames(raw, table), EXPECTED_COLUMNS[table], table);
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    assert.equal(db.getUser(5).username, 'u');
    assert.equal(db.getUser(5).via_group, null);
    raw.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('группы: pending → active → disabled, повторное добавление, участники через группу, ручное приглашение снимает via_group', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-groups-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    assert.equal(db.getGroup(-100), null);
    db.upsertGroup({ chatId: -100, title: 'Продажи', addedBy: 7 });
    assert.deepEqual([db.getGroup(-100).status, db.getGroup(-100).title, db.getGroup(-100).added_by], ['pending', 'Продажи', 7]);
    assert.equal(db.setGroupStatus(-100, 'active', 1), true);
    db.upsertGroup({ chatId: -100, title: 'Продажи 2' });
    assert.deepEqual([db.getGroup(-100).status, db.getGroup(-100).title, db.getGroup(-100).approved_by, db.getGroup(-100).added_by], ['active', 'Продажи 2', 1, 7], 'активная остаётся активной');
    assert.equal(db.setGroupStatus(-100, 'disabled', 1), true);
    db.upsertGroup({ chatId: -100, title: 'Продажи 2' });
    assert.equal(db.getGroup(-100).status, 'pending', 'отключённую добавили снова — ждёт решения');
    assert.equal(db.setGroupStatus(-999, 'active'), false);
    assert.equal(db.listGroups().length, 1);

    db.upsertUser({ user_id: 11, username: 'a', level: 'app', added_by: 1, via_group: -100 });
    db.upsertUser({ user_id: 12, username: 'b', level: 'app', added_by: 1 });
    assert.deepEqual(db.groupUsers(-100).map((u) => u.user_id), [11]);
    db.upsertUser({ user_id: 11, username: 'a', level: 'app', added_by: 1 });
    assert.deepEqual(db.groupUsers(-100), [], 'приглашение администратора снимает привязку к группе');
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('обращения: карточка привязывается к сообщению в чате разработчиков', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-fbmsg-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    const id = db.addEscalation(5, null, 'помогите');
    assert.equal(db.feedbackByMessage(-200, 31), null);
    db.setFeedbackMessage(id, -200, 31);
    const row = db.feedbackByMessage(-200, 31);
    assert.deepEqual([row.id, row.user_id, row.tg_chat, row.tg_message], [id, 5, -200, 31]);
    assert.equal(db.feedbackByMessage(-200, 32), null);
    assert.equal(db.feedbackByMessage(-201, 31), null);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('миграция 40 → 41: pinned_scripts переезжает в scripts с прежними id (копии скриптов остаются на месте), старая таблица удаляется', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-40-'));
  const path = join(dir, 'bot.db');
  try {
    openDb(path).close();
    const raw40 = new DatabaseSync(path);
    raw40.exec('DROP TABLE scripts; PRAGMA user_version = 40;');
    raw40.exec(`CREATE TABLE pinned_scripts (schedule_id INTEGER PRIMARY KEY, runtime TEXT NOT NULL, entry TEXT NOT NULL, sha256 TEXT NOT NULL,
      outputs TEXT, src_dir TEXT, pinned_at TEXT NOT NULL, pinned_by INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0)`);
    raw40.exec("INSERT INTO pinned_scripts VALUES (7, 'node', 'run.mjs', 'aa', '[\"out.csv\"]', '/src/7', '2026-12-01T00:00:00.000Z', 5, 1)");
    raw40.exec("INSERT INTO pinned_scripts VALUES (9, 'python', 'run.py', 'bb', NULL, NULL, '2026-12-02T00:00:00.000Z', 6, 0)");
    raw40.close();

    const db = openDb(path);
    const raw = new DatabaseSync(path);
    assert.deepEqual(columnNames(raw, 'scripts'), EXPECTED_COLUMNS.scripts);
    assert.equal(raw.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'pinned_scripts'").get().n, 0);
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 41);
    const a = db.getScript('schedule', 7);
    assert.deepEqual([a.id, a.owner_kind, a.owner_id, a.runtime, a.entry, a.sha256, a.outputs, a.src_dir, a.pinned_by, a.failures], [7, 'schedule', 7, 'node', 'run.mjs', 'aa', ['out.csv'], '/src/7', 5, 1]);
    assert.deepEqual([db.getScript('schedule', 9).id, db.getPinnedScript(9).runtime], [9, 'python']);
    // новые скрипты получают id выше перенесённых: каталог копии pinned/<id> не пересекается с прежним pinned/<id подписки>
    const fresh = db.saveScript({ kind: 'template', ownerId: 1, runtime: 'node', entry: 'run.mjs', sha256: 'cc', pinnedBy: 5 });
    assert.ok(fresh > 9);
    raw.close();
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('скрипты: общая таблица для подписок и шаблонов; замена сохраняет id и сбрасывает сбои; удаление шаблона удаляет его скрипт', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-scripts-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    const a = db.saveScript({ kind: 'schedule', ownerId: 1, runtime: 'node', entry: 'run.mjs', sha256: 'aa', outputs: ['o.txt'], srcDir: '/s', pinnedBy: 5 });
    const b = db.saveScript({ kind: 'template', ownerId: 1, runtime: 'python', entry: 'run.py', sha256: 'bb', pinnedBy: 5 });
    assert.notEqual(a, b, 'одинаковый owner_id у подписки и шаблона — разные скрипты');
    assert.deepEqual([db.getScript('schedule', 1).runtime, db.getScript('template', 1).runtime], ['node', 'python']);
    assert.equal(db.getScriptById(b).owner_kind, 'template');
    db.setScriptFailures(b, 3);
    assert.equal(db.getScriptById(b).failures, 3);
    const again = db.saveScript({ kind: 'template', ownerId: 1, runtime: 'node', entry: 'new.mjs', sha256: 'dd', pinnedBy: 5 });
    assert.deepEqual([again, db.getScriptById(b).failures, db.getScriptById(b).entry], [b, 0, 'new.mjs']);
    assert.deepEqual([...db.scriptOwners('template')], [1]);
    assert.deepEqual([...db.scriptOwners('schedule')], [1]);

    db.createTemplate({ ownerId: 5, label: 'первый', text: 'x', createdBy: 5 }); // id 1 занят: у скрипта-шаблона 1 свой владелец
    const tpl = db.createTemplate({ ownerId: 5, label: 'T', text: 'x2', createdBy: 5 });
    db.saveScript({ kind: 'template', ownerId: tpl, runtime: 'node', entry: 'run.mjs', sha256: 'ee', pinnedBy: 5 });
    assert.ok(db.getScript('template', tpl));
    db.deleteTemplate(tpl);
    assert.equal(db.getScript('template', tpl), null);
    assert.ok(db.getScript('template', 1), 'чужой скрипт не тронут');
    assert.equal(db.deleteScript('template', 1), true);
    assert.equal(db.deleteScript('template', 1), false);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('группа стала супергруппой: запись, статус и участники переходят на новый id; активная новая запись не затирается; повторный вызов безвреден', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bot-db-migrate-'));
  const db = openDb(join(dir, 'bot.db'));
  try {
    db.upsertGroup({ chatId: -5, title: 'Старая', addedBy: 7 });
    db.setGroupStatus(-5, 'active', 1);
    db.upsertUser({ user_id: 11, username: 'a', level: 'app', added_by: 1, via_group: -5 });
    db.upsertUser({ user_id: 12, username: 'b', level: 'app', added_by: 1 });
    assert.deepEqual(db.migrateGroup(-5, -100, 'Новая'), { moved: true, status: 'active' });
    assert.equal(db.getGroup(-5), null);
    const g = db.getGroup(-100);
    assert.deepEqual([g.status, g.title, g.approved_by, g.added_by], ['active', 'Новая', 1, 7]);
    assert.deepEqual(db.groupUsers(-100).map((u) => u.user_id), [11]);
    assert.equal(db.getUser(12).via_group, null);
    assert.equal(db.migrateGroup(-5, -100), null, 'старой группы уже нет');
    db.migrateGroup(-5, -100, 'Переименована'); // второе сообщение из нового чата приносит название
    assert.equal(db.getGroup(-100).title, 'Переименована');
    assert.equal(db.migrateGroup(-100, -100), null);

    db.upsertGroup({ chatId: -6, title: 'Б' });
    db.upsertGroup({ chatId: -200, title: 'Уже новая' });
    db.setGroupStatus(-200, 'active', 1);
    db.upsertUser({ user_id: 13, username: 'c', level: 'app', added_by: 1, via_group: -6 });
    assert.deepEqual(db.migrateGroup(-6, -200), { moved: false, status: 'active' });
    assert.deepEqual([db.getGroup(-6), db.getGroup(-200).title, db.getUser(13).via_group], [null, 'Уже новая', -200]);

    db.upsertGroup({ chatId: -7, title: 'В' });
    db.upsertGroup({ chatId: -300, title: 'Ожидает' });
    assert.deepEqual(db.migrateGroup(-7, -300), { moved: true, status: 'pending' });
    assert.equal(db.listGroups().filter((x) => x.chat_id === -300).length, 1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
