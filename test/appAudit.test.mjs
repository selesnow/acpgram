import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'acpgram-audit-'));
process.env.ACPGRAM_HOME = home;
process.env.TELEGRAM_BOT_TOKEN ??= 'test';
process.env.ALLOWED_USER_ID ??= '1';
const { db } = await import('../src/ctx.mjs');
const { audit, AUDIT_KINDS } = await import('../src/appAudit.mjs');
const { auditListView, auditRequestView, auditMarkdown, eventLine } = await import('../src/auditUi.mjs');
after(() => {
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const APP = 41;
const DEV = 42;
db.upsertUser({ user_id: APP, username: 'ivan', first_name: 'Иван', level: 'app', added_by: 1 });
db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'normal', added_by: 1 });

function makeRequest(userId, text, answer) {
  const session = db.startSession(`s-${userId}-${text}`, userId, userId, 'default', home, 'claude');
  const id = db.startRequest(session, text);
  db.toolStarted(id, { toolCallId: 't1', tool: 'bash', kind: 'execute', title: 'Rscript run.R', description: 'запуск отчёта', status: 'in_progress' });
  db.toolUpdated(id, { toolCallId: 't1', status: 'completed', output: 'готово' });
  db.permissionAsked(id, 't1', 'Rscript run.R', []);
  db.finishRequest(id, { stopReason: 'end_turn', answer, usage: { total: 500, cost: 0.25 } });
  return id;
}

test('audit: события пишутся только для пользователей приложения, виды известны', () => {
  const id = makeRequest(APP, 'сделай отчёт', 'вот отчёт');
  audit(APP, 'file_sent', { file: 'report.xlsx', size: 10 }, id);
  audit(APP, 'secret_masked', { names: ['API_KEY'] }, id);
  audit(APP, 'budget_denied', { key: 'requestsPerHour', used: 3, limit: 3 });
  audit(DEV, 'file_sent', { file: 'x' }, makeRequest(DEV, 'dev', 'ok'));
  assert.deepEqual(db.requestEvents(id).map((e) => e.kind), ['file_sent', 'secret_masked']);
  assert.equal(db.userEvents(APP).length, 1);
  assert.equal(db.userEvents(APP)[0].kind, 'budget_denied');
  assert.equal(db.userEvents(DEV).length, 0);
  assert.equal(AUDIT_KINDS.length, 25);
  const raw = JSON.stringify(db.requestEvents(id));
  assert.equal(raw.includes('sk-'), false);
});

test('журнал: список запросов, страницы, карточка запроса со шагами и событиями', () => {
  for (let i = 0; i < 9; i++) makeRequest(APP, `запрос ${i}`, `ответ ${i}`);
  assert.equal(db.countUserRequests(APP), 10);
  const rows = db.userRequests(APP, 8, 0);
  assert.equal(rows.length, 8);
  assert.ok(rows[0].id > rows[1].id, 'свежие первыми');
  const list = auditListView({ userId: APP, name: '@ivan', rows, total: 10, page: 0, events: db.userEvents(APP, 5), lang: 'ru' });
  assert.match(list.text, /Запросов: 10/);
  assert.match(list.text, /Отказ по лимиту/);
  const data = list.markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(data.includes(`adm:jr:${rows[0].id}`));
  assert.ok(data.includes(`adm:jl:${APP}:1`), 'следующая страница');
  assert.ok(data.includes(`adm:u:${APP}`));
  const first = db.userRequests(APP, 20, 0).at(-1);
  const card = auditRequestView({ req: db.requestRow(first.id), tools: db.requestTools(first.id), perms: db.requestPermissions(first.id), events: db.requestEvents(first.id), name: '@ivan', lang: 'ru' });
  assert.match(card.text, /\d\d:\d\d UTC/, 'время карточки подписано поясом');
  assert.match(card.text, /сделай отчёт/);
  assert.match(card.text, /запуск отчёта/);
  assert.match(card.text, /Файл отправлен/);
  assert.match(card.text, /Секрет скрыт/);
  assert.ok(card.markup.inline_keyboard.flat().some((b) => b.callback_data === `adm:jx:${first.id}:s`));
});

test('выгрузка Markdown: запрос и вся сессия, вывод шагов; события читаются', () => {
  const id = makeRequest(APP, 'второй', 'ответ');
  const req = db.requestRow(id);
  const md = auditMarkdown({ name: '@ivan', userId: APP, items: [{ req, tools: db.requestTools(id), perms: db.requestPermissions(id), events: [] }], lang: 'ru' });
  assert.match(md, /^# Журнал @ivan/);
  assert.match(md, /### Запрос\n\nвторой/);
  assert.match(md, /готово/);
  assert.deepEqual(db.sessionRequestIds(id), [id]);
  assert.match(eventLine({ kind: 'file_blocked', detail: JSON.stringify({ file: 'a.csv', reason: 'secret', names: ['K'] }) }, 'ru'), /Файл не отправлен — file=a\.csv reason=secret names=K/);
});

test('чистка истории удаляет старые события журнала, свежие остаются', async () => {
  const { openDb } = await import('../src/db.mjs');
  const { DatabaseSync } = await import('node:sqlite');
  const path = join(home, 'cleanup.db');
  const d = openDb(path);
  d.addEvent(5, null, 'budget_denied', { key: 'requestsPerDay' });
  const raw = new DatabaseSync(path);
  raw.prepare('UPDATE app_events SET at = ?').run(new Date(Date.now() - 10 * 86400_000).toISOString());
  raw.close();
  d.addEvent(5, null, 'turn_timeout', {});
  assert.equal(d.userEvents(5).length, 2);
  d.cleanupHistory(5);
  assert.deepEqual(d.userEvents(5).map((e) => e.kind), ['turn_timeout']);
  d.close();
});

test('каждый вид события — в AUDIT_KINDS и с подписью журнала на трёх языках; код пишет только известные виды', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { AUDIT_KINDS } = await import('../src/appAudit.mjs');
  const { t: tr } = await import('../src/i18n.mjs');
  for (const kind of AUDIT_KINDS) {
    for (const lang of ['en', 'ru', 'uk']) assert.notEqual(tr(`audit.kind.${kind}`, lang), `audit.kind.${kind}`, `${kind}/${lang}`);
  }
  // audit(userId, 'вид', …) во всех файлах src: вид обязан быть известен журналу
  const used = new Set();
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (p.endsWith('.mjs')) for (const m of readFileSync(p, 'utf8').matchAll(/\baudit\([^,()]+(?:\([^()]*\))?[^,()]*,\s*'([a-z_]+)'/g)) used.add(m[1]);
    }
  };
  const { fileURLToPath } = await import('node:url');
  walk(fileURLToPath(new URL('../src', import.meta.url)));
  assert.ok(used.size > 5);
  for (const kind of used) assert.ok(AUDIT_KINDS.includes(kind), `неизвестный вид события: ${kind}`);
});
