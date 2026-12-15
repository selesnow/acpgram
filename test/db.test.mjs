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
  users: ['user_id', 'username', 'first_name', 'level', 'added_by', 'added_at', 'status', 'revoked_at', 'engines', 'models', 'root_mode', 'root_path', 'auth_modes', 'limits'],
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
  feedback: ['id', 'user_id', 'request_id', 'rating', 'comment', 'kind', 'created_at'],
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
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 37);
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
