// Скрипты шаблонов-кнопок (этап 5E): шаблон можно превратить в скрипт, который выполняется без модели. Настоящие база и файлы,
// служебный ход и Telegram подменены; сам скрипт запускается по-настоящему (node).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'acp-tplscript-'));
process.env.ACPGRAM_HOME = home;
process.env.ALLOWED_USER_ID = '910';
process.env.TELEGRAM_BOT_TOKEN = 'test';
process.env.SCHEDULE_USERS = 'all';
process.env.SCHEDULE_PIN = '1';
delete process.env.AGENT_SANDBOX;
delete process.env.PROJECTS_ROOT;
delete process.env.APP_PROJECT;

const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  calls.push({ method, body: init?.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '[file]'])) : JSON.parse(init?.body ?? '{}') });
  return { json: async () => ({ ok: true, result: { message_id: 1 } }) };
};

const { db } = await import('../src/ctx.mjs');
const { DATA_DIR } = await import('../src/app.mjs');
const wire = await import('../src/pinnedWire.mjs');
const { pinnedDir } = await import('../src/schedulePin.mjs');
const { getState } = await import('../src/state.mjs');

after(() => {
  globalThis.fetch = realFetch;
  db.close?.();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const template = (text = 'Выгрузи продажи за вчера', ownerId = 910) => db.getTemplate(db.createTemplate({ ownerId, label: 'Продажи', text, createdBy: ownerId ?? 910 }));
const schedule = () => db.getSchedule(db.createSchedule({ userId: 910, chatId: 910, topicId: null, title: 'Отчёт', cron: '0 9 * * *', tz: 'UTC', prompt: 'p', engine: 'x', next: new Date().toISOString() }));
const writeScript = (dir, body = 'console.log("итог шаблона")', outputs = []) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'run.mjs'), body);
  writeFileSync(join(dir, 'pin.json'), JSON.stringify({ runtime: 'node', entry: 'run.mjs', outputs }));
};
const base = { st: { busy: false, agent: {} }, by: 910, reserveSlot: () => {} };

test('служебный ход получает текст запроса, копия лежит под id скрипта; скрипты подписки и шаблона с одним номером не пересекаются', async () => {
  const tpl = template();
  const sched = schedule();
  const dir = wire.pinSourceDir(910, tpl.id, 'template');
  assert.notEqual(dir, wire.pinSourceDir(910, tpl.id, 'schedule'));
  let prompt = '';
  const r = await wire.pinTemplate(tpl, { ...base, runTurn: async (_st, text, o) => { prompt = text; writeScript(dir); o.scheduled.onDone({ stopReason: 'end_turn' }); } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(prompt.includes('Выгрузи продажи за вчера') && prompt.includes(dir) && prompt.includes('template'));
  const pin = db.getScript('template', tpl.id);
  assert.deepEqual([pin.owner_kind, pin.runtime, pin.src_dir, pin.id], ['template', 'node', dir, r.id]);
  assert.ok(existsSync(join(pinnedDir(DATA_DIR, pin.id), 'run.mjs')));
  assert.equal(db.getPinnedScript(sched.id), null, 'подписка с тем же номером не затронута');

  const sdir = wire.pinSourceDir(910, sched.id);
  const rs = await wire.pinSchedule(sched, { ...base, runTurn: async (_st, _t, o) => { writeScript(sdir); o.scheduled.onDone({ stopReason: 'end_turn' }); } });
  assert.equal(rs.ok, true);
  assert.notEqual(rs.id, r.id);
  wire.unpinSchedule(sched.id);
  assert.ok(existsSync(pinnedDir(DATA_DIR, r.id)), 'копия шаблона на месте после открепления подписки');
  assert.equal(wire.unpinTemplate(tpl.id), true);
  assert.equal(existsSync(pinnedDir(DATA_DIR, r.id)), false);
  assert.equal(wire.unpinTemplate(tpl.id), false);
});

test('общий и чужой шаблон закрепить нельзя; повторное закрепление заменяет скрипт (тот же id, сбои сброшены)', async () => {
  const shared = template('x', null);
  const foreign = template('y', 5);
  const never = { ...base, runTurn: async () => assert.fail('служебный ход не нужен') };
  assert.equal((await wire.pinTemplate(shared, never)).error, 'owner');
  assert.equal((await wire.pinTemplate(foreign, never)).error, 'owner');

  const tpl = template('Ещё запрос');
  const dir = wire.pinSourceDir(910, tpl.id, 'template');
  const turn = async (_st, _t, o) => { writeScript(dir); o.scheduled.onDone({ stopReason: 'end_turn' }); };
  const first = await wire.pinTemplate(tpl, { ...base, runTurn: turn });
  db.setScriptFailures(first.id, 1);
  const second = await wire.pinTemplate(tpl, { ...base, runTurn: turn });
  assert.equal(second.id, first.id);
  assert.equal(db.getScriptById(first.id).failures, 0);
  wire.unpinTemplate(tpl.id);
});

test('шаблон без скрипта — запрос делает агент; при сбое установки запись без копии не остаётся', async () => {
  const tpl = template('Без скрипта');
  assert.deepEqual(await wire.runTemplateScript(tpl, base.st), { done: false, error: null });
  const dir = wire.pinSourceDir(910, tpl.id, 'template');
  const r = await wire.pinTemplate(tpl, { ...base, runTurn: async (_st, _t, o) => { writeScript(dir); writeFileSync(join(dir, 'huge.bin'), Buffer.alloc(1024 * 1024 + 1)); o.scheduled.onDone({ stopReason: 'end_turn' }); } });
  assert.equal(r.error, 'copyBig');
  assert.equal(db.getScript('template', tpl.id), null);
});

test('запуск без модели: вывод и файл результата; сбой — запрос агенту с ошибкой; два сбоя — скрипт убран; проверка скрипта; подмена копии', async () => {
  const st = getState(910, 910, null);
  const tpl = template('Запуск скрипта');
  const dir = wire.pinSourceDir(910, tpl.id, 'template');
  const install = (body, outputs) => wire.pinTemplate(tpl, { ...base, runTurn: async (_st, _t, o) => { writeScript(dir, body, outputs); o.scheduled.onDone({ stopReason: 'end_turn' }); } });

  await install('import { writeFileSync } from "node:fs"; writeFileSync("out.csv", "a,b"); console.log("итог", process.env.ACPGRAM_USER_ID);', ['out.csv']);
  const from = calls.length;
  const ok = await wire.runTemplateScript(tpl, st);
  assert.deepEqual([ok.done, ok.status], [true, 'ok']);
  assert.ok(Number.isInteger(ok.requestId));
  assert.ok(calls.slice(from).some((c) => c.method === 'sendMessage' && /итог 910/.test(String(c.body.text))), 'вывод скрипта показан');
  assert.ok(calls.slice(from).some((c) => c.method === 'sendDocument'), 'файл результата отправлен');

  await install('process.exit(3)', []);
  let r = await wire.runTemplateScript(tpl, st);
  assert.equal(r.done, false);
  assert.match(r.error, /exit 3/);
  assert.equal(db.getScript('template', tpl.id).failures, 1);
  r = await wire.runTemplateScript(tpl, st);
  assert.equal(r.done, false);
  assert.equal(db.getScript('template', tpl.id), null, 'второй сбой подряд — скрипт убран');
  assert.ok(db.getTemplate(tpl.id), 'шаблон остался обычным запросом');

  await install('process.exit(4)', []);
  const before = calls.length;
  r = await wire.runTemplateScript(tpl, st, { scriptOnly: true });
  assert.deepEqual([r.done, r.status], [true, 'error']);
  assert.ok(calls.slice(before).some((c) => c.method === 'sendMessage'), 'проверка скрипта сообщает об ошибке');

  await install('console.log("ок")', []);
  const pin = db.getScript('template', tpl.id);
  writeFileSync(join(pinnedDir(DATA_DIR, pin.id), 'run.mjs'), 'console.log("подмена")');
  r = await wire.runTemplateScript(tpl, st);
  assert.equal(r.done, false);
  assert.match(r.error, /hash/);
  assert.equal(db.getScript('template', tpl.id), null, 'подмена — скрипт сразу убран');
  assert.equal(existsSync(pinnedDir(DATA_DIR, pin.id)), false);
});

test('неудачное повторное закрепление не ломает действующий скрипт: запись и копия прежние, подменой это не считается', async () => {
  const { verifyPin } = await import('../src/schedulePin.mjs');
  const tpl = template('Повторное закрепление');
  const dir = wire.pinSourceDir(910, tpl.id, 'template');
  const ok = await wire.pinTemplate(tpl, { ...base, runTurn: async (_st, _t, o) => { writeScript(dir); o.scheduled.onDone({ stopReason: 'end_turn' }); } });
  assert.equal(ok.ok, true);
  const before = db.getScript('template', tpl.id);
  // второе закрепление: агент положил слишком большую папку — копирование не удаётся
  const bad = await wire.pinTemplate(tpl, { ...base, runTurn: async (_st, _t, o) => { writeScript(dir, 'console.log("новый")'); writeFileSync(join(dir, 'huge.bin'), Buffer.alloc(1024 * 1024 + 1)); o.scheduled.onDone({ stopReason: 'end_turn' }); } });
  assert.equal(bad.ok, false);
  const after = db.getScript('template', tpl.id);
  assert.equal(after.id, before.id);
  assert.equal(after.sha256, before.sha256, 'хеш не превратился в pending');
  assert.deepEqual(verifyPin(after, pinnedDir(DATA_DIR, after.id)), { ok: true }, 'старая копия на месте и проходит проверку');
  assert.equal(existsSync(`${pinnedDir(DATA_DIR, after.id)}.new`), false);
  rmSync(join(dir, 'huge.bin'), { force: true });
  wire.unpinTemplate(tpl.id);
});
