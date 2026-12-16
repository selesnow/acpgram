// Закрепление скрипта на настоящей базе и файловой системе: служебный ход подменён, процессов и Telegram нет.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const home = mkdtempSync(join(tmpdir(), 'acp-pinwire-'));
process.env.ACPGRAM_HOME = home;
process.env.ALLOWED_USER_ID = '910';
process.env.SCHEDULE_USERS = 'all';
delete process.env.AGENT_SANDBOX;
delete process.env.PROJECTS_ROOT;
delete process.env.APP_PROJECT;

const { db } = await import('../src/ctx.mjs');
const { DATA_DIR } = await import('../src/app.mjs');
const wire = await import('../src/pinnedWire.mjs');
const { pinnedDir } = await import('../src/schedulePin.mjs');

after(() => {
  db.close?.();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const schedule = () => {
  const id = db.createSchedule({ userId: 910, chatId: 910, topicId: null, title: 'Отчёт', cron: '0 9 * * *', tz: 'UTC', prompt: 'p', engine: 'x', next: new Date().toISOString() });
  return db.getSchedule(id);
};

test('закрепление выключено, пока не задан SCHEDULE_PIN=1', async () => {
  delete process.env.SCHEDULE_PIN;
  assert.equal(wire.pinEnabled(910), false);
  const r = await wire.pinSchedule(schedule(), { st: { busy: false, agent: {} }, by: 910, runTurn: async () => assert.fail('ход не нужен'), reserveSlot: () => {} });
  assert.deepEqual(r, { ok: false, error: 'off' });
});

test('служебный ход пишет скрипт и манифест: копия и запись в базе созданы, открепление всё убирает', async () => {
  process.env.SCHEDULE_PIN = '1';
  assert.equal(wire.pinEnabled(910), true);
  const s = schedule();
  const dir = wire.pinSourceDir(910, s.id);
  let prompt = '';
  const runTurn = async (_st, text, opts) => {
    prompt = text;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'run.mjs'), 'console.log("итог")');
    writeFileSync(join(dir, 'pin.json'), JSON.stringify({ runtime: 'node', entry: 'run.mjs', outputs: ['out.csv'] }));
    opts.scheduled.onDone({ stopReason: 'end_turn' });
  };
  const r = await wire.pinSchedule(s, { st: { busy: false, agent: {} }, by: 910, runTurn, reserveSlot: () => {} });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(prompt.includes(dir) && prompt.includes('pin.json'));
  const pin = db.getPinnedScript(s.id);
  assert.deepEqual([pin.runtime, pin.entry, pin.outputs, pin.src_dir, pin.pinned_by], ['node', 'run.mjs', ['out.csv'], dir, 910]);
  assert.ok(existsSync(join(pinnedDir(DATA_DIR, pin.id), 'run.mjs')), 'копия в данных бота');
  assert.deepEqual(wire.pinnedSchedulerDeps.verifyPin(pin), { ok: true });

  // агент подменил скрипт в своей папке: запускается только копия, её хеш прежний
  writeFileSync(join(dir, 'run.mjs'), 'process.exit(9)');
  assert.deepEqual(wire.pinnedSchedulerDeps.verifyPin(pin), { ok: true });

  assert.equal(wire.unpinSchedule(s.id, { userId: 910 }), true);
  assert.equal(db.getPinnedScript(s.id), null);
  assert.equal(existsSync(pinnedDir(DATA_DIR, pin.id)), false);
});

test('ход не закончен, манифеста нет, тема занята, нет места — подписка остаётся обычной', async () => {
  process.env.SCHEDULE_PIN = '1';
  const s = schedule();
  const dir = wire.pinSourceDir(910, s.id);
  const base = { st: { busy: false, agent: {} }, by: 910, reserveSlot: () => {} };
  assert.equal((await wire.pinSchedule(s, { ...base, runTurn: async (_st, _t, o) => o.scheduled.onDone({ error: 'x' }) })).error, 'turn');
  assert.equal((await wire.pinSchedule(s, { ...base, runTurn: async (_st, _t, o) => o.scheduled.onDone({ stopReason: 'end_turn' }) })).error, 'noManifest');
  assert.equal((await wire.pinSchedule(s, { ...base, st: { busy: true }, runTurn: async () => assert.fail('занято') })).error, 'busy');
  const full = await wire.pinSchedule(s, { ...base, st: { busy: false, agent: null }, runTurn: async () => assert.fail('нет места'), reserveSlot: () => { throw Object.assign(new Error('x'), { code: 'LIMIT' }); } });
  assert.equal(full.error, 'limit');
  assert.equal(db.getPinnedScript(s.id), null);
  assert.ok(dir.includes(String(s.id)));
});

test('сбои скрипта: первый только считается, второй подряд открепляет', () => {
  const s = schedule();
  db.savePinnedScript(s.id, { runtime: 'node', entry: 'run.mjs', sha256: 'x', pinnedBy: 910 });
  assert.deepEqual(wire.pinnedSchedulerDeps.notePinFailure(s, db.getPinnedScript(s.id), 'e1'), { unpinned: false });
  assert.equal(db.getPinnedScript(s.id).failures, 1);
  wire.pinnedSchedulerDeps.notePinSuccess(s, db.getPinnedScript(s.id));
  assert.equal(db.getPinnedScript(s.id).failures, 0, 'успех сбрасывает счётчик');
  wire.pinnedSchedulerDeps.notePinFailure(s, db.getPinnedScript(s.id), 'e1');
  assert.deepEqual(wire.pinnedSchedulerDeps.notePinFailure(s, db.getPinnedScript(s.id), 'e2'), { unpinned: true });
  assert.equal(db.getPinnedScript(s.id), null);
});
