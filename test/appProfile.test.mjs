// Профиль (этап 4.2): проверка email и пояса, /profile, ввод email с удалением сообщения, домены, пояс и перевод подписок,
// ACPGRAM_EMAIL / ACPGRAM_TZ в окружении агента, emailRequired (запрос ждёт email), карточка /users, обратная совместимость.
import { release } from '../src/dialogTurn.mjs';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { checkEmail, checkTimezone, normalizeDomain } from '../src/profile.mjs';
import { validateAppConfig } from '../src/app/config.mjs';

test('checkEmail: форма, длина, регистр и домены', () => {
  assert.deepEqual(checkEmail('  Anna.K@Company.COM '), { ok: true, email: 'anna.k@company.com' });
  for (const bad of ['', 'anna', 'anna@', '@company.com', 'a b@company.com', 'anna@company', 'anna@@company.com', `${'x'.repeat(250)}@company.com`, `${'x'.repeat(65)}@company.com`]) {
    assert.equal(checkEmail(bad).ok, false, bad);
  }
  assert.equal(checkEmail('a@b.co', { domains: ['company.com'] }).key, 'profile.err.emailDomain');
  assert.equal(checkEmail('a@company.com', { domains: ['company.com'] }).ok, true);
  assert.equal(checkEmail('a@sub.company.com', { domains: ['company.com'] }).ok, false, 'поддомен — отдельный домен');
  assert.equal(checkEmail(null).key, 'profile.err.email');
});

test('checkTimezone и normalizeDomain', () => {
  assert.deepEqual(checkTimezone(' Europe/Kyiv '), { ok: true, tz: 'Europe/Kyiv' });
  assert.equal(checkTimezone('Mars/Base').ok, false);
  assert.equal(checkTimezone('').key, 'profile.err.tz');
  assert.equal(normalizeDomain('@Company.com'), 'company.com');
  assert.equal(normalizeDomain('company'), null);
  assert.equal(normalizeDomain('a b.com'), null);
});

test('app.json: раздел profile проверяется и нормализуется', () => {
  const base = { name: 'x', engines: { mode: 'fixed', allowed: { claude: {} } } };
  const ok = validateAppConfig({ ...base, profile: { emailRequired: true, emailDomains: ['@Company.com', 'company.com', 'other.org'] } }, { engineIds: ['claude'], projectDir: tmpdir() });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.config.profile, { emailRequired: true, emailDomains: ['company.com', 'other.org'] });
  assert.deepEqual(validateAppConfig(base, { engineIds: ['claude'], projectDir: tmpdir() }).config.profile, { emailRequired: false, emailDomains: [] });
  const bad = validateAppConfig({ ...base, profile: { emailRequired: 'yes', emailDomains: ['nodot'] } }, { engineIds: ['claude'], projectDir: tmpdir() });
  assert.deepEqual(bad.errors.map((e) => `${e.field}:${e.code}`), ['profile.emailRequired:notBoolean', 'profile.emailDomains:badDomain']);
  assert.equal(validateAppConfig({ ...base, profile: 5 }, { engineIds: ['claude'], projectDir: tmpdir() }).errors[0].code, 'notObject');
});

// ---------- сквозная проверка ----------

const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'acpgram-profile-')));
const appDir = join(home, 'app');
mkdirSync(join(appDir, '.acpgram'), { recursive: true });
mkdirSync(join(home, 'root'), { recursive: true });
const ADMIN = 97100;
const APP = 97101;
const DEV = 97102;
const writeApp = (extra = {}) =>
  writeFileSync(join(appDir, '.acpgram', 'app.json'), JSON.stringify({ name: 'P', engines: { mode: 'fixed', default: 'claude', allowed: { claude: {} } }, writable: ['work/'], schedule: { enabled: true, timezone: 'UTC' }, ...extra }));
writeApp({ profile: { emailDomains: ['company.com'] } });
process.env.ACPGRAM_HOME = home;
process.env.PROJECTS_ROOT = join(home, 'root');
process.env.ALLOWED_USER_ID = String(ADMIN);
process.env.TELEGRAM_BOT_TOKEN = 'test';
delete process.env.USER_WORKSPACES;
delete process.env.AGENT_SANDBOX;
delete process.env.SCHEDULE_USERS;

const calls = [];
const realFetch = globalThis.fetch;
let messageId = 100;
globalThis.fetch = async (url, init) => {
  const method = String(url).split('/').pop().split('?')[0];
  const body = init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : '[file]'])) : JSON.parse(init.body);
  calls.push({ method, body });
  return { json: async () => ({ ok: true, result: /^send/.test(method) ? { message_id: messageId++ } : {} }) };
};

const { db } = await import('../src/ctx.mjs');
const cfg = await import('../src/app/config.mjs');
const { getEngine } = await import('../src/engines.mjs');
const { getState, userIdentityEnv } = await import('../src/state.mjs');
const ui = await import('../src/profileUi.mjs');
const gate = await import('../src/profileGate.mjs');
const { runTurn } = await import('../src/turn.mjs');
const { scheduleAccess } = await import('../src/scheduleAccess.mjs');
const { COMMANDS } = await import('../src/botRouting.mjs');
const { appCommandAllowed, appCaps } = await import('../src/app/policy.mjs');
const { createScheduler } = await import('../src/scheduler.mjs');
const { onAdminCallback } = await import('../src/admin.mjs');

db.upsertUser({ user_id: APP, username: 'app', first_name: 'App', level: 'app', added_by: ADMIN });
db.upsertUser({ user_id: DEV, username: 'dev', first_name: 'Dev', level: 'normal', added_by: ADMIN });
for (const id of [APP, DEV, ADMIN]) db.setSetting(`lang:${id}`, 'en');
db.setSetting('catalog:claude', JSON.stringify({ models: [{ id: 'm', name: 'M' }], efforts: [], defaultModel: 'm', defaultEffort: null, at: new Date().toISOString(), version: null, envSig: null }));
cfg.initApp(appDir, { engineIds: ['claude'] });

after(() => {
  cfg.initApp('', { engineIds: [] });
  globalThis.fetch = realFetch;
  db.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const sent = (from) => calls.slice(from).filter((c) => /^send/.test(c.method)).map((c) => String(c.body.text ?? ''));
const cb = (userId, data) => ({ id: 'cb1', data, from: { id: userId }, message: { chat: { id: userId }, message_id: 55 } });
const edits = (from) => calls.slice(from).filter((c) => c.method === 'editMessageText');
/** Поддельный агент. restart — после закрытия (смена профиля перезапускает агента) на его место встаёт такой же. */
const stub = (st, seen, restart = false) => {
  release(st);
  st.agent = {
    engine: getEngine('claude'), cwd: cfg.appRoot(), sessionId: 's', mode: 'default', caps: {}, applied: {}, promptCount: 0, closed: false,
    request: () => Promise.resolve({}), cancel() {}, close() { if (restart) queueMicrotask(() => stub(st, seen, true)); }, onPermission: () => ({ outcome: 'cancelled' }),
    async prompt(blocks) {
      seen.push(blocks.map((b) => b.text ?? '').join('\n'));
      st.onUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ок' } });
      return { stopReason: 'end_turn', usage: {} };
    },
  };
  st.agent.dbSessionId = db.startSession('s', st.userId, st.chatId, 'default', cfg.appRoot(), 'claude');
  st.engine = 'claude';
  st.project = cfg.appRoot();
};

test('/profile: экран с email, поясом и языком; команда в меню всех и в белом списке приложения', async () => {
  assert.ok(COMMANDS.some((c) => c.name === 'profile' && c.menu && c.button));
  assert.equal(appCommandAllowed('profile', appCaps(cfg.appConfig(), ['claude'])), true);
  const st = getState(APP, APP, null);
  const from = calls.length;
  await ui.handleProfile(st);
  const text = sent(from).join('\n');
  assert.match(text, /Email: not set/);
  assert.match(text, /Time zone: UTC \(default\)/, 'пояс приложения — по умолчанию');
  assert.match(text, /Language: English/);
  assert.equal(JSON.stringify(calls.at(-1).body.reply_markup).includes('pf:emx'), false, 'удалять нечего');
});

test('email: неверный адрес и чужой домен отклоняются, верный сохраняется, сообщение с адресом удаляется', async () => {
  const st = getState(APP, APP, null);
  await ui.onProfileCallback(st, cb(APP, 'pf:em'));
  assert.equal(st.pendingInput.kind, 'profileEmail');
  assert.ok(edits(0).some((c) => /Allowed domains: @company\.com/.test(c.body.text)));
  let from = calls.length;
  assert.equal(await ui.onProfileInput(st, 'не адрес', { messageId: 7 }), true);
  assert.match(sent(from).join('\n'), /does not look like an email/);
  assert.equal(st.pendingInput.kind, 'profileEmail', 'ожидание остаётся');
  from = calls.length;
  await ui.onProfileInput(st, 'anna@other.org', { messageId: 8 });
  assert.match(sent(from).join('\n'), /domain is not allowed/);
  assert.equal(db.getProfile(APP), null);
  from = calls.length;
  await ui.onProfileInput(st, 'Anna@Company.com', { messageId: 9 });
  assert.equal(db.getProfile(APP).email, 'anna@company.com');
  assert.equal(db.getProfile(APP).updated_by, APP);
  assert.equal(st.pendingInput, null);
  assert.ok(calls.slice(from).some((c) => c.method === 'deleteMessage' && c.body.message_id === 9), 'сообщение с адресом удалено');
  const out = sent(from).join('\n');
  assert.match(out, /a\*\*\*@company\.com/);
  assert.equal(out.includes('anna@company.com'), false, 'полный адрес в чате не повторяется');
  assert.equal(await ui.onProfileInput(st, 'обычный текст'), false);
  assert.ok(db.userEvents(APP, 20).some((e) => e.kind === 'profile_updated'), 'событие аудита');
  assert.equal(JSON.stringify(db.userEvents(APP, 20)).includes('anna@'), false, 'адрес в аудит не пишется');
});

test('ACPGRAM_EMAIL и ACPGRAM_TZ в окружении агента: пользователь приложения и разработчик', () => {
  assert.equal(userIdentityEnv(APP).ACPGRAM_EMAIL, 'anna@company.com');
  assert.equal(userIdentityEnv(APP).ACPGRAM_TZ, 'UTC');
  assert.equal(userIdentityEnv(DEV).ACPGRAM_EMAIL, '');
  assert.notEqual(userIdentityEnv(DEV).ACPGRAM_TZ, '', 'у разработчика — пояс сервера');
  db.setProfile(DEV, { email: 'dev@company.com', tz: 'Europe/Warsaw' });
  assert.equal(userIdentityEnv(DEV).ACPGRAM_EMAIL, 'dev@company.com');
  assert.equal(userIdentityEnv(DEV).ACPGRAM_TZ, 'Europe/Warsaw');
});

test('пояс: личный пояс — в scheduleAccess и подсказке; подписки переводятся по «Да», по «Нет» остаются', async () => {
  const st = getState(APP, APP, null);
  assert.equal(scheduleAccess(APP).tz, 'UTC');
  assert.equal(scheduleAccess(APP).personal, false);
  const id = db.createSchedule({ userId: APP, chatId: APP, title: 'T', cron: '0 9 * * *', tz: 'UTC', prompt: 'P', next: '2030-01-01T09:00:00.000Z' });
  let from = calls.length;
  // выбор из списка: список начинается с пояса сервера, поэтому ищем индекс по тексту кнопки
  await ui.onProfileCallback(st, cb(APP, 'pf:tz'));
  const kb = JSON.stringify(edits(from).at(-1).body.reply_markup);
  const idx = ui.timezoneChoices().indexOf('Europe/Warsaw');
  assert.ok(idx >= 0 && kb.includes(`pf:tz:${idx}`));
  from = calls.length;
  await ui.onProfileCallback(st, cb(APP, `pf:tz:${idx}`));
  assert.equal(db.getProfile(APP).tz, 'Europe/Warsaw');
  assert.equal(scheduleAccess(APP).tz, 'Europe/Warsaw');
  assert.equal(scheduleAccess(APP).personal, true);
  assert.match(edits(from).at(-1).body.text, /1 subscription/);
  assert.equal(db.getSchedule(id).tz, 'UTC', 'до ответа подписка в прежнем поясе');
  // «Нет»: остаётся; рестарт (recover) подписку в личный пояс не переводит
  await ui.onProfileCallback(st, cb(APP, 'pf:sn'));
  assert.equal(db.getSchedule(id).tz, 'UTC');
  const sched = createScheduler({
    db, now: () => Date.parse('2029-12-31T00:00:00Z'), access: scheduleAccess, getState, endAgent() {}, reserveSlot() {}, runTurn: async () => {},
    sendHeader: async () => {}, isThreadGone: () => false, say: async () => {}, limitDenial: () => null, denialText: () => '', audit() {}, t: (k) => k,
    langOf: () => 'en', adminId: ADMIN, concurrency: () => 2, dailyMax: () => 200, log: () => {},
  });
  sched.start();
  sched.shutdown?.();
  assert.equal(db.getSchedule(id).tz, 'UTC', 'перезапуск не меняет пояс подписки при личном поясе');
  // «Да»: пояс и следующий запуск пересчитаны
  await ui.onProfileCallback(st, cb(APP, 'pf:sy'));
  const row = db.getSchedule(id);
  assert.equal(row.tz, 'Europe/Warsaw');
  const warsaw = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(row.next_run_at));
  assert.equal(warsaw, '09:00', 'следующий запуск пересчитан на 09:00 по Варшаве');
  assert.ok(Date.parse(row.next_run_at) > Date.now());
  assert.ok(Date.parse(row.next_run_at) - Date.now() <= 86_400_000);
  // ручной ввод: ошибка и верное значение; сброс на пояс по умолчанию
  await ui.onProfileCallback(st, cb(APP, 'pf:tzm'));
  from = calls.length;
  await ui.onProfileInput(st, 'Mars/Base');
  assert.match(sent(from).join('\n'), /Unknown time zone/);
  await ui.onProfileInput(st, 'America/New_York');
  assert.equal(db.getProfile(APP).tz, 'America/New_York');
  await ui.onProfileCallback(st, cb(APP, 'pf:tzx'));
  assert.equal(db.getProfile(APP).tz, null);
  assert.equal(scheduleAccess(APP).tz, 'UTC');
  db.deleteSchedule(id);
});

test('изменение профиля перезапускает свободного агента (сессия сохраняется), занятый — перед следующим ходом', async () => {
  const st = getState(APP, APP, null);
  stub(st, []);
  const sessionId = st.agent.sessionId;
  await ui.onProfileCallback(st, cb(APP, 'pf:em'));
  await ui.onProfileInput(st, 'new@company.com', { messageId: 30 });
  assert.equal(st.agent, null, 'агент перезапущен: новые ACPGRAM_EMAIL / ACPGRAM_TZ он получит при запуске');
  assert.equal(st.resumeId, sessionId, 'сессия диалога сохранена и продолжится');
  // занятый диалог: агент остаётся, перезапуск — перед следующим ходом
  stub(st, []);
  st.busy = true;
  await ui.onProfileCallback(st, cb(APP, 'pf:em'));
  await ui.onProfileInput(st, 'newer@company.com', { messageId: 31 });
  assert.ok(st.agent, 'идущий ход не прерывается');
  assert.equal(st.envStale, true);
  release(st);
  const { refreshStaleAgent } = await import('../src/state.mjs');
  refreshStaleAgent(st);
  assert.equal(st.agent, null);
  assert.equal(st.envStale, false);
  db.setProfile(APP, { email: null });
});

test('удаление email кнопкой; отзыв доступа профиль не удаляет', async () => {
  const st = getState(APP, APP, null);
  await ui.onProfileCallback(st, cb(APP, 'pf:emx'));
  assert.equal(db.getProfile(APP).email, null);
  db.setProfile(APP, { email: 'anna@company.com' });
  db.revokeUser(APP);
  assert.equal(db.getProfile(APP).email, 'anna@company.com');
  db.upsertUser({ user_id: APP, username: 'app', first_name: 'App', level: 'app', added_by: ADMIN });
  assert.equal(db.getProfile(APP).email, 'anna@company.com', 'вернувшийся пользователь сохраняет email');
});

test('emailRequired: первый запрос ждёт email, после ввода уходит агенту; без требования и у разработчика — как раньше', async () => {
  db.setProfile(APP, { email: null });
  writeApp({ profile: { emailRequired: true, emailDomains: ['company.com'] } });
  cfg.reloadApp({ engineIds: ['claude'] });
  const st = getState(APP, APP, null);
  const seen = [];
  stub(st, seen, true); // сохранение email перезапускает агента: на его месте встаёт такой же
  let from = calls.length;
  await runTurn(st, 'сделай отчёт');
  assert.equal(seen.length, 0, 'агенту ничего не ушло');
  assert.equal(st.busy, false);
  assert.ok(gate.hasEmailWait(APP));
  assert.ok(calls.slice(from).some((c) => c.method === 'sendMessage' && JSON.stringify(c.body.reply_markup ?? {}).includes('pf:em')), 'кнопка «Указать email»');
  await ui.onProfileCallback(st, cb(APP, 'pf:em'));
  await ui.onProfileInput(st, 'anna@company.com', { messageId: 12 });
  assert.match(seen[0], /сделай отчёт/, 'сохранённый запрос отправлен после ввода');
  assert.equal(gate.hasEmailWait(APP), false);
  // с email — запросы идут сразу
  await runTurn(st, 'ещё один');
  assert.match(seen[1], /ещё один/);
  // разработчик без email: требования нет
  const dev = getState(DEV, DEV, null);
  assert.equal(gate.emailMissing(DEV), false);
  assert.equal(gate.emailGate(dev, 'x'), false);
  writeApp({ profile: { emailDomains: ['company.com'] } });
  cfg.reloadApp({ engineIds: ['claude'] });
  db.setProfile(APP, { email: null });
  assert.equal(gate.emailMissing(APP), false, 'без emailRequired запрос не задерживается');
});

test('карточка /users: строка Email и кнопка; администратор задаёт и очищает email за пользователя', async () => {
  const adminCb = (data) => ({ id: 'a1', data, from: { id: ADMIN }, message: { chat: { id: ADMIN }, message_id: 77 } });
  let from = calls.length;
  await onAdminCallback(adminCb(`adm:u:${APP}`));
  const card = edits(from).at(-1);
  assert.match(card.body.text, /Email: not set/);
  assert.ok(JSON.stringify(card.body.reply_markup).includes(`adm:em:${APP}`));
  await onAdminCallback(adminCb(`adm:em:${APP}`));
  const admin = getState(ADMIN, ADMIN, null);
  assert.equal(admin.pendingInput.kind, 'profileEmail');
  assert.equal(admin.pendingInput.target, APP);
  // отмена («Назад» к карточке) снимает ожидание ввода email
  await onAdminCallback(adminCb(`adm:u:${APP}`));
  assert.equal(admin.pendingInput, null, 'отмена в карточке снимает ожидание profileEmail');
  await onAdminCallback(adminCb(`adm:em:${APP}`));
  assert.equal(admin.pendingInput.kind, 'profileEmail');
  // домены приложения действуют и для администратора
  from = calls.length;
  await ui.onProfileInput(admin, 'x@other.org', { messageId: 1 });
  assert.match(sent(from).join('\n'), /domain is not allowed/);
  await ui.onProfileInput(admin, 'boss@company.com', { messageId: 2 });
  assert.equal(db.getProfile(APP).email, 'boss@company.com');
  assert.equal(db.getProfile(APP).updated_by, ADMIN, 'видно, что менял администратор');
  assert.equal(db.getProfile(ADMIN), null, 'профиль администратора не затронут');
  from = calls.length;
  await onAdminCallback(adminCb(`adm:ex:${APP}`));
  assert.equal(db.getProfile(APP).email, null);
  assert.match(edits(from).at(-1).body.text, /Email: not set/);
});

test('профиль администратора без строки в users: email и пояс сохраняются', async () => {
  const admin = getState(ADMIN, ADMIN, null);
  await ui.onProfileCallback(admin, cb(ADMIN, 'pf:em'));
  await ui.onProfileInput(admin, 'root@any.org');
  assert.equal(db.getProfile(ADMIN).email, 'root@any.org', 'у администратора домены приложения не действуют');
  assert.equal(db.getUser(ADMIN), null);
});
