// @ts-check
// База работы бота (SQLite): сессии, запросы пользователя, вызовы инструментов, разрешения, ответы модели.
// Используется встроенный в Node модуль node:sqlite — без внешних зависимостей.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { logError } from './log.mjs';

const now = () => new Date().toISOString();
/** Строка таблицы scripts → объект, outputs — массив (повреждённое поле — пустой). */
function parseScript(row) {
  if (!row) return null;
  let outputs = [];
  try {
    outputs = JSON.parse(String(row.outputs ?? '[]'));
  } catch {
    /* повреждённое поле: скрипт без файлов результата */
  }
  return { ...row, outputs: Array.isArray(outputs) ? outputs : [] };
}

const cut = (s, n) => (s == null ? null : String(s).slice(0, n));

export const SCHEMA_VERSION = 41;

const SCHEMA_COLUMNS = {
  sessions: ['id', 'acp_session_id', 'user_id', 'chat_id', 'mode', 'cwd', 'engine', 'started_at', 'ended_at', 'end_reason'],
  settings: ['key', 'value'],
  requests: [
    'id', 'session_id', 'user_text', 'started_at', 'finished_at', 'duration_ms', 'stop_reason', 'answer', 'error',
    'model', 'effort', 'input_tokens', 'output_tokens', 'cached_tokens', 'thought_tokens', 'total_tokens', 'cost_usd',
  ],
  tool_calls: [
    'id', 'request_id', 'tool_call_id', 'tool', 'kind', 'title', 'description', 'status', 'output', 'started_at', 'finished_at',
  ],
  permissions: [
    'id', 'request_id', 'tool_call_id', 'title', 'options', 'chosen_option', 'outcome', 'asked_at', 'answered_at',
  ],
  users: ['user_id', 'username', 'first_name', 'level', 'added_by', 'added_at', 'status', 'revoked_at', 'engines', 'models', 'root_mode', 'root_path', 'auth_modes', 'limits', 'via_group'],
  invites: ['code', 'level', 'created_by', 'created_at', 'expires_at', 'used_by', 'used_at'],
  access_requests: ['user_id', 'username', 'first_name', 'requested_at', 'status', 'decided_at'],
  topics: ['user_id', 'thread_id', 'name', 'named', 'project', 'engine', 'acp_session_id', 'hidden', 'created_at', 'updated_at'],
  git_accounts: ['user_id', 'host', 'login', 'name', 'email', 'token', 'expires_at', 'added_at', 'refresh_token', 'access_until'],
  engine_keys: ['user_id', 'engine', 'name', 'value', 'added_at'],
  app_events: ['id', 'user_id', 'request_id', 'kind', 'detail', 'at'],
  schedules: [
    'id', 'user_id', 'chat_id', 'topic_id', 'title', 'cron', 'tz', 'prompt', 'engine', 'model', 'status', 'pause_reason',
    'created_at', 'next_run_at', 'last_run_at', 'last_status', 'fail_count', 'attempt', 'retry',
  ],
  schedule_runs: ['id', 'schedule_id', 'request_id', 'due_at', 'started_at', 'finished_at', 'status', 'reason'],
  schedule_drafts: ['id', 'user_id', 'chat_id', 'topic_id', 'title', 'cron', 'tz', 'prompt', 'edit_of', 'created_at'],
  profiles: ['user_id', 'email', 'tz', 'updated_at', 'updated_by'],
  feedback: ['id', 'user_id', 'request_id', 'rating', 'comment', 'kind', 'created_at', 'tg_chat', 'tg_message'],
  groups: ['chat_id', 'title', 'status', 'added_by', 'approved_by', 'created_at', 'updated_at'],
  templates: ['id', 'owner_id', 'label', 'text', 'source_request', 'created_at', 'created_by'],
  scripts: ['id', 'owner_kind', 'owner_id', 'runtime', 'entry', 'sha256', 'outputs', 'src_dir', 'pinned_at', 'pinned_by', 'failures'],
};

/** Поля подписки, которые можно менять через updateSchedule. */
const SCHEDULE_FIELDS = Object.freeze([
  'title', 'cron', 'tz', 'prompt', 'engine', 'model', 'status', 'pause_reason', 'topic_id', 'chat_id', 'next_run_at', 'last_run_at',
  'last_status', 'fail_count', 'attempt', 'retry',
]);

/** Поля профиля, которые можно менять через setProfile. Новое поле профиля — колонка в profiles и имя здесь. */
export const PROFILE_FIELDS = Object.freeze(['email', 'tz']);

const verifySchema = (db) => {
  for (const [table, columns] of Object.entries(SCHEMA_COLUMNS)) {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    const missing = columns.filter((name) => !have.has(name));
    if (missing.length) throw new Error(`[db] ${table}: ${missing.join(', ')}`);
  }
};

const securePath = (path, mode) => {
  if (process.platform === 'win32' || !existsSync(path)) return;
  try {
    chmodSync(path, mode);
  } catch (e) {
    logError('не удалось ограничить права:', path, e.message);
  }
};

export function openDb(path = 'data/bot.db') {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  securePath(dir, 0o700);
  securePath(path, 0o600);
  for (const suffix of ['-wal', '-shm']) securePath(path + suffix, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;
    -- при WAL безопасно: база не повреждается, после сбоя питания теряются лишь последние записи журнала;
    -- без этого каждая запись (шаги агента, запросы разрешений) ждала сброса на диск
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    -- базу на секунды может занять другой процесс (копирование, отчёт): ждём, а не теряем запись
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS sessions (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      acp_session_id TEXT,
      user_id        INTEGER NOT NULL,
      chat_id        INTEGER NOT NULL,
      mode           TEXT,
      cwd            TEXT,
      engine         TEXT,
      started_at     TEXT NOT NULL,
      ended_at       TEXT,
      end_reason     TEXT
    );

    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS requests (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id  INTEGER REFERENCES sessions(id),
      user_text   TEXT NOT NULL,
      started_at  TEXT NOT NULL,
      finished_at TEXT,
      duration_ms INTEGER,
      stop_reason TEXT,
      answer      TEXT,
      error       TEXT,
      model       TEXT,
      effort      TEXT,
      input_tokens   INTEGER,
      output_tokens  INTEGER,
      cached_tokens  INTEGER,
      thought_tokens INTEGER,
      total_tokens   INTEGER,
      cost_usd       REAL
    );

    CREATE TABLE IF NOT EXISTS tool_calls (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id   INTEGER NOT NULL REFERENCES requests(id),
      tool_call_id TEXT NOT NULL,
      tool         TEXT,
      kind         TEXT,
      title        TEXT,
      description  TEXT,
      status       TEXT,
      output       TEXT,
      started_at   TEXT NOT NULL,
      finished_at  TEXT,
      UNIQUE (request_id, tool_call_id)
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id    INTEGER REFERENCES requests(id),
      tool_call_id  TEXT,
      title         TEXT,
      options       TEXT,
      chosen_option TEXT,
      outcome       TEXT,
      asked_at      TEXT NOT NULL,
      answered_at   TEXT
    );

    -- журнал аудита пользователей приложения: файлы, секреты, откаты стража, лимиты, отказы по разрешениям (без значений секретов)
    CREATE TABLE IF NOT EXISTS app_events (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      request_id INTEGER,
      kind       TEXT NOT NULL,
      detail     TEXT,
      at         TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_app_events_user ON app_events(user_id, id);
    CREATE INDEX IF NOT EXISTS idx_app_events_request ON app_events(request_id);

    -- сотрудники, которым администратор выдал доступ (администратор задаётся в .env и здесь не хранится)
    CREATE TABLE IF NOT EXISTS users (
      user_id    INTEGER PRIMARY KEY,
      username   TEXT,
      first_name TEXT,
      level      TEXT NOT NULL,
      added_by   INTEGER,
      added_at   TEXT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'active',
      revoked_at TEXT,
      engines    TEXT,
      models     TEXT,
      root_mode  TEXT,                -- папка проектов: shared | id | custom (NULL — по общей настройке)
      root_path  TEXT,                -- при custom: путь от корня проектов
      auth_modes TEXT,                -- JSON {движок: personal | shared}: вход в движок (NULL — по настройке движка)
      limits     TEXT,                -- JSON: переопределение лимитов пользователя приложения (NULL — общие лимиты app.json)
      via_group  INTEGER              -- группа, по членству в которой получен доступ (этап 5D); NULL — приглашён администратором
    );

    -- одноразовые ссылки-приглашения
    CREATE TABLE IF NOT EXISTS invites (
      code       TEXT PRIMARY KEY,
      level      TEXT NOT NULL,
      created_by INTEGER,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_by    INTEGER,
      used_at    TEXT
    );

    -- запросы доступа от незнакомых пользователей
    CREATE TABLE IF NOT EXISTS access_requests (
      user_id      INTEGER PRIMARY KEY,
      username     TEXT,
      first_name   TEXT,
      requested_at TEXT NOT NULL,
      status       TEXT NOT NULL DEFAULT 'pending',
      decided_at   TEXT
    );

    -- темы в личном чате с ботом (режим «диалоги»): у каждой темы свой проект, движок и сессия агента
    CREATE TABLE IF NOT EXISTS topics (
      user_id        INTEGER NOT NULL,
      thread_id      INTEGER NOT NULL,
      name           TEXT,
      named          INTEGER NOT NULL DEFAULT 0, -- 1: название окончательное (задал пользователь или агент)
      project        TEXT,
      engine         TEXT,
      acp_session_id TEXT,                       -- сессия агента темы: возобновляется, когда пользователь возвращается
      hidden         INTEGER NOT NULL DEFAULT 0,
      created_at     TEXT NOT NULL,
      updated_at     TEXT NOT NULL,
      PRIMARY KEY (user_id, thread_id)
    );

    -- аккаунты Git пользователей (GitHub, GitLab): токен доступа и профиль; токен хранится только здесь
    CREATE TABLE IF NOT EXISTS git_accounts (
      user_id    INTEGER NOT NULL,
      host       TEXT NOT NULL,            -- id сервиса (gitHosts.mjs): github, gitlab, corp
      login      TEXT,
      name       TEXT,
      email      TEXT,
      token      TEXT NOT NULL,
      expires_at TEXT,                     -- когда истекает токен (если сервис сообщил)
      added_at   TEXT NOT NULL,
      refresh_token TEXT,
      access_until  TEXT,
      PRIMARY KEY (user_id, host)
    );

    -- личные ключи API сотрудников для движков без входа в учётную запись (Gemini, Qwen, Copilot): значение хранится
    -- только здесь и передаётся только процессу агента этого сотрудника
    CREATE TABLE IF NOT EXISTS engine_keys (
      user_id  INTEGER NOT NULL,
      engine   TEXT NOT NULL,
      name     TEXT NOT NULL,               -- имя переменной окружения: GEMINI_API_KEY, COPILOT_GITHUB_TOKEN…
      value    TEXT NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (user_id, engine, name)
    );

    -- подписки пользователей приложения (расписание): что и когда запускать, в какой теме показывать результат
    CREATE TABLE IF NOT EXISTS schedules (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL,
      chat_id     INTEGER NOT NULL,
      topic_id    INTEGER,                      -- тема подписки (NULL — общий чат)
      title       TEXT NOT NULL,
      cron        TEXT NOT NULL,
      tz          TEXT NOT NULL,
      prompt      TEXT NOT NULL,
      engine      TEXT,
      model       TEXT,
      status      TEXT NOT NULL DEFAULT 'active', -- active | paused
      pause_reason TEXT,
      created_at  TEXT NOT NULL,
      next_run_at TEXT,
      last_run_at TEXT,
      last_status TEXT,
      fail_count  INTEGER NOT NULL DEFAULT 0,     -- неудачных запусков подряд
      attempt     INTEGER NOT NULL DEFAULT 0,     -- отсрочек текущего запуска (занято, нет места под агента)
      retry       INTEGER NOT NULL DEFAULT 0      -- 1 — идёт повтор после ошибки (второго повтора не будет)
    );
    CREATE INDEX IF NOT EXISTS idx_schedules_user ON schedules(user_id);
    CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules(status, next_run_at);

    -- история запусков подписок: ok | error | skipped | limit | missed
    CREATE TABLE IF NOT EXISTS schedule_runs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id INTEGER NOT NULL,
      request_id  INTEGER,
      due_at      TEXT NOT NULL,
      started_at  TEXT,
      finished_at TEXT,
      status      TEXT NOT NULL,
      reason      TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_schedule_runs_schedule ON schedule_runs(schedule_id, id);

    -- черновики карточек подтверждения подписки: кнопки работают и после перезапуска бота
    CREATE TABLE IF NOT EXISTS schedule_drafts (
      id         TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL,
      chat_id    INTEGER NOT NULL,
      topic_id   INTEGER,
      title      TEXT NOT NULL,
      cron       TEXT NOT NULL,
      tz         TEXT NOT NULL,
      prompt     TEXT NOT NULL,
      edit_of    INTEGER,                         -- подписка, которую заменит сохранение (NULL — новая)
      created_at TEXT NOT NULL
    );

    -- профиль человека (не права и не предпочтения интерфейса): есть и у администратора, которого нет в users.
    -- Язык интерфейса остаётся в settings (lang:<id>). Отзыв доступа профиль не удаляет
    CREATE TABLE IF NOT EXISTS profiles (
      user_id    INTEGER PRIMARY KEY,
      email      TEXT,                            -- адрес для доступа к документам; NULL — не задан
      tz         TEXT,                            -- личный часовой пояс IANA; NULL — пояс приложения или сервера
      updated_at TEXT NOT NULL,
      updated_by INTEGER                          -- кто менял последним: сам пользователь или администратор
    );
    CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email);

    -- оценки ответов (kind = rating: 1 / -1 и необязательный комментарий) и обращения к человеку (kind = escalation)
    CREATE TABLE IF NOT EXISTS feedback (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL,
      request_id INTEGER,
      rating     INTEGER,
      comment    TEXT,
      kind       TEXT NOT NULL DEFAULT 'rating',
      created_at TEXT NOT NULL,
      tg_chat    INTEGER,             -- карточка обращения в чате разработчиков (двусторонний /support, этап 5D)
      tg_message INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_feedback_request ON feedback(request_id);

    -- рабочие группы, где бот отвечает по упоминанию (этап 5D): pending — ждёт решения администратора, active, disabled
    CREATE TABLE IF NOT EXISTS groups (
      chat_id     INTEGER PRIMARY KEY,
      title       TEXT,
      status      TEXT NOT NULL DEFAULT 'pending',
      added_by    INTEGER,
      approved_by INTEGER,
      created_at  TEXT NOT NULL,
      updated_at  TEXT NOT NULL
    );

    -- шаблоны из удачных запросов (этап 5C): owner_id NULL — общий шаблон для всех пользователей приложения
    CREATE TABLE IF NOT EXISTS templates (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id       INTEGER,
      label          TEXT NOT NULL,
      text           TEXT NOT NULL,
      source_request INTEGER,
      created_at     TEXT NOT NULL,
      created_by     INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_templates_owner ON templates(owner_id);

    -- проверенные скрипты, которые выполняются без модели (этапы 5B и 5E): у подписки (owner_kind = schedule) и у шаблона-кнопки
    -- (template); копия скрипта лежит в DATA_DIR/pinned/<id скрипта>
    CREATE TABLE IF NOT EXISTS scripts (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_kind  TEXT NOT NULL,        -- schedule | template
      owner_id    INTEGER NOT NULL,     -- id подписки или шаблона
      runtime     TEXT NOT NULL,        -- node | rscript | python
      entry       TEXT NOT NULL,        -- имя файла внутри папки скрипта (без путей)
      sha256      TEXT NOT NULL,        -- хеш копии entry в данных бота; несовпадение — запуск через агента
      outputs     TEXT,                 -- JSON: относительные пути файлов-результатов (до 5)
      src_dir     TEXT,                 -- папка, где агент написал скрипт: она же папка вывода (доступна на запись)
      pinned_at   TEXT NOT NULL,
      pinned_by   INTEGER NOT NULL,
      failures    INTEGER NOT NULL DEFAULT 0,
      UNIQUE (owner_kind, owner_id)
    );

    CREATE INDEX IF NOT EXISTS idx_requests_session ON requests(session_id);
    CREATE INDEX IF NOT EXISTS idx_tool_calls_request ON tool_calls(request_id);
    -- /sessions: сессии пользователя и поиск всех запусков одной ACP-сессии
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_acp ON sessions(acp_session_id);
  `);

  // миграция для баз, созданных до появления колонки cwd
  if (!db.prepare('PRAGMA table_info(sessions)').all().some((c) => c.name === 'cwd')) {
    db.exec('ALTER TABLE sessions ADD COLUMN cwd TEXT');
  }
  // миграция для баз, созданных до выбора движка: все прежние сессии — Gemini CLI
  if (!db.prepare('PRAGMA table_info(sessions)').all().some((c) => c.name === 'engine')) {
    db.exec("ALTER TABLE sessions ADD COLUMN engine TEXT; UPDATE sessions SET engine = 'gemini' WHERE engine IS NULL;");
  }
  // миграции v1.7: расход по запросам, права сотрудников на движки и модели
  const addColumns = (table, cols) => {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [name, type] of cols) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  };
  addColumns('requests', [
    ['model', 'TEXT'],
    ['effort', 'TEXT'],
    ['input_tokens', 'INTEGER'],
    ['output_tokens', 'INTEGER'],
    ['cached_tokens', 'INTEGER'],
    ['thought_tokens', 'INTEGER'],
    ['total_tokens', 'INTEGER'],
    ['cost_usd', 'REAL'],
  ]);
  // engines — JSON-список движков сверх движка по умолчанию; models — JSON {движок: [разрешённые модели]}, нет ключа — все
  addColumns('users', [
    ['engines', 'TEXT'],
    ['models', 'TEXT'],
  ]);
  // v1.43: папка проектов сотрудника — root_mode: shared | id | custom (NULL — по общей настройке), root_path — путь от корня проектов
  addColumns('users', [
    ['root_mode', 'TEXT'],
    ['root_path', 'TEXT'],
  ]);
  // v1.44: режим входа в движки у сотрудника — JSON {движок: personal | shared}
  addColumns('users', [['auth_modes', 'TEXT']]);
  // v1.46: переопределение лимитов пользователя приложения — JSON (NULL — общие лимиты app.json)
  addColumns('users', [['limits', 'TEXT']]);
  // v1.53: доступ по членству в рабочей группе; привязка карточки обращения к сообщению в чате разработчиков
  addColumns('users', [['via_group', 'INTEGER']]);
  addColumns('feedback', [
    ['tg_chat', 'INTEGER'],
    ['tg_message', 'INTEGER'],
  ]);
  // v1.47: идущий запуск подписки — повтор после ошибки (второго повтора не будет)
  addColumns('schedules', [['retry', 'INTEGER NOT NULL DEFAULT 0']]);
  // v1.54: закреплённые скрипты подписок (pinned_scripts, 5B) переезжают в общую таблицу scripts. id сохраняется равным id подписки:
  // копия скрипта лежит в DATA_DIR/pinned/<id> и остаётся на месте
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pinned_scripts'").get()) {
    db.exec(`
      INSERT OR IGNORE INTO scripts (id, owner_kind, owner_id, runtime, entry, sha256, outputs, src_dir, pinned_at, pinned_by, failures)
        SELECT schedule_id, 'schedule', schedule_id, runtime, entry, sha256, outputs, src_dir, pinned_at, pinned_by, failures FROM pinned_scripts;
      DROP TABLE pinned_scripts;
    `);
  }
  // v1.19: тему можно убрать из списка тем проекта (Telegram не сообщает боту об удалении темы)
  addColumns('topics', [['hidden', 'INTEGER NOT NULL DEFAULT 0']]);
  // v1.30: вход по ссылке и коду — у GitLab такой токен живёт 2 часа и обновляется токеном обновления
  addColumns('git_accounts', [
    ['refresh_token', 'TEXT'], // токен обновления (есть только у входа по коду)
    ['access_until', 'TEXT'], // до какого времени действует текущий токен (у бессрочного — пусто)
  ]);

  verifySchema(db);
  db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);

  const q = {
    getUser: db.prepare('SELECT * FROM users WHERE user_id = ?'),
    listUsers: db.prepare("SELECT * FROM users ORDER BY (status = 'active') DESC, added_at"),
    upsertUser: db.prepare(
      `INSERT INTO users (user_id, username, first_name, level, added_by, added_at, status, via_group) VALUES (?,?,?,?,?,?, 'active', ?)
       ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, first_name = excluded.first_name, level = excluded.level,
       added_by = excluded.added_by, status = 'active', revoked_at = NULL, via_group = excluded.via_group`,
    ),
    setUserLevel: db.prepare('UPDATE users SET level = ? WHERE user_id = ?'),
    touchUser: db.prepare('UPDATE users SET username = ?, first_name = ? WHERE user_id = ?'),
    revokeUser: db.prepare("UPDATE users SET status = 'revoked', revoked_at = ? WHERE user_id = ? AND status = 'active'"),
    clearViaGroup: db.prepare('UPDATE users SET via_group = NULL WHERE user_id = ?'),
    createInvite: db.prepare('INSERT INTO invites (code, level, created_by, created_at, expires_at) VALUES (?,?,?,?,?)'),
    useInvite: db.prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ? AND used_at IS NULL AND expires_at > ?'),
    getInvite: db.prepare('SELECT * FROM invites WHERE code = ?'),
    getRequest: db.prepare('SELECT * FROM access_requests WHERE user_id = ?'),
    saveRequest: db.prepare(
      `INSERT INTO access_requests (user_id, username, first_name, requested_at, status) VALUES (?,?,?,?, 'pending')
       ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, first_name = excluded.first_name,
       requested_at = excluded.requested_at, status = 'pending', decided_at = NULL`,
    ),
    setRequestStatus: db.prepare('UPDATE access_requests SET status = ?, decided_at = ? WHERE user_id = ?'),
    // сессии пользователя в проекте (одна строка на сессию ACP, даже если её возобновляли несколько раз)
    listSessions: db.prepare(
      `SELECT s.acp_session_id AS acp_id, MAX(COALESCE(s.engine, 'gemini')) AS engine, MAX(r.started_at) AS last_at, COUNT(r.id) AS n,
              (SELECT r2.user_text FROM requests r2 JOIN sessions s2 ON s2.id = r2.session_id
                WHERE s2.acp_session_id = s.acp_session_id ORDER BY r2.id LIMIT 1) AS first_text
         FROM sessions s JOIN requests r ON r.session_id = s.id
        WHERE s.user_id = ? AND lower(s.cwd) = lower(?) AND s.acp_session_id IS NOT NULL
        GROUP BY s.acp_session_id ORDER BY last_at DESC LIMIT ?`,
    ),
    getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
    allSettings: db.prepare('SELECT key, value FROM settings'),
    deleteSetting: db.prepare('DELETE FROM settings WHERE key = ?'),
    deleteGitAccounts: db.prepare('DELETE FROM git_accounts WHERE user_id = ?'),
    setSetting: db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    startSession: db.prepare('INSERT INTO sessions (acp_session_id, user_id, chat_id, mode, cwd, started_at, engine) VALUES (?,?,?,?,?,?,?)'),
    endSession: db.prepare('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL'),
    startRequest: db.prepare('INSERT INTO requests (session_id, user_text, started_at) VALUES (?,?,?)'),
    setRequestSession: db.prepare('UPDATE requests SET session_id = ? WHERE id = ?'),
    finishRequest: db.prepare(
      `UPDATE requests SET finished_at = ?, duration_ms = CAST((julianday(?) - julianday(started_at)) * 86400000 AS INTEGER),
       stop_reason = ?, answer = ?, error = ?, model = ?, effort = ?, input_tokens = ?, output_tokens = ?, cached_tokens = ?,
       thought_tokens = ?, total_tokens = ?, cost_usd = ? WHERE id = ?`,
    ),
    unfinishedRequests: db.prepare(
      `SELECT r.id, s.user_id, s.chat_id, r.user_text FROM requests r JOIN sessions s ON s.id = r.session_id
        WHERE r.finished_at IS NULL ORDER BY r.id`,
    ),
    interruptRequests: db.prepare(
      `UPDATE requests SET finished_at = ?, duration_ms = CAST((julianday(?) - julianday(started_at)) * 86400000 AS INTEGER),
       stop_reason = 'interrupted', error = ? WHERE finished_at IS NULL`,
    ),
    setUserEngines: db.prepare('UPDATE users SET engines = ? WHERE user_id = ?'),
    setUserModels: db.prepare('UPDATE users SET models = ? WHERE user_id = ?'),
    setUserRoot: db.prepare('UPDATE users SET root_mode = ?, root_path = ? WHERE user_id = ?'),
    setUserAuthModes: db.prepare('UPDATE users SET auth_modes = ? WHERE user_id = ?'),
    setUserLimits: db.prepare('UPDATE users SET limits = ? WHERE user_id = ?'),
    // расход одного пользователя с момента since (скользящее окно): число запросов, токены, стоимость, начало самого раннего
    userUsage: db.prepare(
      `SELECT COUNT(r.id) AS requests, COALESCE(SUM(r.total_tokens), 0) AS tokens, SUM(r.cost_usd) AS cost, MIN(r.started_at) AS first_at
         FROM requests r JOIN sessions s ON s.id = r.session_id WHERE s.user_id = ? AND r.started_at >= ?`,
    ),
    insertTool: db.prepare(
      `INSERT OR IGNORE INTO tool_calls (request_id, tool_call_id, tool, kind, title, description, status, started_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    ),
    updateTool: db.prepare(
      `UPDATE tool_calls SET status = COALESCE(?, status), output = COALESCE(?, output),
       title = COALESCE(?, title), description = COALESCE(?, description), finished_at = ?
       WHERE request_id = ? AND tool_call_id = ?`,
    ),
    addPermission: db.prepare('INSERT INTO permissions (request_id, tool_call_id, title, options, asked_at) VALUES (?,?,?,?,?)'),
    answerPermission: db.prepare('UPDATE permissions SET chosen_option = ?, outcome = ?, answered_at = ? WHERE id = ?'),
    cleanupPermissions: db.prepare('DELETE FROM permissions WHERE asked_at < ?'),
    cleanupTools: db.prepare('DELETE FROM tool_calls WHERE started_at < ?'),
    cleanupRequests: db.prepare('DELETE FROM requests WHERE started_at < ?'),
    cleanupSessions: db.prepare('DELETE FROM sessions WHERE started_at < ? AND ended_at IS NOT NULL'),
    // расход по пользователям с момента since: запросы, токены, стоимость (что прислали агенты)
    usageSummary: db.prepare(
      `SELECT s.user_id AS user_id, COUNT(r.id) AS requests, COALESCE(SUM(r.total_tokens), 0) AS tokens, SUM(r.cost_usd) AS cost
         FROM requests r JOIN sessions s ON s.id = r.session_id
        WHERE r.started_at >= ? GROUP BY s.user_id ORDER BY tokens DESC, requests DESC`,
    ),
    // журнал аудита
    addEvent: db.prepare('INSERT INTO app_events (user_id, request_id, kind, detail, at) VALUES (?,?,?,?,?)'),
    requestEvents: db.prepare('SELECT * FROM app_events WHERE request_id = ? ORDER BY id'),
    userEvents: db.prepare('SELECT * FROM app_events WHERE user_id = ? AND request_id IS NULL ORDER BY id DESC LIMIT ?'),
    countUserRequests: db.prepare('SELECT COUNT(r.id) AS n FROM requests r JOIN sessions s ON s.id = r.session_id WHERE s.user_id = ?'),
    userRequests: db.prepare(
      `SELECT r.id, r.user_text, r.started_at, r.finished_at, r.stop_reason, r.error, r.cost_usd, r.total_tokens, s.user_id
         FROM requests r JOIN sessions s ON s.id = r.session_id WHERE s.user_id = ? ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    ),
    requestRow: db.prepare(
      `SELECT r.*, s.user_id, s.acp_session_id, s.engine AS session_engine
         FROM requests r JOIN sessions s ON s.id = r.session_id WHERE r.id = ?`,
    ),
    requestTools: db.prepare('SELECT * FROM tool_calls WHERE request_id = ? ORDER BY id'),
    requestPermissions: db.prepare('SELECT * FROM permissions WHERE request_id = ? ORDER BY id'),
    sessionRequestIds: db.prepare(
      `SELECT r.id FROM requests r JOIN sessions s ON s.id = r.session_id
        WHERE s.user_id = ? AND ((? IS NOT NULL AND s.acp_session_id = ?) OR (? IS NULL AND s.id = ?)) ORDER BY r.id`,
    ),
    cleanupEvents: db.prepare('DELETE FROM app_events WHERE at < ?'),
    cleanupScheduleRuns: db.prepare('DELETE FROM schedule_runs WHERE due_at < ?'),
    cleanupScheduleDrafts: db.prepare('DELETE FROM schedule_drafts WHERE created_at < ?'),
    cleanupFeedback: db.prepare('DELETE FROM feedback WHERE created_at < ?'),
    getProfile: db.prepare('SELECT * FROM profiles WHERE user_id = ?'),
    insertProfile: db.prepare('INSERT OR IGNORE INTO profiles (user_id, updated_at) VALUES (?, ?)'),
    getRating: db.prepare("SELECT * FROM feedback WHERE user_id = ? AND request_id = ? AND kind = 'rating'"),
    insertFeedback: db.prepare('INSERT INTO feedback (user_id, request_id, rating, comment, kind, created_at) VALUES (?,?,?,?,?,?)'),
    updateRating: db.prepare('UPDATE feedback SET rating = ?, comment = NULL, created_at = ? WHERE id = ?'),
    setFeedbackComment: db.prepare('UPDATE feedback SET comment = ? WHERE id = ?'),
    getFeedback: db.prepare('SELECT * FROM feedback WHERE id = ?'),
    feedbackCounts: db.prepare("SELECT COALESCE(SUM(rating = 1), 0) AS up, COALESCE(SUM(rating = -1), 0) AS down FROM feedback WHERE user_id = ? AND kind = 'rating' AND created_at >= ?"),
    lastEscalation: db.prepare("SELECT created_at FROM feedback WHERE user_id = ? AND kind = 'escalation' ORDER BY id DESC LIMIT 1"),
    // --- расписание ---
    insertSchedule: db.prepare(
      `INSERT INTO schedules (user_id, chat_id, topic_id, title, cron, tz, prompt, engine, model, created_at, next_run_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ),
    getSchedule: db.prepare('SELECT * FROM schedules WHERE id = ?'),
    listSchedules: db.prepare('SELECT * FROM schedules WHERE user_id = ? ORDER BY id'),
    allSchedules: db.prepare('SELECT * FROM schedules ORDER BY id'),
    countSchedules: db.prepare('SELECT COUNT(*) AS n FROM schedules WHERE user_id = ?'),
    scheduleByTopic: db.prepare('SELECT * FROM schedules WHERE user_id = ? AND topic_id = ?'),
    dueSchedules: db.prepare("SELECT * FROM schedules WHERE status = 'active' AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at, id LIMIT ?"),
    // захват запуска одной операцией: next_run_at сдвигается до начала хода, второй захват того же срока вернёт changes = 0
    claimSchedule: db.prepare("UPDATE schedules SET next_run_at = ? WHERE id = ? AND status = 'active' AND next_run_at = ?"),
    deleteSchedule: db.prepare('DELETE FROM schedules WHERE id = ?'),
    getGroup: db.prepare('SELECT * FROM groups WHERE chat_id = ?'),
    listGroups: db.prepare('SELECT * FROM groups ORDER BY created_at'),
    upsertGroup: db.prepare(
      `INSERT INTO groups (chat_id, title, status, added_by, created_at, updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(chat_id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at,
         status = CASE WHEN groups.status = 'disabled' THEN excluded.status ELSE groups.status END,
         added_by = COALESCE(excluded.added_by, groups.added_by)`,
    ),
    setGroupStatus: db.prepare('UPDATE groups SET status = ?, approved_by = ?, updated_at = ? WHERE chat_id = ?'),
    deleteGroup: db.prepare('DELETE FROM groups WHERE chat_id = ?'),
    setGroupTitle: db.prepare('UPDATE groups SET title = ?, updated_at = ? WHERE chat_id = ?'),
    moveGroupUsers: db.prepare('UPDATE users SET via_group = ? WHERE via_group = ?'),
    moveGroupRow: db.prepare('UPDATE groups SET chat_id = ?, title = COALESCE(?, title), updated_at = ? WHERE chat_id = ?'),
    groupUsers: db.prepare("SELECT * FROM users WHERE via_group = ? AND status = 'active' ORDER BY added_at"),
    setFeedbackMessage: db.prepare('UPDATE feedback SET tg_chat = ?, tg_message = ? WHERE id = ?'),
    feedbackByMessage: db.prepare("SELECT * FROM feedback WHERE kind = 'escalation' AND tg_chat = ? AND tg_message = ? ORDER BY id DESC LIMIT 1"),
    getTemplate: db.prepare('SELECT * FROM templates WHERE id = ?'),
    listTemplatesOf: db.prepare('SELECT * FROM templates WHERE owner_id = ? ORDER BY id'),
    listSharedTemplates: db.prepare('SELECT * FROM templates WHERE owner_id IS NULL ORDER BY id'),
    listAllTemplates: db.prepare('SELECT * FROM templates ORDER BY owner_id IS NOT NULL, owner_id, id'),
    countTemplatesOf: db.prepare('SELECT COUNT(*) AS n FROM templates WHERE owner_id = ?'),
    countSharedTemplates: db.prepare('SELECT COUNT(*) AS n FROM templates WHERE owner_id IS NULL'),
    insertTemplate: db.prepare('INSERT INTO templates (owner_id, label, text, source_request, created_at, created_by) VALUES (?,?,?,?,?,?)'),
    renameTemplate: db.prepare('UPDATE templates SET label = ? WHERE id = ?'),
    deleteTemplate: db.prepare('DELETE FROM templates WHERE id = ?'),
    getScript: db.prepare('SELECT * FROM scripts WHERE owner_kind = ? AND owner_id = ?'),
    getScriptById: db.prepare('SELECT * FROM scripts WHERE id = ?'),
    saveScript: db.prepare(
      `INSERT INTO scripts (owner_kind, owner_id, runtime, entry, sha256, outputs, src_dir, pinned_at, pinned_by, failures) VALUES (?,?,?,?,?,?,?,?,?,0)
       ON CONFLICT(owner_kind, owner_id) DO UPDATE SET runtime = excluded.runtime, entry = excluded.entry, sha256 = excluded.sha256, outputs = excluded.outputs,
         src_dir = excluded.src_dir, pinned_at = excluded.pinned_at, pinned_by = excluded.pinned_by, failures = 0`,
    ),
    deleteScript: db.prepare('DELETE FROM scripts WHERE owner_kind = ? AND owner_id = ?'),
    setScriptFailures: db.prepare('UPDATE scripts SET failures = ? WHERE id = ?'),
    scriptOwners: db.prepare('SELECT owner_id FROM scripts WHERE owner_kind = ?'),
    deleteScheduleRuns: db.prepare('DELETE FROM schedule_runs WHERE schedule_id = ?'),
    insertScheduleRun: db.prepare('INSERT INTO schedule_runs (schedule_id, due_at, started_at, status, reason) VALUES (?,?,?,?,?)'),
    finishScheduleRun: db.prepare('UPDATE schedule_runs SET finished_at = ?, status = ?, reason = ?, request_id = COALESCE(?, request_id) WHERE id = ?'),
    scheduleRuns: db.prepare('SELECT * FROM schedule_runs WHERE schedule_id = ? ORDER BY id DESC LIMIT ?'),
    scheduleRunsSince: db.prepare("SELECT COUNT(*) AS n FROM schedule_runs WHERE started_at >= ? AND status IN ('ok', 'error', 'running')"),
    insertScheduleDraft: db.prepare(
      'INSERT INTO schedule_drafts (id, user_id, chat_id, topic_id, title, cron, tz, prompt, edit_of, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    ),
    getScheduleDraft: db.prepare('SELECT * FROM schedule_drafts WHERE id = ?'),
    deleteScheduleDraft: db.prepare('DELETE FROM schedule_drafts WHERE id = ?'),
    getTopic: db.prepare('SELECT * FROM topics WHERE user_id = ? AND thread_id = ?'),
    insertTopic: db.prepare('INSERT OR IGNORE INTO topics (user_id, thread_id, created_at, updated_at) VALUES (?,?,?,?)'),
    updateTopic: db.prepare(
      `UPDATE topics SET name = COALESCE(?, name), named = COALESCE(?, named), project = COALESCE(?, project), engine = COALESCE(?, engine),
       acp_session_id = COALESCE(?, acp_session_id), hidden = COALESCE(?, hidden), updated_at = ? WHERE user_id = ? AND thread_id = ?`,
    ),
    // темы проекта для списка в General: свежие первыми, без убранных из списка
    listTopics: db.prepare(
      'SELECT * FROM topics WHERE user_id = ? AND lower(project) = lower(?) AND hidden = 0 ORDER BY updated_at DESC LIMIT ? OFFSET ?',
    ),
    countTopics: db.prepare('SELECT COUNT(*) AS n FROM topics WHERE user_id = ? AND lower(project) = lower(?) AND hidden = 0'),
    deleteTopic: db.prepare('DELETE FROM topics WHERE user_id = ? AND thread_id = ?'),
    getGitAccount: db.prepare('SELECT * FROM git_accounts WHERE user_id = ? AND host = ?'),
    listGitAccounts: db.prepare('SELECT * FROM git_accounts WHERE user_id = ? ORDER BY added_at'),
    allGitAccounts: db.prepare('SELECT * FROM git_accounts'),
    saveGitAccount: db.prepare(
      `INSERT INTO git_accounts (user_id, host, login, name, email, token, expires_at, added_at, refresh_token, access_until) VALUES (?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(user_id, host) DO UPDATE SET login = excluded.login, name = excluded.name, email = excluded.email,
       token = excluded.token, expires_at = excluded.expires_at, added_at = excluded.added_at,
       refresh_token = excluded.refresh_token, access_until = excluded.access_until`,
    ),
    setGitTokens: db.prepare('UPDATE git_accounts SET token = ?, refresh_token = ?, access_until = ? WHERE user_id = ? AND host = ?'),
    deleteGitAccount: db.prepare('DELETE FROM git_accounts WHERE user_id = ? AND host = ?'),
    deleteGitAccountsByHost: db.prepare('DELETE FROM git_accounts WHERE host = ?'),
    listEngineKeys: db.prepare('SELECT name, value FROM engine_keys WHERE user_id = ? AND engine = ?'),
    saveEngineKey: db.prepare(
      `INSERT INTO engine_keys (user_id, engine, name, value, added_at) VALUES (?,?,?,?,?)
       ON CONFLICT(user_id, engine, name) DO UPDATE SET value = excluded.value, added_at = excluded.added_at`,
    ),
    deleteEngineKeys: db.prepare('DELETE FROM engine_keys WHERE user_id = ? AND engine = ?'),
    deleteAllEngineKeys: db.prepare('DELETE FROM engine_keys WHERE user_id = ?'),
  };

  // Любая ошибка БД не должна ронять бота — журнал вторичен по отношению к работе. Имя операции добавляет
  // обёртка named: по одному сообщению без имени невозможно понять, какой именно запрос упал.
  const safe = (fn) => fn;
  const named = (methods) =>
    Object.fromEntries(
      Object.entries(methods).map(([name, fn]) => [
        name,
        (...a) => {
          try {
            return fn(...a);
          } catch (e) {
            logError('[db]', name, e.message);
            return null;
          }
        },
      ]),
    );

  return named({
    // --- доступ сотрудников ---
    getUser: safe((id) => q.getUser.get(id) ?? null),
    listUsers: () => safe(() => q.listUsers.all())() ?? [],
    upsertUser: safe((u) => q.upsertUser.run(u.user_id, u.username ?? null, u.first_name ?? null, u.level, u.added_by ?? null, now(), u.via_group ?? null)),
    setUserLevel: safe((id, level) => q.setUserLevel.run(level, id)),
    touchUser: safe((id, username, firstName) => q.touchUser.run(username ?? null, firstName ?? null, id)),
    revokeUser: safe((id) => {
      const result = q.revokeUser.run(now(), id);
      if (result.changes) {
        q.deleteGitAccounts.run(id);
        q.deleteAllEngineKeys.run(id);
      }
      return result;
    }),
    /** Привязка к группе снимается: отозванный администратором вручную сам через группу не вернётся. */
    clearViaGroup: safe((id) => q.clearViaGroup.run(id)),
    createInvite: safe((code, level, createdBy, expiresAt) => q.createInvite.run(code, level, createdBy, now(), expiresAt)),
    /** Гасит приглашение и возвращает его уровень; null — если код неверный, уже использован или просрочен. */
    consumeInvite: safe((code, userId) => {
      const r = q.useInvite.run(userId, now(), code, now());
      return r.changes === 1 ? q.getInvite.get(code).level : null;
    }),
    getRequest: safe((id) => q.getRequest.get(id) ?? null),
    saveRequest: safe((u) => q.saveRequest.run(u.id, u.username ?? null, u.first_name ?? null, now())),
    setRequestStatus: safe((id, status) => q.setRequestStatus.run(status, now(), id)),
    // --- сессии ---
    listSessions: (userId, cwd, limit = 10) => safe(() => q.listSessions.all(userId, cwd, limit))() ?? [],
    /** Расход по пользователям с момента since (ISO): [{user_id, requests, tokens, cost}], cost — null, если агент её не присылал. */
    usageSummary: (since) => safe(() => q.usageSummary.all(since))() ?? [],
    // --- прочее ---
    getSetting: safe((key) => q.getSetting.get(key)?.value ?? null),
    allSettings: safe(() => q.allSettings.all() ?? []),
    setSetting: safe((key, value) => q.setSetting.run(key, value)),
    deleteSetting: safe((key) => q.deleteSetting.run(key)),
    startSession: safe((acpSessionId, userId, chatId, mode, cwd, engine) =>
      Number(q.startSession.run(acpSessionId, userId, chatId, mode ?? null, cwd ?? null, now(), engine ?? null).lastInsertRowid)),
    endSession: safe((id, reason) => id && q.endSession.run(now(), reason, id)),
    startRequest: safe((sessionId, text) => Number(q.startRequest.run(sessionId, text, now()).lastInsertRowid)),
    /** Перепривязывает запрос к другой сессии (повтор после отката на вход идёт в новом процессе). */
    setRequestSession: safe((id, sessionId) => id && sessionId && q.setRequestSession.run(sessionId, id)),
    /**
     * usage — расход запроса: {model, effort, input, output, cachedRead, thought, total, cost} (что прислал агент).
     * @param {number} id @param {{stopReason?: string, answer?: string, error?: string, usage?: Usage}} args
     */
    finishRequest: safe((id, args) => {
      const { stopReason, answer, error, usage = {} } = args;
      const t = now();
      const n = (v) => (Number.isFinite(v) ? v : null);
      return id && q.finishRequest.run(t, t, stopReason ?? null, answer ?? null, error ?? null, usage.model ?? null, usage.effort ?? null,
        n(usage.input), n(usage.output), n(usage.cachedRead), n(usage.thought), n(usage.total), n(usage.cost), id);
    }),
    /** Запросы, оборванные перезапуском службы: их надо пометить и сообщить пользователям. */
    unfinishedRequests: safe(() => q.unfinishedRequests.all() ?? []),
    interruptRequests: safe((error) => {
      const t = now();
      return q.interruptRequests.run(t, t, error ?? 'bot restarted').changes;
    }),
    setUserEngines: safe((id, list) => q.setUserEngines.run(list?.length ? JSON.stringify(list) : null, id)),
    setUserRoot: safe((id, mode, path) => q.setUserRoot.run(mode || null, mode === 'custom' ? path || null : null, id)),
    /** Событие журнала аудита: kind и detail (объект без секретов); request — id запроса или null. */
    addEvent: safe((userId, requestId, kind, detail) => q.addEvent.run(userId, requestId ?? null, kind, detail ? JSON.stringify(detail).slice(0, 2000) : null, now())),
    requestEvents: (id) => safe(() => q.requestEvents.all(id))() ?? [],
    /** События пользователя без запроса (отказы по лимитам), свежие первыми. */
    userEvents: (userId, limit = 20) => safe(() => q.userEvents.all(userId, limit))() ?? [],
    countUserRequests: (userId) => safe(() => q.countUserRequests.get(userId)?.n)() ?? 0,
    userRequests: (userId, limit, offset = 0) => safe(() => q.userRequests.all(userId, limit, offset))() ?? [],
    requestRow: (id) => safe(() => q.requestRow.get(id))() ?? null,
    requestTools: (id) => safe(() => q.requestTools.all(id))() ?? [],
    requestPermissions: (id) => safe(() => q.requestPermissions.all(id))() ?? [],
    /** Все запросы той же сессии ACP, что и запрос requestId, по порядку (если id сессии нет — запросы одной строки sessions). */
    sessionRequestIds: (requestId) =>
      safe(() => {
        const r = q.requestRow.get(requestId);
        if (!r) return [];
        return q.sessionRequestIds.all(r.user_id, r.acp_session_id ?? null, r.acp_session_id ?? null, r.acp_session_id ?? null, r.session_id).map((x) => x.id);
      })() ?? [],
    /** Id запросов сессии пользователя по порядку: по id сессии ACP (acpId), иначе по строке sessions (sessionRowId). */
    requestIdsOfSession: (userId, acpId, sessionRowId = null) =>
      safe(() => q.sessionRequestIds.all(userId, acpId ?? null, acpId ?? null, acpId ?? null, sessionRowId).map((x) => x.id))() ?? [],
    /** Переопределение лимитов пользователя: объект {ключ: число} (0 — без лимита) или пусто/null — общие лимиты. */
    setUserLimits: safe((id, map) => q.setUserLimits.run(map && Object.keys(map).length ? JSON.stringify(map) : null, id)),
    /** Расход пользователя с момента since (ISO): {requests, tokens, cost, first_at}. */
    userUsage: (id, since) => safe(() => q.userUsage.get(id, since))() ?? { requests: 0, tokens: 0, cost: null, first_at: null },
    /** Режимы входа сотрудника по движкам: {движок: 'personal' | 'shared'}; пустая карта — «по настройке движка». */
    setUserAuthModes: safe((id, map) => q.setUserAuthModes.run(map && Object.keys(map).length ? JSON.stringify(map) : null, id)),
    setUserModels: safe((id, map) => q.setUserModels.run(map && Object.keys(map).length ? JSON.stringify(map) : null, id)),
    toolStarted: safe((requestId, t) =>
      requestId && q.insertTool.run(requestId, t.toolCallId, t.tool, t.kind ?? null, cut(t.title, 2000), cut(t.description, 1000), t.status ?? null, now())),
    toolUpdated: safe((requestId, t) =>
      requestId && q.updateTool.run(t.status ?? null, cut(t.output || null, 4000), cut(t.title || null, 2000), cut(t.description || null, 1000), now(), requestId, t.toolCallId)),
    permissionAsked: safe((requestId, toolCallId, title, options) =>
      Number(q.addPermission.run(requestId, toolCallId ?? null, cut(title, 2000), JSON.stringify(options), now()).lastInsertRowid)),
    permissionAnswered: safe((id, chosen, outcome) => id && q.answerPermission.run(chosen ?? null, outcome, now(), id)),
    cleanupHistory: safe((days) => {
      if (!(Number(days) > 0)) return 0;
      const before = new Date(Date.now() - Number(days) * 86400_000).toISOString();
      db.exec('BEGIN');
      try {
        const removed = Number(q.cleanupPermissions.run(before).changes) + Number(q.cleanupTools.run(before).changes) +
          Number(q.cleanupRequests.run(before).changes) + Number(q.cleanupSessions.run(before).changes) + Number(q.cleanupEvents.run(before).changes) +
          Number(q.cleanupScheduleRuns.run(before).changes) + Number(q.cleanupScheduleDrafts.run(before).changes) + Number(q.cleanupFeedback.run(before).changes);
        db.exec('COMMIT');
        return removed;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }),
    // --- расписание ---
    /**
     * Создаёт подписку и возвращает её id. next — ISO следующего запуска.
     * @param {{userId: number, chatId: number, topicId?: number|null, title: string, cron: string, tz: string, prompt: string, engine?: string|null, model?: string|null, next: string|null}} s
     */
    createSchedule: safe((s) =>
      Number(q.insertSchedule.run(s.userId, s.chatId, s.topicId ?? null, s.title, s.cron, s.tz, s.prompt, s.engine ?? null, s.model ?? null, now(), s.next).lastInsertRowid)),
    getSchedule: safe((id) => q.getSchedule.get(id) ?? null),
    listSchedules: (userId) => safe(() => q.listSchedules.all(userId))() ?? [],
    allSchedules: () => safe(() => q.allSchedules.all())() ?? [],
    countSchedules: (userId) => safe(() => q.countSchedules.get(userId).n)() ?? 0,
    scheduleByTopic: safe((userId, topicId) => q.scheduleByTopic.get(userId, topicId) ?? null),
    /** Активные подписки, срок которых наступил (next_run_at <= nowIso), самые давние первыми. */
    dueSchedules: (nowIso, limit = 50) => safe(() => q.dueSchedules.all(nowIso, limit))() ?? [],
    /** Захватывает запуск: сдвигает next_run_at с expected на next. true — захват удался (другой захват того же срока вернёт false). */
    claimSchedule: (id, expected, next) => safe(() => q.claimSchedule.run(next, id, expected).changes === 1)() ?? false,
    /** Меняет поля подписки (только из SCHEDULE_FIELDS). */
    updateSchedule: safe((id, patch) => {
      const keys = Object.keys(patch ?? {}).filter((k) => SCHEDULE_FIELDS.includes(k));
      if (!keys.length) return null;
      return db.prepare(`UPDATE schedules SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => patch[k] ?? null), id);
    }),
    /** Удаляет подписку вместе с историей запусков. */
    /** Рабочая группа или null. */
    getGroup: safe((chatId) => q.getGroup.get(chatId) ?? null),
    listGroups: () => safe(() => q.listGroups.all())() ?? [],
    /** Запись о группе при добавлении бота: новая — pending; отключённая — снова pending; активная остаётся активной. */
    upsertGroup: safe(({ chatId, title = null, addedBy = null, status = 'pending' }) => q.upsertGroup.run(chatId, cut(title, 200), status, addedBy, now(), now())),
    /**
     * Группа стала супергруппой и получила новый id: запись, решение администратора и привязка участников переходят на новый id.
     * Уже подключённая запись под новым id остаётся (её решение новее); возвращает {moved, status} или null, если старой группы нет.
     */
    migrateGroup: safe((oldId, newId, title = null) => {
      db.exec('BEGIN');
      try {
        const old = q.getGroup.get(oldId);
        if (!old || oldId === newId) {
          // второе сообщение о том же переезде (из нового чата) приносит название супергруппы
          if (!old && title && q.getGroup.get(newId)) q.setGroupTitle.run(cut(title, 200), now(), newId);
          db.exec('COMMIT');
          return null;
        }
        q.moveGroupUsers.run(newId, oldId);
        const target = q.getGroup.get(newId);
        if (target && target.status === 'active') {
          q.deleteGroup.run(oldId);
          db.exec('COMMIT');
          return { moved: false, status: 'active' };
        }
        if (target) q.deleteGroup.run(newId);
        q.moveGroupRow.run(newId, title ? cut(title, 200) : null, now(), oldId);
        db.exec('COMMIT');
        return { moved: true, status: old.status };
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }),
    setGroupStatus: safe((chatId, status, approvedBy = null) => q.setGroupStatus.run(status, approvedBy, now(), chatId).changes === 1),
    /** Активные пользователи, получившие доступ через группу. */
    groupUsers: (chatId) => safe(() => q.groupUsers.all(chatId))() ?? [],
    /** Привязка карточки обращения к сообщению в чате разработчиков. */
    setFeedbackMessage: safe((id, chatId, messageId) => q.setFeedbackMessage.run(chatId ?? null, messageId ?? null, id)),
    /** Обращение по сообщению-карточке (ответ разработчика реплаем). */
    feedbackByMessage: safe((chatId, messageId) => q.feedbackByMessage.get(chatId, messageId) ?? null),
    /** Шаблон по id или null. */
    getTemplate: safe((id) => q.getTemplate.get(id) ?? null),
    /** Личные шаблоны пользователя. */
    listTemplates: safe((ownerId) => q.listTemplatesOf.all(ownerId)),
    /** Общие шаблоны (для всех пользователей приложения). */
    listSharedTemplates: safe(() => q.listSharedTemplates.all()),
    /** Все шаблоны: общие, затем личные по владельцам (для администратора). */
    listAllTemplates: safe(() => q.listAllTemplates.all()),
    /** Сколько шаблонов у владельца; null — общих. */
    countTemplates: safe((ownerId) => Number((ownerId === null ? q.countSharedTemplates.get() : q.countTemplatesOf.get(ownerId)).n)),
    /** Создаёт шаблон: ownerId null — общий. Возвращает id. */
    createTemplate: safe(({ ownerId = null, label, text, sourceRequest = null, createdBy }) =>
      Number(q.insertTemplate.run(ownerId, cut(label, 40), cut(text, 2000), sourceRequest, now(), createdBy).lastInsertRowid)),
    renameTemplate: safe((id, label) => q.renameTemplate.run(cut(label, 40), id).changes === 1),
    deleteTemplate: safe((id) => {
      q.deleteScript.run('template', id);
      return q.deleteTemplate.run(id).changes === 1;
    }),
    /** Скрипт владельца (kind: schedule | template) или null. outputs — уже массив. */
    getScript: safe((kind, ownerId) => parseScript(q.getScript.get(kind, ownerId))),
    getScriptById: safe((id) => parseScript(q.getScriptById.get(id))),
    /** Сохраняет скрипт владельца (замена сбрасывает счётчик сбоев). Возвращает id скрипта. */
    saveScript: safe(({ kind, ownerId, runtime, entry, sha256, outputs = [], srcDir = null, pinnedBy }) => {
      q.saveScript.run(kind, ownerId, runtime, entry, sha256, JSON.stringify(outputs), srcDir, now(), pinnedBy);
      return Number(q.getScript.get(kind, ownerId)?.id ?? 0);
    }),
    deleteScript: safe((kind, ownerId) => q.deleteScript.run(kind, ownerId).changes === 1),
    /** Счётчик сбоев скрипта подряд: 0 сбрасывает, иначе ставится указанное число. */
    setScriptFailures: safe((id, n) => q.setScriptFailures.run(n, id)),
    /** id владельцев (подписок или шаблонов), у которых есть скрипт. */
    scriptOwners: (kind) => new Set((safe(() => q.scriptOwners.all(kind))() ?? []).map((r) => Number(r.owner_id))),
    // подписки: прежние имена из 5B остаются тонкой обёрткой над общей таблицей
    getPinnedScript: safe((scheduleId) => parseScript(q.getScript.get('schedule', scheduleId))),
    savePinnedScript: safe((scheduleId, o) => {
      q.saveScript.run('schedule', scheduleId, o.runtime, o.entry, o.sha256, JSON.stringify(o.outputs ?? []), o.srcDir ?? null, now(), o.pinnedBy);
      return Number(q.getScript.get('schedule', scheduleId)?.id ?? 0);
    }),
    deletePinnedScript: safe((scheduleId) => q.deleteScript.run('schedule', scheduleId).changes === 1),
    setPinnedFailures: safe((scheduleId, n) => {
      const row = q.getScript.get('schedule', scheduleId);
      return row ? q.setScriptFailures.run(n, row.id) : null;
    }),
    deleteSchedule: safe((id) => {
      q.deleteScript.run('schedule', id);
      q.deleteScheduleRuns.run(id);
      return q.deleteSchedule.run(id).changes === 1;
    }),
    addScheduleRun: safe((scheduleId, dueAt, status = 'ok', reason = null) => Number(q.insertScheduleRun.run(scheduleId, dueAt, now(), status, reason).lastInsertRowid)),
    finishScheduleRun: safe((id, { status, reason = null, requestId = null }) => id && q.finishScheduleRun.run(now(), status, reason, requestId, id)),
    scheduleRuns: (scheduleId, limit = 10) => safe(() => q.scheduleRuns.all(scheduleId, limit))() ?? [],
    /** Сколько запусков (ok и error) началось с момента since (ISO): защита от ошибки в cron. */
    scheduleRunsSince: (since) => safe(() => q.scheduleRunsSince.get(since).n)() ?? 0,
    saveScheduleDraft: safe((d) =>
      q.insertScheduleDraft.run(d.id, d.userId, d.chatId, d.topicId ?? null, d.title, d.cron, d.tz, d.prompt, d.editOf ?? null, now())),
    getScheduleDraft: safe((id) => q.getScheduleDraft.get(id) ?? null),
    deleteScheduleDraft: safe((id) => q.deleteScheduleDraft.run(id)),
    // --- профиль ---
    /** Профиль пользователя {user_id, email, tz, updated_at, updated_by} или null, если его ещё нет. */
    getProfile: safe((userId) => q.getProfile.get(userId) ?? null),
    /**
     * Меняет поля профиля (только из PROFILE_FIELDS; null или пустая строка очищают поле). byId — кто изменил.
     * Возвращает профиль после изменения.
     */
    setProfile: safe((userId, patch, byId = userId) => {
      const keys = Object.keys(patch ?? {}).filter((k) => PROFILE_FIELDS.includes(k));
      q.insertProfile.run(userId, now());
      if (keys.length) {
        db.prepare(`UPDATE profiles SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ?, updated_by = ? WHERE user_id = ?`).run(
          ...keys.map((k) => (patch[k] === '' ? null : (patch[k] ?? null))), now(), byId ?? null, userId);
      }
      return q.getProfile.get(userId) ?? null;
    }),
    /** Из userIds — те, у кого поле профиля не задано (по умолчанию все пользователи с профилем без значения). */
    profilesMissing: (field, userIds) => {
      if (!PROFILE_FIELDS.includes(field)) return [];
      const have = new Set(db.prepare(`SELECT user_id FROM profiles WHERE ${field} IS NOT NULL AND ${field} != ''`).all().map((r) => r.user_id));
      return (userIds ?? []).filter((id) => !have.has(id));
    },
    // --- оценки и обращения ---
    /** Ставит оценку ответа (1 / -1); повторная оценка того же ответа меняет запись и сбрасывает комментарий. Возвращает {id, changed}. */
    setRating: safe((userId, requestId, rating) => {
      const old = q.getRating.get(userId, requestId);
      if (old) {
        q.updateRating.run(rating, now(), old.id);
        return { id: Number(old.id), changed: old.rating !== rating };
      }
      return { id: Number(q.insertFeedback.run(userId, requestId, rating, null, 'rating', now()).lastInsertRowid), changed: true };
    }),
    /** Обращение к человеку (/support). */
    addEscalation: safe((userId, requestId, comment) => Number(q.insertFeedback.run(userId, requestId ?? null, null, cut(comment, 2000), 'escalation', now()).lastInsertRowid)),
    setFeedbackComment: safe((id, comment) => q.setFeedbackComment.run(cut(comment, 2000), id)),
    getFeedback: safe((id) => q.getFeedback.get(id) ?? null),
    /** Оценка пользователя на ответ (запись kind = rating) или null. */
    ratingOf: safe((userId, requestId) => q.getRating.get(userId, requestId) ?? null),
    /** Число 👍 и 👎 пользователя с момента since (ISO). */
    feedbackCounts: (userId, since) => safe(() => q.feedbackCounts.get(userId, since))() ?? { up: 0, down: 0 },
    /** Время последнего обращения пользователя (ISO) или null. */
    lastEscalationAt: (userId) => safe(() => q.lastEscalation.get(userId)?.created_at ?? null)() ?? null,
    // --- темы ---
    getTopic: safe((userId, threadId) => q.getTopic.get(userId, threadId) ?? null),
    /**
     * Создаёт тему, если её нет, и обновляет переданные поля (name, named, project, engine, acpSessionId); остальные не трогает.
     * @param {number} userId @param {number} threadId @param {TopicPatch} [patch]
     */
    saveTopic: safe((userId, threadId, patch = {}) => {
      const { name, named, project, engine, acpSessionId, hidden } = patch;
      const t = now(); // updated_at — последняя активность темы (порядок в списке тем проекта)
      q.insertTopic.run(userId, threadId, t, t);
      const flag = (v) => (v == null ? null : Number(Boolean(v)));
      q.updateTopic.run(name ?? null, flag(named), project ?? null, engine ?? null, acpSessionId ?? null, flag(hidden), t, userId, threadId);
      return q.getTopic.get(userId, threadId);
    }),
    /** Темы пользователя в проекте (кроме убранных из списка), свежие первыми; total — сколько всего. */
    listTopics: (userId, project, limit = 10, offset = 0) =>
      safe(() => ({ items: q.listTopics.all(userId, project, limit, offset), total: q.countTopics.get(userId, project).n }))() ?? { items: [], total: 0 },
    /** Забывает тему (удалённую в Telegram). */
    deleteTopic: safe((userId, threadId) => q.deleteTopic.run(userId, threadId)),
    // --- аккаунты Git ---
    getGitAccount: safe((userId, host) => q.getGitAccount.get(userId, host) ?? null),
    listGitAccounts: (userId) => safe(() => q.listGitAccounts.all(userId))() ?? [],
    /** Аккаунты всех пользователей (для напоминаний об истекающих токенах). */
    allGitAccounts: () => safe(() => q.allGitAccounts.all())() ?? [],
    /**
     * Сохраняет аккаунт сервиса: {host, login, name, email, token, expiresAt, refreshToken, accessUntil}.
     * refreshToken и accessUntil — только у входа по коду с обновляемым токеном. Возвращает true, если записано.
     */
    saveGitAccount: (userId, a) =>
      safe(() => q.saveGitAccount.run(userId, a.host, a.login ?? null, a.name ?? null, a.email ?? null, a.token, a.expiresAt ?? null, now(), a.refreshToken ?? null, a.accessUntil ?? null).changes === 1)() ?? false,
    /** Записывает обновлённую пару токенов аккаунта. */
    setGitTokens: safe((userId, host, { token, refreshToken, accessUntil }) => q.setGitTokens.run(token, refreshToken ?? null, accessUntil ?? null, userId, host)),
    deleteGitAccount: safe((userId, host) => q.deleteGitAccount.run(userId, host)),
    /** Удаляет аккаунты всех пользователей на сервисе (сервис убран администратором). Возвращает число удалённых. */
    deleteGitAccountsByHost: (host) => safe(() => Number(q.deleteGitAccountsByHost.run(host).changes))() ?? 0,
    // --- личные ключи API сотрудников (значения наружу не выводятся: их получает только процесс агента сотрудника) ---
    /** Личные ключи сотрудника в движке: {ИМЯ_ПЕРЕМЕННОЙ: значение}. */
    getEngineKeys: (userId, engine) => Object.fromEntries((safe(() => q.listEngineKeys.all(userId, engine))() ?? []).map((r) => [r.name, r.value])),
    saveEngineKey: safe((userId, engine, name, value) => q.saveEngineKey.run(userId, engine, name, value, now()).changes === 1),
    deleteEngineKeys: safe((userId, engine) => q.deleteEngineKeys.run(userId, engine)),
    close: () => db.close(),
  });
}
